"""Capability checks with per-gate caching and parallel network probes."""

import time
from collections.abc import Callable
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from pathlib import Path

from .config import DEPTHS, SHIFTS
from .kernels import gate, kill, matter, shift

BUCKET_SECONDS = 30


def _stat_key(path: Path) -> str:
    if not path.is_file():
        return "missing"
    stat = path.stat()
    return f"{stat.st_size}:{stat.st_mtime_ns}"


def _run_check(check: Callable[[], dict]) -> dict:
    try:
        checked = check()
        return {
            "available": bool(checked.get("ran")),
            "scores": bool(checked.get("passed")),
            "reason": checked.get("why", "Gate checked."),
        }
    except Exception as error:
        return {
            "available": False,
            "scores": False,
            "reason": f"Readiness check failed: {type(error).__name__}",
        }


@lru_cache(maxsize=8)
def _status(
    bucket: int,
    dependency: str,
    patients: str,
    cohort: str,
    extra: str = "",
) -> dict:
    del bucket, extra
    result = {
        "reach": {
            "available": True,
            "scores": gate.measured(),
            "reason": "Model only; measurement gate is separate.",
        }
    }

    for name, ready, check in (
        ("kill", dependency != "missing", gate.kill_gate),
        (
            "matter",
            patients != "missing" and cohort != "missing",
            gate.matter_gate,
        ),
    ):
        if not ready:
            result[name] = {
                "available": False,
                "scores": False,
                "reason": "Required data files are not mounted.",
            }
            continue
        result[name] = _run_check(check)

    shift_ready = dependency != "missing" and shift.expression_ready()
    network: list[tuple[str, Callable[[], dict]]] = [
        ("later", gate.later_gate)
    ]
    if shift_ready:
        network.append(("shift", gate.shift_gate))
    else:
        reason = (
            "Baseline expression not built in pack.duckdb."
            if dependency != "missing"
            else "Required data files are not mounted."
        )
        result["shift"] = {
            "available": False,
            "scores": False,
            "reason": reason,
        }

    if len(network) == 1:
        name, check = network[0]
        result[name] = _run_check(check)
    else:
        with ThreadPoolExecutor(max_workers=len(network)) as pool:
            futures = [
                (name, pool.submit(_run_check, check))
                for name, check in network
            ]
            for name, future in futures:
                result[name] = future.result()

    return result


def status() -> dict:
    extra = (
        f"{shift.service_url()}|{shift.model_name()}|"
        f"{_stat_key(DEPTHS)}|{_stat_key(SHIFTS)}|"
        f"{_stat_key(shift.kg_path())}"
    )
    found = _status(
        int(time.monotonic() // BUCKET_SECONDS),
        _stat_key(kill.PACK),
        _stat_key(matter.bedside()),
        _stat_key(matter.chord() / "data_clinical_patient.txt"),
        extra,
    )
    return {name: dict(entry) for name, entry in found.items()}
