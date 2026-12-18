from __future__ import annotations

import asyncio
import contextlib
import os
import socket
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from understudy.schema import (
    CancelCommand,
    Command,
    Envelope,
    Reply,
    RollbackCommand,
    SampleCommand,
    StatusCommand,
    TrainCommand,
)
from understudy.worker import Worker

LIMIT = 1 << 20


async def _dispatch(worker: Worker, command: Command) -> dict[str, Any]:
    match command:
        case StatusCommand():
            return worker.status()
        case TrainCommand(spec=spec):
            future = worker.call(lambda: worker.start_training(spec))
        case CancelCommand():
            future = worker.call(worker.cancel_training)
        case RollbackCommand():
            future = worker.call(worker.rollback)
        case SampleCommand():
            future = worker.call(lambda: worker.sample(command))
    return await asyncio.wrap_future(future)


async def serve_control(path: Path, worker: Worker) -> asyncio.Server:
    async def handle(
        reader: asyncio.StreamReader, writer: asyncio.StreamWriter
    ) -> None:
        try:
            line = await reader.readline()
            try:
                envelope = Envelope.model_validate_json(line)
                result = await _dispatch(worker, envelope.command)
                reply = Reply(ok=True, result=result)
            except ValidationError as problem:
                reply = Reply(ok=False, error=str(problem))
            except Exception as problem:
                reply = Reply(
                    ok=False, error=f"{type(problem).__name__}: {problem}"
                )
            writer.write(reply.model_dump_json().encode() + b"\n")
            await writer.drain()
        finally:
            writer.close()
            with contextlib.suppress(ConnectionError):
                await writer.wait_closed()

    path.parent.mkdir(parents=True, exist_ok=True)
    os.chmod(path.parent, 0o700)
    with contextlib.suppress(FileNotFoundError):
        path.unlink()
    server = await asyncio.start_unix_server(
        handle, path=str(path), limit=LIMIT
    )
    os.chmod(path, 0o600)
    return server


def send(path: Path, command: Command, timeout: float = 600.0) -> Reply:
    payload = Envelope(command=command).model_dump_json().encode() + b"\n"
    with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as conn:
        conn.settimeout(timeout)
        conn.connect(str(path))
        conn.sendall(payload)
        data = b""
        while not data.endswith(b"\n"):
            chunk = conn.recv(65536)
            if not chunk:
                break
            data += chunk
    return Reply.model_validate_json(data)
