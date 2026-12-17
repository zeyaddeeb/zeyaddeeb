from __future__ import annotations

import json
import re
import struct
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file, save_file

TARGETS = (
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "linear_attn.out_proj",
    "mlp.gate_proj",
    "mlp.up_proj",
    "mlp.down_proj",
)

MLX_KEY = re.compile(
    r"^language_model\.model\.layers\.(\d+)\.(.+)\.lora_([ab])$"
)
HF_LAYER = "model.language_model.layers.{layer}.{module}.weight"
PEFT_PREFIX = "base_model.model."


def hf_shapes(hf_dir: Path) -> dict[str, tuple[int, ...]]:
    index = json.loads((hf_dir / "model.safetensors.index.json").read_text())
    shapes: dict[str, tuple[int, ...]] = {}
    for shard in sorted(set(index["weight_map"].values())):
        with (hf_dir / shard).open("rb") as f:
            (size,) = struct.unpack("<Q", f.read(8))
            header = json.loads(f.read(size))
        for name, meta in header.items():
            if name != "__metadata__":
                shapes[name] = tuple(meta["shape"])
    return shapes


def peft_tensors(
    mlx: dict[str, np.ndarray],
    shapes: dict[str, tuple[int, ...]],
) -> dict[str, np.ndarray]:
    pairs: dict[tuple[int, str], dict[str, np.ndarray]] = {}
    for key, value in mlx.items():
        match = MLX_KEY.match(key)
        if match is None:
            raise ValueError(f"unexpected adapter key {key}")
        layer, module, part = int(match[1]), match[2], match[3]
        pairs.setdefault((layer, module), {})[part] = value

    out: dict[str, np.ndarray] = {}
    for (layer, module), parts in sorted(pairs.items()):
        if set(parts) != {"a", "b"}:
            raise ValueError(f"layer {layer} {module} is missing a half")
        base = HF_LAYER.format(layer=layer, module=module)
        if base not in shapes:
            raise KeyError(f"{base} is not in the base checkpoint")
        rows, cols = shapes[base]
        lora_a = np.ascontiguousarray(parts["a"].T)
        lora_b = np.ascontiguousarray(parts["b"].T)
        if lora_a.shape[1] != cols or lora_b.shape[0] != rows:
            raise ValueError(
                f"{base}: A {lora_a.shape} and B {lora_b.shape} do not fit "
                f"the base weight {(rows, cols)}"
            )
        stem = PEFT_PREFIX + base.removesuffix(".weight")
        out[f"{stem}.lora_A.weight"] = lora_a
        out[f"{stem}.lora_B.weight"] = lora_b
    return out


def to_peft(
    adapter_dir: Path,
    hf_dir: Path,
    out_dir: Path,
    base_id: str,
) -> dict[str, object]:
    config = json.loads((adapter_dir / "adapter_config.json").read_text())
    lora = config["lora_parameters"]
    if config.get("fine_tune_type", "lora") != "lora":
        raise ValueError("only plain LoRA adapters convert to PEFT")
    mlx = {
        k: v.astype(np.float32)
        for k, v in load_file(adapter_dir / "adapters.safetensors").items()
    }
    tensors = peft_tensors(mlx, hf_shapes(hf_dir))
    rank = int(lora["rank"])
    modules = sorted(
        {name.split(".")[-3] for name in tensors if name.endswith("A.weight")}
    )
    peft_config = {
        "peft_type": "LORA",
        "task_type": "CAUSAL_LM",
        "base_model_name_or_path": base_id,
        "r": rank,
        "lora_alpha": float(lora["scale"]) * rank,
        "lora_dropout": 0.0,
        "target_modules": modules,
        "bias": "none",
        "fan_in_fan_out": False,
        "use_dora": False,
        "use_rslora": False,
    }
    out_dir.mkdir(parents=True, exist_ok=True)
    save_file(tensors, out_dir / "adapter_model.safetensors")
    (out_dir / "adapter_config.json").write_text(
        json.dumps(peft_config, indent=2) + "\n"
    )
    return {"pairs": len(tensors) // 2, **peft_config}
