from bisect import bisect_left
from dataclasses import dataclass
from functools import lru_cache
from statistics import median as stat_median
from threading import Lock, local

import duckdb
import numpy as np
from scipy.stats import mannwhitneyu

from ..config import DATA

PACK = DATA / "pack.duckdb"
FLOOR = 8
DISCOVERY = 20
ESSENTIAL = -0.5
MSI_THRESHOLD = 20.0
MAX_SET = 50

STRATA = (
    "all",
    "primary",
    "kras_mut",
    "kras_wt",
    "braf_mut",
    "pik3ca_mut",
    "apc_mut",
    "tp53_mut",
    "msi_high",
    "mss",
)
MUTATION_STRATA = frozenset(
    {"kras_mut", "kras_wt", "braf_mut", "pik3ca_mut", "apc_mut", "tp53_mut"}
)
SIGNATURE_STRATA = frozenset({"msi_high", "mss"})
FIELDS = (
    "median",
    "mean",
    "lines",
    "patients",
    "share_essential",
    "strongest",
    "weakest",
    "rank",
    "common",
    "enrichment",
    "enrichment_p",
    "set_size",
)
SET_ONLY_FIELDS = ("enrichment", "enrichment_p")
PROBE = ("gene", "stratum")


@dataclass(frozen=True, slots=True)
class Reading:
    fields: dict[str, float]
    ungraded: str | None = None


class _Pool:
    def __init__(self, path: str) -> None:
        self._root = duckdb.connect(path, read_only=True)
        self._threads = local()
        self._lock = Lock()

    def cursor(self) -> duckdb.DuckDBPyConnection:
        if not hasattr(self._threads, "db"):
            with self._lock:
                self._threads.db = self._root.cursor()
        return self._threads.db


def _stamp() -> tuple[str, int, int] | None:
    if not PACK.exists():
        return None
    stat = PACK.stat()
    return str(PACK), stat.st_mtime_ns, stat.st_size


def db() -> duckdb.DuckDBPyConnection | None:
    stamp = _stamp()
    if stamp is None:
        return None
    return _pool(*stamp).cursor()


@lru_cache(maxsize=2)
def _pool(path: str, modified: int, size: int) -> _Pool:
    return _Pool(path)


def ready() -> bool:
    return db() is not None


@lru_cache(maxsize=4)
def _tables(path: str, modified: int, size: int) -> frozenset[str]:
    found = _pool(path, modified, size).cursor()
    rows = found.execute(
        "select table_name from information_schema.tables "
        "where table_schema = 'main'"
    ).fetchall()
    return frozenset(str(row[0]).lower() for row in rows)


def has_tables(*names: str) -> bool:
    stamp = _stamp()
    if stamp is None:
        return False
    present = _tables(*stamp)
    return all(name in present for name in names)


@lru_cache(maxsize=4)
def _genes(path: str, modified: int, size: int) -> frozenset[str]:
    found = _pool(path, modified, size).cursor()
    return frozenset(
        row[0]
        for row in found.execute("select distinct gene from effect").fetchall()
    )


def genes() -> frozenset[str]:
    stamp = _stamp()
    if stamp is None:
        return frozenset()
    return _genes(*stamp)


def parse_genes(spec: str) -> tuple[str, ...]:
    return tuple(
        part.strip().upper() for part in spec.split(",") if part.strip()
    )


def _stratum_missing(
    stratum: str, present: frozenset[str]
) -> str | None:
    if stratum in MUTATION_STRATA and not (
        {"mutation", "sequenced"} <= present
    ):
        return (
            f"the {stratum} stratum requires rebuilding the dependency pack "
            "with somatic mutations"
        )
    if stratum in SIGNATURE_STRATA and "signature" not in present:
        return (
            f"the {stratum} stratum requires rebuilding the dependency pack "
            "with genomic signatures"
        )
    return None


@lru_cache(maxsize=16)
def _medians_map(
    path: str, modified: int, size: int, stratum: str
) -> dict[str, float]:
    found = _pool(path, modified, size).cursor()
    rows = found.execute(
        f"""
        select e.gene, median(e.score) as m
        from effect e join line l on l.model = e.model
        where true {where(stratum)}
        group by e.gene
        """
    ).fetchall()
    return {str(row[0]): float(row[1]) for row in rows if row[1] is not None}


@lru_cache(maxsize=16)
def _medians(
    path: str, modified: int, size: int, stratum: str
) -> tuple[float, ...]:
    return tuple(sorted(_medians_map(path, modified, size, stratum).values()))


def known(gene: str) -> bool:
    parsed = parse_genes(gene)
    if not parsed:
        return False
    available = genes()
    return all(name in available for name in parsed)


def where(stratum: str) -> str:
    clauses = {
        "all": "",
        "primary": "and l.panel = 'primary'",
        "kras_mut": (
            "and exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'KRAS' and m.hotspot > 0)"
        ),
        "kras_wt": (
            "and exists (select 1 from sequenced s where s.model = l.model) "
            "and not exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'KRAS' and m.hotspot > 0)"
        ),
        "braf_mut": (
            "and exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'BRAF' and m.hotspot > 0)"
        ),
        "pik3ca_mut": (
            "and exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'PIK3CA' "
            "and m.hotspot > 0)"
        ),
        "apc_mut": (
            "and exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'APC' "
            "and (m.hotspot > 0 or m.damaging > 0))"
        ),
        "tp53_mut": (
            "and exists (select 1 from mutation m "
            "where m.model = l.model and m.gene = 'TP53' "
            "and (m.hotspot > 0 or m.damaging > 0))"
        ),
        "msi_high": (
            "and exists (select 1 from signature g "
            f"where g.model = l.model and g.msi_score >= {MSI_THRESHOLD})"
        ),
        "mss": (
            "and exists (select 1 from signature g "
            f"where g.model = l.model and g.msi_score < {MSI_THRESHOLD})"
        ),
    }
    return clauses.get(stratum, "")


def strata_summary() -> dict[str, dict[str, int | bool | str]]:
    stamp = _stamp()
    if stamp is None:
        return {}
    present = _tables(*stamp)
    found = _pool(*stamp).cursor()
    summary: dict[str, dict[str, int | bool | str]] = {}
    for stratum in STRATA:
        if missing := _stratum_missing(stratum, present):
            summary[stratum] = {"available": False, "reason": missing}
            continue
        row = found.execute(
            f"""
            select count(distinct e.model), count(distinct l.patient)
            from effect e join line l on l.model = e.model
            where true {where(stratum)}
            """
        ).fetchone()
        lines = int(row[0] or 0) if row else 0
        patients = int(row[1] or 0) if row else 0
        summary[stratum] = {
            "available": lines >= FLOOR,
            "lines": lines,
            "patients": patients,
            "discovery": patients >= DISCOVERY,
        }
    return summary


def reading(gene: str, stratum: str) -> Reading:
    stamp = _stamp()

    if stamp is None:
        return Reading({}, "the dependency pack has not been built")

    if stratum not in STRATA:
        return Reading({}, f"there is no {stratum} stratum")

    if problem := _stratum_missing(stratum, _tables(*stamp)):
        return Reading({}, problem)

    parsed = parse_genes(gene)
    if not parsed:
        return Reading({}, "supply at least one gene symbol")

    if len(parsed) == 1:
        return _single_reading(stamp, parsed[0], stratum)

    return _set_reading(stamp, parsed, stratum)


def _single_reading(
    stamp: tuple[str, int, int], name: str, stratum: str
) -> Reading:
    found = _pool(*stamp).cursor()
    row = found.execute(
        f"""
        select count(*),
               count(distinct l.patient),
               median(e.score),
               avg(e.score),
               min(e.score),
               max(e.score),
               sum(case when e.score <= {ESSENTIAL} then 1 else 0 end)
        from effect e join line l on l.model = e.model
        where e.gene = ? {where(stratum)}
        """,
        [name],
    ).fetchone()

    assert row is not None
    lines = row[0] or 0

    if lines == 0:
        return Reading({}, f"{name} has no score in this release")

    if lines < FLOOR:
        return Reading(
            {},
            f"{name} is scored in only {lines} lines of the {stratum} "
            f"stratum, below the floor of {FLOOR}",
        )

    med_value = float(row[2])
    medians = _medians(*stamp, stratum)
    rank = bisect_left(medians, med_value) / len(medians) if medians else 0.0
    essential = found.execute(
        "select count(*) from essential where gene = ?", [name]
    ).fetchone()
    assert essential is not None
    common = essential[0]

    return Reading(
        {
            "median": med_value,
            "mean": float(row[3]),
            "lines": float(lines),
            "patients": float(row[1] or 0),
            "share_essential": float(row[6] or 0) / lines,
            "strongest": float(row[4]),
            "weakest": float(row[5]),
            "rank": float(rank),
            "common": float(1 if common else 0),
            "set_size": 1.0,
        }
    )


def _set_reading(
    stamp: tuple[str, int, int], names: tuple[str, ...], stratum: str
) -> Reading:
    medians_by_gene = _medians_map(*stamp, stratum)
    missing = [name for name in names if name not in medians_by_gene]
    if missing:
        listed = ", ".join(missing[:5])
        return Reading(
            {},
            f"{listed} has no score in the {stratum} stratum",
        )

    found = _pool(*stamp).cursor()
    placeholders = ", ".join("?" for _ in names)
    row = found.execute(
        f"""
        with per_line as (
            select e.model,
                   l.patient,
                   avg(e.score) as score
            from effect e join line l on l.model = e.model
            where e.gene in ({placeholders}) {where(stratum)}
            group by e.model, l.patient
            having count(distinct e.gene) = ?
        )
        select count(*),
               count(distinct patient),
               median(score),
               avg(score),
               min(score),
               max(score),
               sum(case when score <= {ESSENTIAL} then 1 else 0 end)
        from per_line
        """,
        [*names, len(names)],
    ).fetchone()

    assert row is not None
    lines = row[0] or 0
    if lines < FLOOR:
        return Reading(
            {},
            f"the gene set is scored in only {lines} lines of the {stratum} "
            f"stratum, below the floor of {FLOOR}",
        )

    chosen = set(names)
    set_vals = [medians_by_gene[name] for name in names]
    bg_vals = [
        value for gene, value in medians_by_gene.items() if gene not in chosen
    ]
    if not bg_vals:
        return Reading({}, "no background genes are available for enrichment")

    test = mannwhitneyu(set_vals, bg_vals, alternative="less")
    stat_u = float(np.asarray(test[0], dtype=float).item())
    enrichment = 1.0 - stat_u / (len(set_vals) * len(bg_vals))
    enrichment_p = float(np.asarray(test[1], dtype=float).item())

    sorted_medians = _medians(*stamp, stratum)
    rank = float(
        stat_median(
            bisect_left(sorted_medians, value) / len(sorted_medians)
            for value in set_vals
        )
    )
    essential = found.execute(
        f"select count(*) from essential where gene in ({placeholders})",
        list(names),
    ).fetchone()
    assert essential is not None
    common = essential[0]

    return Reading(
        {
            "median": float(row[2]),
            "mean": float(row[3]),
            "lines": float(lines),
            "patients": float(row[1] or 0),
            "share_essential": float(row[6] or 0) / lines,
            "strongest": float(row[4]),
            "weakest": float(row[5]),
            "rank": rank,
            "common": float(1 if common else 0),
            "enrichment": enrichment,
            "enrichment_p": enrichment_p,
            "set_size": float(len(names)),
        }
    )


def probe(values: dict[str, object]) -> Reading:
    return reading(str(values["gene"]), str(values["stratum"]))
