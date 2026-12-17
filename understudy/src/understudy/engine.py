from __future__ import annotations

import copy
import json
import math
import secrets
import time
from collections.abc import Generator, Iterator
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import mlx.core as mx
import mlx.optimizers as optim
from mlx import nn
from mlx.utils import tree_flatten, tree_unflatten
from mlx_lm import load
from mlx_lm.generate import stream_generate
from mlx_lm.models.cache import LRUPromptCache, make_prompt_cache
from mlx_lm.sample_utils import make_logits_processors, make_sampler
from mlx_lm.tuner.trainer import default_loss, iterate_batches
from mlx_lm.tuner.utils import linear_to_lora_layers

from understudy.data import (
    Example,
    fingerprint,
    load_kinds,
    load_split,
    mix_replay,
)
from understudy.gate import judge
from understudy.schema import Message, TrainSpec
from understudy.worker import Chunk, GenerationJob, Outcome, Progress

SERVE_TARGETS = (
    "self_attn.q_proj",
    "self_attn.k_proj",
    "self_attn.v_proj",
    "self_attn.o_proj",
    "linear_attn.in_proj_qkv",
    "linear_attn.in_proj_z",
    "linear_attn.out_proj",
    "mlp.gate_proj",
    "mlp.up_proj",
    "mlp.down_proj",
    "mlp.shared_expert.gate_proj",
    "mlp.shared_expert.up_proj",
    "mlp.shared_expert.down_proj",
)

PENALTY_CONTEXT = 256
CACHE_ENTRIES = 64
SNAPSHOT_MIN = 512
PREFILL_STEP = 2048
SERVING = "serving"

EFFORTS = {
    "minimal": "low",
    "low": "low",
    "medium": "high",
    "high": "high",
    "xhigh": "xhigh",
}

Params = dict[str, mx.array]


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
    ) -> None:
        if memory_limit_gb is not None:
            mx.set_memory_limit(int(memory_limit_gb * 1e9))
        info = mx.device_info()
        mx.set_wired_limit(int(info["max_recommended_working_set_size"]))
        started = time.perf_counter()
        self.model, self.tokenizer = load(str(model_dir))
        self.load_seconds = time.perf_counter() - started
        self.model_dir = model_dir
        self.model_id = model_id
        self.rank = rank
        self.scale = scale
        present = set()
        for layer in self.model.layers:
            present.update(name for name, _ in layer.named_modules())
        self.keys = [k for k in SERVE_TARGETS if k in present]
        if not self.keys:
            raise RuntimeError("none of the LoRA targets exist in this model")
        self.model.freeze()
        linear_to_lora_layers(
            self.model,
            len(self.model.layers),
            {"rank": rank, "scale": scale, "dropout": 0.0, "keys": self.keys},
        )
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
                bound = 1.0 / math.sqrt(value.shape[0])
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
    ) -> Rendered:
        kwargs: dict[str, Any] = {"enable_thinking": thinking}
        if thinking and self.efforts and effort in EFFORTS:
            kwargs["reasoning_effort"] = EFFORTS[effort]
        if tools:
            kwargs["tools"] = tools
        text = self.tokenizer.apply_chat_template(
            [m.template() for m in messages],
            add_generation_prompt=True,
            tokenize=False,
            **kwargs,
        )
        prompt = list(self.tokenizer.encode(text, add_special_tokens=False))
        return Rendered(prompt, text.rstrip().endswith(self.think_start))

    def parse_tool(
        self, text: str, tools: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        return self.tokenizer.tool_parser(text.strip(), tools)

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
        mx.save_safetensors(
            str(path),
            params,
            metadata={
                "rank": str(self.rank),
                "scale": str(self.scale),
                "keys": json.dumps(self.keys),
            },
        )

    def load(self, path: Path) -> Params:
        params = mx.load(str(path))
        expected = {k: v.shape for k, v in self._base.items()}
        got = {k: v.shape for k, v in params.items()}
        if got != expected:
            missing = sorted(set(expected) - set(got))[:3]
            extra = sorted(set(got) - set(expected))[:3]
            raise ValueError(
                f"{path} does not fit this model and LoRA config "
                f"(missing {missing}, unexpected {extra})"
            )
        return params

    def describe(self) -> dict[str, Any]:
        lora = sum(v.size for v in self._base.values())
        return {
            "model_dir": str(self.model_dir),
            "load_seconds": round(self.load_seconds, 2),
            "rank": self.rank,
            "scale": self.scale,
            "keys": self.keys,
            "lora_parameters": lora,
            "active_memory_gb": round(mx.get_active_memory() / 1e9, 2),
            "peak_memory_gb": round(mx.get_peak_memory() / 1e9, 2),
            "prompt_cache": {
                "entries": len(self.prompt_cache),
                "gb": round(self.prompt_cache.nbytes / 1e9, 2),
                "limit_gb": round(self.cache_bytes / 1e9, 2),
            },
            "tool_calling": self.tool_markers is not None,
        }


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
        tokenizer = engine.tokenizer
        self.train = load_split(spec.data / "train.jsonl", tokenizer)
        replay = spec.data / "replay.jsonl"
        self.replay = mix_replay(
            len(self.train),
            load_split(replay, tokenizer) if replay.exists() else [],
            spec.replay_share,
            spec.seed,
        )
        self.train += self.replay
        self.valid = load_split(spec.data / "valid.jsonl", tokenizer)
        self.kinds = load_kinds(spec.data / "general.jsonl", tokenizer)
        if len(self.train) < spec.batch_size:
            raise ValueError("fewer training examples than the batch size")
        mx.random.seed(spec.seed)
        self.params = engine.fresh()
        self.optimizer = optim.Adam(learning_rate=spec.learning_rate)
        self.loss_and_grad = nn.value_and_grad(engine.model, default_loss)
        self.batches = iterate_batches(
            self.train,
            spec.batch_size,
            spec.max_seq_length,
            loop=True,
            seed=spec.seed,
        )
        self.plan: list[tuple[str, list[Example], str]] = [
            ("candidate_valid", self.valid, "candidate"),
            ("serving_valid", self.valid, "serving"),
        ]
        for kind, examples in self.kinds.items():
            self.plan.append((f"base_{kind}", examples, "base"))
            self.plan.append((f"candidate_{kind}", examples, "candidate"))
        self.phase = "train"
        self.done = 0
        self.losses: list[float] = []
        self.trained_tokens = 0
        self.train_seconds = 0.0
        self.results: dict[str, float] = {}
        self._eval: Iterator[tuple[mx.array, mx.array]] | None = None
        self._sum = 0.0
        self._count = 0
        mx.reset_peak_memory()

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
        session.params = engine.load(folder / params_file)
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
        mx.save_safetensors(str(folder / files[0]), self.params)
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
        }

    def close(self) -> None:
        self._eval = None
        self.engine._install(self.engine.serving())
        self.engine.model.eval()
        mx.clear_cache()

    def step(self) -> Progress | Outcome:
        if self.phase == "train":
            self._train_step()
            if self.done < self.spec.iters:
                return Progress("train", self.done, self.spec.iters)
            self.params = self.engine._lora()
            self.phase = self.plan[0][0]
            return Progress(self.phase, 0, 0)
        return self._eval_step()

    def _train_step(self) -> None:
        engine = self.engine
        model = engine.model
        batch, lengths = next(self.batches)
        engine._install(self.params)
        model.train()
        started = time.perf_counter()
        (loss, tokens), grads = self.loss_and_grad(model, batch, lengths)
        self.optimizer.update(model, grads)
        mx.eval(
            loss, tokens, model.trainable_parameters(), self.optimizer.state
        )
        self.train_seconds += time.perf_counter() - started
        model.eval()
        self.params = engine._lora()
        engine._installed = self.params
        self.losses.append(loss.item())
        self.trained_tokens += int(tokens.item())
        self.done += 1

    def _eval_step(self) -> Progress | Outcome:
        name, dataset, which = next(p for p in self.plan if p[0] == self.phase)
        params = {
            "candidate": self.params,
            "serving": self.serving,
            "base": self.engine.base(),
        }[which]
        if self._eval is None:
            self._eval = eval_batches(
                dataset,
                self.spec.eval_batch_size,
                self.spec.max_seq_length,
            )
            self._sum = 0.0
            self._count = 0
        try:
            batch, lengths = next(self._eval)
        except StopIteration:
            self.results[name] = self._sum / max(self._count, 1)
            self._eval = None
            names = [p[0] for p in self.plan]
            index = names.index(name)
            if index + 1 < len(names):
                self.phase = names[index + 1]
                return Progress(self.phase, 0, 0)
            return self._outcome()
        self.engine._install(params)
        self.engine.model.eval()
        loss, tokens = default_loss(self.engine.model, batch, lengths)
        mx.eval(loss, tokens)
        count = int(tokens.item())
        self._sum += loss.item() * count
        self._count += count
        return Progress(name, self._count, 0)

    def _outcome(self) -> Outcome:
        r = self.results
        verdict = judge(r, self.kinds, self.spec)
        recent = self.losses[-10:]
        metrics = {
            **{k: round(v, 5) for k, v in r.items()},
            "gain": round(verdict.gain, 5),
            "drift": {k: round(v, 5) for k, v in verdict.drift.items()},
            "iters": self.done,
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
        return Outcome(self.params, metrics, verdict.passed, verdict.reasons)
