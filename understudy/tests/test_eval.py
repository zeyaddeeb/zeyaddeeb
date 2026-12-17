from __future__ import annotations

from understudy.engine import eval_batches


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
