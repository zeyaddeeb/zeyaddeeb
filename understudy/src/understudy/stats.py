from __future__ import annotations

import math
import random
from collections.abc import Sequence
from dataclasses import dataclass

MAX_LOG_E = 700.0
MAX_BET = 0.9
VARIANCE_FLOOR = 0.01
PRIOR_VAR = 0.02


@dataclass(frozen=True)
class EValueResult:
    e_value: float
    threshold: float
    rejected_null: bool
    mean_gain: float
    n: int
    alpha: float
    trial_budget: int
    ci_low: float
    ci_high: float

    def summary(self) -> dict[str, float | int | bool]:
        return {
            "e_value": round(self.e_value, 4),
            "threshold": round(self.threshold, 4),
            "rejected_null": self.rejected_null,
            "mean_gain": round(self.mean_gain, 5),
            "n": self.n,
            "alpha": self.alpha,
            "trial_budget": self.trial_budget,
            "ci_low": round(self.ci_low, 5),
            "ci_high": round(self.ci_high, 5),
        }


def _logsumexp(values: Sequence[float]) -> float:
    peak = max(values)
    return peak + math.log(sum(math.exp(v - peak) for v in values))


def _betting_log_e(
    u: Sequence[float],
    *,
    max_bet: float = MAX_BET,
    variance_floor: float = VARIANCE_FLOOR,
) -> float:
    log_e = 0.0
    total = 0.0
    sq_total = 0.0
    for step, value in enumerate(u):
        mean_prev = total / (step + 1)
        var_prev = (PRIOR_VAR + sq_total) / (step + 1)
        lam = max(0.0, min(max_bet, mean_prev / (var_prev + variance_floor)))
        factor = 1.0 + lam * value
        if factor <= 0.0:
            return -math.inf
        log_e += math.log(factor)
        total += value
        sq_total += (value - mean_prev) ** 2
    return log_e


def bootstrap_gain_ci(
    deltas: Sequence[float],
    *,
    resamples: int = 1000,
    alpha: float = 0.05,
    seed: int = 0,
) -> tuple[float, float]:
    n = len(deltas)
    if n == 0:
        return (float("nan"), float("nan"))
    if n == 1:
        val = float(deltas[0])
        return (val, val)
    rng = random.Random(seed)
    means = sorted(
        sum(deltas[rng.randrange(n)] for _ in range(n)) / n
        for _ in range(resamples)
    )
    lo_idx = max(0, min(resamples - 1, math.floor((alpha / 2) * resamples)))
    hi_idx = max(
        0,
        min(resamples - 1, math.ceil((1.0 - alpha / 2) * resamples) - 1),
    )
    return (means[lo_idx], means[hi_idx])


def paired_evalue(
    deltas: Sequence[float],
    *,
    null_margin: float = 0.0,
    alpha: float = 0.05,
    trial_budget: int = 1,
    bound: float = 1.0,
    permutations: int = 16,
    seed: int = 0,
) -> EValueResult:
    if alpha <= 0.0 or alpha >= 1.0:
        raise ValueError("alpha must lie strictly between 0 and 1")
    if trial_budget < 1:
        raise ValueError("trial_budget must be at least 1")
    if bound <= 0.0:
        raise ValueError("bound must be positive")
    n = len(deltas)
    threshold = trial_budget / alpha
    if n == 0 or not all(math.isfinite(d) for d in deltas):
        return EValueResult(
            e_value=0.0,
            threshold=threshold,
            rejected_null=False,
            mean_gain=float("nan"),
            n=n,
            alpha=alpha,
            trial_budget=trial_budget,
            ci_low=float("nan"),
            ci_high=float("nan"),
        )
    mean_gain = sum(deltas) / n
    ci_low, ci_high = bootstrap_gain_ci(deltas, alpha=alpha, seed=seed)
    raw = [(d - null_margin) / bound for d in deltas]
    if any(v < -1.0 for v in raw) or mean_gain <= null_margin:
        return EValueResult(
            e_value=0.0,
            threshold=threshold,
            rejected_null=False,
            mean_gain=mean_gain,
            n=n,
            alpha=alpha,
            trial_budget=trial_budget,
            ci_low=ci_low,
            ci_high=ci_high,
        )
    scaled = [min(1.0, v) for v in raw]
    rng = random.Random(seed)
    count = max(1, permutations)
    log_es = [_betting_log_e(scaled)]
    for _ in range(count - 1):
        order = list(scaled)
        rng.shuffle(order)
        log_es.append(_betting_log_e(order))
    avg_log_e = _logsumexp(log_es) - math.log(len(log_es))
    e_value = math.exp(min(avg_log_e, MAX_LOG_E))
    return EValueResult(
        e_value=e_value,
        threshold=threshold,
        rejected_null=mean_gain > null_margin and e_value >= threshold,
        mean_gain=mean_gain,
        n=n,
        alpha=alpha,
        trial_budget=trial_budget,
        ci_low=ci_low,
        ci_high=ci_high,
    )
