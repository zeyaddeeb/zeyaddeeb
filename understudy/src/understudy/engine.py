from __future__ import annotations

import copy
import json
import math
import random
import secrets
import time
from collections.abc import Generator, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import mlx.core as mx
import mlx.optimizers as optim
import numpy as np
from mlx import nn
from mlx.utils import tree_flatten, tree_map, tree_unflatten
from mlx_lm import load
from mlx_lm.generate import stream_generate
from mlx_lm.models.cache import LRUPromptCache, make_prompt_cache
from mlx_lm.sample_utils import make_logits_processors, make_sampler
from mlx_lm.tuner.trainer import default_loss, iterate_batches
from mlx_lm.tuner.utils import linear_to_lora_layers

from understudy.anatomy import (
    ROUTED_EXPERT_TARGETS,
    detect_mtp,
    load_expert_mask,
    present_groups,
    preset_targets,
    vector_wise_candidates,
)
from understudy.anatomy_mlx import apply_expert_mask_lora, scale_by_group
from understudy.checks import Check
from understudy.data import (
    Example,
    RowMeta,
    fingerprint,
    load_kinds,
    load_split,
    load_split_meta,
    mix_replay,
    read_jsonl,
    tokenize,
)
from understudy.diff import diff_token_weights, has_diff_signal
from understudy.drift import TopKAnchor
from understudy.gate import (
    STRENGTHS,
    Trial,
    judge,
    next_candidate,
    next_strength,
    settle,
)
from understudy.recurrence import speed_up_training
from understudy.schema import Message, TrainSpec
from understudy.stats import paired_evalue
from understudy.text import ThinkSplitter
from understudy.worker import Chunk, GenerationJob, Outcome, Progress

PENALTY_CONTEXT = 256
CACHE_ENTRIES = 64
SNAPSHOT_MIN = 512
PREFILL_STEP = 2048
SERVING = "serving"
TRIAL = "candidate_valid"

CALL_NAME = "tool_name_goes_here"
EFFORTS = {
    "minimal": "low",
    "low": "low",
    "medium": "high",
    "high": "high",
    "xhigh": "xhigh",
}

Params = dict[str, mx.array]


def _parse_saved_expert_mask(
    path: Path, metadata: dict[str, str] | None
) -> dict[str, list[int]]:
    if not metadata or "expert_mask" not in metadata:
        return {}
    try:
        raw = json.loads(metadata["expert_mask"])
    except ValueError as error:
        raise ValueError(
            f"{path} has unreadable expert_mask metadata"
        ) from error
    if not isinstance(raw, dict):
        raise ValueError(f"{path} has invalid expert_mask metadata")
    return {
        str(layer): sorted(int(e) for e in ids)
        for layer, ids in sorted(raw.items(), key=lambda pair: int(pair[0]))
    }


def checked_loss(phase: str, loss: float, tokens: int) -> float:
    if tokens <= 0:
        raise ValueError(f"{phase} has no scored tokens")
    if not math.isfinite(loss):
        raise ValueError(f"{phase} loss is not finite")
    return loss


def input_width(lora_a: mx.array) -> int:
    return lora_a.shape[0] if lora_a.ndim == 2 else lora_a.shape[-1]


def scaled(params: Params, strength: float) -> Params:
    if strength == 1.0:
        return params
    weaker = {
        k: v * strength if k.endswith("lora_b") else v
        for k, v in params.items()
    }
    mx.eval(weaker)
    return weaker


def eval_batches(
    dataset: list[Example], size: int, max_seq_length: int
) -> Iterator[tuple[mx.array, mx.array]]:
    ordered = sorted(dataset, key=lambda example: len(example[0]))
    for at in range(0, len(ordered), size):
        chunk = ordered[at : at + size]
        yield from iterate_batches(chunk, len(chunk), max_seq_length)


@dataclass(frozen=True)
class Rendered:
    prompt: list[int]
    thinking: bool
    opening: str = ""


def checkpoint_when_training(cls: type[nn.Module]) -> None:
    if getattr(cls, "_understudy_checkpoint", False):
        return
    original = cls.__call__

    def call(self: nn.Module, x: mx.array, *args: Any, **kwargs: Any) -> Any:
        if not self.training:
            return original(self, x, *args, **kwargs)

        def inner(params: Any, hidden: mx.array) -> Any:
            self.update(params)
            return original(self, hidden, *args, **kwargs)

        return mx.checkpoint(inner)(self.trainable_parameters(), x)

    cls.__call__ = call
    cls._understudy_checkpoint = True


class MlxEngine:
    def __init__(
        self,
        model_dir: Path,
        model_id: str,
        *,
        rank: int = 8,
        scale: float = 20.0,
        memory_limit_gb: float | None = None,
        cache_gb: float = 8.0,
        lora_preset: str = "default",
        expert_mask: Path | None = None,
    ) -> None:
        if memory_limit_gb is not None:
            mx.set_memory_limit(int(memory_limit_gb * 1e9))
        info = mx.device_info()
        mx.set_wired_limit(int(info["max_recommended_working_set_size"]))
        speed_up_training()
        started = time.perf_counter()
        self.model, self.tokenizer = load(str(model_dir))
        self.load_seconds = time.perf_counter() - started
        self.model_dir = model_dir
        self.model_id = model_id
        self.rank = rank
        self.scale = scale
        self.lora_preset = lora_preset
        self.expert_mask_path = expert_mask
        self._expert_mask: dict[str, list[int]] = {}
        self.mtp_info = detect_mtp(model_dir)
        present = set()
        for layer in self.model.layers:
            present.update(name for name, _ in layer.named_modules())
        requested = preset_targets(lora_preset)
        routed = set(ROUTED_EXPERT_TARGETS)
        self.keys = [k for k in requested if k in present and k not in routed]
        want_routed = expert_mask is not None or any(
            k in routed for k in requested
        )
        self.model.freeze()
        if self.keys:
            linear_to_lora_layers(
                self.model,
                len(self.model.layers),
                {
                    "rank": rank,
                    "scale": scale,
                    "dropout": 0.0,
                    "keys": self.keys,
                },
            )
        self.masked_experts = 0
        if want_routed:
            if expert_mask is None:
                raise ValueError(
                    "routed_experts preset requires --expert-mask"
                )
            mask_map = load_expert_mask(expert_mask)
            self._expert_mask = {
                str(layer): sorted(ids)
                for layer, ids in sorted(mask_map.items())
            }
            self.masked_experts = apply_expert_mask_lora(
                self.model,
                mask_map,
                rank=rank,
                scale=scale,
            )
            self.keys = [*self.keys, *[k for k in requested if k in routed]]
        if not self.keys:
            raise RuntimeError("none of the LoRA targets exist in this model")
        self.model.eval()
        for cls in {type(layer) for layer in self.model.layers}:
            checkpoint_when_training(cls)
        self._base: Params = {
            k: mx.zeros_like(v) if k.endswith("lora_b") else v
            for k, v in self._lora().items()
        }
        mx.eval(self._base)
        self._serving: Params = self._base
        self._installed: Params | None = None
        self._install(self._serving)
        template = getattr(self.tokenizer, "chat_template", None) or ""
        self.efforts = "reasoning_effort" in template
        self.cache_bytes = int(cache_gb * 1e9)
        self.prompt_cache = self._empty_cache()
        self.tool_markers = (
            (self.tokenizer.tool_call_start, self.tokenizer.tool_call_end)
            if self.tokenizer.has_tool_calling
            else None
        )
        has = getattr(self.tokenizer, "has_thinking", False)
        self.think_start = self.tokenizer.think_start if has else "<think>"
        self.think_end = self.tokenizer.think_end if has else "</think>"

    def _lora(self) -> Params:
        return dict(tree_flatten(self.model.trainable_parameters()))

    def _install(self, params: Params) -> None:
        if self._installed is params:
            return
        self.model.update(tree_unflatten(list(params.items())))
        self._installed = params

    def fresh(self) -> Params:
        params: Params = {}
        for key, value in self._base.items():
            if key.endswith("lora_a"):
                bound = 1.0 / math.sqrt(input_width(value))
                params[key] = mx.random.uniform(
                    low=-bound, high=bound, shape=value.shape
                )
            else:
                params[key] = mx.zeros_like(value)
        mx.eval(params)
        return params

    def _empty_cache(self) -> LRUPromptCache:
        return LRUPromptCache(
            max_size=CACHE_ENTRIES, max_bytes=self.cache_bytes
        )

    def render(
        self,
        messages: list[Message],
        thinking: bool,
        effort: str | None,
        tools: list[dict[str, Any]] | None = None,
        required: bool = False,
    ) -> Rendered:
        kwargs: dict[str, Any] = {"enable_thinking": thinking}
        if thinking and self.efforts and effort in EFFORTS:
            kwargs["reasoning_effort"] = EFFORTS[effort]
        if tools:
            kwargs["tools"] = tools
        history = [m.template() for m in messages]
        text = self.tokenizer.apply_chat_template(
            history,
            add_generation_prompt=True,
            tokenize=False,
            **kwargs,
        )
        thinks = text.rstrip().endswith(self.think_start)
        opening = ""
        if required and tools and not thinks:
            opening = self._opening(history, tools, kwargs)
        prompt = list(
            self.tokenizer.encode(text + opening, add_special_tokens=False)
        )
        return Rendered(prompt, thinks, opening)

    def _opening(
        self,
        history: list[dict[str, Any]],
        tools: list[dict[str, Any]],
        kwargs: dict[str, Any],
    ) -> str:
        call = {
            "type": "function",
            "function": {"name": CALL_NAME, "arguments": {}},
        }
        text = self.tokenizer.apply_chat_template(
            [
                *history,
                {"role": "assistant", "content": "", "tool_calls": [call]},
            ],
            add_generation_prompt=False,
            tokenize=False,
            **kwargs,
        )
        end = text.rindex(CALL_NAME)
        start = text.rindex(self.tokenizer.tool_call_start, 0, end)
        name = tools[0]["function"]["name"] if len(tools) == 1 else ""
        return text[start:end] + name

    def parse_tool(
        self, text: str, tools: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        return self.tokenizer.tool_parser(text.strip(), tools)

    def sample(
        self,
        params: Params,
        prompt: str,
        limit: int,
        tools: list[dict[str, Any]] | None = None,
    ) -> str:
        rendered = self.render(
            [Message(role="user", content=prompt)], False, None, tools
        )
        try:
            self._install(params)
            self.model.eval()
            splitter = ThinkSplitter(
                self.think_start,
                self.think_end,
                thinking=rendered.thinking,
            )
            parts = [
                splitter.feed(chunk.text).content
                for chunk in stream_generate(
                    self.model,
                    self.tokenizer,
                    rendered.prompt,
                    max_tokens=limit,
                    sampler=make_sampler(0.0),
                )
            ]
            parts.append(splitter.flush().content)
            return "".join(parts).strip()
        finally:
            self._install(self._serving)

    def _prefill(self, cache: list[Any], tokens: list[int]) -> None:
        for at in range(0, len(tokens), PREFILL_STEP):
            self.model(
                mx.array(tokens[at : at + PREFILL_STEP])[None], cache=cache
            )
            mx.eval([c.state for c in cache])
            mx.clear_cache()

    def stream(self, job: GenerationJob) -> Generator[Chunk]:
        started = time.perf_counter()
        self._install(self._serving)
        self.model.eval()
        s = job.sampling
        if s.seed is not None:
            mx.random.seed(s.seed)
        sampler = make_sampler(s.temperature, s.top_p, s.min_p, top_k=s.top_k)
        processors = make_logits_processors(
            repetition_penalty=s.repetition_penalty,
            presence_penalty=s.presence_penalty,
            presence_context_size=PENALTY_CONTEXT,
            frequency_penalty=s.frequency_penalty,
            frequency_context_size=PENALTY_CONTEXT,
        )
        head = job.prompt[:-1]
        cache, rest = self.prompt_cache.fetch_nearest_cache(SERVING, head)
        if cache is None:
            cache = make_prompt_cache(self.model)
        cached = len(head) - len(rest)
        rest = job.prompt[cached:]
        if len(rest) > SNAPSHOT_MIN:
            self._prefill(cache, rest[:-1])
            self.prompt_cache.insert_cache(SERVING, head, copy.deepcopy(cache))
            rest = rest[-1:]
        tokens = list(job.prompt)
        prompt_tps = 0.0
        generator = stream_generate(
            self.model,
            self.tokenizer,
            rest,
            max_tokens=job.max_tokens,
            sampler=sampler,
            logits_processors=processors,
            prompt_cache=cache,
        )
        failed = False
        try:
            for response in generator:
                if not prompt_tps:
                    seconds = time.perf_counter() - started
                    prompt_tps = (len(job.prompt) - cached) / max(
                        seconds, 1e-9
                    )
                tokens.append(response.token)
                yield Chunk(
                    response.text,
                    response.generation_tokens,
                    response.finish_reason,
                    prompt_tps,
                    response.generation_tps,
                    cached,
                )
        except GeneratorExit:
            raise
        except BaseException:
            failed = True
            raise
        finally:
            generator.close()
            if not failed:
                self.prompt_cache.insert_cache(SERVING, tokens, cache)

    def session(self, spec: TrainSpec, serving: Params) -> MlxSession:
        return MlxSession(self, spec, serving)

    def resume(
        self,
        spec: TrainSpec,
        serving: Params,
        folder: Path,
        state: dict[str, Any],
    ) -> MlxSession:
        return MlxSession.restore(self, spec, serving, folder, state)

    def serve(self, params: Params) -> None:
        self._serving = params
        self._install(params)
        self.prompt_cache = self._empty_cache()

    def serving(self) -> Params:
        return self._serving

    def base(self) -> Params:
        return self._base

    def save(self, params: Params, path: Path) -> None:
        metadata = {
            "rank": str(self.rank),
            "scale": str(self.scale),
            "keys": json.dumps(self.keys),
            "lora_preset": self.lora_preset,
        }
        if self._expert_mask:
            metadata["expert_mask"] = json.dumps(self._expert_mask)
        mx.save_safetensors(str(path), params, metadata=metadata)

    def load(self, path: Path) -> Params:
        params, metadata = mx.load(str(path), return_metadata=True)
        expected = {k: v.shape for k, v in self._base.items()}
        got = {k: v.shape for k, v in params.items()}
        if got != expected:
            missing = sorted(set(expected) - set(got))[:3]
            extra = sorted(set(got) - set(expected))[:3]
            raise ValueError(
                f"{path} does not fit this model and LoRA config "
                f"(missing {missing}, unexpected {extra})"
            )
        saved_mask = _parse_saved_expert_mask(path, metadata)
        if saved_mask != self._expert_mask:
            raise ValueError(
                f"{path} expert mask does not match this server's expert mask"
            )
        return params

    def describe(self) -> dict[str, Any]:
        lora = sum(v.size for v in self._base.values())
        return {
            "model_dir": str(self.model_dir),
            "load_seconds": round(self.load_seconds, 2),
            "rank": self.rank,
            "scale": self.scale,
            "lora_preset": self.lora_preset,
            "keys": self.keys,
            "masked_experts": self.masked_experts,
            "lora_parameters": lora,
            "mtp": self.mtp_info,
            "active_memory_gb": round(mx.get_active_memory() / 1e9, 2),
            "peak_memory_gb": round(mx.get_peak_memory() / 1e9, 2),
            "prompt_cache": {
                "entries": len(self.prompt_cache),
                "gb": round(self.prompt_cache.nbytes / 1e9, 2),
                "limit_gb": round(self.cache_bytes / 1e9, 2),
            },
            "tool_calling": self.tool_markers is not None,
        }


def combine_preference(
    pos: mx.array,
    neg: mx.array,
    pos_grads: Any,
    neg_grads: Any,
    weight: float,
    *,
    beta: float = 1.0,
    margin: float = 0.0,
    ref_delta: float = 0.0,
) -> tuple[mx.array, Any]:
    delta = (pos - neg) - ref_delta + margin
    scaled_delta = beta * delta
    scale = weight * beta * mx.sigmoid(scaled_delta)
    loss = pos + weight * mx.logaddexp(0.0, scaled_delta)
    grads = tree_map(
        lambda p, n: (1.0 + scale) * p - scale * n,
        pos_grads,
        neg_grads,
    )
    return loss, grads


def _masked_ce_and_logits(
    model: nn.Module, batch: mx.array, lengths: mx.array
) -> tuple[mx.array, mx.array, mx.array, mx.array]:
    inputs = batch[:, :-1]
    targets = batch[:, 1:]
    logits = model(inputs)
    steps = mx.arange(1, targets.shape[1] + 1)
    mask = mx.logical_and(steps >= lengths[:, 0:1], steps <= lengths[:, 1:])
    ce = nn.losses.cross_entropy(logits, targets).astype(mx.float32) * mask
    return ce, mask, logits, targets


def weighted_span_loss(
    model: nn.Module,
    batch: mx.array,
    lengths: mx.array,
    token_weights: mx.array | None = None,
) -> tuple[mx.array, mx.array]:
    ce, mask, _, _ = _masked_ce_and_logits(model, batch, lengths)
    ntoks = mask.sum()
    if token_weights is None:
        return ce.sum() / ntoks, ntoks
    w = token_weights.astype(mx.float32) * mask
    denom = w.sum()
    safe_denom = mx.maximum(denom, 1e-12)
    return (ce * w).sum() / safe_denom, denom


def _iter_masked_chunks(
    array: mx.array, mask_np: np.ndarray, chunk: int
) -> Iterator[mx.array]:
    for b in range(mask_np.shape[0]):
        idx = np.flatnonzero(mask_np[b])
        for start in range(0, idx.size, chunk):
            yield array[b, mx.array(idx[start : start + chunk])]


def _extract_topk_mx(
    logits: mx.array, mask: mx.array, k: int, *, chunk: int = 128
) -> TopKAnchor:
    mx.eval(mask)
    mask_np = np.asarray(mask)
    tokens = int(mask_np.sum())
    vocab = int(logits.shape[-1])
    kk = min(k, vocab)
    if tokens == 0:
        empty_i = np.zeros((0, kk), dtype=np.int32)
        empty_f = np.zeros((0, kk), dtype=np.float32)
        empty_t = np.zeros((0,), dtype=np.float32)
        return TopKAnchor(empty_i, empty_f, empty_t, empty_t)
    indices_parts: list[np.ndarray] = []
    lp_parts: list[np.ndarray] = []
    tail_parts: list[np.ndarray] = []
    ent_parts: list[np.ndarray] = []
    for raw_rows in _iter_masked_chunks(logits, mask_np, chunk):
        rows = raw_rows.astype(mx.float32)
        rows = rows - mx.logsumexp(rows, axis=-1, keepdims=True)
        part = mx.argpartition(-rows, kk - 1, axis=-1)[:, :kk]
        part_lp = mx.take_along_axis(rows, part, axis=-1)
        order = mx.argsort(-part_lp, axis=-1)
        idx = mx.take_along_axis(part, order, axis=-1).astype(mx.int32)
        top_lp = mx.take_along_axis(part_lp, order, axis=-1)
        tail_mass = mx.clip(1.0 - mx.exp(top_lp).sum(axis=-1), 1e-12, 1.0)
        tail_lp = mx.log(tail_mass)
        entropy = -(mx.exp(rows) * rows).sum(axis=-1)
        mx.eval(idx, top_lp, tail_lp, entropy)
        indices_parts.append(np.asarray(idx, dtype=np.int32))
        lp_parts.append(np.asarray(top_lp, dtype=np.float32))
        tail_parts.append(np.asarray(tail_lp, dtype=np.float32))
        ent_parts.append(np.asarray(entropy, dtype=np.float32))
    return TopKAnchor(
        indices=np.concatenate(indices_parts, axis=0),
        logprobs=np.concatenate(lp_parts, axis=0),
        tail_logprob=np.concatenate(tail_parts, axis=0),
        entropy=np.concatenate(ent_parts, axis=0),
    )


def _kl_entropy_mx(
    anchor: TopKAnchor, logits: mx.array, mask: mx.array, *, chunk: int = 128
) -> tuple[float, float, int]:
    tokens = int(anchor.indices.shape[0])
    if tokens == 0:
        return (0.0, 0.0, 0)
    mx.eval(mask)
    total_kl = 0.0
    total_ent = 0.0
    offset = 0
    for raw_rows in _iter_masked_chunks(logits, np.asarray(mask), chunk):
        end = offset + int(raw_rows.shape[0])
        rows = raw_rows.astype(mx.float32)
        rows = rows - mx.logsumexp(rows, axis=-1, keepdims=True)
        idx_mx = mx.array(anchor.indices[offset:end], dtype=mx.int32)
        base_lp = mx.array(anchor.logprobs[offset:end], dtype=mx.float32)
        base_p = mx.exp(base_lp)
        base_tail_lp = mx.array(
            anchor.tail_logprob[offset:end], dtype=mx.float32
        )
        base_tail_p = mx.clip(1.0 - base_p.sum(axis=-1), 0.0, 1.0)
        cand_top_lp = mx.take_along_axis(rows, idx_mx, axis=-1)
        cand_top_mass = mx.exp(cand_top_lp).sum(axis=-1)
        cand_tail_lp = mx.log(mx.clip(1.0 - cand_top_mass, 1e-12, 1.0))
        kl_tok = (base_p * (base_lp - cand_top_lp)).sum(axis=-1)
        kl_tok = mx.maximum(
            kl_tok + base_tail_p * (base_tail_lp - cand_tail_lp), 0.0
        )
        cand_ent = -(mx.exp(rows) * rows).sum(axis=-1)
        ent_delta = cand_ent - mx.array(
            anchor.entropy[offset:end], dtype=mx.float32
        )
        kl_sum = kl_tok.sum()
        ent_sum = ent_delta.sum()
        mx.eval(kl_sum, ent_sum)
        total_kl += float(kl_sum.item())
        total_ent += float(ent_sum.item())
        offset = end
    return (total_kl, total_ent, tokens)


def _kl_from_base(
    logits: mx.array, base_lp: mx.array, mask: mx.array
) -> mx.array:
    lp = logits.astype(mx.float32)
    cand_lp = lp - mx.logsumexp(lp, axis=-1, keepdims=True)
    base_p = mx.exp(base_lp)
    kl = (base_p * (base_lp - cand_lp)).sum(axis=-1) * mask
    return kl.sum() / mx.maximum(mask.sum(), 1e-12)


def paired_batches(
    examples: list[Example], negatives: dict[int, Example], spec: TrainSpec
) -> Iterator[tuple[mx.array, ...]]:
    rng = random.Random(spec.seed)
    order = list(range(len(examples)))
    while True:
        rng.shuffle(order)
        for i in order:
            batch = next(eval_batches([examples[i]], 1, spec.max_seq_length))
            if i in negatives:
                other = next(
                    eval_batches([negatives[i]], 1, spec.max_seq_length)
                )
                yield (*batch, *other)
            else:
                yield batch


@dataclass(frozen=True)
class TrainItem:
    batch: tuple[mx.array, mx.array]
    weight: float = 1.0
    negative: tuple[mx.array, mx.array] | None = None
    chosen_diff: mx.array | None = None
    rejected_diff: mx.array | None = None


def _padded_target_weights(raw: list[float], batch_width: int) -> mx.array:
    target_len = batch_width - 1
    trimmed = raw[1 : 1 + target_len]
    if len(trimmed) < target_len:
        trimmed = trimmed + [0.0] * (target_len - len(trimmed))
    return mx.array([trimmed], dtype=mx.float32)


def training_stream(
    examples: list[Example],
    negatives: dict[int, Example],
    weights: list[float],
    spec: TrainSpec,
) -> Iterator[TrainItem]:
    rng = random.Random(spec.seed)
    order = list(range(len(examples)))
    while True:
        rng.shuffle(order)
        for i in order:
            chosen_ex = examples[i]
            batch = next(eval_batches([chosen_ex], 1, spec.max_seq_length))
            neg_batch = None
            chosen_w = None
            rejected_w = None
            if i in negatives:
                neg_ex = negatives[i]
                neg_batch = next(
                    eval_batches([neg_ex], 1, spec.max_seq_length)
                )
                if spec.preference_mode == "diff":
                    c_raw, r_raw = diff_token_weights(
                        chosen_ex[0],
                        chosen_ex[1],
                        neg_ex[0],
                        neg_ex[1],
                    )
                    if has_diff_signal(c_raw) and has_diff_signal(r_raw):
                        chosen_w = _padded_target_weights(
                            c_raw, int(batch[0].shape[1])
                        )
                        rejected_w = _padded_target_weights(
                            r_raw, int(neg_batch[0].shape[1])
                        )
            yield TrainItem(
                batch=batch,
                weight=weights[i],
                negative=neg_batch,
                chosen_diff=chosen_w,
                rejected_diff=rejected_w,
            )


def _needs_single_stream(spec: TrainSpec, weights: list[float]) -> bool:
    return (
        bool(spec.preference_weight)
        or bool(spec.kl_anchor_weight)
        or any(w != 1.0 for w in weights)
    )


class MlxSession:
    def __init__(
        self, engine: MlxEngine, spec: TrainSpec, serving: Params
    ) -> None:
        self.engine = engine
        self.spec = spec
        self.serving = serving
        for name in ("train", "valid", "general"):
            if not (spec.data / f"{name}.jsonl").exists():
                raise FileNotFoundError(f"{spec.data / name}.jsonl is missing")
        self.data = fingerprint(spec.data)
        path = spec.data / "checks.jsonl"
        self.checks = (
            [Check.model_validate(r) for r in read_jsonl(path)]
            if path.exists()
            else []
        )
        self.checked = 0
        self.failures: list[str] = []
        self._load_data(spec, engine.tokenizer)
        mx.random.seed(spec.seed)
        self.params = self.candidate = engine.fresh()
        self.optimizer = optim.Adam(learning_rate=spec.learning_rate)
        self.loss_and_grad = nn.value_and_grad(engine.model, default_loss)
        self._init_stream(spec, engine.tokenizer)
        self._init_eval(spec)
        mx.reset_peak_memory()

    def _load_data(self, spec: TrainSpec, tokenizer: Any) -> None:
        self.train = load_split(spec.data / "train.jsonl", tokenizer)
        train_meta = load_split_meta(spec.data / "train.jsonl")
        replay = spec.data / "replay.jsonl"
        self.replay = mix_replay(
            len(self.train),
            load_split(replay, tokenizer) if replay.exists() else [],
            spec.replay_share,
            spec.seed,
        )
        self.train += self.replay
        self._train_weights = [m.weight for m in train_meta] + [1.0] * len(
            self.replay
        )
        self.valid = load_split(spec.data / "valid.jsonl", tokenizer)
        valid_meta = load_split_meta(spec.data / "valid.jsonl")
        if len(valid_meta) != len(self.valid):
            valid_meta = [RowMeta()] * len(self.valid)
        order = sorted(
            range(len(self.valid)), key=lambda i: len(self.valid[i][0])
        )
        self._valid_prospective = [valid_meta[i].prospective for i in order]
        self.kinds = load_kinds(spec.data / "general.jsonl", tokenizer)
        if len(self.train) < spec.batch_size:
            raise ValueError("fewer training examples than the batch size")

    def _init_stream(self, spec: TrainSpec, tokenizer: Any) -> None:
        self.negatives: dict[int, Example] = {}
        if spec.preference_weight:
            for i, row in enumerate(read_jsonl(spec.data / "train.jsonl")):
                if "rejected" in row:
                    messages = [*row["messages"][:-1], row["rejected"]]
                    self.negatives[i] = tokenize(
                        row | {"messages": messages}, tokenizer
                    )
        self._single_stream = _needs_single_stream(spec, self._train_weights)
        if self._single_stream:
            self.batches: Iterator[Any] = training_stream(
                self.train, self.negatives, self._train_weights, spec
            )
        else:
            self.batches = iterate_batches(
                self.train,
                spec.batch_size,
                spec.max_seq_length,
                loop=True,
                seed=spec.seed,
            )

    def _init_eval(self, spec: TrainSpec) -> None:
        self.plan: list[tuple[str, list[Example], str]] = [
            ("serving_valid", self.valid, "serving"),
            *((f"base_{k}", rows, "base") for k, rows in self.kinds.items()),
            (TRIAL, self.valid, "candidate"),
            *(
                (f"candidate_{k}", rows, "candidate")
                for k, rows in self.kinds.items()
            ),
        ]
        self.trials: list[Trial] = []
        self.strength = STRENGTHS[0]
        self._scale_plan: list[dict[str, float]] | None = (
            vector_wise_candidates(present_groups(self.params))
            if spec.scaling_mode == "vector"
            else None
        )
        self._active_group_scales: dict[str, float] | None = (
            dict(self._scale_plan[0]) if self._scale_plan else None
        )
        self._trial_budget = (
            len(self._scale_plan) if self._scale_plan else len(STRENGTHS)
        )
        self.phase = "train"
        self.done = 0
        self.losses: list[float] = []
        self.trained_tokens = 0
        self.train_seconds = 0.0
        self.results: dict[str, float] = {}
        self._valid_losses: dict[str, list[float]] = {}
        self._base_anchors: dict[str, list[TopKAnchor]] = {}
        self._kl: dict[str, float] = {}
        self._entropy_delta: dict[str, float] = {}
        self._eval: Iterator[tuple[mx.array, mx.array]] | None = None
        self._sum = 0.0
        self._count = 0
        self._batch_idx = 0
        self._kl_sum = 0.0
        self._ent_sum = 0.0
        self._kl_count = 0

    @classmethod
    def restore(
        cls,
        engine: MlxEngine,
        spec: TrainSpec,
        serving: Params,
        folder: Path,
        state: dict[str, Any],
    ) -> MlxSession:
        session = cls(engine, spec, serving)
        if session.data != state["data"]:
            raise ValueError("the training data changed since the checkpoint")
        params_file, optimizer_file = state["files"]
        session.params = session.candidate = engine.load(folder / params_file)
        saved = mx.load(str(folder / optimizer_file))
        session.optimizer.state = tree_unflatten(list(saved.items()))
        session.done = state["step"]
        session.losses = list(state["losses"])
        session.trained_tokens = state["trained_tokens"]
        session.train_seconds = state["train_seconds"]
        for _ in range(session.done):
            next(session.batches)
        if state["trained"]:
            session.phase = session.plan[0][0]
        return session

    def checkpoint(self, folder: Path) -> dict[str, Any]:
        tag = f"{self.done:06d}-{secrets.token_hex(2)}"
        files = [f"params-{tag}.safetensors", f"optimizer-{tag}.safetensors"]
        self.engine.save(self.params, folder / files[0])
        mx.save_safetensors(
            str(folder / files[1]), dict(tree_flatten(self.optimizer.state))
        )
        return {
            "step": self.done,
            "trained": self.phase != "train",
            "losses": self.losses,
            "trained_tokens": self.trained_tokens,
            "train_seconds": self.train_seconds,
            "files": files,
            "data": self.data,
        }

    def describe(self) -> dict[str, Any]:
        recent = self.losses[-10:]
        return {
            "phase": self.phase,
            "step": self.done,
            "iters": self.spec.iters,
            "loss": sum(recent) / len(recent) if recent else None,
            "tokens_per_second": self.trained_tokens / self.train_seconds
            if self.train_seconds
            else None,
            "peak_memory_gb": round(mx.get_peak_memory() / 1e9, 2),
            "strength": self.strength,
        }

    def close(self) -> None:
        self._eval = None
        self.engine._install(self.engine.serving())
        self.engine.model.eval()
        mx.clear_cache()

    def step(self) -> Progress | Outcome:
        if self.phase == "behavior":
            check = self.checks[self.checked]
            self.checked += 1
            if not check.passes(self.engine, self.candidate):
                self.failures.append(
                    f"{check.kind} check {self.checked} failed"
                )
            if self.checked == len(self.checks):
                return self._settle()
            return Progress(self.phase, self.checked, len(self.checks))
        if self.phase == "train":
            self._train_step()
            if self.done < self.spec.iters:
                return Progress("train", self.done, self.spec.iters)
            self.params = self.candidate = self.engine._lora()
            self.phase = self.plan[0][0]
            return Progress(self.phase, 0, 0)
        return self._eval_step()

    def _base_reference(
        self,
        item: TrainItem,
    ) -> tuple[mx.array | None, float]:
        engine = self.engine
        model = engine.model
        base_lp: mx.array | None = None
        ref_delta = 0.0
        need_kl = self.spec.kl_anchor_weight > 0.0
        need_ref = self.spec.preference_ref and item.negative is not None
        if not (need_kl or need_ref):
            return None, 0.0
        engine._install(engine.base())
        model.eval()
        chosen, spans = item.batch
        ce, mask, logits, _ = _masked_ce_and_logits(model, chosen, spans)
        if need_kl:
            lp = logits.astype(mx.float32)
            base_lp = mx.stop_gradient(
                lp - mx.logsumexp(lp, axis=-1, keepdims=True)
            )
            mx.eval(base_lp)
        if need_ref:
            ref_delta = self._ref_margin(model, item, ce, mask)
        engine._install(self.params)
        model.train()
        return base_lp, ref_delta

    def _ref_margin(
        self,
        model: nn.Module,
        item: TrainItem,
        chosen_ce: mx.array,
        chosen_mask: mx.array,
    ) -> float:
        pos_w = (
            item.chosen_diff.astype(mx.float32) * chosen_mask
            if item.chosen_diff is not None
            else chosen_mask
        )
        pos_ref = float(
            ((chosen_ce * pos_w).sum() / mx.maximum(pos_w.sum(), 1e-12)).item()
        )
        negative = item.negative
        assert negative is not None
        neg_ce, neg_mask, _, _ = _masked_ce_and_logits(model, *negative)
        neg_w = (
            item.rejected_diff.astype(mx.float32) * neg_mask
            if item.rejected_diff is not None
            else neg_mask
        )
        neg_ref = float(
            ((neg_ce * neg_w).sum() / mx.maximum(neg_w.sum(), 1e-12)).item()
        )
        return pos_ref - neg_ref

    def _diff_item_step(
        self,
        item: TrainItem,
        base_lp: mx.array | None,
        ref_delta: float,
    ) -> tuple[mx.array, mx.array, Any]:
        model = self.engine.model
        chosen, spans = item.batch
        negative = item.negative
        c_w = item.chosen_diff
        r_w = item.rejected_diff
        assert negative is not None and c_w is not None and r_w is not None
        rejected, old_spans = negative
        kl_w = self.spec.kl_anchor_weight
        sample_w = item.weight
        beta = self.spec.preference_beta
        margin = self.spec.preference_margin
        pref_w = self.spec.preference_weight

        def neg_diff_fn(m: nn.Module) -> tuple[mx.array, mx.array]:
            return weighted_span_loss(m, rejected, old_spans, r_w)

        (neg, old_tokens), neg_grads = nn.value_and_grad(model, neg_diff_fn)(
            model
        )
        mx.eval(neg, old_tokens, neg_grads)
        checked_loss("train_rejected", neg.item(), int(old_tokens.item()))
        neg_val = mx.stop_gradient(neg)

        def chosen_diff_fn(
            m: nn.Module,
        ) -> tuple[mx.array, mx.array, mx.array]:
            ce, mask, logits, _ = _masked_ce_and_logits(m, chosen, spans)
            ntoks = mask.sum()
            sft = ce.sum() / ntoks
            w = c_w.astype(mx.float32) * mask
            pos = (ce * w).sum() / mx.maximum(w.sum(), 1e-12)
            delta = (pos - neg_val) - ref_delta + margin
            loss = sft + pref_w * mx.logaddexp(0.0, beta * delta)
            if kl_w > 0.0 and base_lp is not None:
                unchanged = mask * (c_w.astype(mx.float32) <= 0.0)
                loss = loss + kl_w * _kl_from_base(logits, base_lp, unchanged)
            return loss * sample_w, ntoks, mx.stop_gradient(pos)

        (loss, tokens, pos_val), chosen_grads = nn.value_and_grad(
            model, chosen_diff_fn
        )(model)
        delta_val = (pos_val - neg_val) - ref_delta + margin
        neg_scale = sample_w * pref_w * beta * mx.sigmoid(beta * delta_val)
        grads = tree_map(
            lambda p, n: p - neg_scale * n, chosen_grads, neg_grads
        )
        return loss, tokens, grads

    def _train_item_step(
        self, item: TrainItem
    ) -> tuple[mx.array, mx.array, Any]:
        model = self.engine.model
        chosen, spans = item.batch
        base_lp, ref_delta = self._base_reference(item)
        kl_w = self.spec.kl_anchor_weight
        sample_w = item.weight

        if item.negative is None:

            def single_fn(m: nn.Module) -> tuple[mx.array, mx.array]:
                ce, mask, logits, _ = _masked_ce_and_logits(m, chosen, spans)
                ntoks = mask.sum()
                loss = ce.sum() / ntoks
                if kl_w > 0.0 and base_lp is not None:
                    loss = loss + kl_w * _kl_from_base(logits, base_lp, mask)
                return loss * sample_w, ntoks

            (loss, tokens), grads = nn.value_and_grad(model, single_fn)(model)
            return loss, tokens, grads

        if self.spec.preference_mode == "diff" and (
            item.chosen_diff is not None and item.rejected_diff is not None
        ):
            return self._diff_item_step(item, base_lp, ref_delta)

        rejected, old_spans = item.negative

        def pos_fn(m: nn.Module) -> tuple[mx.array, mx.array]:
            ce, mask, logits, _ = _masked_ce_and_logits(m, chosen, spans)
            ntoks = mask.sum()
            loss = ce.sum() / ntoks
            if kl_w > 0.0 and base_lp is not None:
                loss = loss + kl_w * _kl_from_base(logits, base_lp, mask)
            return loss, ntoks

        (pos, tokens), pos_grads = nn.value_and_grad(model, pos_fn)(model)
        mx.eval(pos, tokens, pos_grads)
        checked_loss("train", pos.item(), int(tokens.item()))
        (neg, old_tokens), neg_grads = self.loss_and_grad(
            model, rejected, old_spans
        )
        mx.eval(neg, old_tokens, neg_grads)
        checked_loss("train_rejected", neg.item(), int(old_tokens.item()))
        loss, grads = combine_preference(
            pos,
            neg,
            pos_grads,
            neg_grads,
            self.spec.preference_weight,
            beta=self.spec.preference_beta,
            margin=self.spec.preference_margin,
            ref_delta=ref_delta,
        )
        if sample_w != 1.0:
            loss = loss * sample_w
            grads = tree_map(lambda g: g * sample_w, grads)
        return loss, tokens, grads

    def _train_step(self) -> None:
        engine = self.engine
        model = engine.model
        batch = next(self.batches)
        engine._install(self.params)
        model.train()
        started = time.perf_counter()
        if self._single_stream:
            loss, tokens, grads = self._train_item_step(batch)
        else:
            (loss, tokens), grads = self.loss_and_grad(model, *batch)
        self.optimizer.update(model, grads)
        mx.eval(
            loss, tokens, model.trainable_parameters(), self.optimizer.state
        )
        self.train_seconds += time.perf_counter() - started
        model.eval()
        self.params = engine._lora()
        engine._installed = self.params
        count = int(tokens.item())
        self.losses.append(checked_loss("train", loss.item(), count))
        self.trained_tokens += count
        self.done += 1

    def _current_evalue(self) -> Any:
        serving = self._valid_losses.get("serving_valid", [])
        cand = self._valid_losses.get(TRIAL, [])
        if len(serving) != len(cand) or not serving:
            return None
        deltas = [s - c for s, c in zip(serving, cand, strict=True)]
        return paired_evalue(
            deltas,
            null_margin=self.spec.min_gain,
            alpha=self.spec.gate_alpha,
            trial_budget=self._trial_budget,
            bound=self.spec.gate_bound,
            seed=self.spec.seed,
        )

    def _prospective_evalue(self) -> Any:
        serving = self._valid_losses.get("serving_valid", [])
        cand = self._valid_losses.get(TRIAL, [])
        if len(serving) != len(cand) or not serving:
            return None
        deltas = [
            s - c
            for s, c, flag in zip(
                serving, cand, self._valid_prospective, strict=True
            )
            if flag
        ]
        if not deltas:
            return None
        return paired_evalue(
            deltas,
            null_margin=self.spec.min_gain,
            alpha=self.spec.gate_alpha,
            trial_budget=self._trial_budget,
            bound=self.spec.gate_bound,
            seed=self.spec.seed,
        )

    def _prospective_gain(self) -> float | None:
        serving = self._valid_losses.get("serving_valid", [])
        cand = self._valid_losses.get(TRIAL, [])
        if len(serving) != len(cand) or not serving:
            return None
        diffs = [
            s - c
            for s, c, flag in zip(
                serving, cand, self._valid_prospective, strict=True
            )
            if flag
        ]
        return sum(diffs) / len(diffs) if diffs else None

    def _judge(self) -> Any:
        return judge(
            self.results,
            self.kinds,
            self.spec,
            kl=self._kl if self._kl else None,
            entropy_delta=self._entropy_delta if self._entropy_delta else None,
            evalue=self._current_evalue(),
            prospective_gain=self._prospective_gain(),
        )

    def _eval_step(self) -> Progress | Outcome:
        name, dataset, which = next(p for p in self.plan if p[0] == self.phase)
        params = {
            "candidate": self.candidate,
            "serving": self.serving,
            "base": self.engine.base(),
        }[which]
        per_example = name.endswith("_valid")
        is_base_kind = name.startswith("base_")
        is_cand_kind = name.startswith("candidate_") and not per_example
        kind_name = (
            name.split("_", 1)[1] if (is_base_kind or is_cand_kind) else ""
        )
        self._start_eval_phase(
            name, dataset, per_example, is_base_kind, kind_name
        )
        assert self._eval is not None
        try:
            batch, lengths = next(self._eval)
        except StopIteration:
            return self._finish_eval_phase(name, is_cand_kind, kind_name)
        value, count = self._score_eval_batch(
            params,
            batch,
            lengths,
            is_base_kind=is_base_kind,
            is_cand_kind=is_cand_kind,
            kind_name=kind_name,
        )
        self._batch_idx += 1
        if per_example:
            self._valid_losses[name].append(value)
            self._sum += value
            self._count += 1
        else:
            self._sum += value * count
            self._count += count
        return Progress(name, self._count, 0)

    def _start_eval_phase(
        self,
        name: str,
        dataset: list[Example],
        per_example: bool,
        is_base_kind: bool,
        kind_name: str,
    ) -> None:
        if self._eval is not None:
            return
        self._eval = eval_batches(
            dataset,
            1 if per_example else self.spec.eval_batch_size,
            self.spec.max_seq_length,
        )
        self._sum = 0.0
        self._count = 0
        self._batch_idx = 0
        self._kl_sum = 0.0
        self._ent_sum = 0.0
        self._kl_count = 0
        if per_example:
            self._valid_losses[name] = []
        if is_base_kind:
            self._base_anchors[kind_name] = []

    def _finish_eval_phase(
        self, name: str, is_cand_kind: bool, kind_name: str
    ) -> Progress | Outcome:
        self.results[name] = (
            checked_loss(name, self._sum, self._count) / self._count
        )
        if is_cand_kind and self._kl_count > 0:
            self._kl[kind_name] = self._kl_sum / self._kl_count
            self._entropy_delta[kind_name] = self._ent_sum / self._kl_count
        self._eval = None
        names = [p[0] for p in self.plan]
        index = names.index(name)
        if index + 1 < len(names):
            self.phase = names[index + 1]
            return Progress(self.phase, 0, 0)
        if self.checks and self._judge().passed:
            self.phase = "behavior"
            return Progress(self.phase, 0, len(self.checks))
        return self._settle()

    def _score_eval_batch(
        self,
        params: Params,
        batch: mx.array,
        lengths: mx.array,
        *,
        is_base_kind: bool,
        is_cand_kind: bool,
        kind_name: str,
    ) -> tuple[float, int]:
        self.engine._install(params)
        self.engine.model.eval()
        name = self.phase
        if not (is_base_kind or is_cand_kind):
            loss, tokens = default_loss(self.engine.model, batch, lengths)
            mx.eval(loss, tokens)
            count = int(tokens.item())
            return checked_loss(name, loss.item(), count), count
        ce, mask, logits, _ = _masked_ce_and_logits(
            self.engine.model, batch, lengths
        )
        ntoks = mask.sum()
        loss = ce.sum() / ntoks
        mx.eval(loss, ntoks)
        count = int(ntoks.item())
        value = checked_loss(name, loss.item(), count)
        if is_base_kind:
            self._base_anchors[kind_name].append(
                _extract_topk_mx(logits, mask, self.spec.topk_kl)
            )
        elif kind_name in self._base_anchors and self._batch_idx < len(
            self._base_anchors[kind_name]
        ):
            kl_s, ent_s, kl_n = _kl_entropy_mx(
                self._base_anchors[kind_name][self._batch_idx], logits, mask
            )
            self._kl_sum += kl_s
            self._ent_sum += ent_s
            self._kl_count += kl_n
        return value, count

    def _settle(self) -> Progress | Outcome:
        verdict = self._judge()
        self.trials.append(
            Trial(
                self.strength,
                dict(self.results),
                verdict,
                tuple(self.failures),
                self.checked,
                group_scales=self._active_group_scales,
            )
        )
        if self._scale_plan is not None:
            nxt = next_candidate(self.trials, self._scale_plan)
            if nxt is None:
                return self._outcome(settle(self.trials))
            self._active_group_scales = dict(nxt)
            self.strength = sum(nxt.values()) / max(len(nxt), 1)
            self.candidate = scale_by_group(self.params, nxt)
        else:
            weaker = next_strength(self.trials)
            if weaker is None:
                return self._outcome(settle(self.trials))
            self.strength = weaker
            self.candidate = scaled(self.params, weaker)
        self.checked = 0
        self.failures = []
        self._kl = {}
        self._entropy_delta = {}
        self.phase = TRIAL
        return Progress(self.phase, 0, 0)

    def _outcome(self, chosen: Trial) -> Outcome:
        recent = self.losses[-10:]
        metrics: dict[str, Any] = {
            **{k: round(v, 5) for k, v in chosen.results.items()},
            "gain": round(chosen.verdict.gain, 5),
            "drift": {k: round(v, 5) for k, v in chosen.verdict.drift.items()},
            "strength": chosen.strength,
            "trials": [trial.summary() for trial in self.trials],
            "iters": self.done,
            "checks": chosen.checked,
            "preference_pairs": len(self.negatives),
            "preference_mode": self.spec.preference_mode,
            "gate_mode": self.spec.gate_mode,
            "scaling_mode": self.spec.scaling_mode,
            "train_examples": len(self.train) - len(self.replay),
            "replay_examples": len(self.replay),
            "trained_tokens": self.trained_tokens,
            "train_seconds": round(self.train_seconds, 2),
            "tokens_per_second": round(
                self.trained_tokens / max(self.train_seconds, 1e-9), 2
            ),
            "last_loss": round(sum(recent) / len(recent), 5)
            if recent
            else None,
            "peak_memory_gb": round(mx.get_peak_memory() / 1e9, 2),
        }
        if chosen.group_scales is not None:
            metrics["group_scales"] = {
                k: round(v, 4) for k, v in sorted(chosen.group_scales.items())
            }
        if chosen.verdict.kl is not None:
            metrics["kl"] = {
                k: round(v, 5) for k, v in chosen.verdict.kl.items()
            }
        if chosen.verdict.entropy_delta is not None:
            metrics["entropy_delta"] = {
                k: round(v, 5) for k, v in chosen.verdict.entropy_delta.items()
            }
        if chosen.verdict.evalue is not None:
            metrics["evalue"] = chosen.verdict.evalue.summary()
        if chosen.verdict.prospective_gain is not None:
            metrics["prospective_gain"] = round(
                chosen.verdict.prospective_gain, 5
            )
        prospective_ev = self._prospective_evalue()
        if prospective_ev is not None:
            metrics["prospective_evalue"] = prospective_ev.summary()
        reasons = chosen.reasons
        final_params = (
            scale_by_group(self.params, chosen.group_scales)
            if chosen.group_scales is not None
            else scaled(self.params, chosen.strength)
        )
        return Outcome(
            final_params,
            metrics,
            not reasons,
            reasons,
        )
