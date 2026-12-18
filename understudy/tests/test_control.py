from __future__ import annotations

import asyncio
import socket
import stat
import tempfile
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest
from test_worker import FakeEngine, wait_idle

from understudy.control import send, serve_control
from understudy.schema import (
    CancelCommand,
    RollbackCommand,
    SampleCommand,
    StatusCommand,
    TrainCommand,
    TrainSpec,
)
from understudy.store import Store
from understudy.worker import Worker


@pytest.fixture
def control(tmp_path: Path) -> Iterator[tuple[Path, Worker]]:
    engine = FakeEngine(["hi"], steps=400)
    worker = Worker(engine, Store(tmp_path / "state"))
    worker.start()
    loop = asyncio.new_event_loop()
    thread = threading.Thread(target=loop.run_forever, daemon=True)
    thread.start()
    with tempfile.TemporaryDirectory(prefix="us-") as root:
        path = Path(root) / "ctl" / "control.sock"
        server = asyncio.run_coroutine_threadsafe(
            serve_control(path, worker), loop
        ).result(5)
        try:
            yield path, worker
        finally:

            async def shut() -> None:
                server.close()
                await server.wait_closed()

            asyncio.run_coroutine_threadsafe(shut(), loop).result(5)
            loop.call_soon_threadsafe(loop.stop)
            thread.join(5)
            loop.close()
            worker.stop()


def test_socket_is_private(control: tuple[Path, Worker]) -> None:
    path, _ = control
    assert stat.S_IMODE(path.stat().st_mode) == 0o600
    assert stat.S_IMODE(path.parent.stat().st_mode) == 0o700


def test_status(control: tuple[Path, Worker]) -> None:
    path, _ = control
    reply = send(path, StatusCommand(cmd="status"))
    assert reply.ok
    assert reply.result is not None
    assert reply.result["model"] == "fake"
    assert reply.result["serving"] is None
    assert reply.result["training"] is None


def test_train_refuses_a_second_run_and_cancels(
    control: tuple[Path, Worker], tmp_path: Path
) -> None:
    path, worker = control
    command = TrainCommand(cmd="train", spec=TrainSpec(data=tmp_path))
    first = send(path, command)
    assert first.ok
    assert first.result == {"started": True}
    second = send(path, command)
    assert not second.ok
    assert second.error is not None
    assert "already in progress" in second.error
    cancelled = send(path, CancelCommand(cmd="cancel"))
    assert cancelled.ok
    wait_idle(worker)
    again = send(path, CancelCommand(cmd="cancel"))
    assert not again.ok


def test_rollback_without_history_is_an_error(
    control: tuple[Path, Worker],
) -> None:
    path, _ = control
    reply = send(path, RollbackCommand(cmd="rollback"))
    assert not reply.ok
    assert reply.error is not None
    assert reply.error.startswith("LookupError")


@pytest.mark.parametrize(
    "line",
    [
        b"not json\n",
        b'{"command": {"cmd": "explode"}}\n',
        b'{"command": {"cmd": "train", "spec": {"iters": 3}}}\n',
    ],
)
def test_malformed_commands_are_refused(
    control: tuple[Path, Worker], line: bytes
) -> None:
    path, worker = control
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(5)
        conn.connect(str(path))
        conn.sendall(line)
        data = conn.makefile("rb").readline()
    assert b'"ok":false' in data
    assert worker.status()["training"] is None


def test_sample_isolated_from_serving(
    control: tuple[Path, Worker],
    monkeypatch: pytest.MonkeyPatch,
) -> None:

    path, worker = control
    monkeypatch.setattr(
        worker.engine,
        "sample",
        lambda params, prompt, limit: f"{params}/{prompt}",
        raising=False,
    )
    worker.store.folder("trial").mkdir()
    worker.store.weights("trial").write_text("candidate")
    reply = send(path, SampleCommand(adapter="trial", prompt="Hello"))
    assert reply.result == {"text": "candidate/Hello"}
    assert worker.engine.serving() == "base"
    assert worker.store.current() is None
    with pytest.raises(ValueError):
        SampleCommand(adapter="../foo", prompt="no")
