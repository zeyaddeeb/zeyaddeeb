import csv
import hashlib
import http.client
import shutil
import urllib.request
from collections import defaultdict
from collections.abc import Callable, Sequence
from dataclasses import dataclass
from pathlib import Path
from statistics import median
from typing import Protocol

import duckdb

from ..config import DATA

RELEASE = "DepMap Public 24Q4"
LICENCE = "CC BY 4.0"
CITATION = (
    "DepMap, Broad Institute. DepMap 24Q4 Public. figshare+ 2024, "
    "doi:10.25452/figshare.plus.27993248.v1"
)
DOWNLOAD = "https://ndownloader.figshare.com/files/"
CHUNK = 1 << 20
TIMEOUT = 60
MEMORY = "512MB"
TOP_EXPRESSED = 1000
REQUIRED_TABLES = (
    "line",
    "effect",
    "essential",
    "nonessential",
    "signature",
    "sequenced",
    "mutation",
    "expression",
    "baseline",
)


@dataclass(frozen=True, slots=True)
class Source:
    name: str
    file_id: int
    md5: str


SOURCES = (
    Source("Model.csv", 51065297, "675210d17675f3517b0ce39a3c274f16"),
    Source(
        "CRISPRGeneEffect.csv",
        51064667,
        "6edf7ade09b9b34199210b559d4745d3",
    ),
    Source(
        "CRISPRInferredCommonEssentials.csv",
        51064916,
        "545edef0d377f252db6e5e675201bd77",
    ),
    Source(
        "AchillesNonessentialControls.csv",
        51063566,
        "ca6a757db1cae49b913423ce73b818cf",
    ),
    Source(
        "OmicsSignatures.csv",
        51065726,
        "14bdb13656a584dab52e2959a1e11c5a",
    ),
    Source(
        "OmicsSomaticMutationsMatrixHotspot.csv",
        51065750,
        "a5aeb1deef897ead3c955c372148d840",
    ),
    Source(
        "OmicsSomaticMutationsMatrixDamaging.csv",
        51065747,
        "cb20fdbe1cf3b9b0d8ed4f53e1f399b6",
    ),
    Source(
        "OmicsExpressionProteinCodingGenesTPMLogp1.csv",
        51065489,
        "71794802b750ce77c422dad0720a40af",
    ),
)

SOURCE_BY_NAME = {source.name: source for source in SOURCES}
DEPMAP = DATA / "depmap"
KNOWLEDGE = DATA / "kg_sentences.json"
KNOWLEDGE_MD5 = "6d587c23056d1f0e5d2370044425cdb5"
KNOWLEDGE_URL = (
    "https://huggingface.co/google/cellgemma-e4b/resolve/"
    "6212145e0131d3744171739ea5232afc6aaa7c76/kg_sentences.json"
)


def digest(path: Path) -> str:
    found = hashlib.md5()

    with path.open("rb") as handle:
        while block := handle.read(CHUNK):
            found.update(block)

    return found.hexdigest()


def _download(url: str, target: Path, md5: str) -> Path:
    target.parent.mkdir(parents=True, exist_ok=True)

    if target.exists() and digest(target) == md5:
        return target

    partial = target.with_name(f"{target.name}.part")

    with (
        urllib.request.urlopen(url, timeout=TIMEOUT) as answer,
        partial.open("wb") as written,
    ):
        shutil.copyfileobj(answer, written, CHUNK)

    if digest(partial) != md5:
        partial.unlink(missing_ok=True)

        raise RuntimeError(
            f"{target.name} does not match its recorded md5; refusing it"
        )

    partial.replace(target)

    return target


def fetch(source: Source) -> Path:
    return _download(
        f"{DOWNLOAD}{source.file_id}", DEPMAP / source.name, source.md5
    )


def fetch_knowledge() -> Path:
    try:
        return _download(KNOWLEDGE_URL, KNOWLEDGE, KNOWLEDGE_MD5)
    except (OSError, http.client.HTTPException) as error:
        raise RuntimeError(
            f"{KNOWLEDGE.name} could not be fetched: {error}"
        ) from error


def _current(path: Path) -> bool:
    if not path.is_file():
        return False
    try:
        conn = duckdb.connect(str(path), read_only=True)
    except duckdb.Error:
        return False
    try:
        present = {
            str(row[0]).lower()
            for row in conn.execute(
                "select table_name from information_schema.tables "
                "where table_schema = 'main'"
            ).fetchall()
        }
    except duckdb.Error:
        return False
    finally:
        conn.close()
    return set(REQUIRED_TABLES) <= present


def prepare(*, rebuild: bool = False) -> dict[str, object]:
    report = _prepare_pack(rebuild=rebuild)

    return report | {"knowledge": str(fetch_knowledge())}


def _prepare_pack(*, rebuild: bool) -> dict[str, object]:
    if not rebuild and _current(PACK):
        return {"pack": str(PACK), "built": False}

    upgraded = PACK.exists()
    report: dict[str, object] = {
        "pack": str(PACK),
        "built": True,
        "upgraded": upgraded,
    }
    try:
        report.update(build(fetcher=fetch, unlink_large=True))
    finally:
        shutil.rmtree(DEPMAP, ignore_errors=True)

    return report


PACK = DATA / "pack.duckdb"
CRC = "Colorectal Adenocarcinoma"
PERITONEAL = ("ascites", "abdomen")
PRIMARY = ("large_intestine", "Colon")
LARGE_FILES = frozenset(
    {
        "CRISPRGeneEffect.csv",
        "OmicsSomaticMutationsMatrixDamaging.csv",
        "OmicsExpressionProteinCodingGenesTPMLogp1.csv",
    }
)


def _sql_path(path: Path) -> str:
    return str(path).replace("'", "''")


def _obtain(name: str, fetcher: Callable[[Source], Path] | None) -> Path:
    if fetcher is not None:
        return fetcher(SOURCE_BY_NAME[name])
    return DEPMAP / name


def _drop_if_large(name: str, path: Path, *, unlink_large: bool) -> None:
    if unlink_large and name in LARGE_FILES:
        path.unlink(missing_ok=True)


def build(
    *,
    fetcher: Callable[[Source], Path] | None = None,
    unlink_large: bool = False,
) -> dict[str, int]:
    partial = PACK.with_name(f"{PACK.name}.part")
    partial.unlink(missing_ok=True)
    spill = DATA / "spill"
    staged = (
        DEPMAP / "effect-long.csv",
        DEPMAP / "mutation-long.csv",
        DEPMAP / "sequenced-long.csv",
        DEPMAP / "signature-long.csv",
        DEPMAP / "expression-long.csv",
        DEPMAP / "baseline-long.csv",
    )
    db = duckdb.connect(str(partial))
    completed = False
    try:
        db.execute(f"set memory_limit = '{MEMORY}'")
        db.execute(f"set temp_directory = '{_sql_path(spill)}'")
        _populate(db, staged, fetcher=fetcher, unlink_large=unlink_large)
        counts = _counts(db)
        db.close()
        partial.replace(PACK)
        completed = True
    finally:
        if not completed:
            db.close()
            partial.unlink(missing_ok=True)
        for path in staged:
            path.unlink(missing_ok=True)
        shutil.rmtree(spill, ignore_errors=True)

    return counts


def _populate(
    db: duckdb.DuckDBPyConnection,
    staged: tuple[Path, Path, Path, Path, Path, Path],
    *,
    fetcher: Callable[[Source], Path] | None,
    unlink_large: bool,
) -> None:
    lengthwise, mut_long, seq_long, sig_long, expr_long, base_long = staged
    _load_lines(db, _obtain("Model.csv", fetcher))
    panel_by_model = {
        row[0]: row[1]
        for row in db.execute("select model, panel from line").fetchall()
    }
    models = set(panel_by_model)

    effect_path = _obtain("CRISPRGeneEffect.csv", fetcher)
    try:
        lengthen(effect_path, models, lengthwise)
    finally:
        _drop_if_large(
            "CRISPRGeneEffect.csv", effect_path, unlink_large=unlink_large
        )
    _load_effect(db, lengthwise)
    lengthwise.unlink(missing_ok=True)

    _load_controls(
        db,
        _obtain("CRISPRInferredCommonEssentials.csv", fetcher),
        _obtain("AchillesNonessentialControls.csv", fetcher),
    )

    extract_signatures(
        _obtain("OmicsSignatures.csv", fetcher), models, sig_long
    )
    _load_signatures(db, sig_long)
    sig_long.unlink(missing_ok=True)

    hotspot_path = _obtain("OmicsSomaticMutationsMatrixHotspot.csv", fetcher)
    damaging_path = _obtain("OmicsSomaticMutationsMatrixDamaging.csv", fetcher)
    try:
        extract_mutations(
            hotspot_path, damaging_path, models, mut_long, seq_long
        )
    finally:
        _drop_if_large(
            "OmicsSomaticMutationsMatrixDamaging.csv",
            damaging_path,
            unlink_large=unlink_large,
        )
    _load_mutations(db, mut_long, seq_long)
    mut_long.unlink(missing_ok=True)
    seq_long.unlink(missing_ok=True)

    expr_path = _obtain(
        "OmicsExpressionProteinCodingGenesTPMLogp1.csv", fetcher
    )
    try:
        extract_expression(expr_path, panel_by_model, expr_long, base_long)
    finally:
        _drop_if_large(
            "OmicsExpressionProteinCodingGenesTPMLogp1.csv",
            expr_path,
            unlink_large=unlink_large,
        )
    _load_expression(db, expr_long, base_long)
    expr_long.unlink(missing_ok=True)
    base_long.unlink(missing_ok=True)


def _load_lines(db: duckdb.DuckDBPyConnection, model_path: Path) -> None:
    model = _sql_path(model_path)
    db.execute(
        f"""
        create table line as
        select ModelID as model,
               StrippedCellLineName as name,
               PatientID as patient,
               SampleCollectionSite as site,
               GrowthPattern as growth,
               PrimaryOrMetastasis as stage,
               case
                 when SampleCollectionSite in {PERITONEAL}
                      then 'peritoneal'
                 when SampleCollectionSite in {PRIMARY}
                      and PrimaryOrMetastasis = 'Primary' then 'primary'
                 else 'other'
               end as panel
        from read_csv('{model}', all_varchar=true)
        where OncotreePrimaryDisease = '{CRC}'
        """
    )


def _load_effect(db: duckdb.DuckDBPyConnection, lengthwise: Path) -> None:
    db.execute(
        f"""
        create table effect as
        select model, gene, score
        from read_csv(
            '{_sql_path(lengthwise)}',
            header = true,
            columns = {{
                'model': 'VARCHAR',
                'gene': 'VARCHAR',
                'score': 'DOUBLE'
            }}
        )
        order by gene, model
        """
    )


def _load_controls(
    db: duckdb.DuckDBPyConnection, essentials: Path, controls: Path
) -> None:
    db.execute(
        f"""
        create table essential as
        select distinct trim(split_part(Essentials, '(', 1)) as gene
        from read_csv('{_sql_path(essentials)}', all_varchar=true)
        """
    )
    db.execute(
        f"""
        create table nonessential as
        select distinct trim(split_part(Gene, '(', 1)) as gene
        from read_csv('{_sql_path(controls)}', all_varchar=true)
        """
    )


def _load_signatures(db: duckdb.DuckDBPyConnection, sig_long: Path) -> None:
    db.execute(
        f"""
        create table signature as
        select model, msi_score, ploidy, wgd, cin
        from read_csv(
            '{_sql_path(sig_long)}',
            header = true,
            columns = {{
                'model': 'VARCHAR',
                'msi_score': 'DOUBLE',
                'ploidy': 'DOUBLE',
                'wgd': 'DOUBLE',
                'cin': 'DOUBLE'
            }}
        )
        """
    )


def _load_mutations(
    db: duckdb.DuckDBPyConnection, mut_long: Path, seq_long: Path
) -> None:
    db.execute(
        f"""
        create table sequenced as
        select model
        from read_csv(
            '{_sql_path(seq_long)}',
            header = true,
            columns = {{'model': 'VARCHAR'}}
        )
        """
    )
    db.execute(
        f"""
        create table mutation as
        select model, gene, hotspot, damaging
        from read_csv(
            '{_sql_path(mut_long)}',
            header = true,
            columns = {{
                'model': 'VARCHAR',
                'gene': 'VARCHAR',
                'hotspot': 'INTEGER',
                'damaging': 'INTEGER'
            }}
        )
        """
    )


def _load_expression(
    db: duckdb.DuckDBPyConnection, expr_long: Path, base_long: Path
) -> None:
    db.execute(
        f"""
        create table expression as
        select model, rank, gene, tpm
        from read_csv(
            '{_sql_path(expr_long)}',
            header = true,
            columns = {{
                'model': 'VARCHAR',
                'rank': 'INTEGER',
                'gene': 'VARCHAR',
                'tpm': 'DOUBLE'
            }}
        )
        """
    )
    db.execute(
        f"""
        create table baseline as
        select context, rank, gene, tpm
        from read_csv(
            '{_sql_path(base_long)}',
            header = true,
            columns = {{
                'context': 'VARCHAR',
                'rank': 'INTEGER',
                'gene': 'VARCHAR',
                'tpm': 'DOUBLE'
            }}
        )
        """
    )


def _counts(db: duckdb.DuckDBPyConnection) -> dict[str, int]:
    counts = {}
    for name in (
        "line",
        "effect",
        "essential",
        "nonessential",
        "signature",
        "sequenced",
        "mutation",
        "expression",
        "baseline",
    ):
        row = db.execute(f"select count(*) from {name}").fetchone()
        counts[name] = _count(row)
    for name, column, table in (
        ("genes", "gene", "effect"),
        ("scored_lines", "model", "effect"),
        ("expressed_lines", "model", "expression"),
    ):
        row = db.execute(
            f"select count(distinct {column}) from {table}"
        ).fetchone()
        counts[name] = _count(row)
    return counts


def _gene_header(raw: str) -> str:
    return raw.split("(", 1)[0].strip().upper()


def _parse_float(raw: str) -> float | None:
    text = raw.strip()
    if not text:
        return None
    try:
        return float(text)
    except ValueError:
        return None


def lengthen(wide: Path, models: set[str], target: Path) -> None:
    with (
        wide.open(newline="") as source,
        target.open("w", newline="") as written,
    ):
        rows = csv.reader(source)
        genes = [_gene_header(name) for name in next(rows)[1:]]
        out = csv.writer(written)
        out.writerow(("model", "gene", "score"))

        for row in rows:
            if not row or row[0] not in models:
                continue

            out.writerows(
                (row[0], gene, score)
                for gene, score in zip(genes, row[1:], strict=True)
                if score
            )


def extract_signatures(wide: Path, models: set[str], target: Path) -> None:
    with (
        wide.open(newline="") as source,
        target.open("w", newline="") as written,
    ):
        reader = csv.DictReader(source)
        id_col = (reader.fieldnames or [""])[0]
        out = csv.writer(written)
        out.writerow(("model", "msi_score", "ploidy", "wgd", "cin"))

        for row in reader:
            model = (row.get(id_col) or "").strip()
            if model not in models:
                continue
            out.writerow(
                (
                    model,
                    (row.get("MSIScore") or "").strip(),
                    (row.get("Ploidy") or "").strip(),
                    (row.get("WGD") or "").strip(),
                    (row.get("CIN") or "").strip(),
                )
            )


def _scan_mutation_matrix(
    wide: Path, models: set[str]
) -> tuple[set[str], dict[tuple[str, str], int]]:
    seen: set[str] = set()
    hits: dict[tuple[str, str], int] = {}
    with wide.open(newline="") as source:
        rows = csv.reader(source)
        genes = [_gene_header(name) for name in next(rows)[1:]]
        for row in rows:
            if not row or row[0] not in models:
                continue
            model = row[0]
            seen.add(model)
            for gene, raw in zip(genes, row[1:], strict=True):
                value = _parse_float(raw)
                if value and value > 0.0:
                    hits[(model, gene)] = round(value)
    return seen, hits


def extract_mutations(
    hotspot_path: Path,
    damaging_path: Path,
    models: set[str],
    mut_target: Path,
    seq_target: Path,
) -> None:
    hot_models, hotspots = _scan_mutation_matrix(hotspot_path, models)
    dmg_models, damaging = _scan_mutation_matrix(damaging_path, models)
    sequenced = sorted(hot_models | dmg_models)
    keys = sorted(set(hotspots) | set(damaging))

    with seq_target.open("w", newline="") as written:
        out = csv.writer(written)
        out.writerow(("model",))
        for model in sequenced:
            out.writerow((model,))

    with mut_target.open("w", newline="") as written:
        out = csv.writer(written)
        out.writerow(("model", "gene", "hotspot", "damaging"))
        for model, gene in keys:
            out.writerow(
                (
                    model,
                    gene,
                    hotspots.get((model, gene), 0),
                    damaging.get((model, gene), 0),
                )
            )


class _Writer(Protocol):
    def writerow(self, row: Sequence[object], /) -> object: ...


def _write_ranked(
    out: _Writer,
    key: str,
    scores: list[tuple[str, float]],
    limit: int = TOP_EXPRESSED,
) -> None:
    scores.sort(key=lambda item: (-item[1], item[0]))
    for rank, (gene, value) in enumerate(scores[:limit], start=1):
        out.writerow((key, rank, gene, f"{value:.6g}"))


def extract_expression(
    wide: Path,
    panel_by_model: dict[str, str],
    expr_target: Path,
    base_target: Path,
    limit: int = TOP_EXPRESSED,
) -> None:
    by_context: dict[str, dict[str, list[float]]] = {
        "colorectal": defaultdict(list),
        "primary": defaultdict(list),
        "peritoneal": defaultdict(list),
    }

    with (
        wide.open(newline="") as source,
        expr_target.open("w", newline="") as expr_written,
    ):
        rows = csv.reader(source)
        genes = [_gene_header(name) for name in next(rows)[1:]]
        expr_out = csv.writer(expr_written)
        expr_out.writerow(("model", "rank", "gene", "tpm"))

        for row in rows:
            if not row or row[0] not in panel_by_model:
                continue
            model = row[0]
            panel = panel_by_model[model]
            positive: list[tuple[str, float]] = []
            for gene, raw in zip(genes, row[1:], strict=True):
                value = _parse_float(raw)
                if value is None or value <= 0.0:
                    continue
                positive.append((gene, value))
                by_context["colorectal"][gene].append(value)
                if panel in by_context:
                    by_context[panel][gene].append(value)
            _write_ranked(expr_out, model, positive, limit)

    with base_target.open("w", newline="") as base_written:
        base_out = csv.writer(base_written)
        base_out.writerow(("context", "rank", "gene", "tpm"))
        for context, values in by_context.items():
            medians = [
                (gene, float(median(nums)))
                for gene, nums in values.items()
                if nums
            ]
            _write_ranked(base_out, context, medians, limit)
        means = [
            (gene, sum(nums) / len(nums))
            for gene, nums in by_context["colorectal"].items()
            if nums
        ]
        _write_ranked(base_out, "mean_global", means, limit)


def _count(row: tuple | None) -> int:
    if row is None or row[0] is None:
        return 0

    return int(row[0])
