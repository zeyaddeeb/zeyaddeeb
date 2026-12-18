from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from math import isfinite

from understudy.schema import TrainSpec

STRENGTHS = (1.0, 0.75, 0.5, 0.25)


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
    if not isfinite(gain):
        reasons.append("validation gain is not finite")
    elif gain <= spec.min_gain:
        reasons.append(
            f"valid loss {results['candidate_valid']:.4f} does not beat the "
            f"serving adapter's {results['serving_valid']:.4f} by more than "
            f"{spec.min_gain}"
        )
    for kind, rise in drift.items():
        limit = spec.drift_budgets.get(kind, spec.max_drift)
        if not isfinite(rise):
            reasons.append(f"{kind} drift is not finite")
        elif rise > limit:
            reasons.append(
                f"{kind} loss rose {rise:.4f} nats per token, "
                f"more than {limit}"
            )
    return Verdict(gain, drift, reasons)


@dataclass(frozen=True)
class Trial:
    strength: float
    results: Mapping[str, float]
    verdict: Verdict
    failures: Sequence[str] = ()
    checked: int = 0

    @property
    def reasons(self) -> list[str]:
        return [*self.verdict.reasons, *self.failures]

    def summary(self) -> dict[str, object]:
        return {
            "strength": self.strength,
            "valid": round(self.results["candidate_valid"], 5),
            "drift": {k: round(v, 5) for k, v in self.verdict.drift.items()},
            "reasons": self.reasons,
        }


def next_strength(trials: Sequence[Trial]) -> float | None:
    if trials and not trials[-1].reasons:
        return None
    return STRENGTHS[len(trials)] if len(trials) < len(STRENGTHS) else None


def settle(trials: Sequence[Trial]) -> Trial:
    return trials[0] if trials[-1].reasons else trials[-1]
