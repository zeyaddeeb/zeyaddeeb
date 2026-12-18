from __future__ import annotations

import mlx.core as mx
import pytest

from understudy.checks import Check, correct_code
from understudy.engine import (
    checked_loss,
    combine_preference,
    eval_batches,
    paired_batches,
)
from understudy.schema import TrainSpec


def test_bad_batches_fail_before_checkpointing_or_reporting_metrics():
    assert checked_loss("train", 0.0, 10) == 0.0
    with pytest.raises(ValueError, match="train loss is not finite"):
        checked_loss("train", float("nan"), 10)
    with pytest.raises(
        ValueError, match="candidate_valid has no scored tokens"
    ):
        checked_loss("candidate_valid", 0.0, 0)


def test_every_row_is_measured_when_the_batch_size_does_not_divide():
    dataset = [([7] * n, n // 2) for n in (5, 1, 9, 3, 7, 2, 8)]
    batches = list(eval_batches(dataset, 3, 64))
    assert [batch.shape[0] for batch, _ in batches] == [3, 3, 1]
    seen = sorted(tuple(row) for _, spans in batches for row in spans.tolist())
    assert seen == sorted((n // 2, n) for n in (5, 1, 9, 3, 7, 2, 8))


def test_rows_longer_than_the_limit_are_cut_to_it():
    batches = list(eval_batches([([1] * 40, 0), ([1] * 3, 0)], 2, 16))
    assert len(batches) == 1
    batch, spans = batches[0]
    assert batch.shape == (2, 16)
    assert sorted(spans.tolist()) == [[0, 3], [0, 16]]


def test_behavior_checks_reject_incorrect_or_executable_code():
    assert correct_code("def total(n): return (n+1)*n//2")
    assert correct_code(
        "```py\ndef total(n: int) -> int:\n    return n*(n+1)//2\n```"
    )
    fenced = (
        "Here it is:\n```python\ndef total(n: int) -> int:\n"
        '    """Sum."""\n    return n * (n + 1) // 2\n```'
    )
    assert correct_code(fenced)
    assert not correct_code("def total(n): return (n-1)*n//2")
    assert not correct_code("def total(n): return f(n)")
    assert not correct_code("@side_effect\ndef total(n): return n*(n+1)//2")


def test_personal_checks_are_case_insensitive_and_require_a_rule():

    class Engine:
        def sample(self, *args):
            return "I'll check first."

    with pytest.raises(ValueError):
        Check(prompt="Ship?")
    assert Check(prompt="Ship?", required=["CHECK"]).passes(Engine(), {})
    assert not Check(prompt="Ship?", forbidden=["first"]).passes(Engine(), {})


def test_paired_batches_replay_after_restart(tmp_path):

    rows = [([i] * 4, 2) for i in range(3)]
    old = {1: ([9] * 4, 2)}
    spec = TrainSpec(data=tmp_path, preference_weight=0.1)
    stream = paired_batches(rows, old, spec)
    order = [next(stream) for _ in range(12)]
    assert sum(len(batch) == 4 for batch in order) == 4
    again = paired_batches(rows, old, spec)
    for batch in order:
        assert [m.tolist() for m in next(again)] == [m.tolist() for m in batch]
    with pytest.raises(ValueError):
        TrainSpec(data=tmp_path, preference_weight=0.1, batch_size=2)


def test_tool_check_requires_exactly_the_right_file():
    class Engine:
        tool_markers = ("<tool>", "</tool>")

        def __init__(self, output):
            self.output = output

        def sample(self, *args):
            return self.output

        def parse_tool(self, text, _tools):
            return {"name": "read_file", "arguments": {"path": text}}

    check = Check(kind="tools", prompt="read")
    correct = "<tool>src/menu.py</tool>"
    assert check.passes(Engine(correct), {})
    assert check.passes(Engine("<tool>./src/menu.py</tool>"), {})
    assert not check.passes(Engine(correct + correct), {})
    assert not check.passes(Engine("<tool>src/user.py</tool>"), {})
    assert not check.passes(Engine("I read the file."), {})


def test_combine_preference_matches_joint_gradient():
    x = mx.array(2.0)

    def pos_fn(v):
        return (v - 1.0) ** 2

    def neg_fn(v):
        return (v - 3.0) ** 2

    def joint(v):
        p = pos_fn(v)
        n = neg_fn(v)
        return p + 0.25 * mx.logaddexp(0.0, p - n)

    expected_loss, expected_grad = mx.value_and_grad(joint)(x)
    pos, pos_grad = mx.value_and_grad(pos_fn)(x)
    neg, neg_grad = mx.value_and_grad(neg_fn)(x)
    got_loss, got_grad = combine_preference(
        pos, neg, {"w": pos_grad}, {"w": neg_grad}, 0.25
    )
    assert got_loss.item() == pytest.approx(expected_loss.item(), rel=1e-5)
    assert got_grad["w"].item() == pytest.approx(
        expected_grad.item(), rel=1e-5
    )
