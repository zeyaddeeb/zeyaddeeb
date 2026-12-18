from __future__ import annotations

import mlx.core as mx
import pytest
from mlx_lm.layers import recurrent

from understudy.recurrence import speed_up_training, stepwise

loop = recurrent.gated_delta_ops


def inputs(steps: int, heads: int, values: int, width: int):
    mx.random.seed(3)
    unit = mx.random.normal((3, 1, steps, heads, width))
    q, k, _ = unit / mx.linalg.norm(unit, axis=-1, keepdims=True)
    v = mx.random.normal((1, steps, values, width))
    decay = mx.exp(-mx.exp(mx.random.uniform(-6.0, 4.0, (1, steps, values))))
    beta = mx.random.uniform(0.0, 1.0, (1, steps, values))
    return q, k, v, decay, beta


def gradients(update, parts, weight):
    def total(*x):
        return (update(*x)[0] * weight).sum()

    return mx.grad(total, argnums=(0, 1, 2, 3, 4))(*parts)


def off(got: mx.array, want: mx.array) -> float:
    gap = mx.linalg.norm((got - want).reshape(-1))
    return (gap / mx.linalg.norm(want.reshape(-1))).item()


@pytest.mark.parametrize(
    "shape", [(64, 16, 32, 128), (12, 2, 4, 8)], ids=["kernel", "fallback"]
)
def test_training_gradients_match_the_reference_loop(shape):
    parts = inputs(*shape)
    assert parts[3].min().item() < 1e-6
    weight = mx.random.normal(parts[2].shape)
    (want, state), (got, last) = loop(*parts), stepwise(*parts)
    assert off(got, want) < 1e-2
    assert off(last, state) < 1e-2
    pairs = zip(
        gradients(stepwise, parts, weight),
        gradients(loop, parts, weight),
        strict=True,
    )
    assert max(off(a, b) for a, b in pairs) < 1e-2


def test_starting_state_and_mask_are_respected():
    parts = inputs(12, 2, 4, 8)
    state = mx.random.normal((1, 4, 8, 8))
    mask = mx.array([[True] * 7 + [False] * 5])
    _, want = loop(*parts, state, mask)
    _, got = stepwise(*parts, state, mask)
    assert off(got, want) < 1e-2


def test_the_model_layers_pick_it_up(monkeypatch: pytest.MonkeyPatch):
    monkeypatch.setattr(recurrent, "gated_delta_ops", loop)
    speed_up_training()
    assert recurrent.gated_delta_update.__globals__["gated_delta_ops"] is (
        stepwise
    )
