from __future__ import annotations

import json
import shutil
import struct
from collections import defaultdict
from pathlib import Path
from typing import Any

from huggingface_hub import snapshot_download
from mlx import nn
from mlx_lm.convert import convert

from understudy.pins import CACHE, QWEN4_REPO, QWEN4_REVISION

ALLOW = [
    "*.safetensors",
    "model.safetensors.index.json",
    "config.json",
    "generation_config.json",
    "LICENSE",
    "tokenizer-compat/*",
]
TOP_LEVEL = {
    "model.safetensors.index.json",
    "config.json",
    "generation_config.json",
    "LICENSE",
}
CODE = {".py", ".pyc", ".so", ".dylib", ".pkl", ".bin"}
UNQUANTIZED = (
    "mlp.gate",
    "mlp.shared_expert_gate",
    "linear_attn.in_proj_a",
    "linear_attn.in_proj_b",
    "self_attn.indexer.index_qk_proj",
    "ple.key_proj",
    "ple.value_proj",
)
EIGHT_BIT = (
    "input_mix_weight_down",
    "input_mix_weight_up",
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "linear_attn.in_proj_qkv",
    "linear_attn.in_proj_z",
    "linear_attn.out_proj",
    "shared_expert.gate_proj",
    "shared_expert.up_proj",
    "shared_expert.down_proj",
)
SIX_BIT = ("switch_mlp.down_proj", "lm_head")
GROUPS = (
    ("ngram", "ple"),
    ("experts", "switch_mlp"),
    ("shared_expert", "shared_expert"),
    ("embed_tokens", "embed_tokens"),
    ("lm_head", "lm_head"),
    ("linear_attn", "linear_attn"),
    ("self_attn", "self_attn"),
    ("hyper_connections", "input_mix"),
)


def fetch() -> Path:
    return Path(
        snapshot_download(
            QWEN4_REPO, revision=QWEN4_REVISION, allow_patterns=ALLOW
        )
    )


def default_out(bits: int) -> Path:
    name = f"Qwen4-35B-A3B-{QWEN4_REVISION[:8]}-{bits}bit-mixed"
    return CACHE / "mlx" / name


def _link(source: Path, target: Path) -> None:
    if target.exists():
        raise FileExistsError(f"{target.name} is in both the repo and compat")
    target.symlink_to(source.resolve())


def stage(source: Path, staging: Path) -> None:
    compat = source / "tokenizer-compat"
    if not compat.is_dir():
        raise FileNotFoundError(f"{compat} is missing")
    staging.mkdir(parents=True)
    for path in sorted(source.iterdir()):
        if path.suffix == ".safetensors" or path.name in TOP_LEVEL:
            _link(path, staging / path.name)
    for path in sorted(compat.iterdir()):
        if path.suffix in CODE:
            raise ValueError(f"refusing executable or pickled file {path}")
        if path.is_file():
            _link(path, staging / path.name)


def predicate(path: str, _: nn.Module) -> bool | dict[str, Any]:
    if path.endswith(UNQUANTIZED):
        return False
    if path.endswith(EIGHT_BIT):
        return {"group_size": 64, "bits": 8, "mode": "affine"}
    if path.endswith(SIX_BIT):
        return {"group_size": 64, "bits": 6, "mode": "affine"}
    return True


def _header(path: Path) -> dict[str, Any]:
    with path.open("rb") as f:
        (size,) = struct.unpack("<Q", f.read(8))
        return json.loads(f.read(size))


def footprint(model_dir: Path) -> dict[str, int]:
    totals: dict[str, int] = defaultdict(int)
    for shard in sorted(model_dir.glob("*.safetensors")):
        for name, info in _header(shard).items():
            if name == "__metadata__":
                continue
            start, end = info["data_offsets"]
            group = next((g for g, key in GROUPS if key in name), "other")
            totals[group] += end - start
    return {**dict(sorted(totals.items())), "total": sum(totals.values())}


def quantize(
    source: Path, out: Path, *, bits: int = 4, group_size: int = 64
) -> Path:
    if (out / "config.json").exists():
        return out
    staging = out.with_name(out.name + ".staging")
    part = out.with_name(out.name + ".part")
    for leftover in (staging, part):
        if leftover.exists():
            shutil.rmtree(leftover)
    stage(source, staging)
    convert(
        str(staging),
        str(part),
        quantize=True,
        q_group_size=group_size,
        q_bits=bits,
        quant_predicate=predicate,
    )
    shutil.rmtree(staging)
    gb = {k: round(v / 1e9, 3) for k, v in footprint(part).items()}
    (part / "footprint.json").write_text(json.dumps(gb, indent=2) + "\n")
    part.rename(out)
    return out
