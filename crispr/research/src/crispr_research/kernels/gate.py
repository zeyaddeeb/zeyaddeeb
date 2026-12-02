import time
import tomllib
from collections import defaultdict
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from statistics import median
from threading import Lock

from ..config import DEPTHS, SHIFTS, method
from . import kill, later, matter, reach, shift

LATER_OK_TTL = 300.0
LATER_FAIL_TTL = 30.0
SHIFT_FAIL_TTL = 60.0

SHIFT_MIN_RECALL = 0.60
SHIFT_MIN_SIGN_ACCURACY = 0.80
SHIFT_MAX_CONTROL_NOISE = 0.20
SHIFT_MIN_DISCRIMINATION = 0.50

_LATER_LOCK = Lock()
_LATER_CACHE: dict[str, tuple[float, dict]] = {}
_SHIFT_LOCK = Lock()
_SHIFT_RUN = Lock()
_SHIFT_CACHE: dict[
    tuple[object, object, object, str, str], tuple[float | None, dict]
] = {}


def clear_caches() -> None:
    with _LATER_LOCK:
        _LATER_CACHE.clear()
    with _SHIFT_LOCK:
        _SHIFT_CACHE.clear()
    _depths.cache_clear()
    _shifts.cache_clear()
    _kill_gate.cache_clear()
    _matter_gate.cache_clear()
    shift_checks.cache_clear()


def _copy_report(report: dict) -> dict:
    return {
        key: (list(value) if isinstance(value, list) else value)
        for key, value in report.items()
    }


def tables(section: dict) -> dict[str, dict]:
    return {
        name: body for name, body in section.items() if isinstance(body, dict)
    }


@dataclass(frozen=True, slots=True)
class Row:
    name: str
    observed: float
    low: float
    high: float

    @property
    def inside(self) -> bool:
        return self.low <= self.observed <= self.high


@dataclass(frozen=True, slots=True)
class Check:
    name: str
    held: bool
    detail: str


def sink() -> float:
    return float(method()["reach"]["sink"]["total"])


def agents() -> dict[str, reach.Agent]:
    found = {}

    for name, body in tables(method()["reach"]["agents"]).items():
        found[name] = reach.Agent(
            name=name,
            diffusivity=float(body["diffusivity"]),
            ic50=float(body["ic50"]),
        )

    return found


def replication() -> list[Row]:
    gate = method()["reach"]["gate"]
    bands = gate["replication"]
    nodule = reach.Nodule(radius=float(gate["radius"]))
    known = agents()
    rows = []

    for name, body in tables(bands).items():
        cavity = reach.Cavity(
            concentration=float(body["concentration"]),
            dwell=float(gate["dwell"]),
            clearance=sink(),
        )
        low, high = (float(x) for x in body["band"])
        rows.append(
            Row(
                name=name,
                observed=reach.reading(known[name], cavity, nodule)[
                    "depth_mm"
                ],
                low=low,
                high=high,
            )
        )

    return rows


def limits() -> list[Check]:
    gate = method()["reach"]["gate"]
    radius = float(gate["radius"])
    drug = agents()["cisplatin"]
    nodule = reach.Nodule(radius=radius)
    cavity = reach.Cavity(
        concentration=0.8, dwell=float(gate["dwell"]), clearance=sink()
    )
    length = reach.decay(drug, cavity)
    base = reach.penetration(drug, cavity, nodule)

    brief = reach.Cavity(concentration=0.8, dwell=1.0, clearance=sink())
    long = reach.Cavity(concentration=0.8, dwell=86_400.0, clearance=sink())
    near = reach.penetration(drug, long, nodule)

    small = reach.Nodule(radius=length / 50.0)
    quiet = reach.Cavity(concentration=0.8, dwell=1e7, clearance=1e-9)
    hurried = reach.Cavity(concentration=0.8, dwell=60.0, clearance=1e-9)

    quicker = reach.Agent(
        name="quicker",
        diffusivity=drug.diffusivity * 4.0,
        ic50=drug.ic50,
    )
    swept = reach.Cavity(
        concentration=0.8,
        dwell=float(gate["dwell"]),
        clearance=sink() * 4.0,
    )

    small_touched = reach.reading(drug, cavity, small)["touched"]
    nodule_core = reach.reading(drug, cavity, nodule)["core_mm"]
    quicker_ratio = reach.penetration(quicker, cavity, nodule) / base
    swept_ratio = reach.penetration(drug, swept, nodule) / base
    quiet_touched = reach.reading(drug, quiet, nodule)["touched"]
    hurried_touched = reach.reading(drug, hurried, nodule)["touched"]

    return [
        Check(
            "the transient tends to the steady state",
            abs(near - base) / base < 0.01,
            f"{near * reach.MM:.4f} mm against {base * reach.MM:.4f} mm",
        ),
        Check(
            "a short dwell is not reported as steady",
            not reach.settled(brief) and reach.settled(cavity),
            f"damkohler {reach.damkohler(brief):.3g} then "
            f"{reach.damkohler(cavity):.3g}",
        ),
        Check(
            "a nodule smaller than lambda is treated throughout",
            small_touched > 0.99,
            f"touched {small_touched:.4f}",
        ),
        Check(
            "a nodule larger than lambda keeps an untreated core",
            nodule_core > 0.0,
            f"core {nodule_core:.3f} mm",
        ),
        Check(
            "depth scales as the square root of diffusivity",
            _close(quicker_ratio, 2.0, 0.02),
            f"ratio {quicker_ratio:.4f}",
        ),
        Check(
            "depth scales as the inverse square root of the sink",
            _close(swept_ratio, 0.5, 0.02),
            f"ratio {swept_ratio:.4f}",
        ),
        Check(
            "no sink, given time, leaves the nodule fully exposed",
            quiet_touched > 0.99,
            f"touched {quiet_touched:.4f}",
        ),
        Check(
            "with no sink a short dwell is limited by the front, not the core",
            hurried_touched < 0.2,
            f"touched {hurried_touched:.4f}",
        ),
    ]


def _close(found: float, want: float, slack: float) -> bool:
    return abs(found - want) <= slack * want


def _file_stamp(path: Path) -> tuple[str, int, int] | None:
    if not path.is_file():
        return None
    stat = path.stat()
    return str(path.resolve()), stat.st_mtime_ns, stat.st_size


@lru_cache(maxsize=4)
def _depths(path: str, modified: int, size: int) -> tuple[dict, ...]:
    del modified, size
    return tuple(tomllib.loads(Path(path).read_text()).get("row", []))


def depths() -> list[dict]:
    stamp = _file_stamp(DEPTHS)
    if stamp is None:
        return []
    return list(_depths(*stamp))


def comparable() -> list[dict]:
    return [row for row in depths() if row.get("comparable")]


def measured() -> bool:
    return bool(comparable())


def scores(kernel: str) -> bool:
    if kernel == "reach":
        return measured()

    if kernel == "kill":
        return bool(kill_gate().get("passed"))

    if kernel == "later":
        return bool(later_gate().get("passed"))

    if kernel == "matter":
        return bool(matter_gate().get("passed"))

    if kernel == "shift":
        return bool(shift_gate().get("passed"))

    return False


def run() -> dict:
    rows = replication()
    checks = limits()
    all_depths = depths()
    comp = [row for row in all_depths if row.get("comparable")]

    return {
        "replication": [
            {
                "agent": r.name,
                "depth_mm": round(r.observed, 4),
                "band": [r.low, r.high],
                "inside": r.inside,
            }
            for r in rows
        ],
        "limits": [
            {"check": c.name, "held": c.held, "detail": c.detail}
            for c in checks
        ],
        "replicated": all(r.inside for r in rows),
        "limits_held": all(c.held for c in checks),
        "measured": bool(comp),
        "depths": len(all_depths),
        "comparable": len(comp),
        "scores": False,
    }


KILL_AUROC = 0.95
KILL_ESSENTIAL = -0.5
KILL_NOISE = 0.05


def kill_gate() -> dict:
    if not kill.PACK.exists():
        return {"ran": False, "why": "the dependency pack has not been built"}

    stat = kill.PACK.stat()
    return dict(_kill_gate(str(kill.PACK), stat.st_mtime_ns, stat.st_size))


@lru_cache(maxsize=4)
def _kill_gate(path: str, modified: int, size: int) -> dict:
    del path, modified, size
    found = kill.db()

    if found is None:
        return {"ran": False, "why": "the dependency pack has not been built"}

    rows = found.execute(
        """
        with controls as (
            select gene from essential
            union
            select gene from nonessential
        ),
        med as (
            select e.gene, median(e.score) as m
            from effect e
            join controls c on c.gene = e.gene
            group by e.gene
        )
        select med.m,
               case when e.gene is not null then 1 else 0 end,
               case when x.gene is not null then 1 else 0 end
        from med
        left join essential e on e.gene = med.gene
        left join nonessential x on x.gene = med.gene
        """
    ).fetchall()
    essential = [r[0] for r in rows if r[1] == 1]
    control = [r[0] for r in rows if r[2] == 1]

    if not essential or not control:
        return {"ran": False, "why": "the control lists are missing"}

    auroc = _auroc(essential, control)
    middle = float(median(essential))
    noise = sum(1 for v in control if v <= KILL_ESSENTIAL) / len(control)
    held = (
        auroc >= KILL_AUROC
        and middle <= KILL_ESSENTIAL
        and noise <= KILL_NOISE
    )

    return {
        "ran": True,
        "essentials": len(essential),
        "controls": len(control),
        "auroc": round(auroc, 4),
        "median_essential": round(middle, 4),
        "control_noise": round(noise, 4),
        "passed": held,
    }


def _auroc(essential: list[float], control: list[float]) -> float:
    ranked = sorted(
        [(v, 1) for v in essential] + [(v, 0) for v in control],
        key=lambda pair: pair[0],
    )
    seen = 0
    better = 0.0
    idx = 0
    total = len(ranked)

    while idx < total:
        end = idx + 1
        value = ranked[idx][0]
        while end < total and ranked[end][0] == value:
            end += 1
        ess_here = sum(kind for _, kind in ranked[idx:end])
        ctrl_here = (end - idx) - ess_here
        better += ctrl_here * (seen + 0.5 * ess_here)
        seen += ess_here
        idx = end

    return better / (len(essential) * len(control))


SETTLED = (
    ("NCT00002527", "completed"),
    ("NCT00364013", "completed"),
)


def _today() -> str:
    return time.strftime("%Y-%m-%d", time.gmtime())


def _probe_later_gate(day: str) -> dict:
    ncts = [nct for nct, _ in SETTLED]
    readings = later.readings(ncts, day)
    checked = []

    for nct, expected in SETTLED:
        found = readings[nct]

        if found.ungraded:
            return {"ran": False, "why": found.ungraded}

        checked.append(
            {
                "trial": nct,
                "expected": expected,
                "held": found.fields.get(expected, 0.0) == 1.0,
                "known": found.fields.get("known", 0.0) == 1.0,
            }
        )

    return {
        "ran": True,
        "checked": checked,
        "passed": all(one["held"] and one["known"] for one in checked),
    }


def later_gate(*, cached: bool = True) -> dict:
    day = _today()
    now = time.monotonic()
    if cached:
        with _LATER_LOCK:
            entry = _LATER_CACHE.get(day)
            if entry is not None and entry[0] > now:
                return _copy_report(entry[1])

    report = _probe_later_gate(day)
    ttl = LATER_OK_TTL if report.get("passed") else LATER_FAIL_TTL
    with _LATER_LOCK:
        _LATER_CACHE[day] = (now + ttl, report)
    return _copy_report(report)


MATTER_KNOWN = ("checkpoint", "msi")
MATTER_CONTROL = ("antimetabolite", "msi")
MATTER_RATIO = 2.0
MATTER_P = 1e-3
MATTER_QUIET = 1.5


def matter_gate() -> dict:
    bed = matter.bedside()
    patients = matter.chord() / "data_clinical_patient.txt"
    if not bed.exists() or not patients.exists():
        return {"ran": False, "why": "the patient data is not on this machine"}

    bed_stat = bed.stat()
    pat_stat = patients.stat()
    return dict(
        _matter_gate(
            (str(bed), bed_stat.st_mtime_ns, bed_stat.st_size),
            (str(patients), pat_stat.st_mtime_ns, pat_stat.st_size),
        )
    )


@lru_cache(maxsize=4)
def _matter_gate(
    bedside_stamp: tuple[str, int, int],
    cohort_stamp: tuple[str, int, int],
) -> dict:
    del bedside_stamp, cohort_stamp
    if not matter.ready():
        return {"ran": False, "why": "the patient data is not on this machine"}

    known = matter.reading(*MATTER_KNOWN)
    control = matter.reading(*MATTER_CONTROL)

    if known.ungraded or control.ungraded:
        return {"ran": False, "why": known.ungraded or control.ungraded}

    found = known.fields["ratio"] >= MATTER_RATIO
    found = found and known.fields["p"] <= MATTER_P
    quiet = control.fields["ratio"] < MATTER_QUIET

    return {
        "ran": True,
        "known": {
            "pair": " x ".join(MATTER_KNOWN),
            "ratio": round(known.fields["ratio"], 3),
            "p": known.fields["p"],
            "met": found,
        },
        "control": {
            "pair": " x ".join(MATTER_CONTROL),
            "ratio": round(control.fields["ratio"], 3),
            "quiet": quiet,
        },
        "passed": found and quiet,
    }


@lru_cache(maxsize=4)
def _shifts(path: str, modified: int, size: int) -> tuple[dict, ...]:
    del modified, size
    return tuple(tomllib.loads(Path(path).read_text()).get("row", []))


def shifts() -> list[dict]:
    stamp = _file_stamp(SHIFTS)
    if stamp is None:
        return []
    return list(_shifts(*stamp))


@lru_cache(maxsize=1)
def shift_checks() -> tuple[Check, ...]:
    prompt = shift.build_prompt(
        "MYC",
        ("ACTB", "GAPDH", "MYC"),
        ("GAPDH", "ACTB"),
    )
    sections = (
        shift.PREAMBLE,
        "\n\nGene knockdown:",
        "\n\nSource:",
        "\n\nMean Global prediction:",
        "\nTarget: ",
    )
    positions = [prompt.find(marker) for marker in sections]
    ordered = all(pos >= 0 for pos in positions) and positions == sorted(
        positions
    )
    clean_wrap = (
        prompt.startswith(shift.PREAMBLE)
        and prompt.endswith(" ACTB\nTarget: ")
        and not any(
            tag in prompt
            for tag in ("<bos>", "<|turn>", "<turn|>", "<think>", "<|think|>")
        )
    )
    parsed = shift.parse_residuals("+CDKN1A -MYC +CDKN1A -CCND1")
    deduped = parsed == [("+", "CDKN1A"), ("-", "MYC"), ("-", "CCND1")]
    fields = shift.summarize("MYC", "CDKN1A", parsed)
    bounded = (
        fields["direction"] == 1.0
        and fields["up"] == 1.0
        and fields["down"] == 0.0
        and fields["target_down"] == 1.0
        and fields["strength"] == 1.0
        and fields["total_shifted"] == 3.0
    )
    return (
        Check(
            "prompt preserves strict CellGemma section order",
            ordered,
            "Preamble -> Gene knockdown -> Source -> Mean Global -> Target",
        ),
        Check(
            "prompt leaves Gemma 4 turn tags to the server",
            clean_wrap,
            "one user message without turn or thinking tokens",
        ),
        Check(
            "residual parser extracts and deduplicates +GENE/-GENE tokens",
            deduped,
            f"parsed {len(parsed)} unique residual genes",
        ),
        Check(
            "readout fields stay bounded and capture on-target knockdown",
            bounded,
            f"direction {fields['direction']}, strength {fields['strength']}",
        ),
    )


def _unmeasured_shift(total_rows: int, why: str, *, transient: bool) -> dict:
    return {
        "measured": False,
        "passed": False,
        "transient": transient,
        "benchmarks": total_rows,
        "positive_recall": 0.0,
        "sign_accuracy": 0.0,
        "control_noise": 0.0,
        "discrimination": 0.0,
        "why": why,
    }


def _evaluate_shift_benchmarks(rows: list[dict]) -> dict:
    grouped: dict[tuple[str, str], list[dict]] = defaultdict(list)
    for row in rows:
        key = (
            str(row["target"]).strip().upper(),
            str(row.get("context", "colorectal")).strip().lower(),
        )
        grouped[key].append(row)

    residuals_by_key: dict[tuple[str, str], list[tuple[str, str]]] = {}
    for target, context in grouped:
        found, problem = shift.residuals_for(target, context)
        if problem is not None:
            return _unmeasured_shift(
                len(rows),
                f"measurement gate failed on {target}: {problem}",
                transient=True,
            )
        residuals_by_key[(target, context)] = found

    return _score_shift_benchmarks(grouped, residuals_by_key, len(rows))


def _score_shift_benchmarks(
    grouped: dict[tuple[str, str], list[dict]],
    residuals_by_key: dict[tuple[str, str], list[tuple[str, str]]],
    total_rows: int,
) -> dict:
    pos_total = pos_hits = pos_shifted = 0
    ctrl_total = ctrl_shifted = 0

    for (target, context), items in grouped.items():
        residuals = residuals_by_key[(target, context)]
        for row in items:
            expected = int(row["expected"])
            readout = str(row["readout"]).strip().upper()
            direction = shift.summarize(target, readout, residuals)[
                "direction"
            ]
            if row.get("kind") == "control" or expected == 0:
                ctrl_total += 1
                if direction != 0.0:
                    ctrl_shifted += 1
            else:
                pos_total += 1
                if direction != 0.0:
                    pos_shifted += 1
                if direction == float(expected):
                    pos_hits += 1

    if pos_total == 0 or ctrl_total == 0:
        return _unmeasured_shift(
            total_rows,
            "shifts.toml must include both positive and control rows",
            transient=False,
        )

    recall = pos_hits / pos_total
    sign_acc = pos_hits / pos_shifted if pos_shifted else 0.0
    noise = ctrl_shifted / ctrl_total
    disc = recall - noise
    passed = (
        recall >= SHIFT_MIN_RECALL
        and sign_acc >= SHIFT_MIN_SIGN_ACCURACY
        and noise <= SHIFT_MAX_CONTROL_NOISE
        and disc >= SHIFT_MIN_DISCRIMINATION
    )
    why = (
        f"Measurement gate passed: recall {recall:.2f}, "
        f"sign accuracy {sign_acc:.2f}, control noise {noise:.2f}."
        if passed
        else (
            f"Measurement gate failed: recall {recall:.2f}, "
            f"sign accuracy {sign_acc:.2f}, control noise {noise:.2f}, "
            f"discrimination {disc:.2f}."
        )
    )
    return {
        "measured": True,
        "passed": passed,
        "transient": False,
        "benchmarks": total_rows,
        "positive_recall": round(recall, 4),
        "sign_accuracy": round(sign_acc, 4),
        "control_noise": round(noise, 4),
        "discrimination": round(disc, 4),
        "why": why,
    }


def _cached_shift_benchmark(rows: list[dict], *, cached: bool) -> dict:
    key = (
        kill._stamp(),
        _file_stamp(SHIFTS),
        _file_stamp(shift.kg_path()),
        shift.service_url(),
        shift.model_name(),
    )
    now = time.monotonic()
    if cached:
        with _SHIFT_LOCK:
            entry = _SHIFT_CACHE.get(key)
            if entry is not None and (entry[0] is None or entry[0] > now):
                return dict(entry[1])

    if not _SHIFT_RUN.acquire(blocking=False):
        return _unmeasured_shift(
            len(rows),
            "The shift benchmark is already running.",
            transient=True,
        )
    try:
        measured_result = _evaluate_shift_benchmarks(rows)
        expires = (
            time.monotonic() + SHIFT_FAIL_TTL
            if measured_result.get("transient")
            else None
        )
        with _SHIFT_LOCK:
            _SHIFT_CACHE[key] = (expires, measured_result)
        return dict(measured_result)
    finally:
        _SHIFT_RUN.release()


def shift_gate(*, cached: bool = True) -> dict:
    checks = shift_checks()
    structural = all(check.held for check in checks)
    expr_ready = shift.expression_ready()
    svc_ready, svc_why = (
        shift.service_status(cached=cached)
        if expr_ready
        else (False, "baseline expression is not built in pack.duckdb")
    )
    available = structural and expr_ready and svc_ready
    bench_rows = shifts()
    base = {
        "checks": [
            {"check": c.name, "held": c.held, "detail": c.detail}
            for c in checks
        ],
        "structural_held": structural,
        "expression_ready": expr_ready,
        "service_ready": svc_ready,
        "model": shift.model_name(),
        "ran": available,
        "benchmarks": len(bench_rows),
        "measured": False,
        "positive_recall": 0.0,
        "sign_accuracy": 0.0,
        "control_noise": 0.0,
        "discrimination": 0.0,
        "passed": False,
        "scores": False,
    }
    if not available:
        why = (
            "structural checks failed"
            if not structural
            else (
                "baseline colorectal expression missing from pack.duckdb"
                if not expr_ready
                else svc_why
            )
        )
        return base | {"why": why}

    if not bench_rows:
        return base | {
            "why": "shifts.toml is missing; shift checks but cannot score."
        }

    bench = _cached_shift_benchmark(bench_rows, cached=cached)
    passed = bool(bench["passed"])
    return base | {
        "measured": bool(bench["measured"]),
        "benchmarks": int(bench["benchmarks"]),
        "positive_recall": float(bench["positive_recall"]),
        "sign_accuracy": float(bench["sign_accuracy"]),
        "control_noise": float(bench["control_noise"]),
        "discrimination": float(bench["discrimination"]),
        "passed": passed,
        "scores": passed,
        "why": str(bench["why"]),
    }
