from __future__ import annotations

import math
from collections.abc import Mapping, Sequence
from typing import Any

import mlx.core as mx
import numpy as np
from mlx import nn

from understudy.anatomy import RoutingStats, group_of


def scale_by_group(
    params: Mapping[str, Any], group_scales: Mapping[str, float]
) -> dict[str, Any]:
    out = {
        k: (
            v * float(group_scales.get(group_of(k), 1.0))
            if k.endswith("lora_b")
            else v
        )
        for k, v in params.items()
    }
    mx.eval(out)
    return out


class MaskedLoRASwitchLinear(nn.Module):
    def __init__(
        self,
        base: nn.Module,
        selected_ids: Sequence[int],
        *,
        rank: int = 4,
        scale: float = 20.0,
    ) -> None:
        super().__init__()
        self.linear = base
        self.scale = scale
        self.num_experts = int(base.num_experts)
        selected = sorted({int(i) for i in selected_ids})
        if not selected:
            raise ValueError("selected_ids must be non-empty")
        if selected[0] < 0 or selected[-1] >= self.num_experts:
            raise ValueError("selected expert index out of range")
        self.selected_ids = selected
        k = len(selected)
        slot_list = [-1] * self.num_experts
        for slot, expert_id in enumerate(selected):
            slot_list[expert_id] = slot
        self._slot_map = mx.array(slot_list, dtype=mx.int32)
        in_dims = int(base.input_dims)
        out_dims = int(base.output_dims)
        bound = 1.0 / math.sqrt(in_dims)
        self.lora_a = mx.random.uniform(
            low=-bound, high=bound, shape=(k, rank, in_dims)
        )
        self.lora_b = mx.zeros(shape=(k, out_dims, rank))

    def __call__(
        self,
        x: mx.array,
        indices: mx.array,
        sorted_indices: bool = False,
    ) -> mx.array:
        y = self.linear(x, indices, sorted_indices=sorted_indices)
        slots = self._slot_map[indices]
        mask = mx.expand_dims(slots >= 0, axis=(-1, -2)).astype(x.dtype)
        safe_slots = mx.maximum(slots, 0)
        z = mx.gather_mm(
            x,
            self.lora_a.swapaxes(-1, -2),
            rhs_indices=safe_slots,
            sorted_indices=False,
        )
        z = mx.gather_mm(
            z,
            self.lora_b.swapaxes(-1, -2),
            rhs_indices=safe_slots,
            sorted_indices=False,
        )
        return y + (self.scale * z * mask).astype(x.dtype)


def apply_expert_mask_lora(
    model: Any,
    expert_map: Mapping[int, Sequence[int]],
    *,
    rank: int = 4,
    scale: float = 20.0,
) -> int:
    replaced = 0
    for layer_idx, layer in enumerate(model.layers):
        selected = expert_map.get(layer_idx)
        if not selected or not hasattr(layer, "mlp"):
            continue
        switch = getattr(layer.mlp, "switch_mlp", None)
        if switch is None:
            continue
        for proj in ("gate_proj", "up_proj", "down_proj"):
            base = getattr(switch, proj, None)
            if base is None:
                continue
            setattr(
                switch,
                proj,
                MaskedLoRASwitchLinear(base, selected, rank=rank, scale=scale),
            )
            replaced += 1
    return replaced


def capture_routing_stats(
    model: Any,
    domains: Mapping[str, Sequence[tuple[list[int], int]]],
    *,
    max_seq_length: int = 1024,
) -> RoutingStats:
    layers = model.layers
    moe_layers = [
        (idx, layer.mlp)
        for idx, layer in enumerate(layers)
        if hasattr(layer, "mlp") and hasattr(layer.mlp, "switch_mlp")
    ]
    if not moe_layers:
        raise ValueError("model has no SparseMoeBlock layers to inspect")
    num_layers = len(layers)
    num_experts = int(moe_layers[0][1].switch_mlp.gate_proj.num_experts)
    counts: dict[str, np.ndarray] = {
        domain: np.zeros((num_layers, num_experts), dtype=np.float64)
        for domain in domains
    }
    originals = {idx: mlp.gate for idx, mlp in moe_layers}
    active_domain: list[str] = [""]

    def make_hook(layer_idx: int, gate: Any) -> Any:
        def hooked(x: mx.array) -> mx.array:
            logits = gate(x)
            top_k = int(layers[layer_idx].mlp.top_k)
            idx = mx.argpartition(-logits, top_k - 1, axis=-1)[..., :top_k]
            flat = np.asarray(idx.reshape(-1)).astype(np.int64)
            np.add.at(counts[active_domain[0]][layer_idx], flat, 1.0)
            return logits

        return hooked

    try:
        for idx, mlp in moe_layers:
            mlp.gate = make_hook(idx, originals[idx])
        model.eval()
        for domain, examples in domains.items():
            active_domain[0] = domain
            for tokens, _ in examples:
                seq = tokens[:max_seq_length]
                if not seq:
                    continue
                _ = model(mx.array(seq)[None])
                mx.eval(_)
    finally:
        for idx, mlp in moe_layers:
            mlp.gate = originals[idx]
    return RoutingStats(counts=counts)
