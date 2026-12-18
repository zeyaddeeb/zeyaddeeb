from __future__ import annotations

import difflib
import hashlib
import json
from collections import defaultdict
from dataclasses import dataclass, replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from understudy.draft import chat_messages
from understudy.inbox import Item, Partition
from understudy.site import Action, Day, Proposal, Settled, Totals

VALID_EVERY = 6
MIN_TRAIN = 4
MIN_VALID = 2
APPROVAL_FLOOR = 8
KEEP_DAYS = 400


@dataclass(frozen=True)
class Example:
    proposal: Proposal
    decision: Settled
    final: Action
    partition: Partition | None = None
    trajectory: str | None = None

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
        Example(
            item.proposal,
            item.decision,
            item.decision.final,
            item.partition,
            item.trajectory,
        )
        for item in items.values()
        if item.decision is not None
        and item.decision.verdict != "denied"
        and item.decision.final is not None
        and not item.versions
        and not item.series
    ]


def supersede_by_theme(items: dict[str, Item]) -> dict[str, Item]:
    latest: dict[tuple[str, str], str] = {}
    ordered = sorted(
        items.items(),
        key=lambda pair: (
            pair[1].decision.decided_at
            if pair[1].decision is not None
            else pair[1].proposal.created_at
        ),
    )
    dropped: set[str] = set()
    for key, item in ordered:
        if not item.theme or item.versions or item.series:
            continue
        if item.decision is None or item.decision.verdict == "denied":
            continue
        topic = (item.proposal.kind, item.theme.casefold())
        previous = latest.get(topic)
        if previous is not None:
            dropped.add(previous)
        latest[topic] = key
    return {k: v for k, v in items.items() if k not in dropped}


def sample_weight(
    example: Example,
    *,
    now: datetime | None = None,
    half_life_days: float | None = None,
) -> float:
    if half_life_days is None or now is None:
        return 1.0
    if half_life_days <= 0.0:
        raise ValueError("half_life_days must be positive")
    age_seconds = max(0.0, (now - example.decision.decided_at).total_seconds())
    age_days = age_seconds / 86400.0
    return 0.5 ** (age_days / half_life_days)


def usable(
    items: dict[str, Item], *, supersede_themes: bool = False
) -> list[Example]:
    source = supersede_by_theme(items) if supersede_themes else items
    examples = accepted(source)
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
    valid, train = [], []
    for e in examples:
        if held_out(e.trajectory or e.id) or e.partition == "valid":
            valid.append(e)
        else:
            train.append(e)
    if len(valid) < MIN_VALID:
        fresh = sorted(
            (e for e in train if e.partition is None and not e.trajectory),
            key=lambda e: e.decision.decided_at,
            reverse=True,
        )
        for e in fresh[: MIN_VALID - len(valid)]:
            train.remove(e)
            valid.append(e)
    if len(train) < MIN_TRAIN or len(valid) < MIN_VALID:
        return None
    return Split(train, valid)


def iterations(
    train: int,
    replay_share: float,
    *,
    passes: float = 2.0,
    max_iters: int = 400,
) -> int:
    mixed = train / (1.0 - replay_share)
    return max(1, min(max_iters, round(passes * mixed)))


def write_jsonl(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))


def write(
    folder: Path,
    chosen: Split,
    general: list[dict[str, Any]],
    replay: list[dict[str, Any]],
    *,
    paired: bool = False,
    now: datetime | None = None,
    half_life_days: float | None = None,
    promoted_at: datetime | None = None,
    distill_rows: list[dict[str, Any]] | None = None,
) -> None:
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    train = []
    for example in chosen.train:
        entry = row(example)
        if half_life_days is not None and now is not None:
            entry["sample_weight"] = round(
                sample_weight(example, now=now, half_life_days=half_life_days),
                6,
            )
        if paired and example.decision.verdict == "edited":
            old = row(replace(example, final=example.proposal.draft))
            entry["rejected"] = old["messages"][-1]
        train.append(entry)
    if distill_rows:
        train.extend(distill_rows)
    valid_rows = []
    for example in chosen.valid:
        entry = row(example)
        if (
            promoted_at is not None
            and example.decision.decided_at > promoted_at
        ):
            entry["prospective"] = True
        valid_rows.append(entry)
    write_jsonl(folder / "train.jsonl", train)
    write_jsonl(folder / "valid.jsonl", valid_rows)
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
