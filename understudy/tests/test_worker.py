from __future__ import annotations

import json
import threading
import time
from collections.abc import Generator
from pathlib import Path
from typing import Any

import pytest
from mlx_lm.tool_parsers.qwen3_coder import parse_tool_call

from understudy.schema import TrainSpec
from understudy.store import Store
from understudy.worker import (
    Busy,
    Chunk,
    Delta,
    Done,
    Event,
    GenerationJob,
    Outcome,
    Progress,
    Sampling,
    ToolCall,
    Worker,
)

SAMPLING = Sampling(0.0, 1.0, 0, 0.0, None, None, None, None)


class Crash(BaseException):
    pass


class FakeSession:
    def __init__(self, engine: FakeEngine, steps: int, passed: bool):
        self.engine = engine
        self.steps = steps
        self.passed = passed
        self.done = 0
        self.closed = False

    def step(self) -> Progress | Outcome:
        if self.engine.fail_training:
            raise RuntimeError("out of memory")
        if self.done == self.engine.crash_at:
            raise Crash
        time.sleep(0.005)
        self.done += 1
        if self.done < self.steps:
            return Progress("train", self.done, self.steps)
        self.engine.trained += 1
        return Outcome(
            params=f"candidate-{self.engine.trained}",
            metrics={"valid_loss": 0.5},
            passed=self.passed,
            reasons=[] if self.passed else ["no gain"],
        )

    def checkpoint(self, folder: Path) -> dict[str, Any]:
        name = f"fake-{self.done}.json"
        (folder / name).write_text(json.dumps({"done": self.done}))
        return {
            "step": self.done,
            "trained": False,
            "losses": [],
            "trained_tokens": 0,
            "train_seconds": 0.0,
            "files": [name],
            "data": "fake",
        }

    def describe(self) -> dict[str, Any]:
        return {"done": self.done, "total": self.steps}

    def close(self) -> None:
        self.closed = True


class FakeEngine:
    model_id = "fake"
    think_start = "<think>"
    think_end = "</think>"
    tool_markers: tuple[str, str] | None = ("<tool_call>", "</tool_call>")

    def parse_tool(
        self, text: str, tools: list[dict[str, Any]] | None
    ) -> dict[str, Any]:
        return parse_tool_call(text.strip(), tools)

    def __init__(self, text: list[str], steps: int = 40, passed: bool = True):
        self.text = text
        self.steps = steps
        self.passed = passed
        self.params: Any = "base"
        self.trained = 0
        self.fail_training = False
        self.fail_resume = False
        self.crash_at: int | None = None
        self.resumed_from: int | None = None
        self.sessions: list[FakeSession] = []
        self.seen: list[tuple[Any, int | None]] = []

    def stream(self, job: GenerationJob) -> Generator[Chunk]:
        live = self.sessions[-1].done if self.sessions else None
        self.seen.append((self.params, live))
        for i, piece in enumerate(self.text):
            last = i == len(self.text) - 1
            yield Chunk(piece, i + 1, "stop" if last else None, 100.0, 50.0)

    def session(self, spec: TrainSpec, serving: Any) -> FakeSession:
        session = FakeSession(self, self.steps, self.passed)
        self.sessions.append(session)
        return session

    def resume(
        self,
        spec: TrainSpec,
        serving: Any,
        folder: Path,
        state: dict[str, Any],
    ) -> FakeSession:
        if self.fail_resume:
            raise ValueError("the training data changed since the checkpoint")
        saved = json.loads((folder / state["files"][0]).read_text())
        session = FakeSession(self, self.steps, self.passed)
        session.done = saved["done"]
        self.resumed_from = saved["done"]
        self.sessions.append(session)
        return session

    def serve(self, params: Any) -> None:
        self.params = params

    def serving(self) -> Any:
        return self.params

    def base(self) -> Any:
        return "base"

    def save(self, params: Any, path: Path) -> None:
        path.write_text(str(params))

    def load(self, path: Path) -> Any:
        return path.read_text()

    def describe(self) -> dict[str, Any]:
        return {}


def collect(worker: Worker, **overrides: Any) -> list[Event]:
    events: list[Event] = []
    done = threading.Event()

    def emit(event: Event) -> None:
        events.append(event)
        if not isinstance(event, Delta):
            done.set()

    job = GenerationJob(
        prompt=[1, 2, 3],
        max_tokens=64,
        sampling=SAMPLING,
        stops=overrides.get("stops", ()),
        thinking=overrides.get("thinking", False),
        emit=emit,
    )
    worker.submit(job)
    assert done.wait(5)
    return events


def wait_idle(worker: Worker) -> None:
    deadline = time.monotonic() + 5
    while worker.status()["training"] is not None:
        assert time.monotonic() < deadline
        time.sleep(0.01)


def spec(tmp_path: Path) -> TrainSpec:
    return TrainSpec(data=tmp_path)


@pytest.fixture
def store(tmp_path: Path) -> Store:
    return Store(tmp_path / "state")


def test_generation_splits_thinking_and_stops(store: Store) -> None:
    engine = FakeEngine(["weigh it</th", "ink>\n\nCalm sea. ", "END more"])
    worker = Worker(engine, store)
    worker.start()
    try:
        events = collect(worker, thinking=True, stops=("END",))
    finally:
        worker.stop()
    reasoning = "".join(e.reasoning for e in events if isinstance(e, Delta))
    content = "".join(e.content for e in events if isinstance(e, Delta))
    assert reasoning == "weigh it"
    assert content == "Calm sea. "
    done = events[-1]
    assert isinstance(done, Done)
    assert done.finish_reason == "stop"
    assert done.prompt_tokens == 3


def test_generation_runs_between_training_steps(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["hello"], steps=60)
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        collect(worker)
        wait_idle(worker)
    finally:
        worker.stop()
    params, live = engine.seen[0]
    assert params == "base"
    assert live is not None
    assert live < 60


def test_passing_candidate_is_promoted(store: Store, tmp_path: Path) -> None:
    engine = FakeEngine(["hi"], steps=3)
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        wait_idle(worker)
        collect(worker)
    finally:
        worker.stop()
    current = store.current()
    assert current is not None
    assert engine.params == "candidate-1"
    assert engine.seen[-1][0] == "candidate-1"
    meta = store.meta(current)
    assert meta["passed"] is True
    assert meta["swap_seconds"] >= 0
    assert engine.sessions[0].closed


def test_failing_candidate_is_kept_but_not_served(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["hi"], steps=2, passed=False)
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        wait_idle(worker)
        status = worker.status()
    finally:
        worker.stop()
    assert store.current() is None
    assert engine.params == "base"
    assert status["last_training"]["reasons"] == ["no gain"]
    trained = [e for e in store.events() if e["event"] == "trained"]
    assert len(trained) == 1
    assert store.meta(trained[0]["adapter"])["passed"] is False


def test_rollback_walks_back_to_base(store: Store, tmp_path: Path) -> None:
    engine = FakeEngine(["hi"], steps=1)
    worker = Worker(engine, store)
    worker.start()
    try:
        for _ in range(2):
            worker.call(lambda: worker.start_training(spec(tmp_path))).result()
            wait_idle(worker)
        assert engine.params == "candidate-2"
        worker.call(worker.rollback).result()
        assert engine.params == "candidate-1"
        worker.call(worker.rollback).result()
        assert engine.params == "base"
        assert store.current() is None
        with pytest.raises(LookupError):
            worker.call(worker.rollback).result()
    finally:
        worker.stop()


def test_second_training_run_is_refused(store: Store, tmp_path: Path) -> None:
    engine = FakeEngine(["hi"], steps=10_000)
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        with pytest.raises(RuntimeError, match="already"):
            worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        worker.call(worker.cancel_training).result()
        assert worker.status()["training"] is None
    finally:
        worker.stop()
    assert engine.sessions[0].closed


def test_failed_step_keeps_serving(store: Store, tmp_path: Path) -> None:
    engine = FakeEngine(["hi"], steps=5)
    engine.fail_training = True
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        wait_idle(worker)
        status = worker.status()
        events = collect(worker)
    finally:
        worker.stop()
    assert status["last_training"]["failed"] == "out of memory"
    assert isinstance(events[-1], Done)
    assert engine.params == "base"


def test_queue_limit_raises_busy(store: Store) -> None:
    engine = FakeEngine(["hi"])
    worker = Worker(engine, store, max_waiting=0)
    worker.start()
    try:
        with pytest.raises(Busy):
            collect(worker)
    finally:
        worker.stop()


def test_restart_restores_current_adapter(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["hi"], steps=1)
    worker = Worker(engine, store)
    worker.start()
    try:
        worker.call(lambda: worker.start_training(spec(tmp_path))).result()
        wait_idle(worker)
    finally:
        worker.stop()
    fresh = FakeEngine(["hi"])
    again = Worker(fresh, Store(store.root))
    again.start()
    try:
        assert fresh.params == "candidate-1"
    finally:
        again.stop()


def spec_every(tmp_path: Path, every: int) -> TrainSpec:
    return TrainSpec(data=tmp_path, checkpoint_every=every)


def test_crash_resumes_from_the_last_checkpoint(
    store: Store, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(threading, "excepthook", lambda _: None)
    first = FakeEngine(["ok"], steps=40)
    first.crash_at = 17
    crashed = Worker(first, store)
    crashed.start()
    crashed.call(
        lambda: crashed.start_training(spec_every(tmp_path, 10))
    ).result()
    crashed._thread.join(5)
    assert not crashed._thread.is_alive()
    state = store.checkpoint()
    assert state is not None
    assert state["step"] == 10
    assert len(list(store.training.iterdir())) == 2

    second = FakeEngine(["ok"], steps=40)
    worker = Worker(second, store)
    worker.start()
    assert second.resumed_from == 10
    wait_idle(worker)
    worker.stop()
    assert store.current() is not None
    assert second.params == "candidate-1"
    assert store.checkpoint() is None
    events = [e["event"] for e in store.events()]
    assert "training_resumed" in events
    assert events[-1] == "promoted"


def test_clean_stop_checkpoints_where_it_is(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["ok"], steps=400)
    worker = Worker(engine, store)
    worker.start()
    worker.call(
        lambda: worker.start_training(spec_every(tmp_path, 1000))
    ).result()
    deadline = time.monotonic() + 5
    while engine.sessions[-1].done < 5:
        assert time.monotonic() < deadline
        time.sleep(0.005)
    worker.stop()
    state = store.checkpoint()
    assert state is not None
    assert state["step"] >= 5

    again = FakeEngine(["ok"], steps=400)
    resumed = Worker(again, store)
    resumed.start()
    assert again.resumed_from == state["step"]
    assert resumed.status()["training"]["resumed_from"] == state["step"]
    resumed.call(resumed.cancel_training).result()
    resumed.stop()
    assert store.checkpoint() is None


def test_unresumable_checkpoint_is_dropped_and_serving_continues(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["ok"], steps=400)
    worker = Worker(engine, store)
    worker.start()
    worker.call(
        lambda: worker.start_training(spec_every(tmp_path, 1000))
    ).result()
    worker.stop()
    assert store.checkpoint() is not None

    broken = FakeEngine(["Calm sea."], steps=400)
    broken.fail_resume = True
    again = Worker(broken, store)
    again.start()
    assert again.status()["training"] is None
    assert store.checkpoint() is None
    assert store.events()[-1]["event"] == "resume_failed"
    assert isinstance(collect(again)[-1], Done)
    again.stop()


def test_failed_step_drops_the_checkpoint(
    store: Store, tmp_path: Path
) -> None:
    engine = FakeEngine(["ok"], steps=400)
    worker = Worker(engine, store)
    worker.start()
    worker.call(
        lambda: worker.start_training(spec_every(tmp_path, 2))
    ).result()
    deadline = time.monotonic() + 5
    while store.checkpoint() is None:
        assert time.monotonic() < deadline
        time.sleep(0.005)
    engine.fail_training = True
    wait_idle(worker)
    worker.stop()
    assert store.checkpoint() is None


def test_a_run_that_keeps_crashing_is_dropped(
    store: Store, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(threading, "excepthook", lambda _: None)
    first = FakeEngine(["ok"], steps=40)
    first.crash_at = 3
    crashed = Worker(first, store)
    crashed.start()
    crashed.call(
        lambda: crashed.start_training(spec_every(tmp_path, 2))
    ).result()
    crashed._thread.join(5)
    for _ in range(3):
        engine = FakeEngine(["ok"], steps=40)
        engine.crash_at = 3
        worker = Worker(engine, store)
        worker.start()
        assert engine.resumed_from == 2
        worker._thread.join(5)
        assert not worker._thread.is_alive()
    last = FakeEngine(["Calm sea."], steps=40)
    survivor = Worker(last, store)
    survivor.start()
    assert last.resumed_from is None
    assert survivor.status()["training"] is None
    assert store.checkpoint() is None
    failure = store.events()[-1]
    assert failure["event"] == "resume_failed"
    assert "3 times" in failure["error"]
    assert isinstance(collect(survivor)[-1], Done)
    survivor.stop()


READ = {
    "type": "function",
    "function": {
        "name": "read",
        "parameters": {
            "type": "object",
            "properties": {
                "path": {"type": "string"},
                "lines": {"type": "integer"},
            },
        },
    },
}
CALL = (
    "<tool_call>\n<function=read>\n<parameter=path>\na.py\n</parameter>\n"
    "<parameter=lines>\n3\n</parameter>\n</function>\n</tool_call>"
)


def tool_events(text: list[str], store: Store) -> list[Event]:
    worker = Worker(FakeEngine(text), store)
    worker.start()
    events: list[Event] = []
    done = threading.Event()

    def emit(event: Event) -> None:
        events.append(event)
        if isinstance(event, Done):
            done.set()

    worker.submit(
        GenerationJob(
            prompt=[1],
            max_tokens=64,
            sampling=SAMPLING,
            stops=(),
            thinking=True,
            emit=emit,
            tools=[READ],
        )
    )
    assert done.wait(5)
    worker.stop()
    return events


def test_tool_calls_become_events(store: Store) -> None:
    text = ["need the file</think>", "Reading.\n", CALL[:20], CALL[20:]]
    events = tool_events([*text, "\n", CALL], store)
    calls = [e for e in events if isinstance(e, ToolCall)]
    assert [json.loads(c.arguments) for c in calls] == [
        {"path": "a.py", "lines": 3}
    ] * 2
    assert all(c.name == "read" and c.id.startswith("call_") for c in calls)
    words = "".join(e.content for e in events if isinstance(e, Delta))
    thought = "".join(e.reasoning for e in events if isinstance(e, Delta))
    assert words == "Reading.\n"
    assert thought == "need the file"
    assert events[-1] == Done("tool_calls", 1, 6, 100.0, 50.0)


def test_a_call_that_does_not_parse_stays_text(store: Store) -> None:
    broken = "<tool_call>\nno function here\n</tool_call>"
    events = tool_events(["</think>", broken], store)
    assert not [e for e in events if isinstance(e, ToolCall)]
    words = "".join(e.content for e in events if isinstance(e, Delta))
    assert words == broken
    assert isinstance(events[-1], Done)
    assert events[-1].finish_reason == "stop"
