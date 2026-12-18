from __future__ import annotations

import difflib
import math
from collections.abc import Iterable, Sequence
from dataclasses import dataclass

from understudy.site import Action, Kind


def normalized_disagreement(actions: Sequence[Action]) -> float:
    if len(actions) < 2:
        return 0.0
    texts = [action.text() for action in actions]
    total = 0.0
    pairs = 0
    for i in range(len(texts)):
        for j in range(i + 1, len(texts)):
            a, b = texts[i], texts[j]
            if not a and not b:
                dist = 0.0
            else:
                dist = (
                    1.0
                    - difflib.SequenceMatcher(
                        None, a, b, autojunk=False
                    ).ratio()
                )
            total += dist
            pairs += 1
    return total / pairs if pairs else 0.0


def _features(kind: Kind, theme: str, prompt_len: int) -> dict[str, float]:
    norm_len = min(prompt_len, 2000) / 1000.0
    return {
        "bias": 1.0,
        f"kind:{kind}": 1.0,
        f"theme:{theme.casefold()}": 1.0,
        "len": norm_len,
    }


class EditPredictor:
    def __init__(self, *, ridge: float = 1.0) -> None:
        self.ridge = ridge
        self.weights: dict[str, float] = {}

    def fit(
        self,
        samples: Iterable[tuple[Kind, str, int, float]],
        *,
        steps: int = 8,
        lr: float = 0.2,
    ) -> None:
        rows = [
            (_features(kind, theme, length), float(dist))
            for kind, theme, length, dist in samples
            if math.isfinite(dist)
        ]
        if not rows:
            self.weights = {}
            return
        mean_y = sum(y for _, y in rows) / len(rows)
        self.weights = {"bias": mean_y}
        scale = lr / len(rows)
        for _ in range(steps):
            grads: dict[str, float] = {}
            for feats, target in rows:
                pred = sum(
                    self.weights.get(k, 0.0) * v for k, v in feats.items()
                )
                err = pred - target
                for k, v in feats.items():
                    grads[k] = grads.get(k, 0.0) + err * v
            for k, grad in grads.items():
                reg = (
                    0.0
                    if k == "bias"
                    else self.ridge * self.weights.get(k, 0.0)
                )
                self.weights[k] = self.weights.get(k, 0.0) - scale * (
                    grad + reg
                )

    def predict(self, kind: Kind, theme: str, prompt_len: int) -> float:
        if not self.weights:
            return 0.5
        feats = _features(kind, theme, prompt_len)
        raw = sum(self.weights.get(k, 0.0) * v for k, v in feats.items())
        return max(0.0, min(1.0, raw))


@dataclass(frozen=True)
class CandidateScore:
    index: int
    disagreement: float
    predicted_edit: float
    score: float


def rank_candidates(
    items: Sequence[tuple[Kind, str, int, Sequence[Action]]],
    predictor: EditPredictor,
    *,
    disagreement_weight: float = 0.6,
    edit_weight: float = 0.4,
) -> list[CandidateScore]:
    scored = []
    for index, (kind, theme, prompt_len, drafts) in enumerate(items):
        disagree = normalized_disagreement(drafts)
        pred_edit = predictor.predict(kind, theme, prompt_len)
        total = disagreement_weight * disagree + edit_weight * pred_edit
        scored.append(
            CandidateScore(
                index=index,
                disagreement=disagree,
                predicted_edit=pred_edit,
                score=total,
            )
        )
    scored.sort(key=lambda row: row.score, reverse=True)
    return scored
