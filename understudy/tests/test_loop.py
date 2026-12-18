from __future__ import annotations

import fcntl
import itertools
import json
import stat
import uuid
from collections.abc import Iterator
from dataclasses import replace
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

import httpx
import pytest

from understudy import curriculum, dataset
from understudy.draft import TOOLBOX, Plan, draft, plan
from understudy.inbox import Inbox, Item
from understudy.loop import Loop, Settings
from understudy.schema import (
    Command,
    Reply,
    SampleCommand,
    StatusCommand,
    TrainCommand,
)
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


def test_split_requires_four_training_and_two_validation_rows() -> None:
    examples = dataset.usable(
        items_with(
            [(f"x{i}", settled(f"x{i}", "edited", f"E{i}")) for i in range(6)]
        )
    )
    chosen = dataset.split(examples)
    assert chosen is not None
    assert len(chosen.valid) == 2
    assert len(chosen.train) == 4
    assert dataset.split(examples[:5]) is None


def test_fallback_holdouts_stay_reserved_across_runs(tmp_path: Path) -> None:
    inbox = Inbox(tmp_path)
    ids = [str(uuid.UUID(int=i)) for i in range(1, 9)]
    assert not any(map(dataset.held_out, ids))
    inbox.propose([proposal(i) for i in ids])
    inbox.decide([settled(i) for i in ids[:6]])
    first = dataset.split(dataset.usable(inbox.items()))
    assert first is not None
    reserved = [e.id for e in first.valid]
    inbox.started("2026-12-16", first.ids, "round", reserved)
    inbox.decide([settled(i, at=NOON + timedelta(days=1)) for i in ids[6:]])
    second = dataset.split(dataset.usable(Inbox(tmp_path).items()))
    assert second is not None
    assert {e.id for e in second.valid} == set(reserved)
    assert not set(reserved).intersection(e.id for e in second.train)


def test_legacy_rows_cannot_become_new_fallbacks(tmp_path: Path) -> None:
    inbox = Inbox(tmp_path)
    ids = [str(uuid.UUID(int=i)) for i in range(1, 9)]
    inbox.propose([proposal(i) for i in ids])
    inbox.decide([settled(i) for i in ids[:6]])
    inbox._append([{"type": "training", "ids": ids[:6], "data": "old"}])
    assert dataset.split(dataset.usable(inbox.items())) is None
    inbox.decide([settled(i) for i in ids[6:]])
    chosen = dataset.split(dataset.usable(inbox.items()))
    assert chosen is not None
    assert {e.id for e in chosen.valid} == set(ids[6:])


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


TRAINED = {
    "adapter": "a1",
    "passed": False,
    "reasons": [],
    "metrics": {
        "gain": 0.0,
        "candidate_valid": 1.0,
        "serving_valid": 1.0,
        "drift": {},
        "train_examples": 4,
    },
}


def train_until_started(loop: Loop, site: FakeSite) -> None:
    loop.once()
    for item_id in site.items:
        site.decide(item_id, "edited", "Mine.")
    assert loop.once()["training"].startswith("started ")


def end_run(loop: Loop, server: FakeServer, event: str, **extra: Any) -> None:
    server.training = None
    spec = server.specs[-1].model_dump(mode="json")
    loop.store.record({"event": "training_started", "spec": spec})
    loop.store.record({"event": event, **extra})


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
    assert spec.min_gain == 0.01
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


def test_weekly_sync_keeps_comparison_and_memory_out_of_training(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:

    loop, site, server = world
    loop.once()
    first = list(site.items)
    site.decide(first[0], "denied", "")
    site.decide(first[1], "edited", "Less formal.")
    loop.collect()
    server.serving = "adapter-3"
    seen = []

    def respond(command: Command):
        if isinstance(command, SampleCommand):
            seen.append(command.adapter)
            text = "Let's go." if command.adapter else "Sure."
            return Reply(ok=True, result={"text": text})
        return server(command)

    loop.control = respond
    loop.now = lambda: NOON + timedelta(days=1)
    path = loop.inbox.folder / "profile.json"
    path.write_text(
        json.dumps(
            {
                "preferences": [{"text": "private preference"}],
                "facts": [{"text": "private fact"}],
                "public_lessons": [
                    {"date": "2026-12-16", "text": "Approved lesson"}
                ],
            }
        )
    )
    assert loop.once()["drafted"] == 6
    assert seen == [None, "adapter-3"]
    [blind] = [i for i in site.items.values() if i["model"] == "blind"]
    site.decide(blind["id"], "approved", "Let's go.")
    loop.once()
    assert site.status and site.status["votes"][0]["choice"] == "serving"
    assert site.status["totals"]["proposed"] == 11
    assert site.status["lessons"][0]["text"] == "Approved lesson"
    assert "private" not in json.dumps([site.items, site.status])
    assert blind["id"] not in {
        e.id for e in dataset.usable(loop.inbox.items())
    }


def test_sync_skips_when_lock_is_held(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, _, _ = world
    lock_path = loop.settings.state / "sync.lock"
    with lock_path.open("a+") as held:
        fcntl.flock(held.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        try:
            report = loop.once()
        finally:
            fcntl.flock(held.fileno(), fcntl.LOCK_UN)
    assert report == {
        "day": "2026-12-16",
        "skipped": "another sync is already running",
    }


def test_a_failed_run_is_retried_once_a_day(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    train_until_started(loop, site)
    end_run(loop, server, "training_failed", error="out of memory")
    assert loop.once()["training"].startswith("started ")
    end_run(loop, server, "training_failed", error="out of memory")
    for minutes in range(5, 60, 5):
        loop.now = lambda late=minutes: NOON + timedelta(minutes=late)
        report = loop.once()["training"]
        assert report.startswith("stopped after 2 runs today")
        assert "out of memory" in report
    assert len(server.specs) == 2
    loop.now = lambda: NOON + timedelta(days=1)
    assert loop.once()["training"].startswith("started ")


def test_a_cancelled_run_stays_cancelled(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    train_until_started(loop, site)
    end_run(loop, server, "training_cancelled")
    for days in (0, 1, 2):
        loop.now = lambda late=days: NOON + timedelta(days=late)
        assert "cancelled" in loop.once()["training"]
    assert len(server.specs) == 1
    loop.settings = replace(loop.settings, train_now=True)
    assert loop.once()["training"].startswith("started ")


def test_a_manual_run_does_not_reopen_a_finished_one(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    train_until_started(loop, site)
    end_run(loop, server, "trained", **TRAINED)
    loop.store.record(
        {"event": "training_started", "spec": {"data": "/tmp/by-hand"}}
    )
    loop.store.record({"event": "training_failed", "error": "by hand"})
    assert loop.once()["training"] == "nothing new since the last run"
    assert len(server.specs) == 1


@pytest.mark.parametrize(
    ("name", "body", "key", "message"),
    [
        ("profile.json", '{"facts": [{"text": "x",}]}', "profile", "line 1"),
        ("profile.json", '{"fcats": []}', "profile", "fcats"),
        ("checks.jsonl", '\n{"prompt": "Ship?"}\n', "training", "line 2"),
        ("checks.jsonl", "{not json}\n", "training", "line 1"),
    ],
)
def test_a_broken_owner_file_is_reported_and_the_sync_goes_on(
    world: tuple[Loop, FakeSite, FakeServer],
    name: str,
    body: str,
    key: str,
    message: str,
) -> None:
    loop, site, server = world
    loop.once()
    for item_id in site.items:
        site.decide(item_id, "edited", "Mine.")
    path = loop.inbox.folder / name
    path.write_text(body)
    site.status = None
    loop.now = lambda: NOON + timedelta(days=1)
    report = loop.once()
    assert name in report[key] and message in report[key]
    assert report["collected"] == 6
    assert site.status is not None
    if name == "profile.json":
        assert report["drafted"] == 0
    else:
        assert server.specs == []
        assert report["drafted"] == 6
    path.unlink()
    server.training = None
    assert not any("fixed" in str(v) for v in loop.once().values())


def test_status_names_the_repeating_question(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, _ = world
    loop.once()
    assert site.status is not None
    assert site.status["series"] == {
        "title": curriculum.SERIES,
        "cue": curriculum.CUE,
    }


def test_anchors_require_base_when_model_changes(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, server = world
    loop.once()
    for item_id in site.items:
        site.decide(item_id, "edited", "Mine.")
    assert loop.once()["training"].startswith("started ")
    meta = loop.inbox.folder / "anchors" / "meta.json"
    saved = json.loads(meta.read_text())
    saved["model_dir"] = "/old/4bit"
    meta.write_text(json.dumps(saved))
    server.training = None
    server.serving = "adapter-1"
    assert loop.anchors(loop.server() or {}) is None
    server.serving = None
    assert loop.anchors(loop.server() or {}) is not None
    assert json.loads(meta.read_text())["model_dir"] == ""


def test_partial_day_resume_tracks_cards_by_key(
    world: tuple[Loop, FakeSite, FakeServer],
) -> None:
    loop, site, _ = world
    loop.settings = Settings(
        state=loop.settings.state, per_day=6, pending_cap=2
    )
    first = loop.once()
    assert first["drafted"] == 2
    loop.now = lambda: NOON + timedelta(days=1)
    first_id = next(iter(site.items))
    site.decide(first_id, "approved", "Sounds good.")
    part1 = loop.once()
    assert part1["drafted"] == 1
    second_id = list(site.items)[1]
    site.decide(second_id, "denied", "")
    part2 = loop.once()
    assert part2["drafted"] == 1
    today = [
        i
        for i in loop.inbox.items().values()
        if dataset.day_of(i.proposal.created_at, 2) == "2026-12-17"
    ]
    assert len(today) == 2
    assert len({i.proposal.title for i in today}) == 2
