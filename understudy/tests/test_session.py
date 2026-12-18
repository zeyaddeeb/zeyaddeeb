from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import mlx.core as mx
import pytest
from mlx import nn
from mlx.utils import tree_flatten, tree_unflatten

from understudy.engine import MlxSession, scaled
from understudy.gate import STRENGTHS
from understudy.schema import TrainSpec
from understudy.worker import Outcome

LETTERS = "abcdefgh"
OWN = "aaaaaaab"


class Letters(nn.Module):
    def __init__(self) -> None:
        super().__init__()
        self.lora_a = mx.ones((1,))
        self.lora_b = mx.zeros((len(LETTERS) + 1,))

    def __call__(self, x: mx.array) -> mx.array:
        logits = self.lora_a * self.lora_b
        return mx.broadcast_to(logits, (*x.shape, logits.size))


class Tokenizer:
    eos_token_id = len(LETTERS)

    def encode(self, text: str, add_special_tokens: bool = True) -> list[int]:
        return [LETTERS.index(c) for c in text]


class Engine:
    def __init__(self, reply_below: float | None = None) -> None:
        self.model = Letters()
        self.tokenizer = Tokenizer()
        self.reply_below = reply_below
        self._installed: Any = None
        self._base = self._lora()

    def _lora(self) -> dict[str, mx.array]:
        return dict(tree_flatten(self.model.trainable_parameters()))

    def _install(self, params: dict[str, mx.array]) -> None:
        self.model.update(tree_unflatten(list(params.items())))
        self._installed = params

    def fresh(self) -> dict[str, mx.array]:
        return dict(self._base)

    base = serving = fresh

    def save(self, params: dict[str, mx.array], path: Path) -> None:
        mx.save_safetensors(str(path), params)

    def load(self, path: Path) -> dict[str, mx.array]:
        return mx.load(str(path))

    def sample(self, params: dict[str, mx.array], *_: Any) -> str:
        size = mx.abs(params["lora_b"]).max().item()
        return "sure" if size < (self.reply_below or 0.0) else "never"


def write(folder: Path, **files: list[dict[str, Any]]) -> None:
    for name, rows in files.items():
        lines = "".join(json.dumps(r) + "\n" for r in rows)
        (folder / f"{name}.jsonl").write_text(lines)


@pytest.fixture
def spec(tmp_path: Path) -> TrainSpec:
    write(
        tmp_path,
        train=[{"text": OWN}] * 4,
        valid=[{"text": OWN}] * 2,
        general=[{"text": LETTERS, "kind": "chat"}],
    )
    return TrainSpec(
        data=tmp_path, iters=6, learning_rate=0.015, replay_share=0.0
    )


def run(session: MlxSession) -> Outcome:
    while not isinstance(result := session.step(), Outcome):
        pass
    return result


def test_a_mild_run_keeps_its_full_strength(spec: TrainSpec) -> None:
    outcome = run(
        MlxSession(
            Engine(),
            spec.model_copy(update={"max_drift": 9.0}),
            Engine().base(),
        )
    )
    assert outcome.passed
    assert outcome.metrics["strength"] == 1.0
    assert len(outcome.metrics["trials"]) == 1


def test_a_run_that_drifts_is_turned_down_until_it_passes(
    spec: TrainSpec,
) -> None:
    engine = Engine()
    session = MlxSession(engine, spec, engine.serving())
    outcome = run(session)
    strength = outcome.metrics["strength"]
    assert outcome.passed
    assert strength in STRENGTHS[1:]
    assert outcome.metrics["drift"]["chat"] <= spec.max_drift
    assert outcome.metrics["gain"] > 0.0
    trials = outcome.metrics["trials"]
    assert [t["strength"] for t in trials] == list(STRENGTHS[: len(trials)])
    assert all(t["reasons"] for t in trials[:-1])
    assert not trials[-1]["reasons"]
    assert mx.allclose(
        outcome.params["lora_b"], session.params["lora_b"] * strength
    )
    assert mx.array_equal(outcome.params["lora_a"], session.params["lora_a"])


def test_a_run_no_strength_can_save_reports_full_strength(
    spec: TrainSpec,
) -> None:
    engine = Engine()
    strict = spec.model_copy(update={"max_drift": 0.0})
    session = MlxSession(engine, strict, engine.serving())
    outcome = run(session)
    assert not outcome.passed
    assert outcome.metrics["strength"] == 1.0
    assert len(outcome.metrics["trials"]) == len(STRENGTHS)
    assert outcome.reasons == outcome.metrics["trials"][0]["reasons"]
    assert mx.array_equal(outcome.params["lora_b"], session.params["lora_b"])


def test_a_failed_behavior_check_also_turns_it_down(spec: TrainSpec) -> None:
    write(spec.data, checks=[{"prompt": "Ship it?", "forbidden": ["never"]}])
    loose = spec.model_copy(update={"max_drift": 9.0})
    full = run(
        MlxSession(Engine(reply_below=9.0), loose, Engine().base())
    ).params["lora_b"]
    limit = mx.abs(full).max().item() * 0.6
    outcome = run(
        MlxSession(Engine(reply_below=limit), loose, Engine().base())
    )
    assert outcome.passed
    assert outcome.metrics["strength"] == 0.5
    assert outcome.metrics["checks"] == 1
    assert "check 1 failed" in outcome.metrics["trials"][0]["reasons"][0]


def test_a_restart_before_the_gate_gives_the_same_answer(
    spec: TrainSpec, tmp_path: Path
) -> None:
    engine = Engine()
    session = MlxSession(engine, spec, engine.serving())
    while session.phase == "train":
        session.step()
    folder = tmp_path / "checkpoint"
    folder.mkdir()
    state = session.checkpoint(folder)
    fresh = Engine()
    resumed = MlxSession.restore(fresh, spec, fresh.serving(), folder, state)
    first, second = run(session), run(resumed)
    assert first.metrics["strength"] == second.metrics["strength"]
    assert first.metrics["trials"] == second.metrics["trials"]
    assert mx.array_equal(first.params["lora_b"], second.params["lora_b"])


def test_full_strength_is_left_untouched() -> None:
    params = {"x.lora_a": mx.ones((2,)), "x.lora_b": mx.ones((2,))}
    assert scaled(params, 1.0) is params
    half = scaled(params, 0.5)
    assert half["x.lora_a"].tolist() == [1.0, 1.0]
    assert half["x.lora_b"].tolist() == [0.5, 0.5]
