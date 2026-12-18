from __future__ import annotations

import asyncio
import ipaddress
import logging
from dataclasses import dataclass
from pathlib import Path

import uvicorn

from understudy.api import Settings, build_app
from understudy.control import serve_control
from understudy.engine import MlxEngine
from understudy.store import Store
from understudy.worker import Worker

log = logging.getLogger("understudy.serve")


@dataclass(frozen=True)
class Options:
    model: Path
    model_id: str
    state: Path
    host: str
    port: int
    api_key: str | None
    rank: int
    scale: float
    max_tokens: int
    max_context: int
    thinking: bool
    max_waiting: int
    memory_limit_gb: float | None
    cache_gb: float
    lora_preset: str = "default"
    expert_mask: Path | None = None


def loopback(host: str) -> bool:
    if host == "localhost":
        return True
    try:
        return ipaddress.ip_address(host).is_loopback
    except ValueError:
        return False


def run(options: Options) -> None:
    logging.basicConfig(
        level=logging.INFO,
        format="%(asctime)s %(levelname)s %(name)s %(message)s",
    )
    if not loopback(options.host) and options.api_key is None:
        raise SystemExit(
            f"refusing to listen on {options.host} without an API key; "
            "Mesh-LLM reaches the server on loopback"
        )
    options.state.mkdir(parents=True, exist_ok=True, mode=0o700)
    engine = MlxEngine(
        options.model,
        options.model_id,
        rank=options.rank,
        scale=options.scale,
        memory_limit_gb=options.memory_limit_gb,
        cache_gb=options.cache_gb,
        lora_preset=options.lora_preset,
        expert_mask=options.expert_mask,
    )
    log.info("loaded %s in %.1f s", options.model, engine.load_seconds)
    store = Store(options.state)
    worker = Worker(engine, store, max_waiting=options.max_waiting)
    worker.start()
    app = build_app(
        worker,
        engine,
        Settings(
            model_id=options.model_id,
            max_tokens=options.max_tokens,
            max_context=options.max_context,
            thinking=options.thinking,
            api_key=options.api_key,
        ),
    )

    async def main() -> None:
        control = await serve_control(options.state / "control.sock", worker)
        server = uvicorn.Server(
            uvicorn.Config(
                app,
                host=options.host,
                port=options.port,
                log_level="info",
                access_log=False,
            )
        )
        try:
            await server.serve()
        finally:
            control.close()
            await control.wait_closed()

    try:
        asyncio.run(main())
    finally:
        worker.stop()
