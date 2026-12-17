from __future__ import annotations

import hashlib
import json
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from pathlib import Path
from typing import Any

import httpx

from understudy import dataset
from understudy.control import send
from understudy.data import read_jsonl
from understudy.draft import draft, plan
from understudy.inbox import Inbox
from understudy.probes import (
    AGENT,
    AGENT_REPLAY,
    GENERAL,
    REPLAY,
    agent_rows,
    answers,
)
from understudy.schema import (
    Command,
    Reply,
    StatusCommand,
    TrainCommand,
    TrainSpec,
)
from understudy.site import Proposal, Run, Site, Status, Training
from understudy.store import Store, write_text

POST_BATCH = 50
ACK_BATCH = 200
KEEP_RUNS = 200


def chunks[T](values: list[T], size: int) -> Iterator[list[T]]:
    for start in range(0, len(values), size):
        yield values[start : start + size]


@dataclass(frozen=True)
class Settings:
    state: Path
    server: str = "http://127.0.0.1:8642"
    api_key: str | None = None
    per_day: int = 5
    pending_cap: int = 10
    train_hour: int = 2
    train_now: bool = False
    learning_rate: float = 1e-5
    replay_share: float = 0.4
    max_seq_length: int = 4096
    drift_budgets: dict[str, float] = field(default_factory=dict)
    timeout: float = 600.0


class Loop:
    def __init__(
        self,
        settings: Settings,
        site: Site,
        local: httpx.Client,
        control: Callable[[Command], Reply] | None = None,
        now: Callable[[], datetime] = lambda: datetime.now(UTC),
    ) -> None:
        settings.state.mkdir(parents=True, exist_ok=True, mode=0o700)
        self.settings = settings
        self.site = site
        self.local = local
        self.now = now
        self.inbox = Inbox(settings.state)
        self.store = Store(settings.state)
        socket = settings.state / "control.sock"
        self.control = control or (lambda command: send(socket, command))

    def server(self) -> dict[str, Any] | None:
        try:
            reply = self.control(StatusCommand(cmd="status"))
        except OSError:
            return None
        if not reply.ok or reply.result is None:
            raise RuntimeError(f"the server refused status: {reply.error}")
        return reply.result

    def collect(self) -> int:
        decisions = self.site.decisions()
        fresh = self.inbox.decide(decisions)
        items = self.inbox.items()
        settled = [
            d.id
            for d in decisions
            if d.id in items and items[d.id].decision is not None
        ]
        for batch in chunks(settled, ACK_BATCH):
            self.site.ack(batch)
        return len(fresh)

    def post(self) -> int:
        waiting = [
            item.proposal
            for item in self.inbox.items().values()
            if not item.posted and item.decision is None
        ]
        for batch in chunks(waiting, POST_BATCH):
            self.site.post(batch)
            self.inbox.posted([p.id for p in batch])
        return len(waiting)

    def draft(self, status: dict[str, Any], day: str) -> list[Proposal]:
        hour = self.settings.train_hour
        items = self.inbox.items().values()
        pending = sum(1 for item in items if item.decision is None)
        made = sum(
            1
            for item in items
            if dataset.day_of(item.proposal.created_at, hour) == day
        )
        want = min(
            self.settings.per_day - made, self.settings.pending_cap - pending
        )
        schedule = plan(day, 2 * self.settings.per_day)
        attempt = made + self.inbox.failures(day)
        model = str(status["serving"] or status["model"])[:64]
        new: list[Proposal] = []
        while len(new) < want and attempt < len(schedule):
            item = schedule[attempt]
            attempt += 1
            try:
                proposal, reason = draft(
                    self.local, item, model, created_at=self.now()
                )
            except httpx.HTTPError as error:
                proposal, reason = None, f"the server failed: {error}"
            if proposal is None:
                self.inbox.failed(day, item.kind, reason[:300])
                continue
            self.inbox.propose([proposal])
            new.append(proposal)
        return new

    def anchors(
        self, status: dict[str, Any]
    ) -> tuple[list[dict[str, Any]], list[dict[str, Any]]] | None:
        folder = self.inbox.folder / "anchors"
        general, replay = folder / "general.jsonl", folder / "replay.jsonl"
        if general.exists() and replay.exists():
            return read_jsonl(general), read_jsonl(replay)
        if status["serving"] is not None:
            return None
        general_rows = answers(
            self.local,
            [(kind, p) for kind, prompts in GENERAL.items() for p in prompts],
        )
        general_rows += agent_rows(self.local, "tools", AGENT)
        replay_rows = answers(self.local, [("replay", p) for p in REPLAY])
        replay_rows += agent_rows(self.local, "replay", AGENT_REPLAY)
        folder.mkdir(parents=True, exist_ok=True, mode=0o700)
        for path, rows in ((replay, replay_rows), (general, general_rows)):
            write_text(path, "".join(json.dumps(r) + "\n" for r in rows))
        return general_rows, replay_rows

    def train(self, status: dict[str, Any], day: str) -> str:
        if status["training"] is not None:
            return "a run is in progress"
        examples = dataset.usable(self.inbox.items())
        chosen = dataset.split(examples)
        if chosen is None:
            return (
                f"waiting for more approved or edited items, "
                f"{len(examples)} so far"
            )
        last = self.inbox.last_training()
        if last is not None and last["ids"] == chosen.ids:
            return "nothing new since the last run"
        if not self.settings.train_now and last and last["day"] == day:
            return (
                f"one run a day; the next after {self.settings.train_hour}:00"
            )
        anchors = self.anchors(status)
        if anchors is None:
            return (
                "the drift anchors must be the base model's answers, but an "
                "adapter is being served; roll back to the base first"
            )
        digest = hashlib.sha256("\n".join(chosen.ids).encode()).hexdigest()
        folder = self.inbox.folder / "rounds" / f"{day}-{digest[:8]}"
        dataset.write(folder, chosen, *anchors)
        spec = TrainSpec(
            data=folder.resolve(),
            iters=dataset.iterations(
                len(chosen.train), self.settings.replay_share
            ),
            learning_rate=self.settings.learning_rate,
            replay_share=self.settings.replay_share,
            max_seq_length=self.settings.max_seq_length,
            drift_budgets=self.settings.drift_budgets,
        )
        reply = self.control(TrainCommand(cmd="train", spec=spec))
        if not reply.ok:
            raise RuntimeError(f"the server refused the run: {reply.error}")
        self.inbox.started(day, chosen.ids, folder.name)
        return (
            f"started {spec.iters} steps on {len(chosen.train)} items, "
            f"{len(chosen.valid)} held out"
        )

    def runs(self) -> list[Run]:
        events = self.store.events()
        promoted = {e["adapter"] for e in events if e["event"] == "promoted"}
        runs = []
        for event in events:
            if event["event"] != "trained":
                continue
            metrics = event["metrics"]
            runs.append(
                Run(
                    id=event["adapter"],
                    at=datetime.fromtimestamp(event["at"], UTC),
                    passed=event["passed"],
                    promoted=event["adapter"] in promoted,
                    gain=metrics["gain"],
                    valid_loss=metrics["candidate_valid"],
                    serving_loss=metrics["serving_valid"],
                    drift={k[:32]: v for k, v in metrics["drift"].items()},
                    examples=metrics["train_examples"],
                    reasons=[r[:300] for r in event["reasons"][:10]],
                )
            )
        return runs[-KEEP_RUNS:]

    def snapshot(self, status: dict[str, Any]) -> Status:
        items = self.inbox.items()
        session = status["training"]
        training = (
            Training(
                phase=str(session["phase"])[:40],
                step=session["step"],
                iters=session["iters"],
            )
            if session is not None
            else None
        )
        return Status(
            updated_at=self.now(),
            base=str(status["model"])[:80],
            serving=status["serving"],
            training=training,
            totals=dataset.totals(items),
            days=dataset.days(items, self.settings.train_hour),
            runs=self.runs(),
        )

    def once(self) -> dict[str, Any]:
        day = dataset.day_of(self.now(), self.settings.train_hour)
        report: dict[str, Any] = {"day": day, "collected": self.collect()}
        report["reposted"] = self.post()
        status = self.server()
        if status is None:
            report["server"] = "not running"
            return report
        report["training"] = self.train(status, day)
        status = self.server() or status
        if status["training"] is None:
            report["drafted"] = len(self.draft(status, day))
            report["posted"] = self.post()
        else:
            report["drafted"] = 0
        self.site.put_status(self.snapshot(status))
        return report


def local_client(settings: Settings) -> httpx.Client:
    headers = (
        {"Authorization": f"Bearer {settings.api_key}"}
        if settings.api_key
        else {}
    )
    return httpx.Client(
        base_url=settings.server, headers=headers, timeout=settings.timeout
    )
