from __future__ import annotations

import json
import math
import random
from datetime import UTC, datetime, timedelta
from pathlib import Path

import httpx
import numpy as np
import pytest

from understudy import dataset
from understudy.acquisition import (
    EditPredictor,
    normalized_disagreement,
    rank_candidates,
)
from understudy.anatomy import (
    RoutingStats,
    detect_mtp,
    group_of,
    load_expert_mask,
    preset_targets,
    routing_overlap,
    save_expert_mask,
    select_experts,
    vector_wise_candidates,
)
from understudy.cli import parser, sync_settings, train_spec
from understudy.diff import diff_token_weights, has_diff_signal
from understudy.distill import generate_distill_rows, teacher_messages
from understudy.draft import _choose
from understudy.drift import (
    extract_topk_np,
    kl_and_entropy_np,
    load_topk_anchors,
    save_topk_anchors,
)
from understudy.gate import judge
from understudy.inbox import Item
from understudy.loop import Loop, Settings
from understudy.memory import Entry, Profile
from understudy.schema import Reply, TrainSpec
from understudy.site import Action, ContextMessage, Proposal, Settled, Site
from understudy.stats import paired_evalue


def _item(
    item_id: str,
    *,
    kind: str = "reply",
    theme: str | None = "flaky test",
    verdict: str = "edited",
    decided_at: datetime,
) -> Item:
    proposal = Proposal(
        id=item_id,
        kind=kind,
        title=item_id,
        context=[ContextMessage(role="user", content="help")],
        draft=Action(content="old draft"),
        model="base",
        created_at=decided_at - timedelta(hours=1),
    )
    decision = Settled(
        id=item_id,
        verdict=verdict,
        final=Action(content=f"final {item_id}")
        if verdict != "denied"
        else None,
        note="",
        public=False,
        decided_at=decided_at,
    )
    return Item(proposal=proposal, decision=decision, theme=theme)


def test_diff_token_weights_localizes_substitutions_and_boundaries() -> None:
    chosen = [99, 98, 1, 2, 3, 4]
    rejected = [99, 98, 1, 9, 3, 4]
    wc, wr = diff_token_weights(chosen, 2, rejected, 2)
    assert wc == [0.0, 0.0, 0.0, 1.0, 0.0, 0.0]
    assert wr == [0.0, 0.0, 0.0, 1.0, 0.0, 0.0]

    wc_same, wr_same = diff_token_weights(chosen, 2, chosen, 2)
    assert not has_diff_signal(wc_same)
    assert not has_diff_signal(wr_same)

    wc_ins, wr_ins = diff_token_weights([0, 1, 2, 3], 1, [0, 1, 3], 1)
    assert wc_ins == [0.0, 0.0, 1.0, 0.0]
    assert wr_ins == [0.0, 0.0, 0.5]


def test_evalue_controls_null_and_detects_real_gain() -> None:
    rng = random.Random(42)
    false_alarms = 0
    trials = 80
    for seed in range(trials):
        null_deltas = [rng.gauss(0.0, 0.2) for _ in range(20)]
        result = paired_evalue(
            null_deltas, null_margin=0.0, alpha=0.05, trial_budget=1, seed=seed
        )
        if result.rejected_null:
            false_alarms += 1
    assert false_alarms <= 6

    strong = [0.4 + rng.gauss(0.0, 0.05) for _ in range(30)]
    hit = paired_evalue(strong, null_margin=0.05, alpha=0.05, trial_budget=4)
    assert hit.rejected_null
    assert hit.e_value >= hit.threshold
    assert hit.ci_low > 0.0

    bad = paired_evalue([0.5, float("nan"), 0.5])
    assert not bad.rejected_null
    assert bad.e_value == 0.0

    for outlier in (-1.5, -5.0, -15.0):
        mixed = [0.9] * 12 + [outlier]
        res = paired_evalue(mixed, null_margin=0.0, alpha=0.05, trial_budget=1)
        assert not res.rejected_null
        assert res.e_value == 0.0
    negative_mean = paired_evalue([0.2] * 12 + [-2.5], null_margin=0.0)
    assert negative_mean.mean_gain < 0.0
    assert not negative_mean.rejected_null


def test_topk_kl_detects_mode_sharpening(tmp_path: Path) -> None:
    base_probs = np.array([[0.55, 0.40, 0.03, 0.015, 0.005]])
    base_lp = np.log(base_probs)
    anchor = extract_topk_np(base_lp, k=3)
    kl0, dh0, n0 = kl_and_entropy_np(anchor, base_lp)
    assert n0 == 1
    assert kl0 == pytest.approx(0.0, abs=1e-7)
    assert dh0 == pytest.approx(0.0, abs=1e-6)

    sharp_probs = np.array([[0.95, 0.04, 0.006, 0.003, 0.001]])
    sharp_lp = np.log(sharp_probs)
    base_greedy_nll = -base_lp[0, 0]
    sharp_greedy_nll = -sharp_lp[0, 0]
    assert sharp_greedy_nll < base_greedy_nll
    kl_s, dh_s, _ = kl_and_entropy_np(anchor, sharp_lp)
    assert kl_s > 0.3
    assert dh_s < -0.5

    path = tmp_path / "anchors.safetensors"
    save_topk_anchors(path, {"tools": anchor})
    loaded = load_topk_anchors(path)
    assert np.allclose(loaded["tools"].logprobs, anchor.logprobs)


def test_anatomy_grouping_routing_and_mtp(tmp_path: Path) -> None:
    assert "mlp.shared_expert.up_proj" in preset_targets("shared_only")
    assert group_of("layers.0.self_attn.q_proj.lora_b") == "qsa"
    assert group_of("layers.0.linear_attn.in_proj_a.lora_b") == (
        "deltanet_gates"
    )
    assert group_of("layers.0.linear_attn.out_proj.lora_b") == "deltanet"
    assert group_of("layers.2.ple.value_proj.lora_b") == "ple"
    assert group_of("layers.0.mlp.shared_expert.up_proj.lora_b") == (
        "shared_expert"
    )
    assert group_of("layers.0.mlp.switch_mlp.down_proj.lora_b") == (
        "routed_experts"
    )
    assert group_of("layers.0.attn_hyper_connection.input_mix_weight_up") == (
        "hyper"
    )

    grid = vector_wise_candidates(["qsa", "shared_expert"])
    assert {"qsa": 1.0, "shared_expert": 0.0} in grid

    owner = np.array([[50.0, 40.0, 1.0, 1.0]])
    code = np.array([[1.0, 1.0, 60.0, 30.0]])
    tools = np.array([[1.0, 1.0, 20.0, 70.0]])
    stats = RoutingStats(counts={"owner": owner, "code": code, "tools": tools})
    overlap = routing_overlap(stats)
    assert overlap["mean_cosine"]["owner"]["code"] < 0.2
    mask = select_experts(stats, per_layer=2)
    assert mask == {0: [0, 1]}
    mask_path = tmp_path / "mask.json"
    save_expert_mask(mask_path, mask)
    assert load_expert_mask(mask_path) == mask

    fake_model = tmp_path / "model"
    fake_model.mkdir()
    (fake_model / "config.json").write_text(
        json.dumps({"text_config": {"mtp_num_hidden_layers": 1}})
    )
    info = detect_mtp(fake_model)
    assert info["configured_in_config"] is True
    assert info["runtime_drops_mtp"] is True
    assert info["usable_for_drift"] is False


def test_gate_supports_kl_entropy_evalue_and_prospective(
    tmp_path: Path,
) -> None:
    base = {
        "serving_valid": 1.5,
        "candidate_valid": 1.0,
        "base_tools": 0.5,
        "candidate_tools": 0.1,
    }
    kl_spec = TrainSpec(
        data=tmp_path, max_kl=0.1, max_entropy_drop=0.2, min_gain=0.1
    )
    verdict = judge(
        base,
        ("tools",),
        kl_spec,
        kl={"tools": 0.35},
        entropy_delta={"tools": -0.45},
    )
    assert not verdict.passed
    assert any("KL rose" in r for r in verdict.reasons)
    assert any("entropy fell" in r for r in verdict.reasons)

    ev_spec = TrainSpec(
        data=tmp_path, gate_mode="evalue", require_prospective=True
    )
    weak_ev = paired_evalue([0.05, -0.02, 0.03], trial_budget=4)
    ev_verdict = judge(
        base, ("tools",), ev_spec, evalue=weak_ev, prospective_gain=-0.1
    )
    assert not ev_verdict.passed
    assert any("e-value" in r for r in ev_verdict.reasons)
    assert any("prospective" in r for r in ev_verdict.reasons)

    missing_prosp = judge(
        base,
        ("tools",),
        TrainSpec(data=tmp_path, require_prospective=True),
        prospective_gain=None,
    )
    assert not missing_prosp.passed
    assert "no prospective validation items available" in missing_prosp.reasons


def test_choose_randomizes_order_and_supports_symmetric() -> None:
    first = Action(content="first draft")
    second = Action(content="second draft")
    seen_orders: list[tuple[str, str]] = []
    replies = iter([second.content, "A"])

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        if body.get("max_tokens") == 8:
            payload = json.loads(body["messages"][1]["content"])
            seen_orders.append(
                (payload["A"]["content"], payload["B"]["content"])
            )
        text = next(replies)
        return httpx.Response(
            200, json={"choices": [{"message": {"content": text}}]}
        )

    client = httpx.Client(
        base_url="http://127.0.0.1:1234",
        transport=httpx.MockTransport(handler),
    )

    class AlwaysFlip(random.Random):
        def random(self) -> float:
            return 0.1

    picked = _choose(
        client,
        {"messages": [{"role": "user", "content": "hi"}]},
        [],
        first,
        "keep it crisp",
        rng=AlwaysFlip(),
    )
    assert seen_orders == [("second draft", "first draft")]
    assert picked == second

    sym_replies = iter([second.content, "A", "A"])
    sym_client = httpx.Client(
        base_url="http://127.0.0.1:1234",
        transport=httpx.MockTransport(
            lambda _req: httpx.Response(
                200,
                json={
                    "choices": [{"message": {"content": next(sym_replies)}}]
                },
            )
        ),
    )
    kept = _choose(
        sym_client,
        {"messages": [{"role": "user", "content": "hi"}]},
        [],
        first,
        "keep it crisp",
        symmetric=True,
    )
    assert kept == first


def test_acquisition_disagreement_and_predictor() -> None:
    assert normalized_disagreement([Action(content="same")]) == 0.0
    assert (
        normalized_disagreement(
            [Action(content="yes"), Action(content="no way at all")]
        )
        > 0.5
    )
    predictor = EditPredictor()
    predictor.fit(
        [
            ("reply", "flaky test", 100, 0.9),
            ("reply", "flaky test", 120, 0.85),
            ("code", "python helper", 100, 0.05),
            ("code", "python helper", 120, 0.05),
        ],
        steps=40,
        lr=0.4,
    )
    assert predictor.predict("reply", "flaky test", 100) > predictor.predict(
        "code", "python helper", 100
    )
    ranked = rank_candidates(
        [
            (
                "code",
                "python helper",
                100,
                [Action(content="x"), Action(content="x")],
            ),
            (
                "reply",
                "flaky test",
                100,
                [Action(content="a"), Action(content="zzzz")],
            ),
        ],
        predictor,
    )
    assert ranked[0].index == 1


def test_dataset_supersede_decay_prospective_and_iterations(
    tmp_path: Path,
) -> None:
    now = datetime(2026, 12, 18, tzinfo=UTC)
    old = _item("old", decided_at=now - timedelta(days=30))
    new = _item("new", decided_at=now - timedelta(days=1))
    other = _item("other", theme="recruiter", decided_at=now)
    items = {"old": old, "new": new, "other": other}
    kept = dataset.usable(items, supersede_themes=True)
    assert {e.id for e in kept} == {"new", "other"}

    w_old = dataset.sample_weight(
        dataset.accepted({"old": old})[0], now=now, half_life_days=30.0
    )
    assert w_old == pytest.approx(0.5, rel=1e-4)

    assert dataset.iterations(300, 0.4, passes=2.0, max_iters=400) == 400
    assert dataset.iterations(300, 0.4, passes=2.0, max_iters=1200) == 1000

    split = dataset.Split(
        train=dataset.accepted({"old": old}),
        valid=dataset.accepted({"new": new}),
    )
    dataset.write(
        tmp_path,
        split,
        [],
        [],
        now=now,
        half_life_days=30.0,
        promoted_at=now - timedelta(days=2),
    )
    train_row = json.loads((tmp_path / "train.jsonl").read_text())
    valid_row = json.loads((tmp_path / "valid.jsonl").read_text())
    assert train_row["sample_weight"] == pytest.approx(0.5, rel=1e-4)
    assert valid_row["prospective"] is True


def test_distill_strips_private_guidance_from_student_rows() -> None:
    msgs = teacher_messages(
        [
            {"role": "system", "content": "Reply."},
            {"role": "user", "content": "hi"},
        ],
        ["Be brief."],
    )
    assert "Be brief." in msgs[0]["content"]

    scene_reply = json.dumps(
        {
            "title": "Flaky test note",
            "author": "Sam",
            "relation": "teammate",
            "channel": "Slack",
            "message": "Ship today?",
        }
    )

    def handler(request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        prompt = body["messages"][-1]["content"]
        if '"relation"' in prompt:
            text = scene_reply
        elif '"author"' in prompt:
            text = json.dumps(
                {
                    "title": "Quick chat",
                    "author": "Sam",
                    "message": "Thoughts?",
                }
            )
        elif '"request"' in prompt:
            text = json.dumps(
                {"title": "Check tests", "request": "Fix the flaky test."}
            )
        else:
            text = "Check tests first."
        return httpx.Response(
            200, json={"choices": [{"message": {"content": text}}]}
        )

    client = httpx.Client(
        base_url="http://127.0.0.1:1234",
        transport=httpx.MockTransport(handler),
    )
    profile = Profile(preferences=[Entry(text="Ask for test results first.")])
    rows = generate_distill_rows(client, profile, {}, "2026-12-18", 1)
    assert len(rows) == 1
    assert rows[0]["distilled"] is True
    assert "Ask for test results first." not in json.dumps(
        rows[0]["messages"][:-1]
    )
    assert math.isfinite(len(rows))


def test_cli_parses_new_research_flags(tmp_path: Path) -> None:
    spec = train_spec(
        parser().parse_args(
            [
                "ctl",
                "train",
                "--data",
                str(tmp_path),
                "--preference-mode",
                "diff",
                "--preference-ref",
                "--kl-anchor-weight",
                "0.2",
                "--max-kl",
                "0.08",
                "--kl-budget",
                "tools=0.05",
                "--max-entropy-drop",
                "0.25",
                "--gate-mode",
                "evalue",
                "--require-prospective",
                "--scaling-mode",
                "vector",
            ]
        )
    )
    assert spec.preference_mode == "diff"
    assert spec.preference_ref is True
    assert spec.kl_anchor_weight == 0.2
    assert spec.max_kl == 0.08
    assert spec.kl_budgets == {"tools": 0.05}
    assert spec.max_entropy_drop == 0.25
    assert spec.gate_mode == "evalue"
    assert spec.require_prospective is True
    assert spec.scaling_mode == "vector"

    sync_args = parser().parse_args(
        [
            "sync",
            "--state",
            str(tmp_path),
            "--evolving-replay",
            "8",
            "--active-pool",
            "6",
            "--edit-half-life-days",
            "30",
            "--supersede-themes",
            "--max-iters",
            "1000",
            "--symmetric-choose",
        ]
    )
    settings = sync_settings(sync_args)
    assert settings.evolving_replay == 8
    assert settings.active_pool == 6
    assert settings.edit_half_life_days == 30.0
    assert settings.supersede_themes is True
    assert settings.max_iters == 1000
    assert settings.symmetric_choose is True


def test_loop_persists_each_draft_and_samples_base_replay_while_serving(
    tmp_path: Path,
) -> None:
    class FakeSite(Site):
        def __init__(self) -> None:
            pass

    sampled: list[object] = []

    def control(cmd: object) -> Reply:
        sampled.append(cmd)
        return Reply(ok=True, result={"text": "base answer"})

    settings = Settings(state=tmp_path, per_day=3, evolving_replay=2)
    loop = Loop(
        settings,
        FakeSite(),
        httpx.Client(base_url="http://127.0.0.1:1234"),
        control=control,
    )
    rows = loop._evolving_replay({"serving": "adapter-1"}, "2026-12-18")
    assert len(rows) == 2
    assert len(sampled) == 2
    assert all(getattr(cmd, "adapter", "x") is None for cmd in sampled)
    assert (
        tmp_path / "corpus" / "anchors" / "evolving-2026-12-18.jsonl"
    ).exists()

    calls = 0

    def crashing_make(*_args: object, **_kwargs: object) -> tuple[Item, str]:
        nonlocal calls
        calls += 1
        if calls == 2:
            raise RuntimeError("crash")
        item = _item(
            f"draft-{calls}",
            decided_at=datetime(2026, 12, 18, tzinfo=UTC),
        )
        item.decision = None
        return item, ""

    loop._make = crashing_make
    with pytest.raises(RuntimeError, match="crash"):
        loop.draft({"serving": None, "model": "base"}, "2026-12-18", Profile())
    assert "draft-1" in loop.inbox.items()
