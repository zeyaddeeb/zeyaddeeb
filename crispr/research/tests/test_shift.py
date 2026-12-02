import hashlib
import json
import threading
import time
from collections import deque
from contextlib import contextmanager

import duckdb
import httpx
import pytest
from fastapi.testclient import TestClient
from gateway import Ring, Say, Script
from test_agent import build

from crispr_research import availability, cards, evidence
from crispr_research.agent import episode, fronts
from crispr_research.app import app
from crispr_research.kernels import gate, kill, later, shift


@pytest.fixture(autouse=True)
def _reset_gate_caches():
    gate.clear_caches()
    shift.clear_cache()
    availability._status.cache_clear()
    yield
    gate.clear_caches()
    shift.clear_cache()
    availability._status.cache_clear()


def _build_expression_pack(tmp_path):
    pack_path = tmp_path / "pack.duckdb"
    conn = duckdb.connect(str(pack_path))
    conn.execute(
        "create table line ("
        "model varchar, name varchar, patient varchar, panel varchar)"
    )
    conn.execute(
        "create table expression ("
        "model varchar, rank integer, gene varchar, tpm double)"
    )
    conn.execute(
        "create table baseline ("
        "context varchar, rank integer, gene varchar, tpm double)"
    )
    conn.execute(
        "insert into line values "
        "('ACH-001', 'HCT116', 'P1', 'primary'), "
        "('ACH-002', 'DIFI', 'P2', 'peritoneal')"
    )
    conn.execute(
        "insert into expression values "
        "('ACH-001', 1, 'ACTB', 11.2), "
        "('ACH-001', 2, 'GAPDH', 10.8), "
        "('ACH-001', 3, 'MYC', 8.4), "
        "('ACH-002', 1, 'EGFR', 12.1), "
        "('ACH-002', 2, 'ACTB', 11.0)"
    )
    conn.execute(
        "insert into baseline values "
        "('colorectal', 1, 'ACTB', 11.1), "
        "('colorectal', 2, 'GAPDH', 10.5), "
        "('peritoneal', 1, 'EGFR', 12.1), "
        "('peritoneal', 2, 'ACTB', 11.0), "
        "('mean_global', 1, 'GAPDH', 10.7), "
        "('mean_global', 2, 'ACTB', 10.6)"
    )
    conn.close()
    return pack_path


PASSING_OUTPUTS = {
    "MYC": "+CDKN1A -ODC1 -LDHA -MYC -CCND1",
    "KRAS": "-DUSP6 -ETV4 -SPRY4 -KRAS",
    "CTNNB1": "-AXIN2 -MYC -CTNNB1",
    "MDM2": "+CDKN1A -MDM2 +BAX",
}

NOISY_OUTPUTS = {
    "MYC": "-CDKN1A +ODC1 +ABCG8 +HBB",
    "KRAS": "+DUSP6 +ALB",
    "CTNNB1": "+AXIN2 +INS",
    "MDM2": "-CDKN1A +MYH7",
}


def _stream(*events):
    @contextmanager
    def opened():
        lines = [f"data: {json.dumps(event)}\n\n" for event in events]
        yield httpx.Response(200, text="".join([*lines, "data: [DONE]\n\n"]))

    return opened()


def _chunk(text, *, model="google/cellgemma-e4b", finish=None):
    return {
        "model": model,
        "choices": [{"delta": {"content": text}, "finish_reason": finish}],
    }


def _said(text):
    half = len(text) // 2
    return _stream(_chunk(text[:half]), _chunk(text[half:], finish="stop"))


def _mock_chat(outputs: dict[str, str], calls: list[str] | None = None):
    def fake_stream(url, *, json, headers, timeout):
        prompt = json["messages"][0]["content"]
        for target, reply in outputs.items():
            if f"gene {target} " in prompt:
                if calls is not None:
                    calls.append(target)
                return _said(reply)
        return _said("+CDKN1A -MYC")

    return fake_stream


def test_every_shift_benchmark_row_is_well_formed():
    rows = gate.shifts()
    assert len(rows) >= 12
    positives = [r for r in rows if r["kind"] == "positive"]
    controls = [r for r in rows if r["kind"] == "control"]
    assert len(positives) >= 8
    assert len(controls) >= 4
    for row in rows:
        assert row["target"]
        assert row["readout"]
        assert row["context"]
        assert row["expected"] in (-1, 0, 1)
        assert row["pathway"]
        assert row["source"]
        assert row["why"]


def test_cellgemma_prompt_follows_strict_template_without_turn_tags(
    tmp_path, monkeypatch
):
    kg = tmp_path / "kg_sentences.json"
    kg.write_text(json.dumps({"MYC": "MYC encodes a transcription factor."}))
    monkeypatch.setenv("RESEARCH_CELLGEMMA_KG", str(kg))

    prompt = shift.build_prompt(
        "myc",
        ("ACTB", "GAPDH"),
        ("GAPDH", "ACTB"),
        description=shift.kg_description("MYC"),
    )

    assert prompt.startswith(shift.PREAMBLE)
    assert prompt.endswith("Mean Global prediction: GAPDH ACTB\nTarget: ")
    assert "<bos>" not in prompt
    assert "<|turn>" not in prompt
    assert "<turn|>" not in prompt
    assert "<think>" not in prompt
    assert "<|think|>" not in prompt
    assert "Gene knockdown: MYC encodes a transcription factor." in prompt
    assert "Source: ACTB GAPDH" in prompt
    assert "Mean Global prediction: GAPDH ACTB" in prompt
    assert prompt.index("\n\nSource:") < prompt.index(
        "\n\nMean Global prediction:"
    )


def test_shift_records_which_gene_descriptions_it_used(tmp_path, monkeypatch):
    kg = tmp_path / "kg_sentences.json"
    monkeypatch.setenv("RESEARCH_CELLGEMMA_KG", str(kg))
    assert evidence.provenance("shift")["knowledge"] == "missing"

    body = json.dumps({"MYC": "MYC functional MAX"}).encode()
    kg.write_bytes(body)
    assert (
        evidence.provenance("shift")["knowledge"]
        == hashlib.sha256(body).hexdigest()
    )


def test_residual_parser_and_summary_metrics():
    parsed = shift.parse_residuals(
        "  +CDKN1A  -myc +BAX +CDKN1A -CCND1 +HLA-A  "
    )
    assert parsed == [
        ("+", "CDKN1A"),
        ("-", "MYC"),
        ("+", "BAX"),
        ("-", "CCND1"),
        ("+", "HLA-A"),
    ]

    up = shift.summarize("MYC", "CDKN1A", parsed)
    assert up["direction"] == 1.0
    assert up["up"] == 1.0
    assert up["down"] == 0.0
    assert up["shifted"] == 1.0
    assert up["strength"] == pytest.approx(1.0)
    assert up["signed_strength"] == pytest.approx(1.0)
    assert up["target_down"] == 1.0
    assert up["up_count"] == 3.0
    assert up["down_count"] == 2.0
    assert up["total_shifted"] == 5.0

    down = shift.summarize("MYC", "CCND1", parsed)
    assert down["direction"] == -1.0
    assert down["down"] == 1.0
    assert down["signed_strength"] == pytest.approx(-0.4)

    absent = shift.summarize("MYC", "TP53", parsed)
    assert absent["direction"] == 0.0
    assert absent["shifted"] == 0.0
    assert absent["strength"] == 0.0


def test_service_status_matches_cellgemma_and_rejects_qwen_only(monkeypatch):
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "google/cellgemma-e4b")

    def fake_get(url, *, headers, timeout):
        assert url == "http://router/v1/models"
        return httpx.Response(200, json={"data": [{"id": "Qwen/Qwen3.5-4B"}]})

    monkeypatch.setattr(shift, "_http_get", fake_get)
    ok, why = shift.service_status(cached=False)
    assert not ok
    assert "not advertised" in why

    def fake_get_gguf(url, *, headers, timeout):
        return httpx.Response(
            200,
            json={
                "data": [
                    {"id": "Qwen/Qwen3.5-4B"},
                    {"id": "cellgemma-e4b-Q4_K_M.gguf"},
                ]
            },
        )

    monkeypatch.setattr(shift, "_http_get", fake_get_gguf)
    ok, _ = shift.service_status(cached=False)
    assert ok


def test_shift_reading_streams_chat_with_colorectal_expression(
    tmp_path, monkeypatch
):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "google/cellgemma-e4b")

    seen = []

    def fake_stream(url, *, json, headers, timeout):
        seen.append((url, json))
        return _said("+CDKN1A -MYC -CCND1 +GPNMB")

    monkeypatch.setattr(shift, "_http_stream", fake_stream)

    assert shift.expression_ready()
    assert "colorectal" in shift.contexts()
    assert "HCT116" in shift.contexts()

    cohort = shift.reading("MYC", "CDKN1A", "colorectal")
    assert cohort.ungraded is None
    assert cohort.fields["up"] == 1.0
    assert cohort.fields["target_down"] == 1.0
    assert seen[0][0] == "http://router/v1/chat/completions"
    assert seen[0][1]["model"] == "google/cellgemma-e4b"
    assert seen[0][1]["temperature"] == 0.0
    assert seen[0][1]["stream"] is True
    assert [m["role"] for m in seen[0][1]["messages"]] == ["user"]
    assert "Source: ACTB GAPDH" in seen[0][1]["messages"][0]["content"]

    line = shift.reading("MYC", "GPNMB", "HCT116")
    assert line.ungraded is None
    assert line.fields["up"] == 1.0
    assert "Source: ACTB GAPDH MYC" in seen[1][1]["messages"][0]["content"]

    missing = shift.reading("MYC", "CDKN1A", "UNKNOWNLINE")
    assert missing.ungraded is not None


def test_service_status_accepts_the_router_name(monkeypatch):
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "cellgemma")
    monkeypatch.setattr(
        shift,
        "_http_get",
        lambda url, *, headers, timeout: httpx.Response(
            200, json={"data": [{"id": "mesh"}, {"id": "cellgemma"}]}
        ),
    )
    ok, _ = shift.service_status(cached=False)
    assert ok


@pytest.mark.parametrize(
    ("events", "problem"),
    [
        (
            [_chunk("+CDKN1A", model="local", finish="stop")],
            "local answered instead of cellgemma",
        ),
        ([_chunk("+CDKN1A", model="cellgemma")], "ended before completion"),
        ([{"error": {"message": "overloaded"}}], "invalid response"),
    ],
)
def test_complete_refuses_untrustworthy_streams(monkeypatch, events, problem):
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "cellgemma")
    monkeypatch.setattr(
        shift,
        "_http_stream",
        lambda url, *, json, headers, timeout: _stream(*events),
    )
    with pytest.raises(RuntimeError, match=problem):
        shift.complete("prompt")


def test_complete_reports_http_errors(monkeypatch):
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")

    @contextmanager
    def refused(url, *, json, headers, timeout):
        yield httpx.Response(404, text="route not found")

    monkeypatch.setattr(shift, "_http_stream", refused)
    with pytest.raises(RuntimeError, match="HTTP 404"):
        shift.complete("prompt")


def test_complete_stops_at_the_total_timeout(monkeypatch):
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_TIMEOUT", "5")
    clock = iter([0.0, 1.0, 6.0])
    monkeypatch.setattr(shift.time, "monotonic", lambda: next(clock))
    monkeypatch.setattr(
        shift,
        "_http_stream",
        lambda url, *, json, headers, timeout: _said("+CDKN1A -MYC"),
    )
    with pytest.raises(RuntimeError, match="did not finish in time"):
        shift.complete("prompt")


def test_shift_benchmark_runs_once_at_a_time(tmp_path, monkeypatch):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "google/cellgemma-e4b")
    monkeypatch.setattr(
        shift,
        "_http_get",
        lambda url, *, headers, timeout: httpx.Response(
            200, json={"data": [{"id": "google/cellgemma-e4b"}]}
        ),
    )
    nested: list[dict] = []
    answer = _mock_chat(PASSING_OUTPUTS)

    def fake_stream(url, *, json, headers, timeout):
        if not nested:
            nested.append(gate.shift_gate())
        return answer(url, json=json, headers=headers, timeout=timeout)

    monkeypatch.setattr(shift, "_http_stream", fake_stream)

    report = gate.shift_gate()
    assert nested[0]["ran"]
    assert not nested[0]["measured"]
    assert "already running" in nested[0]["why"]
    assert report["passed"]
    assert gate.shift_gate()["passed"]


def test_shift_measurement_gate_batches_by_target_caches_and_scores(
    tmp_path, monkeypatch
):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setenv("RESEARCH_AGENT", "off")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "google/cellgemma-e4b")

    monkeypatch.setattr(
        shift,
        "_http_get",
        lambda url, *, headers, timeout: httpx.Response(
            200, json={"data": [{"id": "google/cellgemma-e4b"}]}
        ),
    )
    calls: list[str] = []
    monkeypatch.setattr(
        shift, "_http_stream", _mock_chat(PASSING_OUTPUTS, calls)
    )

    report = gate.shift_gate()
    assert report["structural_held"]
    assert report["expression_ready"]
    assert report["service_ready"]
    assert report["ran"]
    assert report["measured"]
    assert report["passed"]
    assert report["scores"]
    assert report["positive_recall"] == 1.0
    assert report["sign_accuracy"] == 1.0
    assert report["control_noise"] == 0.0
    assert report["discrimination"] == 1.0
    # 16 rows grouped onto 4 targets -> only 4 completions!
    assert len(calls) == 4

    # Subsequent calls hit the cache (zero extra completions).
    assert gate.scores("shift") is True
    assert len(calls) == 4

    with TestClient(app) as client:
        gate_resp = client.get("/shift/gate")
        assert gate_resp.status_code == 200
        body = gate_resp.json()
        assert body["structuralHeld"]
        assert body["measured"]
        assert body["passed"]
        assert body["scores"]
        assert body["benchmarks"] == len(gate.shifts())
        assert body["positiveRecall"] == 1.0

        probe_resp = client.post(
            "/shift",
            json={
                "target": "MYC",
                "readout": "CDKN1A",
                "context": "colorectal",
            },
        )
        assert probe_resp.status_code == 200
        out = probe_resp.json()
        assert out["up"] == 1.0
        assert out["targetDown"] == 1.0


def test_shift_measurement_gate_blocks_scoring_for_noisy_checkpoint(
    tmp_path, monkeypatch
):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setenv("RESEARCH_CELLGEMMA_MODEL", "google/cellgemma-e4b")

    monkeypatch.setattr(
        shift,
        "_http_get",
        lambda url, *, headers, timeout: httpx.Response(
            200, json={"data": [{"id": "google/cellgemma-e4b"}]}
        ),
    )
    monkeypatch.setattr(shift, "_http_stream", _mock_chat(NOISY_OUTPUTS))

    report = gate.shift_gate()
    assert report["ran"]
    assert report["measured"]
    assert not report["passed"]
    assert not report["scores"]
    assert report["control_noise"] == 1.0
    assert report["positive_recall"] == 0.0
    assert gate.scores("shift") is False


@pytest.mark.asyncio
async def test_shift_episode_pays_only_when_measurement_gate_passes(
    tmp_path, monkeypatch
):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setenv("RESEARCH_CELLGEMMA_URL", "http://router/v1")
    monkeypatch.setattr(
        shift,
        "_http_get",
        lambda url, *, headers, timeout: httpx.Response(
            200, json={"data": [{"id": "google/cellgemma-e4b"}]}
        ),
    )

    shift_probe = {
        "kernel": "shift",
        "question": "Does MYC knockdown upregulate CDKN1A in colorectal?",
        "probe": {
            "target": "MYC",
            "readout": "CDKN1A",
            "context": "colorectal",
        },
        "field": "up",
        "op": "=",
        "value": 1,
        "chance": 0.8,
        "low": 0.0,
        "high": 1.0,
    }

    def run_turns():
        return Script(
            turns=deque(
                [
                    [
                        Ring(
                            "plan",
                            {
                                "aim": "test MYC knockdown readout CDKN1A",
                                "could_fail": "CDKN1A may not appear",
                            },
                        )
                    ],
                    [Ring("probe", shift_probe)],
                    [Say("0.4")],
                    [
                        Ring(
                            "conclude",
                            {"found": "checked MYC -> CDKN1A", "next": ""},
                        )
                    ],
                ]
            )
        )

    # Failed measurement gate -> records verdict at 0.0 bits.
    monkeypatch.setattr(shift, "_http_stream", _mock_chat(NOISY_OUTPUTS))
    ungated = build(run_turns())
    rec_unpaid = await episode.run(ungated, fronts.SHIFT)
    rows_unpaid = ungated.store.cards(10)
    assert rows_unpaid[0]["paid"] is False
    assert rows_unpaid[0]["skill"] == 0.0
    assert rec_unpaid["reward"] == 0.0

    # Passing measurement gate -> pays positive skill bits.
    gate.clear_caches()
    monkeypatch.setattr(shift, "_http_stream", _mock_chat(PASSING_OUTPUTS))
    calibrated = build(run_turns())
    rec_paid = await episode.run(calibrated, fronts.SHIFT)
    rows_paid = calibrated.store.cards(10)
    assert rows_paid[0]["verdict"] == "held"
    assert rows_paid[0]["paid"] is True
    assert rows_paid[0]["skill"] > 0.0
    assert rec_paid["reward"] > 0.0


def test_later_gate_batches_and_caches_settled_trials(monkeypatch):
    calls = []

    def fake_fetch_many(ncts):
        calls.append(tuple(ncts))
        return {
            nct: {
                "hasResults": True,
                "protocolSection": {
                    "identificationModule": {
                        "nctId": nct,
                        "briefTitle": "Settled",
                    },
                    "statusModule": {"overallStatus": "COMPLETED"},
                },
            }
            for nct in ncts
        }

    monkeypatch.setattr(later, "fetch_many", fake_fetch_many)

    first = gate.later_gate()
    second = gate.later_gate()
    assert first["passed"] is True
    assert second["passed"] is True
    # Single batched call, cached on second call.
    assert calls == [("NCT00002527", "NCT00364013")]


def test_availability_runs_network_gates_in_parallel_and_copies_output(
    tmp_path, monkeypatch
):
    pack_path = _build_expression_pack(tmp_path)
    monkeypatch.setattr(kill, "PACK", pack_path)
    monkeypatch.setattr(gate, "kill_gate", lambda: {"ran": True, "passed": 1})

    barrier = threading.Barrier(2, timeout=2.0)

    def slow_later():
        barrier.wait()
        return {"ran": True, "passed": True, "why": "ok"}

    def slow_shift():
        barrier.wait()
        return {"ran": True, "passed": False, "why": "not passing"}

    monkeypatch.setattr(gate, "later_gate", slow_later)
    monkeypatch.setattr(gate, "shift_gate", slow_shift)

    started = time.monotonic()
    first = availability.status()
    assert time.monotonic() - started < 1.5
    assert first["later"]["scores"] is True
    assert first["shift"]["available"] is True
    assert first["shift"]["scores"] is False

    # Mutating caller copy must not corrupt cached capabilities.
    first["later"]["scores"] = False
    second = availability.status()
    assert second["later"]["scores"] is True


def test_auroc_handles_ties_symmetrically():
    assert gate._auroc([0.0], [0.0]) == pytest.approx(0.5)
    assert gate._auroc([-1.0, 0.0], [0.0, 1.0]) == pytest.approx(0.875)


def test_shift_card_compilation_and_availability(monkeypatch):
    raw = {
        "kernel": "shift",
        "question": "Does KRAS knockdown downregulate DUSP6 in HCT116?",
        "probe": {"target": "kras", "readout": "dusp6", "context": "hct116"},
        "field": "down",
        "op": "=",
        "value": 1,
        "chance": 0.7,
        "low": 0.0,
        "high": 1.0,
    }
    card = cards.compile_card(raw)
    assert card.probe == {
        "target": "KRAS",
        "readout": "DUSP6",
        "context": "HCT116",
    }

    with pytest.raises(cards.Refused, match="settled before the referee runs"):
        cards.compile_card(raw | {"op": ">=", "value": 0.0})

    availability._status.cache_clear()
    monkeypatch.setattr(
        gate, "later_gate", lambda: {"ran": False, "why": "offline"}
    )
    found = availability._status(0, "missing", "missing", "missing")
    assert not found["shift"]["available"]
    assert not found["shift"]["scores"]
    availability._status.cache_clear()
