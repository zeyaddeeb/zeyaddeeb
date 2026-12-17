from __future__ import annotations

from pathlib import Path

import mlx.core as mx
import numpy as np
from mlx_lm import load
from mlx_lm.generate import generate_step
from mlx_lm.tuner.lora import LoRALinear


class Reference:
    def __init__(self, hf_dir: Path, adapter_dir: Path) -> None:
        self.model, self.tokenizer = load(
            str(hf_dir), adapter_path=str(adapter_dir)
        )
        self.lora = [
            m
            for _, m in self.model.named_modules()
            if isinstance(m, LoRALinear)
        ]
        if not self.lora:
            raise RuntimeError("the adapter added no LoRA layers")
        self.full = [m.scale for m in self.lora]

    def set_scale(self, factor: float) -> None:
        for module, full in zip(self.lora, self.full, strict=True):
            module.scale = full * factor

    def encode(self, text: str) -> list[int]:
        return list(self.tokenizer.encode(text))

    @property
    def eos(self) -> set[int]:
        return set(self.tokenizer.eos_token_ids)

    def logprobs(self, tokens: list[int]) -> np.ndarray:
        logits = self.model(mx.array(tokens)[None])[0].astype(mx.float32)
        rows = logits - mx.logsumexp(logits, axis=-1, keepdims=True)
        return np.array(rows)

    def greedy(self, prompt: list[int], max_tokens: int) -> list[int]:
        out: list[int] = []
        for token, _ in generate_step(
            mx.array(prompt),
            self.model,
            max_tokens=max_tokens,
            sampler=lambda x: mx.argmax(x, axis=-1),
        ):
            value = int(token)
            out.append(value)
            if value in self.eos:
                break
        return out
