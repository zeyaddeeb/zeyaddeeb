from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass

from understudy.schema import TrainSpec


@dataclass(frozen=True)
class Verdict:
    gain: float
    drift: dict[str, float]
    reasons: list[str]

    @property
    def passed(self) -> bool:
        return not self.reasons


def judge(
    results: Mapping[str, float], kinds: Iterable[str], spec: TrainSpec
) -> Verdict:
    gain = results["serving_valid"] - results["candidate_valid"]
    drift = {
        kind: results[f"candidate_{kind}"] - results[f"base_{kind}"]
        for kind in kinds
    }
    reasons = []
    if gain <= spec.min_gain:
        reasons.append(
            f"valid loss {results['candidate_valid']:.4f} does not beat the "
            f"serving adapter's {results['serving_valid']:.4f} by more than "
            f"{spec.min_gain}"
        )
    for kind, rise in drift.items():
        limit = spec.drift_budgets.get(kind, spec.max_drift)
        if rise > limit:
            reasons.append(
                f"{kind} loss rose {rise:.4f} nats per token, "
                f"more than {limit}"
            )
    return Verdict(gain, drift, reasons)
