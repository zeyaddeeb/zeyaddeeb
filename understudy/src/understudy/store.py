from __future__ import annotations

import contextlib
import fcntl
import json
import os
import secrets
import shutil
import time
from collections.abc import Callable
from pathlib import Path
from typing import Any

CHECKPOINT = "run.json"
ATTEMPTS = "attempts"


def sync(path: Path) -> None:
    fd = os.open(path, os.O_RDONLY)
    try:
        full = getattr(fcntl, "F_FULLFSYNC", None)
        if full is None:
            os.fsync(fd)
        else:
            fcntl.fcntl(fd, full)
    finally:
        os.close(fd)


def replace(tmp: Path, path: Path) -> None:
    sync(tmp)
    os.replace(tmp, path)
    sync(path.parent)


def write_text(path: Path, text: str) -> None:
    tmp = path.with_name(path.name + ".tmp")
    tmp.write_text(text)
    replace(tmp, path)


class Store:
    def __init__(self, root: Path) -> None:
        self.root = root
        self.adapters = root / "adapters"
        self.adapters.mkdir(parents=True, exist_ok=True)
        self.pointer = root / "current"
        self.log = root / "log.jsonl"
        self.training = root / "training"

    def new_id(self) -> str:
        return time.strftime("%Y%m%d-%H%M%S-") + secrets.token_hex(3)

    def folder(self, adapter_id: str) -> Path:
        folder = self.adapters / adapter_id
        if folder.parent != self.adapters or not adapter_id:
            raise ValueError(f"bad adapter id {adapter_id!r}")
        return folder

    def weights(self, adapter_id: str) -> Path:
        return self.folder(adapter_id) / "adapter.safetensors"

    def write_weights(
        self, adapter_id: str, write: Callable[[Path], None]
    ) -> None:
        path = self.weights(adapter_id)
        tmp = path.with_name("adapter.part.safetensors")
        write(tmp)
        replace(tmp, path)

    def write_meta(self, adapter_id: str, meta: dict[str, Any]) -> None:
        write_text(
            self.folder(adapter_id) / "meta.json",
            json.dumps(meta, indent=2, default=str) + "\n",
        )

    def meta(self, adapter_id: str) -> dict[str, Any]:
        return json.loads((self.folder(adapter_id) / "meta.json").read_text())

    def current(self) -> str | None:
        if not self.pointer.exists():
            return None
        value = self.pointer.read_text().strip()
        return value or None

    def _point(self, adapter_id: str | None) -> None:
        if adapter_id is not None and not self.weights(adapter_id).exists():
            raise FileNotFoundError(f"adapter {adapter_id} has no weights")
        write_text(self.pointer, (adapter_id or "") + "\n")

    def promote(self, adapter_id: str) -> None:
        before = self.current()
        self._point(adapter_id)
        self.record(
            {"event": "promoted", "adapter": adapter_id, "replaced": before}
        )

    def rollback_target(self) -> str | None:
        current = self.current()
        if current is None:
            raise LookupError("no adapter is being served")
        for event in reversed(self.events()):
            if event["event"] == "promoted" and event["adapter"] == current:
                return event["replaced"]
        raise LookupError(f"no promotion of {current} is recorded")

    def rollback(self) -> str | None:
        current = self.current()
        target = self.rollback_target()
        self._point(target)
        self.record(
            {"event": "rolled_back", "adapter": target, "replaced": current}
        )
        return target

    def checkpoint(self) -> dict[str, Any] | None:
        path = self.training / CHECKPOINT
        if not path.exists():
            return None
        return json.loads(path.read_text())

    def commit_checkpoint(self, state: dict[str, Any]) -> None:
        keep = {CHECKPOINT, *state["files"]}
        for name in state["files"]:
            sync(self.training / name)
        write_text(
            self.training / CHECKPOINT,
            json.dumps({"at": time.time(), **state}, default=str) + "\n",
        )
        for path in self.training.iterdir():
            if path.name not in keep:
                with contextlib.suppress(FileNotFoundError):
                    path.unlink()

    def resume_attempt(self) -> int:
        path = self.training / ATTEMPTS
        count = int(path.read_text()) + 1 if path.exists() else 1
        write_text(path, f"{count}\n")
        return count

    def clear_checkpoint(self) -> None:
        shutil.rmtree(self.training, ignore_errors=True)

    def record(self, event: dict[str, Any]) -> None:
        line = json.dumps({"at": time.time(), **event}, default=str)
        with self.log.open("a") as f:
            f.write(line + "\n")
            f.flush()
            os.fsync(f.fileno())

    def events(self) -> list[dict[str, Any]]:
        if not self.log.exists():
            return []
        with self.log.open() as f:
            return [json.loads(line) for line in f if line.strip()]
