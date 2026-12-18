from __future__ import annotations

import mlx.core as mx
from mlx_lm.layers import recurrent


def stepwise(
    q: mx.array,
    k: mx.array,
    v: mx.array,
    g: mx.array,
    beta: mx.array,
    state: mx.array | None = None,
    mask: mx.array | None = None,
) -> tuple[mx.array, mx.array]:
    if g.ndim == 3:
        g = mx.broadcast_to(g[..., None], (*g.shape, k.shape[-1]))
    out, last = mx.fast.gated_delta_update(
        q, k, v, g, beta, initial_state=state, mask=mask
    )
    return out, last


def speed_up_training() -> None:
    recurrent.gated_delta_ops = stepwise
