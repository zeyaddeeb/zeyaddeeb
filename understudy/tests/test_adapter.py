from __future__ import annotations

import json
import struct
from pathlib import Path

import numpy as np
import pytest
from safetensors.numpy import load_file, save_file

from understudy.adapter import hf_shapes, peft_tensors, to_peft

RANK = 4
HIDDEN = 6
FFN = 10


def fake_adapter(rng: np.random.Generator) -> dict[str, np.ndarray]:
    return {
        "language_model.model.layers.3.self_attn.q_proj.lora_a": (
            rng.standard_normal((HIDDEN, RANK)).astype(np.float32)
        ),
        "language_model.model.layers.3.self_attn.q_proj.lora_b": (
            rng.standard_normal((RANK, 2 * HIDDEN)).astype(np.float32)
        ),
        "language_model.model.layers.0.mlp.down_proj.lora_a": (
            rng.standard_normal((FFN, RANK)).astype(np.float32)
        ),
        "language_model.model.layers.0.mlp.down_proj.lora_b": (
            rng.standard_normal((RANK, HIDDEN)).astype(np.float32)
        ),
    }


SHAPES = {
    "model.language_model.layers.3.self_attn.q_proj.weight": (
        2 * HIDDEN,
        HIDDEN,
    ),
    "model.language_model.layers.0.mlp.down_proj.weight": (HIDDEN, FFN),
}


def test_delta_matches_mlx_forward() -> None:
    rng = np.random.default_rng(0)
    mlx = fake_adapter(rng)
    peft = peft_tensors(mlx, SHAPES)
    stem = "base_model.model.model.language_model.layers.3.self_attn.q_proj"
    lora_a = peft[f"{stem}.lora_A.weight"]
    lora_b = peft[f"{stem}.lora_B.weight"]
    assert lora_a.shape == (RANK, HIDDEN)
    assert lora_b.shape == (2 * HIDDEN, RANK)
    x = rng.standard_normal((5, HIDDEN)).astype(np.float32)
    mlx_out = (
        x
        @ mlx["language_model.model.layers.3.self_attn.q_proj.lora_a"]
        @ mlx["language_model.model.layers.3.self_attn.q_proj.lora_b"]
    )
    peft_out = x @ (lora_b @ lora_a).T
    np.testing.assert_allclose(mlx_out, peft_out, rtol=1e-5, atol=1e-5)


def test_rejects_unknown_module() -> None:
    rng = np.random.default_rng(1)
    mlx = fake_adapter(rng)
    shapes = dict(SHAPES)
    del shapes["model.language_model.layers.0.mlp.down_proj.weight"]
    with pytest.raises(KeyError):
        peft_tensors(mlx, shapes)


def test_rejects_shape_mismatch() -> None:
    rng = np.random.default_rng(2)
    mlx = fake_adapter(rng)
    shapes = dict(SHAPES)
    name = "model.language_model.layers.0.mlp.down_proj.weight"
    shapes[name] = (FFN, HIDDEN)
    with pytest.raises(ValueError, match="do not fit"):
        peft_tensors(mlx, shapes)


def test_rejects_missing_half() -> None:
    rng = np.random.default_rng(3)
    mlx = fake_adapter(rng)
    del mlx["language_model.model.layers.0.mlp.down_proj.lora_b"]
    with pytest.raises(ValueError, match="missing a half"):
        peft_tensors(mlx, SHAPES)


def write_fake_checkpoint(hf_dir: Path) -> None:
    hf_dir.mkdir()
    header: dict[str, object] = {}
    offset = 0
    for name, shape in SHAPES.items():
        size = int(np.prod(shape)) * 2
        header[name] = {
            "dtype": "BF16",
            "shape": list(shape),
            "data_offsets": [offset, offset + size],
        }
        offset += size
    blob = json.dumps(header).encode()
    with (hf_dir / "model-00001.safetensors").open("wb") as f:
        f.write(struct.pack("<Q", len(blob)))
        f.write(blob)
        f.write(bytes(offset))
    index = {"weight_map": dict.fromkeys(SHAPES, "model-00001.safetensors")}
    (hf_dir / "model.safetensors.index.json").write_text(json.dumps(index))


def test_to_peft_writes_config(tmp_path: Path) -> None:
    hf_dir = tmp_path / "hf"
    write_fake_checkpoint(hf_dir)
    assert hf_shapes(hf_dir) == SHAPES

    adapter_dir = tmp_path / "mlx"
    adapter_dir.mkdir()
    save_file(
        fake_adapter(np.random.default_rng(4)),
        adapter_dir / "adapters.safetensors",
    )
    (adapter_dir / "adapter_config.json").write_text(
        json.dumps(
            {
                "fine_tune_type": "lora",
                "lora_parameters": {
                    "rank": RANK,
                    "scale": 20.0,
                    "dropout": 0.0,
                },
            }
        )
    )
    out = tmp_path / "peft"
    summary = to_peft(adapter_dir, hf_dir, out, "Qwen/Qwen3.5-4B")
    config = json.loads((out / "adapter_config.json").read_text())
    assert summary["pairs"] == 2
    assert config["r"] == RANK
    assert config["lora_alpha"] == 20.0 * RANK
    assert config["target_modules"] == ["down_proj", "q_proj"]
    written = load_file(out / "adapter_model.safetensors")
    assert len(written) == 4
