from __future__ import annotations

import subprocess
import sys
from pathlib import Path

from understudy.fetch import llama_source
from understudy.pins import BASE_REVISION, CACHE, LLAMA_BUILD


def _run(args: list[str], cwd: Path, log: Path) -> None:
    with log.open("wb") as out:
        done = subprocess.run(
            [sys.executable, *args],
            cwd=cwd,
            stdout=out,
            stderr=subprocess.STDOUT,
            check=False,
        )
    if done.returncode != 0:
        tail = log.read_text(errors="replace")[-2000:]
        raise RuntimeError(f"{args[0]} failed:\n{tail}")


def base_gguf(hf_dir: Path) -> Path:
    out_dir = CACHE / "gguf"
    name = f"Qwen3.5-4B-{BASE_REVISION[:8]}-{LLAMA_BUILD}-bf16.gguf"
    target = out_dir / name
    if target.exists():
        return target
    out_dir.mkdir(parents=True, exist_ok=True)
    part = target.with_suffix(".gguf.part")
    script = llama_source() / "convert_hf_to_gguf.py"
    _run(
        [
            str(script),
            str(hf_dir),
            "--outfile",
            str(part),
            "--outtype",
            "bf16",
            "--no-mtp",
        ],
        out_dir,
        out_dir / f"{name}.log",
    )
    part.rename(target)
    return target


def adapter_gguf(peft_dir: Path, hf_dir: Path, out: Path) -> Path:
    script = llama_source() / "convert_lora_to_gguf.py"
    _run(
        [
            str(script),
            str(peft_dir),
            "--base",
            str(hf_dir),
            "--outfile",
            str(out),
            "--outtype",
            "f32",
        ],
        out.parent,
        out.with_suffix(".log"),
    )
    return out
