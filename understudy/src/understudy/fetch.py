from __future__ import annotations

import hashlib
import shutil
import tarfile
import tempfile
from pathlib import Path

import httpx

from understudy.pins import CACHE, LLAMA_BINARY, LLAMA_SOURCE, Archive


def _download(url: str, dest: Path) -> str:
    digest = hashlib.sha256()
    with (
        httpx.stream("GET", url, follow_redirects=True, timeout=120.0) as resp,
        dest.open("wb") as out,
    ):
        resp.raise_for_status()
        for chunk in resp.iter_bytes(1 << 20):
            digest.update(chunk)
            out.write(chunk)
    return digest.hexdigest()


def install(archive: Archive) -> Path:
    target = CACHE / f"{archive.name}-{archive.sha256[:12]}"
    if target.is_dir():
        return target
    CACHE.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=CACHE) as tmp:
        tarball = Path(tmp) / "archive.tar.gz"
        got = _download(archive.url, tarball)
        if got != archive.sha256:
            raise RuntimeError(
                f"{archive.name}: sha256 {got} does not match the pin "
                f"{archive.sha256}"
            )
        staging = Path(tmp) / "unpacked"
        with tarfile.open(tarball) as tar:
            tar.extractall(staging, filter="data")
        entries = list(staging.iterdir())
        root = entries[0] if len(entries) == 1 else staging
        shutil.move(root, target)
    return target


def llama_bin() -> Path:
    root = install(LLAMA_BINARY)
    found = sorted(root.rglob("llama-server"))
    if not found:
        raise FileNotFoundError(f"no llama-server under {root}")
    return found[0].parent


def llama_source() -> Path:
    return install(LLAMA_SOURCE)
