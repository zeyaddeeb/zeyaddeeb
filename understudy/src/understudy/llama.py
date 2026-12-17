from __future__ import annotations

import secrets
import socket
import subprocess
import time
from pathlib import Path
from typing import Any

import httpx


def _free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return int(s.getsockname()[1])


class Server:
    def __init__(
        self,
        bin_dir: Path,
        model: Path,
        adapters: tuple[Path, ...],
        log: Path,
        ctx_size: int = 4096,
    ) -> None:
        self.bin_dir = bin_dir
        self.model = model
        self.adapters = adapters
        self.log = log
        self.ctx_size = ctx_size
        self.port = _free_port()
        self.key = secrets.token_urlsafe(24)
        self._proc: subprocess.Popen[bytes] | None = None
        self._log_file: Any = None
        self.http = httpx.Client(
            base_url=f"http://127.0.0.1:{self.port}",
            headers={"Authorization": f"Bearer {self.key}"},
            timeout=120.0,
        )

    def start(self, timeout: float = 300.0) -> None:
        cmd = [
            str(self.bin_dir / "llama-server"),
            "-m",
            str(self.model),
            "--host",
            "127.0.0.1",
            "--port",
            str(self.port),
            "--api-key",
            self.key,
            "-ngl",
            "999",
            "--parallel",
            "1",
            "--ctx-size",
            str(self.ctx_size),
        ]
        for adapter in self.adapters:
            cmd += ["--lora", str(adapter)]
        if self.adapters:
            cmd.append("--lora-init-without-apply")
        self._log_file = self.log.open("wb")
        self._proc = subprocess.Popen(
            cmd, stdout=self._log_file, stderr=subprocess.STDOUT
        )
        deadline = time.monotonic() + timeout
        while time.monotonic() < deadline:
            if self._proc.poll() is not None:
                raise RuntimeError(
                    f"llama-server exited with {self._proc.returncode}; "
                    f"see {self.log}"
                )
            try:
                if self.http.get("/health").status_code == 200:
                    return
            except httpx.HTTPError:
                pass
            time.sleep(0.5)
        self.stop()
        raise TimeoutError(f"llama-server not ready after {timeout}s")

    def stop(self) -> None:
        if self._proc is not None:
            self._proc.terminate()
            try:
                self._proc.wait(timeout=20)
            except subprocess.TimeoutExpired:
                self._proc.kill()
                self._proc.wait()
            self._proc = None
        if self._log_file is not None:
            self._log_file.close()
            self._log_file = None
        self.http.close()

    def __enter__(self) -> Server:
        self.start()
        return self

    def __exit__(self, *_: object) -> None:
        self.stop()

    def tokenize(self, text: str) -> list[int]:
        r = self.http.post("/tokenize", json={"content": text})
        r.raise_for_status()
        return [int(t) for t in r.json()["tokens"]]

    def adapters_state(self) -> list[dict[str, Any]]:
        r = self.http.get("/lora-adapters")
        r.raise_for_status()
        return r.json()

    def set_global(self, scale: float) -> None:
        r = self.http.post("/lora-adapters", json=[{"id": 0, "scale": scale}])
        r.raise_for_status()

    def next_token(
        self,
        prompt: list[int],
        *,
        lora: list[dict[str, float]] | None,
        n_probs: int = 100,
        cache_prompt: bool = False,
    ) -> dict[int, float]:
        body: dict[str, Any] = {
            "prompt": prompt,
            "n_predict": 1,
            "n_probs": n_probs,
            "post_sampling_probs": False,
            "temperature": 0.0,
            "cache_prompt": cache_prompt,
            "id_slot": 0,
        }
        if lora is not None:
            body["lora"] = lora
        r = self.http.post("/completion", json=body)
        r.raise_for_status()
        probs = r.json()["completion_probabilities"][0]["top_logprobs"]
        return {int(p["id"]): float(p["logprob"]) for p in probs}

    def greedy(
        self,
        prompt: list[int],
        max_tokens: int,
        *,
        lora: list[dict[str, float]] | None,
    ) -> list[int]:
        body: dict[str, Any] = {
            "prompt": prompt,
            "n_predict": max_tokens,
            "temperature": 0.0,
            "top_k": 1,
            "cache_prompt": False,
            "return_tokens": True,
            "id_slot": 0,
        }
        if lora is not None:
            body["lora"] = lora
        r = self.http.post("/completion", json=body)
        r.raise_for_status()
        return [int(t) for t in r.json()["tokens"]]
