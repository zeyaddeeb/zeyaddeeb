import hashlib
import io
import json
import sys

import duckdb
import pytest

from crispr_research import cli
from crispr_research.data import pack


@pytest.fixture(autouse=True)
def knowledge(tmp_path, monkeypatch):
    body = b'{"MYC": "MYC functional MAX"}'
    target = tmp_path / "kg_sentences.json"
    target.write_bytes(body)
    monkeypatch.setattr(pack, "KNOWLEDGE", target)
    monkeypatch.setattr(pack, "KNOWLEDGE_MD5", hashlib.md5(body).hexdigest())
    return target


def source(tmp_path, monkeypatch, body: bytes, md5: str) -> pack.Source:
    monkeypatch.setattr(pack, "DEPMAP", tmp_path / "depmap")

    def answer(url, timeout):
        assert timeout == pack.TIMEOUT
        return io.BytesIO(body)

    monkeypatch.setattr(pack.urllib.request, "urlopen", answer)

    return pack.Source("Model.csv", 1, md5)


def test_a_download_is_kept_only_when_its_md5_matches(tmp_path, monkeypatch):
    body = b"ModelID\n"
    good = source(tmp_path, monkeypatch, body, hashlib.md5(body).hexdigest())

    assert pack.fetch(good).read_bytes() == body

    bad = pack.Source("Other.csv", 2, "0" * 32)

    with pytest.raises(RuntimeError, match="does not match"):
        pack.fetch(bad)

    assert sorted(p.name for p in (tmp_path / "depmap").iterdir()) == [
        "Model.csv"
    ]


def _make_pack(path, tables):
    conn = duckdb.connect(str(path))
    try:
        for name in tables:
            conn.execute(f"create table if not exists {name} (id integer)")
    finally:
        conn.close()


def test_an_existing_pack_is_not_rebuilt(tmp_path, monkeypatch, knowledge):
    built = tmp_path / "pack.duckdb"
    _make_pack(built, pack.REQUIRED_TABLES)
    monkeypatch.setattr(pack, "PACK", built)
    monkeypatch.setattr(
        pack, "fetch", lambda source: pytest.fail("fetched again")
    )

    assert pack.prepare() == {
        "pack": str(built),
        "built": False,
        "knowledge": str(knowledge),
    }


def test_an_existing_pack_still_gets_the_gene_descriptions(
    tmp_path, monkeypatch, knowledge
):
    built = tmp_path / "pack.duckdb"
    _make_pack(built, pack.REQUIRED_TABLES)
    body = knowledge.read_bytes()
    knowledge.unlink()
    asked = []

    def answer(url, timeout):
        asked.append(url)
        return io.BytesIO(body)

    monkeypatch.setattr(pack, "PACK", built)
    monkeypatch.setattr(pack.urllib.request, "urlopen", answer)

    pack.prepare()
    pack.prepare()

    assert asked == [pack.KNOWLEDGE_URL]
    assert knowledge.read_bytes() == body


def test_unreachable_gene_descriptions_are_named_and_keep_the_pack(
    tmp_path, monkeypatch, knowledge
):
    built = tmp_path / "pack.duckdb"
    _make_pack(built, pack.REQUIRED_TABLES)
    before = built.read_bytes()
    knowledge.unlink()

    def offline(url, timeout):
        raise OSError("network unreachable")

    monkeypatch.setattr(pack, "PACK", built)
    monkeypatch.setattr(pack.urllib.request, "urlopen", offline)

    with pytest.raises(RuntimeError, match=r"kg_sentences\.json could not"):
        pack.prepare()

    assert built.read_bytes() == before
    assert not knowledge.exists()


def test_an_outdated_pack_is_rebuilt_automatically(tmp_path, monkeypatch):
    legacy = tmp_path / "pack.duckdb"
    _make_pack(legacy, ("line", "effect", "essential", "nonessential"))
    monkeypatch.setattr(pack, "PACK", legacy)
    monkeypatch.setattr(pack, "DEPMAP", tmp_path / "depmap")

    calls = []

    def fake_build(*, fetcher=None, unlink_large=False):
        calls.append((fetcher, unlink_large))
        _make_pack(legacy, pack.REQUIRED_TABLES)
        return {"line": 96}

    monkeypatch.setattr(pack, "build", fake_build)

    report = pack.prepare()
    assert report["built"] is True
    assert report["upgraded"] is True
    assert report["line"] == 96
    assert calls == [(pack.fetch, True)]


def test_a_failed_upgrade_leaves_the_previous_pack_intact(
    tmp_path, monkeypatch
):
    legacy = tmp_path / "pack.duckdb"
    _make_pack(legacy, ("line", "effect", "essential", "nonessential"))
    before = legacy.read_bytes()
    monkeypatch.setattr(pack, "DATA", tmp_path)
    monkeypatch.setattr(pack, "DEPMAP", tmp_path / "depmap")
    monkeypatch.setattr(pack, "PACK", legacy)

    def offline(source):
        raise OSError("network unreachable")

    monkeypatch.setattr(pack, "fetch", offline)

    with pytest.raises(OSError, match="network unreachable"):
        pack.prepare()

    assert legacy.read_bytes() == before
    assert not (tmp_path / "pack.duckdb.part").exists()


def test_an_optional_pack_that_cannot_be_fetched_lets_the_pod_start(
    monkeypatch, capsys
):
    def offline():
        raise OSError("network is unreachable")

    monkeypatch.setattr(pack, "prepare", offline)
    monkeypatch.setattr(sys, "argv", ["crispr-research", "pack", "--optional"])

    assert cli.main() == 0
    assert json.loads(capsys.readouterr().err)["pack"] == "unavailable"

    monkeypatch.setattr(sys, "argv", ["crispr-research", "pack"])

    assert cli.main() == 1


def test_failed_pack_build_cleans_up_temporary_files(tmp_path, monkeypatch):
    depmap = tmp_path / "depmap"
    depmap.mkdir()
    (depmap / "Model.csv").write_text("ModelID,OncotreePrimaryDisease\n")
    monkeypatch.setattr(pack, "DATA", tmp_path)
    monkeypatch.setattr(pack, "DEPMAP", depmap)
    monkeypatch.setattr(pack, "PACK", tmp_path / "pack.duckdb")

    with pytest.raises(duckdb.Error):
        pack.build()

    assert not (tmp_path / "pack.duckdb.part").exists()
    assert not (tmp_path / "spill").exists()
    assert not (depmap / "effect-long.csv").exists()
    assert all(
        s.name != "AchillesCommonEssentialControls.csv" for s in pack.SOURCES
    )


def test_pack_build_ingests_mutations_signatures_and_expression(
    tmp_path, monkeypatch
):
    depmap = tmp_path / "depmap"
    depmap.mkdir()
    (depmap / "Model.csv").write_text(
        "ModelID,StrippedCellLineName,PatientID,SampleCollectionSite,"
        "GrowthPattern,PrimaryOrMetastasis,OncotreePrimaryDisease\n"
        "ACH-1,HCT116,P1,large_intestine,Adherent,Primary,"
        "Colorectal Adenocarcinoma\n"
        "ACH-2,DIFI,P2,ascites,Mixed,Metastatic,"
        "Colorectal Adenocarcinoma\n"
        "ACH-3,OTHER,P3,lung,Adherent,Primary,Lung Adenocarcinoma\n"
    )
    (depmap / "CRISPRGeneEffect.csv").write_text(
        ",KRAS (3845),RPL3 (6122)\n"
        "ACH-1,-1.1,-1.5\n"
        "ACH-2,-0.1,-1.4\n"
        "ACH-3,-0.2,-1.3\n"
    )
    (depmap / "CRISPRInferredCommonEssentials.csv").write_text(
        "Essentials\nRPL3 (6122)\n"
    )
    (depmap / "AchillesNonessentialControls.csv").write_text(
        "Gene\nABCG8 (64241)\n"
    )
    (depmap / "OmicsSignatures.csv").write_text(
        ",MSIScore,Ploidy,LoHFraction,WGD,CIN,Aneuploidy\n"
        "ACH-1,32.5,2.0,0.05,0.0,0.1,1.0\n"
        "ACH-2,2.1,3.1,0.20,1.0,0.4,10.0\n"
        "ACH-3,1.0,2.0,0.10,0.0,0.1,2.0\n"
    )
    (depmap / "OmicsSomaticMutationsMatrixHotspot.csv").write_text(
        ",KRAS (3845),BRAF (673)\n"
        "ACH-1,1.0,0.0\n"
        "ACH-2,0.0,0.0\n"
        "ACH-3,1.0,0.0\n"
    )
    (depmap / "OmicsSomaticMutationsMatrixDamaging.csv").write_text(
        ",APC (324),TP53 (7157)\nACH-1,0.0,0.0\nACH-2,1.0,1.0\nACH-3,0.0,1.0\n"
    )
    (depmap / "OmicsExpressionProteinCodingGenesTPMLogp1.csv").write_text(
        ",ACTB (60),GAPDH (2597),MYC (4609),ZERO (1)\n"
        "ACH-1,11.0,10.0,8.5,0.0\n"
        "ACH-2,10.0,12.0,6.0,0.0\n"
        "ACH-3,9.0,9.0,9.0,0.0\n"
    )

    monkeypatch.setattr(pack, "DATA", tmp_path)
    monkeypatch.setattr(pack, "DEPMAP", depmap)
    monkeypatch.setattr(pack, "PACK", tmp_path / "pack.duckdb")

    counts = pack.build()
    assert counts["line"] == 2
    assert counts["signature"] == 2
    assert counts["sequenced"] == 2
    assert counts["mutation"] == 3
    assert counts["expressed_lines"] == 2
    assert counts["baseline"] > 0

    conn = duckdb.connect(str(tmp_path / "pack.duckdb"), read_only=True)
    try:
        top_hct = [
            row[0]
            for row in conn.execute(
                "select gene from expression where model = 'ACH-1' "
                "order by rank"
            ).fetchall()
        ]
        assert top_hct == ["ACTB", "GAPDH", "MYC"]
        contexts = {
            row[0]
            for row in conn.execute(
                "select distinct context from baseline"
            ).fetchall()
        }
        assert contexts == {
            "colorectal",
            "primary",
            "peritoneal",
            "mean_global",
        }
    finally:
        conn.close()


def test_pack_rebuild_flag_passes_rebuild_true(monkeypatch, capsys):
    seen = []

    def fake_prepare(*, rebuild=False):
        seen.append(rebuild)
        return {"pack": "ok", "built": True}

    monkeypatch.setattr(pack, "prepare", fake_prepare)
    monkeypatch.setattr(
        sys, "argv", ["crispr-research", "pack", "--optional", "--rebuild"]
    )
    assert cli.main() == 0
    assert seen == [True]
    assert json.loads(capsys.readouterr().out)["built"] is True
