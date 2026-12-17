from __future__ import annotations

from pathlib import Path

import numpy as np
import pytest
from mlx import nn
from safetensors.numpy import save_file

from understudy.qwen4 import footprint, predicate, stage

LINEAR = nn.Linear(64, 64)


def repo(tmp_path: Path, compat: dict[str, str]) -> Path:
    source = tmp_path / "snapshot"
    (source / "tokenizer-compat").mkdir(parents=True)
    for name in (
        "config.json",
        "generation_config.json",
        "model.safetensors.index.json",
        "model-00001-of-00002.safetensors",
        "README.md",
    ):
        (source / name).write_text("{}")
    for name, text in compat.items():
        (source / "tokenizer-compat" / name).write_text(text)
    return source


def test_stage_links_weights_config_and_compat_tokenizer(
    tmp_path: Path,
) -> None:
    source = repo(
        tmp_path, {"tokenizer.json": "{}", "chat_template.jinja": "x"}
    )
    staging = tmp_path / "staging"
    stage(source, staging)
    assert sorted(p.name for p in staging.iterdir()) == [
        "chat_template.jinja",
        "config.json",
        "generation_config.json",
        "model-00001-of-00002.safetensors",
        "model.safetensors.index.json",
        "tokenizer.json",
    ]
    assert all(p.is_symlink() for p in staging.iterdir())


@pytest.mark.parametrize("name", ["encoding_qwen4.py", "vocab.pkl"])
def test_stage_refuses_code(tmp_path: Path, name: str) -> None:
    source = repo(tmp_path, {"tokenizer.json": "{}", name: ""})
    with pytest.raises(ValueError, match="refusing"):
        stage(source, tmp_path / "staging")


def test_stage_refuses_a_name_in_both_places(tmp_path: Path) -> None:
    source = repo(tmp_path, {"config.json": "{}"})
    with pytest.raises(FileExistsError):
        stage(source, tmp_path / "staging")


def test_stage_needs_the_compat_tokenizer(tmp_path: Path) -> None:
    source = tmp_path / "snapshot"
    source.mkdir()
    with pytest.raises(FileNotFoundError):
        stage(source, tmp_path / "staging")


@pytest.mark.parametrize(
    ("path", "expected"),
    [
        ("model.layers.0.mlp.gate", False),
        ("model.layers.0.mlp.shared_expert_gate", False),
        ("model.layers.0.linear_attn.in_proj_a", False),
        ("model.layers.0.linear_attn.in_proj_b", False),
        ("model.layers.3.self_attn.indexer.index_qk_proj", False),
        ("model.layers.0.ple.key_proj", False),
        ("model.layers.0.ple.value_proj", False),
        ("model.layers.0.mlp.switch_mlp.up_proj", True),
        ("model.layers.0.mlp.switch_mlp.gate_proj", True),
        ("model.layers.0.ple.ple_embedding.ngram_embedding.3", True),
        ("model.embed_tokens", True),
    ],
)
def test_predicate(path: str, expected: bool) -> None:
    assert predicate(path, LINEAR) is expected


@pytest.mark.parametrize(
    ("path", "bits"),
    [
        ("model.layers.0.attn_hc.input_mix_weight_down", 8),
        ("model.hyper_connection_mixer.input_mix_weight_up", 8),
        ("model.layers.3.self_attn.q_proj", 8),
        ("model.layers.3.self_attn.o_proj", 8),
        ("model.layers.0.linear_attn.in_proj_qkv", 8),
        ("model.layers.0.linear_attn.in_proj_z", 8),
        ("model.layers.0.linear_attn.out_proj", 8),
        ("model.layers.0.mlp.shared_expert.gate_proj", 8),
        ("model.layers.0.mlp.shared_expert.down_proj", 8),
        ("model.layers.0.mlp.switch_mlp.down_proj", 6),
        ("lm_head", 6),
    ],
)
def test_predicate_keeps_sensitive_weights_above_four_bits(
    path: str, bits: int
) -> None:
    assert predicate(path, LINEAR) == {
        "group_size": 64,
        "bits": bits,
        "mode": "affine",
    }


def test_footprint_groups_tensor_bytes(tmp_path: Path) -> None:
    save_file(
        {
            "model.layers.2.ple.ple_embedding.0.weight": np.zeros(
                (100, 10), np.float32
            ),
            "model.layers.0.mlp.switch_mlp.up_proj.weight": np.zeros(
                (4, 8, 8), np.float32
            ),
            "model.embed_tokens.weight": np.zeros((10, 8), np.float16),
            "model.layers.0.input_layernorm.weight": np.zeros(8, np.float32),
        },
        str(tmp_path / "model.safetensors"),
    )
    assert footprint(tmp_path) == {
        "embed_tokens": 160,
        "experts": 1024,
        "ngram": 4000,
        "other": 32,
        "total": 5216,
    }
