from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass
from math import isfinite

from understudy.schema import TrainSpec
from understudy.stats import EValueResult

STRENGTHS = (1.0, 0.75, 0.5, 0.25)


@dataclass(frozen=True)
class Verdict:
    gain: float
    drift: dict[str, float]
    reasons: list[str]
    kl: dict[str, float] | None = None
    entropy_delta: dict[str, float] | None = None
    evalue: EValueResult | None = None
    prospective_gain: float | None = None

    @property
    def passed(self) -> bool:
        return not self.reasons


def _gain_reasons(
    results: Mapping[str, float],
    gain: float,
    spec: TrainSpec,
    evalue: EValueResult | None,
    prospective_gain: float | None,
) -> list[str]:
    reasons: list[str] = []
    if not isfinite(gain):
        reasons.append("validation gain is not finite")
    elif spec.gate_mode == "evalue" and evalue is not None:
        if not evalue.rejected_null:
            reasons.append(
                f"validation e-value {evalue.e_value:.3f} is below "
                f"{evalue.threshold:.3f} (n={evalue.n}, "
                f"mean gain {evalue.mean_gain:.4f})"
            )
    elif gain <= spec.min_gain:
        reasons.append(
            f"valid loss {results['candidate_valid']:.4f} does not beat the "
            f"serving adapter's {results['serving_valid']:.4f} by more than "
            f"{spec.min_gain}"
        )
    if spec.require_prospective:
        if prospective_gain is None:
            reasons.append("no prospective validation items available")
        elif not isfinite(prospective_gain):
            reasons.append("prospective validation gain is not finite")
        elif prospective_gain <= 0.0:
            reasons.append(
                f"prospective valid gain {prospective_gain:.4f} is not "
                "positive"
            )
    return reasons


def _drift_reasons(drift: Mapping[str, float], spec: TrainSpec) -> list[str]:
    reasons: list[str] = []
    for kind, rise in drift.items():
        limit = spec.drift_budgets.get(kind, spec.max_drift)
        if not isfinite(rise):
            reasons.append(f"{kind} drift is not finite")
        elif rise > limit:
            reasons.append(
                f"{kind} loss rose {rise:.4f} nats per token, "
                f"more than {limit}"
            )
    return reasons


def _kl_reasons(
    kinds: Sequence[str], kl: Mapping[str, float] | None, spec: TrainSpec
) -> list[str]:
    if kl is None:
        return []
    reasons: list[str] = []
    for kind in kinds:
        limit = spec.kl_budgets.get(kind, spec.max_kl)
        if kind not in kl or limit is None:
            continue
        value = kl[kind]
        if not isfinite(value):
            reasons.append(f"{kind} KL drift is not finite")
        elif value > limit:
            reasons.append(
                f"{kind} KL rose {value:.4f} nats per token, more than {limit}"
            )
    return reasons


def _entropy_reasons(
    kinds: Sequence[str],
    entropy_delta: Mapping[str, float] | None,
    spec: TrainSpec,
) -> list[str]:
    if entropy_delta is None or spec.max_entropy_drop is None:
        return []
    reasons: list[str] = []
    for kind in kinds:
        if kind not in entropy_delta:
            continue
        delta = entropy_delta[kind]
        if not isfinite(delta):
            reasons.append(f"{kind} entropy delta is not finite")
        elif delta < -spec.max_entropy_drop:
            reasons.append(
                f"{kind} entropy fell {-delta:.4f} nats per token, "
                f"more than {spec.max_entropy_drop}"
            )
    return reasons


def judge(
    results: Mapping[str, float],
    kinds: Iterable[str],
    spec: TrainSpec,
    *,
    kl: Mapping[str, float] | None = None,
    entropy_delta: Mapping[str, float] | None = None,
    evalue: EValueResult | None = None,
    prospective_gain: float | None = None,
) -> Verdict:
    gain = results["serving_valid"] - results["candidate_valid"]
    kind_list = list(kinds)
    drift = {
        kind: results[f"candidate_{kind}"] - results[f"base_{kind}"]
        for kind in kind_list
    }
    reasons = [
        *_gain_reasons(results, gain, spec, evalue, prospective_gain),
        *_drift_reasons(drift, spec),
        *_kl_reasons(kind_list, kl, spec),
        *_entropy_reasons(kind_list, entropy_delta, spec),
    ]
    return Verdict(
        gain,
        drift,
        reasons,
        kl=dict(kl) if kl is not None else None,
        entropy_delta=dict(entropy_delta)
        if entropy_delta is not None
        else None,
        evalue=evalue,
        prospective_gain=prospective_gain,
    )


@dataclass(frozen=True)
class Trial:
    strength: float
    results: Mapping[str, float]
    verdict: Verdict
    failures: Sequence[str] = ()
    checked: int = 0
    group_scales: Mapping[str, float] | None = None

    @property
    def reasons(self) -> list[str]:
        return [*self.verdict.reasons, *self.failures]

    def summary(self) -> dict[str, object]:
        out: dict[str, object] = {
            "strength": self.strength,
            "valid": round(self.results["candidate_valid"], 5),
            "drift": {k: round(v, 5) for k, v in self.verdict.drift.items()},
            "reasons": self.reasons,
        }
        if self.group_scales is not None:
            out["group_scales"] = {
                k: round(v, 4) for k, v in sorted(self.group_scales.items())
            }
        if self.verdict.kl is not None:
            out["kl"] = {k: round(v, 5) for k, v in self.verdict.kl.items()}
        if self.verdict.entropy_delta is not None:
            out["entropy_delta"] = {
                k: round(v, 5) for k, v in self.verdict.entropy_delta.items()
            }
        if self.verdict.evalue is not None:
            out["evalue"] = self.verdict.evalue.summary()
        if self.verdict.prospective_gain is not None:
            out["prospective_gain"] = round(self.verdict.prospective_gain, 5)
        return out


def next_strength(trials: Sequence[Trial]) -> float | None:
    if trials and not trials[-1].reasons:
        return None
    return STRENGTHS[len(trials)] if len(trials) < len(STRENGTHS) else None


def next_candidate(
    trials: Sequence[Trial], candidates: Sequence[Mapping[str, float]]
) -> Mapping[str, float] | None:
    if trials and not trials[-1].reasons:
        return None
    return candidates[len(trials)] if len(trials) < len(candidates) else None


def settle(trials: Sequence[Trial]) -> Trial:
    return trials[0] if trials[-1].reasons else trials[-1]
