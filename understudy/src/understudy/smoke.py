from __future__ import annotations

import json
import re
import socket
import subprocess
import sys
import time
from pathlib import Path
from typing import Any

import httpx

from understudy import corpus
from understudy.control import send
from understudy.pins import RUNS
from understudy.probes import (
    AGENT,
    AGENT_REPLAY,
    GENERAL,
    REPLAY,
    agent_rows,
    answers,
    ask,
    call,
)
from understudy.schema import (
    RollbackCommand,
    StatusCommand,
    TrainCommand,
    TrainSpec,
)

PROBE_DAY = 2042
COLLAPSE_RATE = 1e-4
DAY = re.compile(r"day (\d+)")


def harbor_prompt(day: int) -> str:
    return f"Write the harbor log for day {day}."


def _port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


def _write(path: Path, rows: list[dict[str, Any]]) -> None:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))


def _status(sock: Path) -> dict[str, Any]:
    reply = send(sock, StatusCommand(cmd="status"))
    if not reply.ok or reply.result is None:
        raise RuntimeError(reply.error)
    return reply.result


def _wait_ready(client: httpx.Client, server: subprocess.Popen) -> None:
    while True:
        if server.poll() is not None:
            raise RuntimeError("server exited, see server.log")
        try:
            if client.get("/health").status_code == 200:
                return
        except httpx.HTTPError:
            pass
        time.sleep(1)


def _build_data(client: httpx.Client, out: Path) -> dict[str, Any]:
    general = answers(
        client,
        [(kind, p) for kind, prompts in GENERAL.items() for p in prompts],
    )
    general += agent_rows(client, "tools", AGENT)
    replay = answers(client, [("replay", p) for p in REPLAY])
    replay += agent_rows(client, "replay", AGENT_REPLAY)
    counts = corpus.build(out / "corpus", train=160, valid=20, test=8)
    splits = {}
    for split in ("train", "valid"):
        splits[split] = [
            {
                "prompt": harbor_prompt(int(DAY.search(text).group(1))),
                "completion": text,
            }
            for text in corpus.read(out / "corpus" / f"{split}.jsonl")
        ]
    for name in ("narrow", "replay"):
        folder = out / "data" / name
        folder.mkdir(parents=True)
        _write(folder / "general.jsonl", general)
        for split, rows in splits.items():
            _write(folder / f"{split}.jsonl", rows)
    _write(out / "data" / "replay" / "replay.jsonl", replay)
    return {**counts, "general": len(general), "replay": len(replay)}


def _train(
    client: httpx.Client, sock: Path, data: Path, **spec_fields: Any
) -> dict[str, Any]:
    spec = TrainSpec(data=data.resolve(), **spec_fields)
    reply = send(sock, TrainCommand(cmd="train", spec=spec))
    if not reply.ok:
        raise RuntimeError(reply.error)
    during: list[dict[str, Any]] = []
    while True:
        time.sleep(5)
        training = _status(sock)["training"]
        if training is None:
            break
        if len(during) < 3 and training.get("phase") == "train":
            probe = ask(client, GENERAL["chat"][1], 64)
            probe["training"] = training
            during.append(probe)
    status = _status(sock)
    return {
        "outcome": status["last_training"],
        "serving": status["serving"],
        "during_training": during,
    }


def _probe(client: httpx.Client, tokens: int) -> dict[str, Any]:
    return {
        "harbor": ask(client, harbor_prompt(PROBE_DAY), tokens),
        "code": ask(client, GENERAL["code"][0], tokens),
        "chat": ask(client, REPLAY[10], tokens),
        "tools": call(client, AGENT[0], tokens),
    }


def _session(
    client: httpx.Client, state: Path, out: Path, iters: int, tokens: int
) -> dict[str, Any]:
    sock = state / "control.sock"
    report: dict[str, Any] = {"engine_at_start": _status(sock)["engine"]}
    report["before"] = _probe(client, tokens)
    report["data"] = _build_data(client, out)
    report["collapse"] = _train(
        client,
        sock,
        out / "data" / "narrow",
        iters=iters,
        learning_rate=COLLAPSE_RATE,
    )
    report["replay"] = _train(
        client, sock, out / "data" / "replay", iters=iters
    )
    serving = report["replay"]["serving"]
    if serving:
        meta = state / "adapters" / serving / "meta.json"
        report["swap_seconds"] = json.loads(meta.read_text()).get(
            "swap_seconds"
        )
    report["after"] = _probe(client, tokens)
    started = time.perf_counter()
    reply = send(sock, RollbackCommand(cmd="rollback"))
    report["rollback"] = {
        "ok": reply.ok,
        "error": reply.error,
        "seconds": round(time.perf_counter() - started, 3),
        "serving": _status(sock)["serving"],
        "harbor": ask(client, harbor_prompt(PROBE_DAY), tokens),
    }
    report["engine_at_end"] = _status(sock)["engine"]
    return report


def run(
    model: Path,
    *,
    iters: int,
    memory_limit_gb: float | None,
    probe_tokens: int = 160,
) -> Path:
    out = RUNS / f"smoke-{time.strftime('%Y%m%d-%H%M%S')}"
    state = out / "state"
    out.mkdir(parents=True)
    port = _port()
    cmd = [
        sys.executable,
        "-m",
        "understudy.cli",
        "serve",
        "--model",
        str(model),
        "--model-id",
        "twin",
        "--state",
        str(state),
        "--port",
        str(port),
    ]
    if memory_limit_gb is not None:
        cmd += ["--memory-limit-gb", str(memory_limit_gb)]
    report: dict[str, Any] = {"model": str(model), "iters": iters}
    started = time.perf_counter()
    with (out / "server.log").open("wb") as log:
        server = subprocess.Popen(cmd, stdout=log, stderr=subprocess.STDOUT)
    client = httpx.Client(base_url=f"http://127.0.0.1:{port}", timeout=900)
    try:
        _wait_ready(client, server)
        report["ready_seconds"] = round(time.perf_counter() - started, 2)
        report |= _session(client, state, out, iters, probe_tokens)
    finally:
        client.close()
        server.terminate()
        try:
            server.wait(timeout=60)
        except subprocess.TimeoutExpired:
            server.kill()
        (out / "report.json").write_text(json.dumps(report, indent=2) + "\n")
    return out
