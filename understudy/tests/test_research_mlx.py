from __future__ import annotations

import json
from pathlib import Path
from types import SimpleNamespace
from typing import Any

import mlx.core as mx
import pytest
from mlx import nn
from mlx.utils import tree_flatten, tree_unflatten
from mlx_lm.tuner.lora import LoRALinear

from understudy.anatomy_mlx import (
    MaskedLoRASwitchLinear,
    capture_routing_stats,
    scale_by_group,
)
from understudy.engine import MlxEngine, MlxSession, combine_preference
from understudy.schema import TrainSpec
from understudy.worker import Outcome


class TinySwitch(nn.Module):
    def __init__(
        self, input_dims: int, output_dims: int, num_experts: int
    ) -> None:
        super().__init__()
        self.input_dims = input_dims
        self.output_dims = output_dims
        self.num_experts = num_experts
        self.weight = mx.ones((num_experts, output_dims, input_dims)) * 0.1

    def __call__(
        self,
        x: mx.array,
        indices: mx.array,
        sorted_indices: bool = False,
    ) -> mx.array:
        return mx.gather_mm(
            x,
            self.weight.swapaxes(-1, -2),
            rhs_indices=indices,
            sorted_indices=sorted_indices,
        )


class TinyMoe(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.top_k = 2
        self.gate = nn.Linear(4, 4, bias=False)
        self.switch_mlp = nn.Module()
        self.switch_mlp.gate_proj = TinySwitch(4, 4, 4)

    def __call__(self, x: mx.array) -> mx.array:
        logits = self.gate(x)
        idx = mx.argpartition(-logits, self.top_k - 1, axis=-1)[
            ..., : self.top_k
        ]
        return self.switch_mlp.gate_proj(x, idx).sum(axis=-2)


class TinyLayer(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.mlp = TinyMoe()

    def __call__(self, x: mx.array) -> mx.array:
        return self.mlp(x)


class TinyMoeModel(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.embed = nn.Embedding(8, 4)
        self.layers = [TinyLayer()]

    def __call__(self, tokens: mx.array) -> mx.array:
        return self.layers[0](self.embed(tokens))


def test_masked_switch_lora_freezes_unselected_experts() -> None:
    base = TinySwitch(4, 3, 4)
    wrapped = MaskedLoRASwitchLinear(base, [1, 3], rank=2, scale=2.0)
    wrapped.lora_b = mx.ones_like(wrapped.lora_b)
    x = mx.ones((1, 2, 1, 1, 4))
    frozen_idx = mx.array([[[0, 2], [2, 0]]])
    selected_idx = mx.array([[[1, 3], [3, 1]]])

    base_frozen = base(x, frozen_idx)
    got_frozen = wrapped(x, frozen_idx)
    assert mx.array_equal(base_frozen, got_frozen)

    base_sel = base(x, selected_idx)
    got_sel = wrapped(x, selected_idx)
    assert not mx.allclose(base_sel, got_sel)

    def loss_fn(m: MaskedLoRASwitchLinear) -> mx.array:
        return m(x, frozen_idx).sum()

    grads = nn.value_and_grad(wrapped, loss_fn)(wrapped)[1]
    assert mx.abs(grads["lora_a"]).max().item() == 0.0
    assert mx.abs(grads["lora_b"]).max().item() == 0.0

    sx = mx.ones((4, 1, 4))
    sidx = mx.array([0, 0, 2, 2])
    assert mx.array_equal(
        base(sx, sidx, sorted_indices=True),
        wrapped(sx, sidx, sorted_indices=True),
    )


def test_scale_by_group_scales_only_matching_group() -> None:
    params = {
        "layers.0.self_attn.q_proj.lora_a": mx.ones((2,)),
        "layers.0.self_attn.q_proj.lora_b": mx.ones((2,)),
        "layers.0.mlp.shared_expert.down_proj.lora_b": mx.ones((2,)),
    }
    scaled_params = scale_by_group(params, {"qsa": 0.25, "shared_expert": 0.5})
    assert scaled_params["layers.0.self_attn.q_proj.lora_a"].tolist() == [
        1.0,
        1.0,
    ]
    assert scaled_params["layers.0.self_attn.q_proj.lora_b"].tolist() == [
        0.25,
        0.25,
    ]
    assert scaled_params[
        "layers.0.mlp.shared_expert.down_proj.lora_b"
    ].tolist() == [0.5, 0.5]


def test_capture_routing_stats_counts_experts() -> None:
    model = TinyMoeModel()
    stats = capture_routing_stats(
        model,
        {"code": [([0, 1, 2], 0)], "owner": [([3, 4], 0)]},
    )
    assert stats.num_layers == 1
    assert stats.num_experts == 4
    assert stats.counts["code"].sum() == 6.0
    assert stats.counts["owner"].sum() == 4.0


def test_combine_preference_with_beta_margin_and_ref() -> None:
    x = mx.array(2.0)

    def pos_fn(v: mx.array) -> mx.array:
        return (v - 1.0) ** 2

    def neg_fn(v: mx.array) -> mx.array:
        return (v - 3.0) ** 2

    def joint(v: mx.array) -> mx.array:
        p = pos_fn(v)
        n = neg_fn(v)
        return p + 0.3 * mx.logaddexp(0.0, 2.0 * ((p - n) - 0.5 + 0.2))

    expected_loss, expected_grad = mx.value_and_grad(joint)(x)
    pos, pos_grad = mx.value_and_grad(pos_fn)(x)
    neg, neg_grad = mx.value_and_grad(neg_fn)(x)
    got_loss, got_grad = combine_preference(
        pos,
        neg,
        {"w": pos_grad},
        {"w": neg_grad},
        0.3,
        beta=2.0,
        margin=0.2,
        ref_delta=0.5,
    )
    assert got_loss.item() == pytest.approx(expected_loss.item(), rel=1e-5)
    assert got_grad["w"].item() == pytest.approx(
        expected_grad.item(), rel=1e-5
    )


class _Tokenizer:
    eos_token_id = 8

    def encode(self, text: str, add_special_tokens: bool = True) -> list[int]:
        return [ord(c) - ord("a") for c in text]

    def apply_chat_template(
        self,
        messages: list[dict[str, str]],
        *,
        tokenize: bool,
        tools: list[dict[str, Any]] | None = None,
        add_generation_prompt: bool = False,
        enable_thinking: bool = False,
    ) -> list[int]:
        del tools, enable_thinking
        assert tokenize
        out: list[int] = []
        for message in messages:
            out.extend(self.encode(message["content"]))
        if add_generation_prompt:
            return out
        return out


class _GroupedLetters(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.self_attn = nn.Module()
        self.self_attn.lora_b = mx.zeros((9,))
        self.mlp = nn.Module()
        self.mlp.shared_expert = nn.Module()
        self.mlp.shared_expert.lora_b = mx.zeros((9,))

    def __call__(self, x: mx.array) -> mx.array:
        logits = self.self_attn.lora_b + self.mlp.shared_expert.lora_b
        return mx.broadcast_to(logits, (*x.shape, logits.size))


class _Engine:
    def __init__(self, mask: dict[str, list[int]] | None = None) -> None:
        self.rank = 8
        self.scale = 20.0
        self.keys = ["mlp.switch_mlp.gate_proj"]
        self.lora_preset = "routed_experts"
        self._expert_mask = mask or {}
        self.model = _GroupedLetters()
        self.tokenizer = _Tokenizer()
        self._installed: Any = None
        self._base = self._lora()

    def _lora(self) -> dict[str, mx.array]:
        return dict(tree_flatten(self.model.trainable_parameters()))

    def _install(self, params: dict[str, mx.array]) -> None:
        self.model.update(tree_unflatten(list(params.items())))
        self._installed = params

    def fresh(self) -> dict[str, mx.array]:
        return {k: mx.zeros_like(v) for k, v in self._base.items()}

    base = serving = fresh

    save = MlxEngine.save
    load = MlxEngine.load

    def sample(self, *_: Any) -> str:
        return "ok"


def _write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))


def test_session_runs_diff_pref_kl_vector_and_evalue(tmp_path: Path) -> None:
    _write_jsonl(
        tmp_path / "train.jsonl",
        [
            {
                "messages": [
                    {"role": "user", "content": "ab"},
                    {"role": "assistant", "content": "aaab"},
                ],
                "rejected": {"role": "assistant", "content": "aaac"},
                "sample_weight": 0.8,
            }
        ]
        * 4,
    )
    _write_jsonl(
        tmp_path / "valid.jsonl",
        [
            {"text": "aaaaab", "prospective": True},
            {"text": "aaaaab"},
        ],
    )
    _write_jsonl(
        tmp_path / "general.jsonl",
        [{"text": "abcdefgh", "kind": "tools"}],
    )
    spec = TrainSpec(
        data=tmp_path,
        iters=4,
        learning_rate=0.05,
        replay_share=0.0,
        preference_weight=0.2,
        preference_mode="diff",
        preference_ref=True,
        kl_anchor_weight=0.1,
        max_drift=0.08,
        scaling_mode="vector",
        gate_mode="evalue",
    )
    engine = _Engine()
    session = MlxSession(engine, spec, engine.serving())
    outcome: Outcome | None = None
    while outcome is None:
        stepped = session.step()
        if isinstance(stepped, Outcome):
            outcome = stepped
    assert "kl" in outcome.metrics
    assert "entropy_delta" in outcome.metrics
    assert "evalue" in outcome.metrics
    assert "prospective_gain" in outcome.metrics
    assert "prospective_evalue" in outcome.metrics
    assert outcome.metrics["kl"]["tools"] >= 0.0
    assert outcome.metrics["group_scales"] is not None


def test_engine_load_rejects_mismatched_expert_mask(tmp_path: Path) -> None:
    def stub_engine(mask: dict[str, list[int]]) -> MlxEngine:
        engine = object.__new__(MlxEngine)
        engine.rank = 2
        engine.scale = 4.0
        engine.keys = ["mlp.switch_mlp.gate_proj"]
        engine.lora_preset = "routed_experts"
        engine._expert_mask = mask
        engine._base = {"k.lora_b": mx.zeros((2, 3, 2))}
        return engine

    first = stub_engine({"0": [0, 1]})
    second = stub_engine({"0": [2, 3]})
    no_mask = stub_engine({})
    adapter_path = tmp_path / "adapters.safetensors"
    first.save(first._base, adapter_path)
    loaded = first.load(adapter_path)
    assert loaded["k.lora_b"].shape == (2, 3, 2)
    with pytest.raises(ValueError, match="expert mask"):
        second.load(adapter_path)
    with pytest.raises(ValueError, match="expert mask"):
        no_mask.load(adapter_path)


def test_fresh_adapters_start_at_the_size_their_layers_chose() -> None:
    layers = {
        "expert": MaskedLoRASwitchLinear(
            TinySwitch(512, 4, 16), range(4), rank=8
        ),
        "linear": LoRALinear(512, 4, r=8),
    }
    base = {
        f"{name}.{key}": getattr(layer, key)
        for name, layer in layers.items()
        for key in ("lora_a", "lora_b")
    }
    fresh = MlxEngine.fresh(SimpleNamespace(_base=base))
    for name, layer in layers.items():
        chosen = mx.abs(layer.lora_a).max().item()
        started = mx.abs(fresh[f"{name}.lora_a"]).max().item()
        assert started == pytest.approx(chosen, rel=0.05)
        assert not fresh[f"{name}.lora_b"].any()


def test_an_interrupted_expert_run_resumes_only_on_its_own_mask(
    tmp_path: Path,
) -> None:
    for split in ("train", "valid"):
        _write_jsonl(tmp_path / f"{split}.jsonl", [{"text": "aaaaab"}] * 4)
    _write_jsonl(
        tmp_path / "general.jsonl", [{"text": "abcdefgh", "kind": "tools"}]
    )
    spec = TrainSpec(
        data=tmp_path, iters=4, learning_rate=0.05, replay_share=0.0
    )
    engine = _Engine({"0": [1, 3]})
    session = MlxSession(engine, spec, engine.serving())
    for _ in range(2):
        session.step()
    folder = tmp_path / "checkpoint"
    folder.mkdir()
    state = session.checkpoint(folder)
    same, other = _Engine({"0": [1, 3]}), _Engine({"0": [0, 2]})
    resumed = MlxSession.restore(same, spec, same.serving(), folder, state)
    assert resumed.done == 2
    for key, value in session.params.items():
        assert mx.array_equal(value, resumed.params[key])
    with pytest.raises(ValueError, match="expert mask"):
        MlxSession.restore(other, spec, other.serving(), folder, state)
