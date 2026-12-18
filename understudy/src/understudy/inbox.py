from __future__ import annotations

import json
import os
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Literal

from understudy.site import Proposal, Settled

Partition = Literal["train", "valid"]


@dataclass
class Item:
    proposal: Proposal
    posted: bool = False
    decision: Settled | None = None
    partition: Partition | None = None
    theme: str | None = None
    practice_of: str | None = None
    versions: dict[str, str | None] | None = None
    series: str | None = None
    trajectory: str | None = None


def _newer(decision: Settled, item: Item) -> bool:
    return (
        item.decision is None or decision.decided_at > item.decision.decided_at
    )


class Inbox:
    def __init__(self, root: Path) -> None:
        self.folder = root / "corpus"
        self.path = self.folder / "items.jsonl"

    def _append(self, events: list[dict[str, Any]]) -> None:
        if not events:
            return
        self.folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        now = time.time()
        lines = "".join(
            json.dumps({"at": now, **event}) + "\n" for event in events
        )
        fd = os.open(self.path, os.O_WRONLY | os.O_CREAT | os.O_APPEND, 0o600)
        with os.fdopen(fd, "a") as f:
            f.write(lines)
            f.flush()
            os.fsync(f.fileno())

    def events(self) -> list[dict[str, Any]]:
        if not self.path.exists():
            return []
        with self.path.open() as f:
            return [json.loads(line) for line in f if line.strip()]

    def propose(
        self,
        proposals: list[Proposal],
        *,
        theme: str | None = None,
        practice_of: str | None = None,
        versions: dict[str, str | None] | None = None,
        series: str | None = None,
        trajectory: str | None = None,
    ) -> None:
        self._append(
            [
                {
                    "type": "proposed",
                    "proposal": p.wire(),
                    "theme": theme,
                    "practice_of": practice_of,
                    "versions": versions,
                    "series": series,
                    "trajectory": trajectory,
                }
                for p in proposals
            ]
        )

    def posted(self, ids: list[str]) -> None:
        if ids:
            self._append([{"type": "posted", "ids": ids}])

    def decide(self, decisions: list[Settled]) -> list[Settled]:
        known = self.items()
        fresh = [
            d for d in decisions if d.id in known and _newer(d, known[d.id])
        ]
        self._append(
            [{"type": "decided", "decision": d.wire()} for d in fresh]
        )
        return fresh

    def failed(
        self, day: str, kind: str, reason: str, key: str | None = None
    ) -> None:
        event: dict[str, Any] = {
            "type": "failed",
            "day": day,
            "kind": kind,
            "reason": reason,
        }
        if key is not None:
            event["key"] = key
        self._append([event])

    def failures(self, day: str) -> int:
        return sum(
            1
            for e in self.events()
            if e["type"] == "failed" and e["day"] == day
        )

    def failed_keys(self, day: str) -> set[str]:
        return {
            str(e["key"])
            for e in self.events()
            if e["type"] == "failed" and e["day"] == day and e.get("key")
        }

    def started(
        self, day: str, ids: list[str], data: str, valid_ids: list[str]
    ) -> None:
        self._append(
            [
                {
                    "type": "training",
                    "day": day,
                    "ids": ids,
                    "data": data,
                    "valid_ids": valid_ids,
                }
            ]
        )

    def trainings(self, day: str) -> int:
        return sum(
            1
            for e in self.events()
            if e["type"] == "training" and e.get("day") == day
        )

    def last_training(self) -> dict[str, Any] | None:
        runs = [e for e in self.events() if e["type"] == "training"]
        return runs[-1] if runs else None

    def items(self) -> dict[str, Item]:
        items: dict[str, Item] = {}
        for event in self.events():
            match event["type"]:
                case "proposed":
                    proposal = Proposal.model_validate(event["proposal"])
                    items[proposal.id] = Item(
                        proposal,
                        theme=event.get("theme"),
                        practice_of=event.get("practice_of"),
                        versions=event.get("versions"),
                        series=event.get("series"),
                        trajectory=event.get("trajectory"),
                    )
                case "posted":
                    for item_id in event["ids"]:
                        if item_id in items:
                            items[item_id].posted = True
                case "decided":
                    decision = Settled.model_validate(event["decision"])
                    if decision.id in items:
                        items[decision.id].decision = decision
                case "training":
                    valid = set(event.get("valid_ids", ()))
                    for item_id in event["ids"]:
                        if item_id in items:
                            items[item_id].partition = (
                                "valid" if item_id in valid else "train"
                            )
        return items
