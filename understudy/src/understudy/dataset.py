from __future__ import annotations

import difflib
import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from understudy.draft import chat_messages
from understudy.inbox import Item
from understudy.site import Action, Day, Proposal, Settled, Totals

VALID_EVERY = 6
MIN_TRAIN = 4
APPROVAL_FLOOR = 8
KEEP_DAYS = 400


@dataclass(frozen=True)
class Example:
    proposal: Proposal
    decision: Settled
    final: Action

    @property
    def id(self) -> str:
        return self.proposal.id


def day_of(moment: datetime, start_hour: int) -> str:
    local = moment.astimezone() - timedelta(hours=start_hour)
    return local.date().isoformat()


def edit_distance(draft: Action, final: Action) -> float:
    a, b = draft.text(), final.text()
    if not a and not b:
        return 0.0
    return 1.0 - difflib.SequenceMatcher(None, a, b, autojunk=False).ratio()


def accepted(items: dict[str, Item]) -> list[Example]:
    return [
        Example(item.proposal, item.decision, item.decision.final)
        for item in items.values()
        if item.decision is not None
        and item.decision.verdict != "denied"
        and item.decision.final is not None
    ]


def usable(items: dict[str, Item]) -> list[Example]:
    examples = accepted(items)
    edited = [e for e in examples if e.decision.verdict == "edited"]
    approved = sorted(
        (e for e in examples if e.decision.verdict == "approved"),
        key=lambda e: e.decision.decided_at,
        reverse=True,
    )
    keep = max(APPROVAL_FLOOR, 2 * len(edited))
    return edited + approved[:keep]


def row(example: Example) -> dict[str, Any]:
    reply: dict[str, Any] = {
        "role": "assistant",
        "content": example.final.content,
    }
    if example.final.tool_calls:
        reply["tool_calls"] = [
            {
                "id": f"call_{index}",
                "type": "function",
                "function": {"name": call.name, "arguments": call.arguments},
            }
            for index, call in enumerate(example.final.tool_calls)
        ]
    out: dict[str, Any] = {
        "id": example.id,
        "kind": example.proposal.kind,
        "messages": [*chat_messages(example.proposal.context), reply],
    }
    if example.proposal.tools:
        out["tools"] = [tool.openai() for tool in example.proposal.tools]
    return out


def held_out(item_id: str) -> bool:
    digest = hashlib.sha256(item_id.encode()).hexdigest()
    return int(digest[:8], 16) % VALID_EVERY == 0


@dataclass(frozen=True)
class Split:
    train: list[Example]
    valid: list[Example]

    @property
    def ids(self) -> list[str]:
        return sorted(e.id for e in self.train + self.valid)


def split(examples: list[Example]) -> Split | None:
    valid = [e for e in examples if held_out(e.id)]
    train = [e for e in examples if not held_out(e.id)]
    if not valid and train:
        newest = max(train, key=lambda e: e.decision.decided_at)
        train.remove(newest)
        valid.append(newest)
    if len(train) < MIN_TRAIN:
        return None
    return Split(train, valid)


def iterations(train: int, replay_share: float) -> int:
    mixed = train / (1.0 - replay_share)
    return max(1, min(400, round(2 * mixed)))


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))


def write(
    folder: Path,
    chosen: Split,
    general: list[dict[str, Any]],
    replay: list[dict[str, Any]],
) -> None:
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    write_jsonl(folder / "train.jsonl", [row(e) for e in chosen.train])
    write_jsonl(folder / "valid.jsonl", [row(e) for e in chosen.valid])
    write_jsonl(folder / "general.jsonl", general)
    write_jsonl(folder / "replay.jsonl", replay)


def totals(items: dict[str, Item]) -> Totals:
    counts = {"approved": 0, "edited": 0, "denied": 0}
    for item in items.values():
        if item.decision is not None:
            counts[item.decision.verdict] += 1
    return Totals(proposed=len(items), **counts)


def days(items: dict[str, Item], start_hour: int) -> list[Day]:
    counts: dict[str, dict[str, int]] = defaultdict(
        lambda: {"approved": 0, "edited": 0, "denied": 0}
    )
    distances: dict[str, list[float]] = defaultdict(list)
    for item in items.values():
        decision = item.decision
        if decision is None:
            continue
        date = day_of(decision.decided_at, start_hour)
        counts[date][decision.verdict] += 1
        if decision.final is not None and decision.verdict != "denied":
            distances[date].append(
                edit_distance(item.proposal.draft, decision.final)
            )
    out = []
    for date in sorted(counts)[-KEEP_DAYS:]:
        seen = distances[date]
        mean = round(sum(seen) / len(seen), 4) if seen else None
        out.append(Day(date=date, edit_distance=mean, **counts[date]))
    return out
