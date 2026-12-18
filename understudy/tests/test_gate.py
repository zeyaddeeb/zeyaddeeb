from __future__ import annotations

from pathlib import Path

import pytest

from understudy.gate import judge
from understudy.schema import TrainSpec

KINDS = ("code", "chat")


def results(**overrides: float) -> dict[str, float]:
    base = {
        "candidate_valid": 1.0,
        "serving_valid": 1.5,
        "base_code": 0.8,
        "candidate_code": 0.82,
        "base_chat": 1.2,
        "candidate_chat": 1.1,
    }
    return base | overrides


@pytest.fixture
def spec(tmp_path: Path) -> TrainSpec:
    return TrainSpec(data=tmp_path, min_gain=0.1, max_drift=0.05)


def test_gain_and_small_drift_pass(spec: TrainSpec) -> None:
    verdict = judge(results(), KINDS, spec)
    assert verdict.passed
    assert verdict.gain == pytest.approx(0.5)
    assert verdict.drift["code"] == pytest.approx(0.02)
    assert verdict.drift["chat"] == pytest.approx(-0.1)


def test_gain_must_exceed_the_margin(spec: TrainSpec) -> None:
    verdict = judge(results(candidate_valid=1.45), KINDS, spec)
    assert not verdict.passed
    assert len(verdict.reasons) == 1
    assert "does not beat" in verdict.reasons[0]


def test_each_kind_is_held_to_the_drift_limit(spec: TrainSpec) -> None:
    verdict = judge(results(candidate_code=0.9), KINDS, spec)
    assert not verdict.passed
    assert verdict.reasons == [
        "code loss rose 0.1000 nats per token, more than 0.05"
    ]


def test_both_failures_are_reported(spec: TrainSpec) -> None:
    verdict = judge(
        results(candidate_valid=2.0, candidate_chat=1.3), KINDS, spec
    )
    assert len(verdict.reasons) == 2


def test_no_kinds_only_checks_gain(spec: TrainSpec) -> None:
    assert judge(results(), (), spec).passed


def test_a_kind_can_have_its_own_budget(tmp_path: Path) -> None:
    spec = TrainSpec(data=tmp_path, drift_budgets={"chat": 0.5})
    verdict = judge(
        results(candidate_chat=1.6, candidate_code=0.9), KINDS, spec
    )
    assert verdict.reasons == [
        "code loss rose 0.1000 nats per token, more than 0.05"
    ]
    verdict = judge(results(candidate_chat=1.8), KINDS, spec)
    assert verdict.reasons == [
        "chat loss rose 0.6000 nats per token, more than 0.5"
    ]


def test_a_budget_cannot_be_negative(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        TrainSpec(data=tmp_path, drift_budgets={"chat": -0.1})


@pytest.mark.parametrize("key", results())
@pytest.mark.parametrize("value", [float("nan"), float("inf"), -float("inf")])
def test_nonfinite_measurements_never_pass(
    spec: TrainSpec, key: str, value: float
) -> None:
    verdict = judge(results(**{key: value}), KINDS, spec)
    assert not verdict.passed
    assert "not finite" in verdict.reasons[0]


def test_nonfinite_thresholds_are_invalid(tmp_path: Path) -> None:
    with pytest.raises(ValueError):
        TrainSpec(data=tmp_path, drift_budgets={"chat": float("inf")})
    with pytest.raises(ValueError):
        TrainSpec(data=tmp_path, max_drift=float("inf"))
