from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import numpy as np
from safetensors.numpy import load_file, save_file

EPS = 1e-12


@dataclass(frozen=True)
class TopKAnchor:
    indices: np.ndarray
    logprobs: np.ndarray
    tail_logprob: np.ndarray
    entropy: np.ndarray


def extract_topk_np(logprobs: np.ndarray, *, k: int = 64) -> TopKAnchor:
    if logprobs.ndim != 2:
        raise ValueError(f"expected 2D (T, V) logprobs, got {logprobs.shape}")
    lp = np.asarray(logprobs, dtype=np.float64)
    tokens, vocab = lp.shape
    kk = min(k, vocab)
    if tokens == 0:
        empty_i = np.zeros((0, kk), dtype=np.int32)
        empty_f = np.zeros((0, kk), dtype=np.float32)
        empty_t = np.zeros((0,), dtype=np.float32)
        return TopKAnchor(empty_i, empty_f, empty_t, empty_t)
    part = np.argpartition(-lp, kk - 1, axis=-1)[:, :kk]
    part_lp = np.take_along_axis(lp, part, axis=-1)
    order = np.argsort(-part_lp, axis=-1)
    indices = np.take_along_axis(part, order, axis=-1).astype(np.int32)
    top_lp = np.take_along_axis(part_lp, order, axis=-1)
    top_mass = np.exp(top_lp).sum(axis=-1)
    tail_mass = np.clip(1.0 - top_mass, EPS, 1.0)
    tail_lp = np.log(tail_mass)
    probs = np.exp(lp)
    entropy = -(probs * lp).sum(axis=-1)
    return TopKAnchor(
        indices=indices,
        logprobs=top_lp.astype(np.float32),
        tail_logprob=tail_lp.astype(np.float32),
        entropy=entropy.astype(np.float32),
    )


def merge_anchors(anchors: list[TopKAnchor]) -> TopKAnchor:
    if not anchors:
        return TopKAnchor(
            np.zeros((0, 0), dtype=np.int32),
            np.zeros((0, 0), dtype=np.float32),
            np.zeros((0,), dtype=np.float32),
            np.zeros((0,), dtype=np.float32),
        )
    return TopKAnchor(
        indices=np.concatenate([a.indices for a in anchors], axis=0),
        logprobs=np.concatenate([a.logprobs for a in anchors], axis=0),
        tail_logprob=np.concatenate([a.tail_logprob for a in anchors], axis=0),
        entropy=np.concatenate([a.entropy for a in anchors], axis=0),
    )


def kl_and_entropy_np(
    anchor: TopKAnchor, cand_logprobs: np.ndarray
) -> tuple[float, float, int]:
    if cand_logprobs.ndim != 2:
        raise ValueError(
            f"expected 2D (T, V) candidate logprobs, got {cand_logprobs.shape}"
        )
    tokens = anchor.indices.shape[0]
    if cand_logprobs.shape[0] != tokens:
        raise ValueError(
            f"token count mismatch: anchor={tokens}, "
            f"candidate={cand_logprobs.shape[0]}"
        )
    if tokens == 0:
        return (0.0, 0.0, 0)
    cand_lp = np.asarray(cand_logprobs, dtype=np.float64)
    base_lp = anchor.logprobs.astype(np.float64)
    base_p = np.exp(base_lp)
    base_tail_lp = anchor.tail_logprob.astype(np.float64)
    base_tail_p = np.clip(1.0 - base_p.sum(axis=-1), 0.0, 1.0)

    cand_top_lp = np.take_along_axis(cand_lp, anchor.indices, axis=-1)
    cand_top_mass = np.exp(cand_top_lp).sum(axis=-1)
    cand_tail_lp = np.log(np.clip(1.0 - cand_top_mass, EPS, 1.0))

    kl_tok = (base_p * (base_lp - cand_top_lp)).sum(axis=-1)
    kl_tok += base_tail_p * (base_tail_lp - cand_tail_lp)
    kl_tok = np.maximum(kl_tok, 0.0)

    cand_p = np.exp(cand_lp)
    cand_entropy = -(cand_p * cand_lp).sum(axis=-1)
    entropy_delta = cand_entropy - anchor.entropy.astype(np.float64)
    return (float(kl_tok.sum()), float(entropy_delta.sum()), tokens)


def save_topk_anchors(path: Path, by_kind: dict[str, TopKAnchor]) -> None:
    tensors: dict[str, np.ndarray] = {}
    for kind, anchor in by_kind.items():
        tensors[f"{kind}.indices"] = anchor.indices
        tensors[f"{kind}.logprobs"] = anchor.logprobs
        tensors[f"{kind}.tail_logprob"] = anchor.tail_logprob
        tensors[f"{kind}.entropy"] = anchor.entropy
    path.parent.mkdir(parents=True, exist_ok=True)
    save_file(tensors, str(path))


def load_topk_anchors(path: Path) -> dict[str, TopKAnchor]:
    raw = load_file(str(path))
    kinds = sorted({key.split(".", 1)[0] for key in raw})
    return {
        kind: TopKAnchor(
            indices=raw[f"{kind}.indices"],
            logprobs=raw[f"{kind}.logprobs"],
            tail_logprob=raw[f"{kind}.tail_logprob"],
            entropy=raw[f"{kind}.entropy"],
        )
        for kind in kinds
    }
