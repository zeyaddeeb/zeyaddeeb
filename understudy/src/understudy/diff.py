from __future__ import annotations

import difflib
from collections.abc import Sequence


def diff_token_weights(
    chosen: Sequence[int],
    chosen_start: int,
    rejected: Sequence[int],
    rejected_start: int,
    *,
    boundary_weight: float = 0.5,
    unchanged_weight: float = 0.0,
) -> tuple[list[float], list[float]]:
    w_chosen = [0.0] * len(chosen)
    w_rejected = [0.0] * len(rejected)

    c_start = max(0, min(chosen_start, len(chosen)))
    r_start = max(0, min(rejected_start, len(rejected)))
    c_reply = list(chosen[c_start:])
    r_reply = list(rejected[r_start:])

    if not c_reply and not r_reply:
        return w_chosen, w_rejected

    matcher = difflib.SequenceMatcher(None, c_reply, r_reply, autojunk=False)
    for tag, i1, i2, j1, j2 in matcher.get_opcodes():
        if tag == "equal":
            if unchanged_weight:
                for i in range(c_start + i1, c_start + i2):
                    w_chosen[i] = unchanged_weight
                for j in range(r_start + j1, r_start + j2):
                    w_rejected[j] = unchanged_weight
            continue
        for i in range(c_start + i1, c_start + i2):
            w_chosen[i] = 1.0
        for j in range(r_start + j1, r_start + j2):
            w_rejected[j] = 1.0
        if boundary_weight > 0.0:
            if i1 == i2 and c_reply:
                pos = c_start + min(i1, len(c_reply) - 1)
                w_chosen[pos] = max(w_chosen[pos], boundary_weight)
            if j1 == j2 and r_reply:
                pos = r_start + min(j1, len(r_reply) - 1)
                w_rejected[pos] = max(w_rejected[pos], boundary_weight)

    return w_chosen, w_rejected


def has_diff_signal(weights: Sequence[float]) -> bool:
    return any(w > 0.0 for w in weights)
