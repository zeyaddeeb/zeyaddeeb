from __future__ import annotations

import json
import logging
import queue
import secrets
import threading
import time
from collections.abc import Callable, Generator
from concurrent.futures import Future
from contextlib import closing
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, Protocol

from understudy.schema import SampleCommand, TrainSpec
from understudy.store import Store
from understudy.text import Segment, StopScanner, ThinkSplitter, ToolScanner

log = logging.getLogger("understudy.worker")

MAX_RESUMES = 3


@dataclass(frozen=True)
class Sampling:
    temperature: float
    top_p: float
    top_k: int
    min_p: float
    presence_penalty: float | None
    frequency_penalty: float | None
    repetition_penalty: float | None
    seed: int | None


@dataclass(frozen=True)
class Delta:
    reasoning: str
    content: str


@dataclass(frozen=True)
class ToolCall:
    id: str
    name: str
    arguments: str


@dataclass(frozen=True)
class Done:
    finish_reason: str
    prompt_tokens: int
    completion_tokens: int
    prompt_tps: float
    generation_tps: float
    cached_tokens: int = 0


@dataclass(frozen=True)
class Failed:
    message: str


Event = Delta | ToolCall | Done | Failed


@dataclass
class GenerationJob:
    prompt: list[int]
    max_tokens: int
    sampling: Sampling
    stops: tuple[str, ...]
    thinking: bool
    emit: Callable[[Event], None]
    cancelled: threading.Event = field(default_factory=threading.Event)
    tools: list[dict[str, Any]] | None = None
    opening: str = ""


@dataclass(frozen=True)
class Chunk:
    text: str
    generated: int
    finish_reason: str | None
    prompt_tps: float
    generation_tps: float
    cached: int = 0


@dataclass(frozen=True)
class Progress:
    phase: str
    done: int
    total: int


@dataclass
class Outcome:
    params: Any
    metrics: dict[str, Any]
    passed: bool
    reasons: list[str]


class Session(Protocol):
    def step(self) -> Progress | Outcome: ...

    def checkpoint(self, folder: Path) -> dict[str, Any]: ...

    def describe(self) -> dict[str, Any]: ...

    def close(self) -> None: ...


class Engine(Protocol):
    model_id: str
    think_start: str
    think_end: str
    tool_markers: tuple[str, str] | None

    def stream(self, job: GenerationJob) -> Generator[Chunk]: ...

    def parse_tool(
        self, text: str, tools: list[dict[str, Any]] | None
    ) -> dict[str, Any]: ...

    def session(self, spec: TrainSpec, serving: Any) -> Session: ...

    def resume(
        self,
        spec: TrainSpec,
        serving: Any,
        folder: Path,
        state: dict[str, Any],
    ) -> Session: ...

    def serve(self, params: Any) -> None: ...

    def serving(self) -> Any: ...

    def base(self) -> Any: ...

    def sample(self, params: Any, prompt: str, limit: int) -> str: ...

    def save(self, params: Any, path: Path) -> None: ...

    def load(self, path: Path) -> Any: ...

    def describe(self) -> dict[str, Any]: ...


@dataclass
class _Call:
    fn: Callable[[], Any]
    future: Future[Any]


class _Stop:
    pass


class Busy(Exception):
    pass


class Worker:
    def __init__(self, engine: Engine, store: Store, max_waiting: int = 8):
        self.engine = engine
        self.store = store
        self.max_waiting = max_waiting
        self._queue: queue.Queue[GenerationJob | _Call | _Stop] = queue.Queue()
        self._lock = threading.Lock()
        self._waiting = 0
        self._generating = False
        self._session: Session | None = None
        self._session_meta: dict[str, Any] | None = None
        self._session_info: dict[str, Any] | None = None
        self._engine_info: dict[str, Any] = engine.describe()
        self._spec: TrainSpec | None = None
        self._phase: str | None = None
        self._last: dict[str, Any] | None = None
        self._thread = threading.Thread(
            target=self._run, name="understudy-worker", daemon=True
        )

    def start(self) -> None:
        self._thread.start()
        self.call(self._restore).result()

    def stop(self) -> None:
        self._queue.put(_Stop())
        self._thread.join()

    def submit(self, job: GenerationJob) -> None:
        with self._lock:
            if self._waiting >= self.max_waiting:
                raise Busy(f"{self._waiting} requests are already waiting")
            self._waiting += 1
        self._queue.put(job)

    def call(self, fn: Callable[[], Any]) -> Future[Any]:
        future: Future[Any] = Future()
        self._queue.put(_Call(fn, future))
        return future

    def _refresh(self) -> None:
        engine_info = self.engine.describe()
        session_info = (
            self._session.describe() if self._session is not None else None
        )
        with self._lock:
            self._engine_info = engine_info
            self._session_info = session_info

    def status(self) -> dict[str, Any]:
        with self._lock:
            training = None
            if (
                self._session_info is not None
                and self._session_meta is not None
            ):
                training = {**self._session_meta, **self._session_info}
            return {
                "model": self.engine.model_id,
                "serving": self.store.current(),
                "waiting": self._waiting,
                "generating": self._generating,
                "training": training,
                "last_training": self._last,
                "engine": dict(self._engine_info),
            }

    def start_training(self, spec: TrainSpec) -> dict[str, Any]:
        if self._session is not None:
            raise RuntimeError("a training run is already in progress")
        self.store.clear_checkpoint()
        session = self.engine.session(spec, self.engine.serving())
        with self._lock:
            self._session = session
            self._session_info = session.describe()
            self._spec = spec
            self._phase = "train"
            self._session_meta = {
                "started": time.time(),
                "spec": spec.model_dump(mode="json"),
                "serving": self.store.current(),
            }
        self.store.record(
            {"event": "training_started", "spec": spec.model_dump(mode="json")}
        )
        return {"started": True}

    def cancel_training(self) -> dict[str, Any]:
        if self._session is None:
            raise RuntimeError("no training run is in progress")
        self._end_session()
        self.store.clear_checkpoint()
        self.store.record({"event": "training_cancelled"})
        return {"cancelled": True}

    def rollback(self) -> dict[str, Any]:
        target = self.store.rollback_target()
        params = (
            self.engine.base()
            if target is None
            else self.engine.load(self.store.weights(target))
        )
        self.engine.serve(params)
        self.store.rollback()
        return {"serving": target}

    def _restore(self) -> None:
        current = self.store.current()
        if current is not None:
            self.engine.serve(self.engine.load(self.store.weights(current)))
            log.info("serving adapter %s", current)
        else:
            log.info("serving the base model, no adapter promoted yet")
        self._resume()

    def _serving_params(self, adapter_id: str | None) -> Any:
        if adapter_id == self.store.current():
            return self.engine.serving()
        if adapter_id is None:
            return self.engine.base()
        return self.engine.load(self.store.weights(adapter_id))

    def sample(self, command: SampleCommand) -> dict[str, str]:
        params = self._serving_params(command.adapter)
        return {
            "text": self.engine.sample(params, command.prompt, command.limit)
        }

    def _resume(self) -> None:
        state = self.store.checkpoint()
        if state is None:
            return
        attempt = self.store.resume_attempt()
        try:
            if attempt > MAX_RESUMES:
                raise RuntimeError(
                    f"the run stopped {MAX_RESUMES} times without reaching "
                    f"a new checkpoint after step {state['step']}"
                )
            spec = TrainSpec.model_validate(state["spec"])
            serving = self._serving_params(state["serving"])
            session = self.engine.resume(
                spec, serving, self.store.training, state
            )
        except Exception as error:
            log.exception("could not resume the training run")
            self.store.record({"event": "resume_failed", "error": str(error)})
            self.store.clear_checkpoint()
            return
        with self._lock:
            self._session = session
            self._session_info = session.describe()
            self._spec = spec
            self._phase = None if state["trained"] else "train"
            self._session_meta = {
                "started": state["started"],
                "spec": state["spec"],
                "serving": state["serving"],
                "resumed_from": state["step"],
            }
        self.store.record(
            {
                "event": "training_resumed",
                "step": state["step"],
                "attempt": attempt,
            }
        )
        log.info("resumed the training run at step %s", state["step"])

    def _checkpoint(self) -> None:
        session, meta = self._session, self._session_meta
        if session is None or meta is None:
            return
        try:
            self.store.training.mkdir(parents=True, exist_ok=True)
            state = session.checkpoint(self.store.training)
            self.store.commit_checkpoint(
                {
                    **state,
                    "spec": meta["spec"],
                    "serving": meta["serving"],
                    "started": meta["started"],
                }
            )
        except Exception as error:
            log.exception("checkpoint failed")
            self.store.record(
                {"event": "checkpoint_failed", "error": str(error)}
            )
            return
        with self._lock:
            meta["checkpoint"] = {"step": state["step"], "at": time.time()}

    def _due(self, progress: Progress) -> bool:
        previous, self._phase = self._phase, progress.phase
        if progress.phase != "train":
            return previous == "train"
        every = self._spec.checkpoint_every if self._spec else 0
        return every > 0 and progress.done % every == 0

    def _end_session(self) -> None:
        with self._lock:
            session, self._session = self._session, None
            self._session_meta = None
            self._session_info = None
            self._spec = None
            self._phase = None
        if session is not None:
            session.close()
        self._refresh()

    def _next(self) -> GenerationJob | _Call | _Stop | None:
        if self._session is None:
            return self._queue.get()
        try:
            return self._queue.get_nowait()
        except queue.Empty:
            return None

    def _run(self) -> None:
        while True:
            item = self._next()
            if item is None:
                self._train_step()
                continue
            if isinstance(item, _Stop):
                self._checkpoint()
                self._end_session()
                return
            if isinstance(item, _Call):
                self._invoke(item)
                self._refresh()
                continue
            with self._lock:
                self._waiting -= 1
                self._generating = True
            try:
                self._generate(item)
            finally:
                self._refresh()
                with self._lock:
                    self._generating = False

    def _invoke(self, call: _Call) -> None:
        if not call.future.set_running_or_notify_cancel():
            return
        try:
            call.future.set_result(call.fn())
        except Exception as error:
            call.future.set_exception(error)

    def _generate(self, job: GenerationJob) -> None:
        if job.cancelled.is_set():
            return
        splitter = ThinkSplitter(
            self.engine.think_start,
            self.engine.think_end,
            thinking=job.thinking,
        )
        scanner = StopScanner(job.stops)
        markers = self.engine.tool_markers if job.tools else None
        tools = ToolScanner(*markers) if markers else None
        calls: list[ToolCall] = []

        def send(reasoning: str, content: str) -> None:
            if tools is None:
                if reasoning or content:
                    job.emit(Delta(reasoning, content))
                return
            if reasoning:
                job.emit(Delta(reasoning, ""))
            for segment in tools.feed(content):
                self._segment(job, segment, calls)

        last: Chunk | None = None
        stopped = False
        try:
            if job.opening:
                send("", job.opening)
            with closing(self.engine.stream(job)) as stream:
                for chunk in stream:
                    if job.cancelled.is_set():
                        return
                    last = chunk
                    part = splitter.feed(chunk.text)
                    content, stopped = scanner.feed(part.content)
                    send(part.reasoning, content)
                    if stopped:
                        break
            if not stopped:
                tail = splitter.flush()
                content, stopped = scanner.feed(tail.content)
                if not stopped:
                    content += scanner.flush()
                send(tail.reasoning, content)
            if tools is not None:
                rest = tools.flush()
                if rest.strip() or (rest and not calls):
                    job.emit(Delta("", rest))
            job.emit(self._done(job, last, stopped, bool(calls)))
        except Exception as error:
            log.exception("generation failed")
            job.emit(Failed(str(error)))

    def _done(
        self,
        job: GenerationJob,
        last: Chunk | None,
        stopped: bool,
        called: bool,
    ) -> Done:
        finish = "stop" if stopped else None
        if finish is None and last is not None:
            finish = last.finish_reason
        finish = finish or "length"
        if called and finish == "stop":
            finish = "tool_calls"
        return Done(
            finish_reason=finish,
            prompt_tokens=len(job.prompt),
            completion_tokens=last.generated if last else 0,
            prompt_tps=last.prompt_tps if last else 0.0,
            generation_tps=last.generation_tps if last else 0.0,
            cached_tokens=last.cached if last else 0,
        )

    def _segment(
        self, job: GenerationJob, segment: Segment, calls: list[ToolCall]
    ) -> None:
        if not segment.call:
            if segment.text and not (calls and not segment.text.strip()):
                job.emit(Delta("", segment.text))
            return
        try:
            parsed = self.engine.parse_tool(segment.text, job.tools)
        except Exception:
            log.warning("a tool call did not parse; returning it as text")
            start, end = self.engine.tool_markers or ("", "")
            job.emit(Delta("", start + segment.text + end))
            return
        call = ToolCall(
            id="call_" + secrets.token_hex(12),
            name=parsed["name"],
            arguments=json.dumps(parsed["arguments"], ensure_ascii=False),
        )
        calls.append(call)
        job.emit(call)

    def _train_step(self) -> None:
        session = self._session
        if session is None:
            return
        try:
            result = session.step()
        except Exception as error:
            log.exception("training step failed")
            self.store.record(
                {"event": "training_failed", "error": str(error)}
            )
            with self._lock:
                self._last = {"failed": str(error), "at": time.time()}
            self._end_session()
            self.store.clear_checkpoint()
            return
        if isinstance(result, Progress):
            self._refresh()
            if self._due(result):
                self._checkpoint()
            return
        self._finish(result)

    def _finish(self, outcome: Outcome) -> None:
        adapter_id = self.store.new_id()
        self.store.folder(adapter_id).mkdir(parents=True)
        self.store.write_weights(
            adapter_id, lambda path: self.engine.save(outcome.params, path)
        )
        meta = {
            "id": adapter_id,
            "replaces": self.store.current(),
            "spec": (self._session_meta or {}).get("spec"),
            "metrics": outcome.metrics,
            "passed": outcome.passed,
            "reasons": outcome.reasons,
            "engine": self.engine.describe(),
        }
        self.store.write_meta(adapter_id, meta)
        self.store.record(
            {
                "event": "trained",
                "adapter": adapter_id,
                "passed": outcome.passed,
                "reasons": outcome.reasons,
                "metrics": outcome.metrics,
            }
        )
        if outcome.passed:
            started = time.perf_counter()
            self.engine.serve(outcome.params)
            swap = time.perf_counter() - started
            self.store.promote(adapter_id)
            meta["swap_seconds"] = swap
            self.store.write_meta(adapter_id, meta)
        with self._lock:
            self._last = {
                "adapter": adapter_id,
                "passed": outcome.passed,
                "reasons": outcome.reasons,
                "metrics": outcome.metrics,
                "at": time.time(),
            }
        self._end_session()
        self.store.clear_checkpoint()
