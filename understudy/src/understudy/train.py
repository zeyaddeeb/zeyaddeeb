from __future__ import annotations

import time
import types
from dataclasses import asdict, dataclass, field
from pathlib import Path

import mlx.core as mx
from mlx_lm import load
from mlx_lm.lora import CONFIG_DEFAULTS, train_model
from mlx_lm.tuner.callbacks import TrainingCallback
from mlx_lm.tuner.datasets import CacheDataset, load_dataset

from understudy.adapter import TARGETS


@dataclass(frozen=True)
class Recipe:
    iters: int = 200
    batch_size: int = 4
    learning_rate: float = 1e-4
    rank: int = 8
    scale: float = 20.0
    num_layers: int = -1
    max_seq_length: int = 512
    seed: int = 0
    keys: tuple[str, ...] = TARGETS


@dataclass
class Meter(TrainingCallback):
    reports: list[dict[str, float]] = field(default_factory=list)
    validations: list[dict[str, float]] = field(default_factory=list)

    def on_train_loss_report(self, train_info: dict) -> None:
        self.reports.append({k: float(v) for k, v in train_info.items()})

    def on_val_loss_report(self, val_info: dict) -> None:
        self.validations.append({k: float(v) for k, v in val_info.items()})


def train_lora(
    hf_dir: Path,
    data_dir: Path,
    adapter_dir: Path,
    recipe: Recipe,
) -> dict[str, object]:
    args = types.SimpleNamespace(
        **{
            **CONFIG_DEFAULTS,
            "model": str(hf_dir),
            "train": True,
            "data": str(data_dir),
            "seed": recipe.seed,
            "num_layers": recipe.num_layers,
            "batch_size": recipe.batch_size,
            "iters": recipe.iters,
            "learning_rate": recipe.learning_rate,
            "steps_per_report": 10,
            "steps_per_eval": recipe.iters,
            "val_batches": -1,
            "save_every": recipe.iters,
            "adapter_path": str(adapter_dir),
            "max_seq_length": recipe.max_seq_length,
            "lora_parameters": {
                "rank": recipe.rank,
                "scale": recipe.scale,
                "dropout": 0.0,
                "keys": list(recipe.keys),
            },
        }
    )
    model, tokenizer = load(str(hf_dir))
    train_set, valid_set, _ = load_dataset(args, tokenizer)
    train_tokens = sum(len(tokens) for tokens, _ in CacheDataset(train_set))
    mx.reset_peak_memory()
    meter = Meter()
    start = time.perf_counter()
    train_model(args, model, train_set, valid_set, meter)
    seconds = time.perf_counter() - start
    late = meter.reports[len(meter.reports) // 2 :] or meter.reports
    return {
        "recipe": asdict(recipe),
        "train_examples": len(train_set),
        "train_set_tokens": train_tokens,
        "seconds": seconds,
        "trained_tokens": meter.reports[-1]["trained_tokens"],
        "tokens_per_second": sum(r["tokens_per_second"] for r in late)
        / len(late),
        "peak_memory_gb": mx.get_peak_memory() / 1e9,
        "first_loss": meter.reports[0]["train_loss"],
        "last_loss": meter.reports[-1]["train_loss"],
        "val_loss": [v["val_loss"] for v in meter.validations],
    }
