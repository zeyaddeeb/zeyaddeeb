from __future__ import annotations

import importlib.metadata
import json
import struct
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import numpy as np

SERVE_TARGETS = (
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "linear_attn.in_proj_qkv",
    "linear_attn.in_proj_z",
    "linear_attn.out_proj",
    "mlp.gate_proj",
    "mlp.up_proj",
    "mlp.down_proj",
    "mlp.shared_expert.gate_proj",
    "mlp.shared_expert.up_proj",
    "mlp.shared_expert.down_proj",
)

SHARED_TARGETS = (
    "mlp.shared_expert.gate_proj",
    "mlp.shared_expert.up_proj",
    "mlp.shared_expert.down_proj",
)
HYPER_TARGETS = (
    "attn_hyper_connection.input_mix_weight_down",
    "attn_hyper_connection.input_mix_weight_up",
    "mlp_hyper_connection.input_mix_weight_down",
    "mlp_hyper_connection.input_mix_weight_up",
)
ROUTED_EXPERT_TARGETS = (
    "mlp.switch_mlp.gate_proj",
    "mlp.switch_mlp.up_proj",
    "mlp.switch_mlp.down_proj",
)

PRESETS: dict[str, tuple[str, ...]] = {
    "default": SERVE_TARGETS,
    "shared_only": SHARED_TARGETS,
    "hyper_only": HYPER_TARGETS,
    "routed_experts": ROUTED_EXPERT_TARGETS,
}

_GROUP_RULES: tuple[tuple[str, str], ...] = (
    ("self_attn.", "qsa"),
    ("linear_attn.in_proj_a", "deltanet_gates"),
    ("linear_attn.in_proj_b", "deltanet_gates"),
    ("linear_attn.", "deltanet"),
    ("mlp.shared_expert_gate", "router"),
    (".mlp.gate.", "router"),
    ("mlp.shared_expert.", "shared_expert"),
    ("mlp.switch_mlp.", "routed_experts"),
    ("ple.", "ple"),
    ("hyper_connection.", "hyper"),
    ("mlp.", "mlp"),
)


def preset_targets(name: str) -> tuple[str, ...]:
    if name not in PRESETS:
        valid = ", ".join(sorted(PRESETS))
        raise ValueError(f"unknown LoRA preset {name!r} (choose: {valid})")
    return PRESETS[name]


def group_of(param_key: str) -> str:
    return next(
        (group for token, group in _GROUP_RULES if token in param_key),
        "other",
    )


def present_groups(param_keys: Iterable[str]) -> list[str]:
    return sorted({group_of(key) for key in param_keys})


def vector_wise_candidates(
    groups: Sequence[str],
    *,
    primary: tuple[float, ...] = (1.0, 0.75, 0.5, 0.25),
    attenuated: tuple[float, ...] = (0.5, 0.25, 0.0),
) -> list[dict[str, float]]:
    unique = list(dict.fromkeys(groups))
    configs: list[dict[str, float]] = [
        dict.fromkeys(unique, strength) for strength in primary
    ]
    if len(unique) <= 1:
        return configs
    for target in unique:
        for weak in attenuated:
            config = dict.fromkeys(unique, 1.0)
            config[target] = weak
            if config not in configs:
                configs.append(config)
    for target in unique:
        config = dict.fromkeys(unique, 0.5)
        config[target] = 1.0
        if config not in configs:
            configs.append(config)
    return configs


@dataclass(frozen=True)
class RoutingStats:
    counts: dict[str, np.ndarray]

    @property
    def num_layers(self) -> int:
        first = next(iter(self.counts.values()))
        return int(first.shape[0])

    @property
    def num_experts(self) -> int:
        first = next(iter(self.counts.values()))
        return int(first.shape[1])

    def probs(self, domain: str, *, smooth: float = 1e-3) -> np.ndarray:
        raw = self.counts[domain].astype(np.float64) + smooth
        return raw / raw.sum(axis=-1, keepdims=True)


def _cosine(a: np.ndarray, b: np.ndarray) -> float:
    denom = float(np.linalg.norm(a) * np.linalg.norm(b))
    if denom == 0.0:
        return 0.0
    return float(np.dot(a, b) / denom)


def _js_divergence(p: np.ndarray, q: np.ndarray) -> float:
    m = 0.5 * (p + q)
    kl_pm = np.sum(p * np.log(np.clip(p, 1e-12, 1.0) / np.clip(m, 1e-12, 1.0)))
    kl_qm = np.sum(q * np.log(np.clip(q, 1e-12, 1.0) / np.clip(m, 1e-12, 1.0)))
    return float(0.5 * (kl_pm + kl_qm))


def routing_overlap(stats: RoutingStats) -> dict[str, Any]:
    domains = sorted(stats.counts)
    probs = {d: stats.probs(d) for d in domains}
    cosine: dict[str, dict[str, float]] = {}
    js_div: dict[str, dict[str, float]] = {}
    entropy: dict[str, float] = {}
    for d in domains:
        cosine[d] = {}
        js_div[d] = {}
        p = probs[d]
        ent = -np.sum(p * np.log(np.clip(p, 1e-12, 1.0)), axis=-1)
        entropy[d] = round(float(ent.mean()), 4)
        for other in domains:
            q = probs[other]
            cos_vals = [
                _cosine(p[layer], q[layer])
                for layer in range(stats.num_layers)
            ]
            js_vals = [
                _js_divergence(p[layer], q[layer])
                for layer in range(stats.num_layers)
            ]
            cosine[d][other] = round(float(np.mean(cos_vals)), 4)
            js_div[d][other] = round(float(np.mean(js_vals)), 4)
    return {
        "layers": stats.num_layers,
        "experts": stats.num_experts,
        "entropy": entropy,
        "mean_cosine": cosine,
        "mean_js_divergence": js_div,
    }


def select_experts(
    stats: RoutingStats,
    *,
    owner_domain: str = "owner",
    protected_domains: Sequence[str] = ("code", "tools"),
    per_layer: int = 16,
    smooth: float = 1e-3,
) -> dict[int, list[int]]:
    if owner_domain not in stats.counts:
        raise KeyError(f"owner domain {owner_domain!r} not in routing stats")
    owner_p = stats.probs(owner_domain, smooth=smooth)
    protected = [
        stats.probs(d, smooth=smooth)
        for d in protected_domains
        if d in stats.counts
    ]
    if protected:
        baseline = np.maximum.reduce(protected)
    else:
        baseline = np.zeros_like(owner_p)
    scores = owner_p - baseline
    k = max(1, min(per_layer, stats.num_experts))
    selected: dict[int, list[int]] = {}
    for layer in range(stats.num_layers):
        top = np.argsort(-scores[layer])[:k]
        selected[layer] = sorted(int(idx) for idx in top)
    return selected


def save_expert_mask(path: Path, expert_map: dict[int, list[int]]) -> None:
    payload = {str(layer): ids for layer, ids in sorted(expert_map.items())}
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(payload, indent=2) + "\n")


def load_expert_mask(path: Path) -> dict[int, list[int]]:
    raw = json.loads(path.read_text())
    return {int(layer): [int(e) for e in ids] for layer, ids in raw.items()}


def _header_keys(path: Path) -> list[str]:
    with path.open("rb") as f:
        raw_size = f.read(8)
        if len(raw_size) != 8:
            return []
        (size,) = struct.unpack("<Q", raw_size)
        header = json.loads(f.read(size))
    return [k for k in header if k != "__metadata__"]


def _runtime_drops_mtp() -> bool:
    try:
        dist = importlib.metadata.distribution("mlx-lm")
        path = Path(
            str(dist.locate_file("mlx_lm/models/qwen4_exp/checkpoint.py"))
        )
        if not path.exists():
            return False
        src = path.read_text()
        return '"mtp."' in src or "'mtp.'" in src
    except importlib.metadata.PackageNotFoundError, OSError:
        return False


def detect_mtp(model_dir: Path) -> dict[str, Any]:
    cfg_path = model_dir / "config.json"
    cfg: dict[str, Any] = {}
    if cfg_path.exists():
        cfg = json.loads(cfg_path.read_text())
    text_cfg = cfg.get("text_config", cfg)
    configured = int(text_cfg.get("mtp_num_hidden_layers") or 0) > 0
    weights_present = any(
        k.startswith(("mtp.", "model.mtp."))
        for shard in sorted(model_dir.glob("*.safetensors"))
        for k in _header_keys(shard)
    )
    drops = _runtime_drops_mtp()
    note = (
        "mlx_lm.models.qwen4_exp.checkpoint.sanitize skips mtp.* weights"
        if drops
        else "MTP weights not available in this checkpoint"
        if not weights_present
        else "MTP weights present"
    )
    return {
        "configured_in_config": configured,
        "weights_present": weights_present,
        "runtime_drops_mtp": drops,
        "usable_for_drift": weights_present and not drops,
        "note": note,
    }
