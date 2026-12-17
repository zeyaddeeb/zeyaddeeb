from __future__ import annotations

import itertools
import json
import stat
import uuid
from collections.abc import Iterator
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest

from understudy import dataset
from understudy.draft import TOOLBOX, Plan, draft, plan
from understudy.inbox import Inbox, Item
from understudy.loop import Loop, Settings
from understudy.schema import Command, Reply, StatusCommand, TrainCommand
from understudy.site import (
    Action,
    Call,
    ContextMessage,
    Link,
    Proposal,
    Settled,
    Site,
)

TOKEN = "us_" + "a" * 43
NOON = datetime(2026, 12, 16, 12, 0).astimezone()


def proposal(
    item_id: str, content: str = "Sounds good.", **extra: Any
) -> Proposal:
    return Proposal(
        id=item_id,
        kind=extra.get("kind", "reply"),
        title="A message",
        context=[
            ContextMessage(role="system", content="Reply as you would."),
            ContextMessage(role="user", content="Free at 3?", author="Ana"),
        ],
        tools=extra.get("tools", []),
        draft=Action(content=content, tool_calls=extra.get("calls", [])),
        model="base",
        created_at=extra.get("created_at", NOON),
    )


def settled(
    item_id: str,
    verdict: str = "approved",
    content: str = "Sounds good.",
    at: datetime = NOON,
) -> Settled:
    return Settled(
        id=item_id,
        verdict=verdict,
        final=None if verdict == "denied" else Action(content=content),
        note="too stiff" if verdict == "denied" else "",
        public=False,
        decided_at=at,
    )


def test_link_requires_https_unless_local(tmp_path: Path) -> None:
    with pytest.raises(ValueError, match="https"):
        Link(site="http://example.com/blog", token=TOKEN)
    assert Link(site="https://example.com/blog/", token=TOKEN).site == (
        "https://example.com/blog"
    )
    local = Link(site="http://127.0.0.1:3011/blog", token=TOKEN)
    path = tmp_path / "link" / "link.json"
    local.save(path)
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert Link.load(path) == local
    with pytest.raises(ValueError):
        Link(site="https://example.com", token="us_short")


def test_inbox_keeps_the_latest_decision(tmp_path: Path) -> None:
    inbox = Inbox(tmp_path)
    inbox.propose([proposal("a"), proposal("b")])
    inbox.posted(["a"])
    assert [d.id for d in inbox.decide([settled("a"), settled("z")])] == ["a"]
    assert inbox.decide([settled("a")]) == []
    later = settled("a", "edited", "Sure, 3 works.", NOON + timedelta(1))
    assert inbox.decide([later]) == [later]
    items = inbox.items()
    assert items["a"].posted and not items["b"].posted
    assert items["a"].decision == later
    assert items["b"].decision is None
    assert stat.S_IMODE(inbox.path.stat().st_mode) == 0o600


def test_inbox_reads_back_a_denial(tmp_path: Path) -> None:
    inbox = Inbox(tmp_path)
    inbox.propose([proposal("a")])
    denial = settled("a", "denied")
    assert inbox.decide([denial]) == [denial]
    assert Inbox(tmp_path).items()["a"].decision == denial


def items_with(decisions: list[tuple[str, Settled]]) -> dict[str, Item]:
    return {
        item_id: Item(proposal(item_id), True, decision)
        for item_id, decision in decisions
    }


def test_approvals_are_capped_and_edits_kept(tmp_path: Path) -> None:
    decisions = [
        (f"a{i}", settled(f"a{i}", at=NOON + timedelta(minutes=i)))
        for i in range(12)
    ]
    decisions += [
        (f"e{i}", settled(f"e{i}", "edited", f"Edited {i}")) for i in range(2)
    ]
    decisions.append(("d", settled("d", "denied")))
    chosen = dataset.usable(items_with(decisions))
    ids = {e.id for e in chosen}
    assert {"e0", "e1"} <= ids
    assert "d" not in ids
    approved = sorted(i for i in ids if i.startswith("a"))
    assert approved == sorted(f"a{i}" for i in range(4, 12))


def test_split_always_holds_one_out() -> None:
    examples = dataset.usable(
        items_with(
            [(f"x{i}", settled(f"x{i}", "edited", f"E{i}")) for i in range(5)]
        )
    )
    chosen = dataset.split(examples)
    assert chosen is not None
    assert len(chosen.valid) >= 1
    assert len(chosen.train) + len(chosen.valid) == 5
    assert dataset.split(examples[:4]) is None


def test_iterations_are_two_passes_over_the_mix() -> None:
    assert dataset.iterations(4, 0.4) == 13
    assert dataset.iterations(60, 0.4) == 200
    assert dataset.iterations(1000, 0.4) == 400


def test_edit_distance_and_days() -> None:
    same = Action(content="Sounds good.")
    assert dataset.edit_distance(same, same) == 0.0
    assert dataset.edit_distance(same, Action(content="Nope.")) > 0.5
    late = datetime(2026, 12, 17, 0, 30).astimezone()
    items = items_with(
        [
            ("a", settled("a", at=late)),
            ("b", settled("b", "edited", "Sounds great.", late)),
            ("c", settled("c", "denied", at=late + timedelta(hours=3))),
        ]
    )
    days = dataset.days(items, start_hour=2)
    assert [(d.date, d.approved, d.edited, d.denied) for d in days] == [
        ("2026-12-16", 1, 1, 0),
        ("2026-12-17", 0, 0, 1),
    ]
    assert days[0].edit_distance is not None
    assert 0.0 < days[0].edit_distance < 0.5
    assert days[1].edit_distance is None


def test_rows_carry_tools_and_calls() -> None:
    call = Call(name="search", arguments={"pattern": "TODO"})
    item = proposal("t", kind="task", tools=TOOLBOX[:2])
    decision = Settled(
        id="t",
        verdict="edited",
        final=Action(content="Looking.", tool_calls=[call]),
        note="",
        public=False,
        decided_at=NOON,
    )
    [example] = dataset.usable({"t": Item(item, True, decision)})
    row = dataset.row(example)
    assert row["messages"][-1] == {
        "role": "assistant",
        "content": "Looking.",
        "tool_calls": [
            {
                "id": "call_0",
                "type": "function",
                "function": {
                    "name": "search",
                    "arguments": {"pattern": "TODO"},
                },
            }
        ],
    }
    assert [t["function"]["name"] for t in row["tools"]] == [
        "read_file",
        "search",
    ]
    assert row["messages"][0]["role"] == "system"


def test_plan_is_stable_and_mixes_kinds() -> None:
    first = plan("2026-12-16", 8)
    assert first == plan("2026-12-16", 8)
    assert {p.kind for p in first} == {"reply", "task", "code", "chat"}
    assert first != plan("2026-12-17", 8)
    for kind in ("reply", "task", "code", "chat"):
        themes = [p.theme for p in plan("2026-12-16", 32) if p.kind == kind]
        assert len(set(themes)) == len(themes)


class FakeModel:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.scene: dict[str, str] | str = {
            "title": "Lunch tomorrow",
            "author": "Ana",
            "relation": "a friend",
            "channel": "text",
            "message": "lunch tomorrow?",
            "request": "Find where the port is set.",
        }
        self.tool_calls: list[dict[str, Any]] = [
            {
                "id": "c1",
                "type": "function",
                "function": {
                    "name": "search",
                    "arguments": json.dumps({"pattern": "PORT"}),
                },
            }
        ]

    def __call__(self, request: httpx.Request) -> httpx.Response:
        body = json.loads(request.content)
        self.calls.append(body)
        first = body["messages"][0]
        if body.get("stream"):
            return self.stream("A base answer.")
        if first["role"] == "user" and first["content"].startswith("Invent"):
            content = (
                self.scene
                if isinstance(self.scene, str)
                else json.dumps(self.scene)
            )
            return self.message({"role": "assistant", "content": content})
        if first["role"] == "system" and body.get("tools"):
            return self.message(
                {
                    "role": "assistant",
                    "content": "Looking for it.",
                    "tool_calls": self.tool_calls,
                }
            )
        if body.get("tools"):
            return self.message({"role": "assistant", "content": "ok"})
        return self.message({"role": "assistant", "content": "Sure, 1pm?"})

    def message(self, message: dict[str, Any]) -> httpx.Response:
        return httpx.Response(
            200,
            json={"choices": [{"message": message, "finish_reason": "stop"}]},
        )

    def stream(self, text: str) -> httpx.Response:
        chunks = [
            {"choices": [{"delta": {"content": text}}]},
            {"choices": [], "usage": {"completion_tokens": 3}},
        ]
        lines = "".join(f"data: {json.dumps(c)}\n\n" for c in chunks)
        return httpx.Response(200, text=lines + "data: [DONE]\n\n")


@pytest.fixture
def model() -> FakeModel:
    return FakeModel()


@pytest.fixture
def local(model: FakeModel) -> Iterator[httpx.Client]:
    with httpx.Client(
        base_url="http://model", transport=httpx.MockTransport(model)
    ) as client:
        yield client


def test_draft_builds_a_task_with_tool_calls(local: httpx.Client) -> None:
    made, reason = draft(local, Plan("task", "a theme"), "base")
    assert reason == ""
    assert made is not None
    assert made.tools == TOOLBOX
    assert made.draft.tool_calls == [
        Call(name="search", arguments={"pattern": "PORT"})
    ]
    assert made.context[1].content == "Find where the port is set."


def test_draft_refuses_bad_scenes_and_unknown_tools(
    local: httpx.Client, model: FakeModel
) -> None:
    model.scene = "no json here"
    made, reason = draft(local, Plan("reply", "a theme"), "base")
    assert made is None
    assert "JSON" in reason
    model.scene = {"title": "x", "request": "Do it."}
    model.tool_calls = [
        {"function": {"name": "delete_everything", "arguments": "{}"}}
    ]
    made, reason = draft(local, Plan("task", "a theme"), "base")
    assert made is None
    assert "not one of the task's tools" in reason


class FakeSite:
    def __init__(self) -> None:
        self.items: dict[str, dict[str, Any]] = {}
        self.decisions: dict[str, dict[str, Any]] = {}
        self.acked: list[str] = []
        self.status: dict[str, Any] | None = None

    def __call__(self, request: httpx.Request) -> httpx.Response:
        if request.headers["authorization"] != f"Bearer {TOKEN}":
            return httpx.Response(401, json={"error": "unknown device"})
        path = request.url.path.removeprefix("/blog/api/understudy")
        match request.method, path:
            case "POST", "/items":
                body = json.loads(request.content)
                fresh = [i for i in body["items"] if i["id"] not in self.items]
                for item in fresh:
                    self.items[item["id"]] = item
                return httpx.Response(200, json={"received": len(fresh)})
            case "GET", "/decisions":
                waiting = [
                    d
                    for item_id, d in self.decisions.items()
                    if item_id not in self.acked
                ]
                return httpx.Response(200, json={"decisions": waiting})
            case "POST", "/ack":
                ids = json.loads(request.content)["ids"]
                self.acked += ids
                return httpx.Response(200, json={"acknowledged": len(ids)})
            case "PUT", "/status":
                self.status = json.loads(request.content)
                return httpx.Response(200, json={"ok": True})
        return httpx.Response(404, json={"error": "no route"})

    def decide(self, item_id: str, verdict: str, content: str) -> None:
        self.decisions[item_id] = settled(
            item_id, verdict, content, NOON + timedelta(hours=1)
        ).wire()


class FakeServer:
    def __init__(self) -> None:
        self.serving: str | None = None
        self.training: dict[str, Any] | None = None
        self.down = False
        self.specs: list[Any] = []

    def __call__(self, command: Command) -> Reply:
        if self.down:
            raise ConnectionRefusedError("no server")
        match command:
            case StatusCommand():
                return Reply(
                    ok=True,
                    result={
                        "model": "Qwen4-35B-A3B-4bit",
                        "serving": self.serving,
                        "training": self.training,
                    },
                )
            case TrainCommand(spec=spec):
                self.specs.append(spec)
                self.training = {"phase": "train", "step": 0, "iters": 40}
                return Reply(ok=True, result={"started": True})
        return Reply(ok=False, error="unsupported")


@pytest.fixture
def world(
    tmp_path: Path, local: httpx.Client, monkeypatch: pytest.MonkeyPatch
) -> Iterator[tuple[Loop, FakeSite, FakeServer]]:
    ids = itertools.count(1)
    monkeypatch.setattr(
        "understudy.draft.uuid.uuid4", lambda: uuid.UUID(int=next(ids))
    )
    fake = FakeSite()
    server = FakeServer()
    site = Site(
        Link(site="https://example.com/blog", token=TOKEN),
        transport=httpx.MockTransport(fake),
    )
    settings = Settings(state=tmp_path / "state", per_day=6, pending_cap=10)
    loop = Loop(settings, site, local, control=server, now=lambda: NOON)
    yield loop, fake, server
    site.close()


def test_sync_drafts_posts_and_reports(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, _ = world
    report = loop.once()
    assert report["drafted"] == 6
    assert report["training"].startswith("waiting for more")
    assert len(site.items) == 6
    assert all(i.posted for i in loop.inbox.items().values())
    assert {i.proposal.created_at for i in loop.inbox.items().values()} == {
        NOON
    }
    assert site.status is not None
    assert site.status["totals"] == {
        "proposed": 6,
        "approved": 0,
        "edited": 0,
        "denied": 0,
    }
    assert site.status["serving"] is None
    assert loop.once()["drafted"] == 0


def test_sync_collects_trains_once_and_acks(
    world: tuple[Loop, FakeSite, FakeServer], model: FakeModel
) -> None:
    loop, site, server = world
    loop.once()
    ids = list(site.items)
    for index, item_id in enumerate(ids):
        verdict = "edited" if index % 2 else "approved"
        site.decide(item_id, verdict, f"Reply {index}")
    report = loop.once()
    assert report["collected"] == 6
    assert sorted(site.acked) == sorted(ids)
    assert report["training"].startswith("started ")
    assert report["drafted"] == 0
    [spec] = server.specs
    assert spec.replay_share == 0.4
    assert spec.max_seq_length == 4096
    rows = (spec.data / "train.jsonl").read_text().splitlines()
    valid = (spec.data / "valid.jsonl").read_text().splitlines()
    assert len(rows) + len(valid) == 6
    assert spec.iters == dataset.iterations(len(rows), 0.4)
    general = [json.loads(r) for r in (spec.data / "general.jsonl").open()]
    assert {r["kind"] for r in general} == {"chat", "code", "prose", "tools"}
    assert (loop.inbox.folder / "anchors" / "replay.jsonl").exists()
    assert site.status is not None
    assert site.status["training"] == {
        "phase": "train",
        "step": 0,
        "iters": 40,
    }
    assert site.status["days"][0]["approved"] == 3

    server.training = None
    server.serving = "adapter-1"
    assert loop.once()["drafted"] == 0
    loop.now = lambda: NOON + timedelta(days=1)
    asked = len(model.calls)
    again = loop.once()
    assert again["training"] == "nothing new since the last run"
    assert again["drafted"] == 6
    assert not any(c.get("stream") for c in model.calls[asked:])


def test_sync_waits_for_the_base_model_to_build_anchors(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    server.serving = "adapter-from-elsewhere"
    loop.once()
    for item_id in site.items:
        site.decide(item_id, "edited", "Mine.")
    assert loop.once()["training"].startswith("the drift anchors")
    assert server.specs == []


def test_sync_survives_a_stopped_server(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    server.down = True
    report = loop.once()
    assert report == {
        "day": "2026-12-16",
        "collected": 0,
        "reposted": 0,
        "server": "not running",
    }
    assert site.status is None


def test_sync_reports_runs_from_the_log(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, _ = world
    metrics = {
        "gain": 0.4,
        "candidate_valid": 1.1,
        "serving_valid": 1.5,
        "drift": {"chat": -0.1, "prose": 0.02},
        "train_examples": 9,
    }
    loop.store.record(
        {
            "event": "trained",
            "adapter": "r1",
            "passed": True,
            "reasons": [],
            "metrics": metrics,
        }
    )
    loop.store.record({"event": "promoted", "adapter": "r1", "replaced": None})
    loop.once()
    assert site.status is not None
    [run] = site.status["runs"]
    assert run["id"] == "r1"
    assert run["promoted"] is True
    assert run["validLoss"] == 1.1
    assert run["servingLoss"] == 1.5
    assert run["examples"] == 9
