from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / ".cache"
RUNS = ROOT / "runs"


@dataclass(frozen=True)
class Archive:
    name: str
    url: str
    sha256: str


LLAMA_BUILD = "b13269"

LLAMA_BINARY = Archive(
    name=f"llama-{LLAMA_BUILD}-bin-macos-arm64",
    url=(
        "https://github.com/ggml-org/llama.cpp/releases/download/"
        f"{LLAMA_BUILD}/llama-{LLAMA_BUILD}-bin-macos-arm64.tar.gz"
    ),
    sha256=(
        "49f83d844a8cdeb0466e40c6abc5cc3c360c890643d8836b3b6c498f55344aaf"
    ),
)

LLAMA_SOURCE = Archive(
    name=f"llama-{LLAMA_BUILD}-source",
    url=(
        "https://github.com/ggml-org/llama.cpp/archive/refs/tags/"
        f"{LLAMA_BUILD}.tar.gz"
    ),
    sha256=(
        "0da32fdfc51202ce86b6d6fdf26ae02289b19306f078e237780cc26c67716dd4"
    ),
)

BASE_REPO = "Qwen/Qwen3.5-4B"
BASE_REVISION = "851bf6e806efd8d0a36b00ddf55e13ccb7b8cd0a"

QWEN4_REPO = "Qwen/Qwen4-35B-A3B"
QWEN4_REVISION = "c93e56b88723044caa5fb44d752795e41f7a0cc8"
