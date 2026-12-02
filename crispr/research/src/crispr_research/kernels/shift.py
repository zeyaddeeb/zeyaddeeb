"""CellGemma Stage 1 perturbation referee over /v1/chat/completions.

Predicts ranked residual transcriptional shifts (+GENE / -GENE) from DepMap
colorectal baseline cell sentences. Designed to work with CPU-quantized
llama.cpp or vLLM OpenAI-compatible chat endpoints with no GPU on this
service. Gated against pinned primary perturbation benchmarks in shifts.toml.
"""

import json
import os
import re
import time
from collections.abc import Iterator, Sequence
from contextlib import AbstractContextManager
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from threading import Lock

import httpx

from ..config import DATA
from . import kill

PREAMBLE = (
    "Examine how the single-cell sample, captured in 'Source:', responds "
    "transcriptionally to the perturbation under the stated experimental "
    "conditions. You are given the dataset-wide average prediction in 'Mean "
    "Global prediction:' and you need to predict the residual from that mean "
    "to the true final expression."
)

COHORT_CONTEXTS = ("colorectal", "primary", "peritoneal")
CONTEXT_LABELS = {
    "colorectal": "colorectal adenocarcinoma",
    "primary": "primary colorectal adenocarcinoma",
    "peritoneal": "peritoneal-derived colorectal adenocarcinoma",
}

FIELDS = (
    "direction",
    "up",
    "down",
    "shifted",
    "strength",
    "signed_strength",
    "target_down",
    "up_count",
    "down_count",
    "total_shifted",
)
BINARY = ("up", "down", "shifted", "target_down")
PROBE = ("target", "readout", "context")

TOKEN = re.compile(
    r"(?<![A-Za-z0-9._-])([+-])([A-Za-z][A-Za-z0-9._-]{0,31})(?![A-Za-z0-9._-])"
)
DEFAULT_MODEL = "google/cellgemma-e4b"
DEFAULT_MAX_TOKENS = 512
DEFAULT_TIMEOUT = 180.0
DEFAULT_TEMPERATURE = 0.0
HEALTH_TIMEOUT = 5.0
SERVICE_OK_TTL = 300.0
SERVICE_FAIL_TTL = 30.0

_CLIENT_LOCK = Lock()
_CLIENT: httpx.Client | None = None
_STATUS_LOCK = Lock()
_STATUS_CACHE: dict[tuple[str, str, str], tuple[float, bool, str]] = {}


def _client() -> httpx.Client:
    global _CLIENT  # noqa: PLW0603
    with _CLIENT_LOCK:
        if _CLIENT is None or _CLIENT.is_closed:
            _CLIENT = httpx.Client()
        return _CLIENT


def _http_get(
    url: str, *, headers: dict[str, str], timeout: float
) -> httpx.Response:
    return _client().get(url, headers=headers, timeout=timeout)


def _http_stream(
    url: str, *, json: dict, headers: dict[str, str], timeout: float
) -> AbstractContextManager[httpx.Response]:
    return _client().stream(
        "POST", url, json=json, headers=headers, timeout=timeout
    )


def clear_cache() -> None:
    with _STATUS_LOCK:
        _STATUS_CACHE.clear()
    _expression_ready.cache_clear()
    _contexts.cache_clear()
    _mean_global.cache_clear()


@dataclass(frozen=True, slots=True)
class Reading:
    fields: dict[str, float]
    ungraded: str | None = None
    residuals: tuple[tuple[str, str], ...] = ()


def service_url() -> str:
    url = os.environ.get("RESEARCH_CELLGEMMA_URL")
    if url is None:
        url = os.environ.get("RESEARCH_AGENT_LLM_URL", "")
    return url.strip().rstrip("/")


def model_name() -> str:
    return (
        os.environ.get("RESEARCH_CELLGEMMA_MODEL", DEFAULT_MODEL).strip()
        or DEFAULT_MODEL
    )


def api_key() -> str:
    key = os.environ.get("RESEARCH_CELLGEMMA_API_KEY")
    if key is None:
        key = os.environ.get("RESEARCH_AGENT_API_KEY", "none")
    return key.strip()


def max_tokens() -> int:
    raw = os.environ.get("RESEARCH_CELLGEMMA_MAX_TOKENS", "")
    try:
        return max(16, int(raw))
    except ValueError:
        return DEFAULT_MAX_TOKENS


def timeout_seconds() -> float:
    raw = os.environ.get("RESEARCH_CELLGEMMA_TIMEOUT", "")
    try:
        return max(1.0, float(raw))
    except ValueError:
        return DEFAULT_TIMEOUT


def temperature() -> float:
    raw = os.environ.get("RESEARCH_CELLGEMMA_TEMPERATURE", "")
    try:
        return max(0.0, float(raw))
    except ValueError:
        return DEFAULT_TEMPERATURE


def kg_path() -> Path:
    custom = os.environ.get("RESEARCH_CELLGEMMA_KG", "").strip()
    return Path(custom) if custom else DATA / "kg_sentences.json"


@lru_cache(maxsize=4)
def _load_kg(path: str, modified: int, size: int) -> dict[str, str]:
    loaded = json.loads(Path(path).read_text())
    if not isinstance(loaded, dict):
        return {}
    return {
        str(k).upper(): str(v).strip()
        for k, v in loaded.items()
        if isinstance(v, str) and v.strip()
    }


def kg_description(target: str) -> str | None:
    path = kg_path()
    if not path.is_file():
        return None
    try:
        stat = path.stat()
        table = _load_kg(str(path.resolve()), stat.st_mtime_ns, stat.st_size)
    except OSError, ValueError:
        return None
    return table.get(target.upper())


def _headers() -> dict[str, str]:
    key = api_key()
    if key and key != "none":
        return {"authorization": f"Bearer {key}"}
    return {}


@lru_cache(maxsize=4)
def _expression_ready(path: str, modified: int, size: int) -> bool:
    del path, modified, size
    if not kill.has_tables("expression", "baseline"):
        return False
    conn = kill.db()
    if conn is None:
        return False
    row = conn.execute(
        "select count(*) from baseline where context = 'colorectal'"
    ).fetchone()
    return bool(row and row[0] > 0)


def expression_ready() -> bool:
    stamp = kill._stamp()
    if stamp is None:
        return False
    return _expression_ready(*stamp)


@lru_cache(maxsize=4)
def _contexts(path: str, modified: int, size: int) -> tuple[str, ...]:
    del path, modified, size
    if not expression_ready():
        return ()
    conn = kill.db()
    if conn is None:
        return ()
    cohorts = [
        str(row[0])
        for row in conn.execute(
            "select distinct context from baseline "
            "where context in ('colorectal', 'primary', 'peritoneal') "
            "order by context"
        ).fetchall()
    ]
    lines = [
        str(row[0]).upper()
        for row in conn.execute(
            """
            select distinct l.name
            from expression e join line l on l.model = e.model
            where l.name is not null and l.name != ''
            order by l.name
            """
        ).fetchall()
    ]
    ordered = [c for c in COHORT_CONTEXTS if c in cohorts]
    return tuple(ordered + lines)


def contexts() -> tuple[str, ...]:
    stamp = kill._stamp()
    if stamp is None:
        return ()
    return _contexts(*stamp)


def cell_sentence(context: str) -> tuple[tuple[str, ...], str] | None:
    conn = kill.db() if expression_ready() else None
    if conn is None:
        return None
    lowered = context.strip().lower()
    if lowered in COHORT_CONTEXTS:
        rows = conn.execute(
            "select gene from baseline where context = ? order by rank",
            [lowered],
        ).fetchall()
        return (
            (tuple(str(row[0]) for row in rows), CONTEXT_LABELS[lowered])
            if rows
            else None
        )

    upper = context.strip().upper()
    line = conn.execute(
        "select model, name from line "
        "where upper(name) = ? or upper(model) = ? limit 1",
        [upper, upper],
    ).fetchone()
    if line is None:
        return None
    rows = conn.execute(
        "select gene from expression where model = ? order by rank",
        [line[0]],
    ).fetchall()
    label = f"colorectal adenocarcinoma ({line[1] or line[0]})"
    return (tuple(str(row[0]) for row in rows), label) if rows else None


@lru_cache(maxsize=4)
def _mean_global(path: str, modified: int, size: int) -> tuple[str, ...]:
    del path, modified, size
    conn = kill.db()
    if conn is None or not expression_ready():
        return ()
    rows = conn.execute(
        "select gene from baseline where context = 'mean_global' order by rank"
    ).fetchall()
    if not rows:
        rows = conn.execute(
            "select gene from baseline "
            "where context = 'colorectal' order by rank"
        ).fetchall()
    return tuple(str(row[0]) for row in rows)


def mean_global() -> tuple[str, ...]:
    stamp = kill._stamp()
    if stamp is None:
        return ()
    return _mean_global(*stamp)


def build_prompt(
    target: str,
    source_genes: Sequence[str],
    mean_global_genes: Sequence[str],
    *,
    context_label: str = "colorectal adenocarcinoma",
    description: str | None = None,
) -> str:
    gene = target.strip().upper()
    perturbation = (
        description.strip()
        if description and description.strip()
        else f"CRISPR knockdown of human gene {gene} in {context_label} cells."
    )
    return (
        f"{PREAMBLE}\n\n"
        f"Gene knockdown: {perturbation}\n\n"
        f"Source: {' '.join(source_genes)}\n\n"
        f"Mean Global prediction: {' '.join(mean_global_genes)}\n\n"
        "Target:"
    )


def parse_residuals(text: str) -> list[tuple[str, str]]:
    seen: set[str] = set()
    ordered: list[tuple[str, str]] = []
    for match in TOKEN.finditer(text or ""):
        sign, raw_gene = match.group(1), match.group(2).upper()
        if raw_gene in seen:
            continue
        seen.add(raw_gene)
        ordered.append((sign, raw_gene))
    return ordered


def summarize(
    target: str,
    readout: str,
    residuals: Sequence[tuple[str, str]],
) -> dict[str, float]:
    target_gene = target.strip().upper()
    readout_gene = readout.strip().upper()
    total = len(residuals)
    up_count = sum(1 for sign, _ in residuals if sign == "+")
    down_count = total - up_count

    direction = 0.0
    strength = 0.0
    target_down = 0.0

    for idx, (sign, gene) in enumerate(residuals):
        if gene == target_gene and sign == "-":
            target_down = 1.0
        if gene == readout_gene:
            direction = 1.0 if sign == "+" else -1.0
            strength = 1.0 - (idx / total) if total else 0.0

    return {
        "direction": direction,
        "up": 1.0 if direction > 0 else 0.0,
        "down": 1.0 if direction < 0 else 0.0,
        "shifted": 1.0 if direction != 0 else 0.0,
        "strength": strength,
        "signed_strength": direction * strength,
        "target_down": target_down,
        "up_count": float(up_count),
        "down_count": float(down_count),
        "total_shifted": float(total),
    }


def _matches_model(advertised: str, wanted: str) -> bool:
    left = advertised.strip().lower()
    right = wanted.strip().lower()
    if not left or not right:
        return False
    if left == right:
        return True
    leaf = right.rsplit("/", 1)[-1]
    return leaf in left


def _extract_model_ids(payload: object) -> list[str] | None:
    items = payload.get("data") if isinstance(payload, dict) else None
    if not isinstance(items, list):
        return None
    return [
        str(item.get("id", ""))
        for item in items
        if isinstance(item, dict) and item.get("id")
    ]


def _probe_service(url: str, wanted: str) -> tuple[bool, str]:
    if not url:
        return False, "RESEARCH_CELLGEMMA_URL is not configured"
    try:
        response = _http_get(
            f"{url}/models",
            headers=_headers(),
            timeout=HEALTH_TIMEOUT,
        )
    except httpx.HTTPError as error:
        return (
            False,
            f"CellGemma endpoint unreachable ({type(error).__name__})",
        )

    if response.status_code >= 400:
        return (
            False,
            f"CellGemma endpoint answered HTTP {response.status_code}",
        )

    try:
        ids = _extract_model_ids(response.json())
    except ValueError:
        return False, "CellGemma /models returned invalid JSON"

    if ids is None:
        return False, "CellGemma /models did not list available models"

    found = any(_matches_model(mid, wanted) for mid in ids)
    detail = (
        f"{wanted} served at {url}"
        if found
        else f"{wanted} is not advertised by {url}/models"
    )
    return found, detail


def service_status(*, cached: bool = True) -> tuple[bool, str]:
    url = service_url()
    wanted = model_name()
    key = (url, wanted, api_key())
    now = time.monotonic()
    if cached:
        with _STATUS_LOCK:
            entry = _STATUS_CACHE.get(key)
            if entry is not None and entry[0] > now:
                return entry[1], entry[2]

    ok, detail = _probe_service(url, wanted)
    ttl = SERVICE_OK_TTL if ok else SERVICE_FAIL_TTL
    with _STATUS_LOCK:
        _STATUS_CACHE[key] = (now + ttl, ok, detail)
    return ok, detail


def _events(response: httpx.Response, deadline: float) -> Iterator[dict]:
    for line in response.iter_lines():
        if time.monotonic() > deadline:
            raise RuntimeError("CellGemma did not finish in time")
        if not line.startswith("data:"):
            continue
        payload = line[5:].strip()
        if payload == "[DONE]":
            return
        if not payload:
            continue
        event = json.loads(payload)
        if not isinstance(event, dict) or "error" in event:
            raise RuntimeError("CellGemma sent an invalid response")
        yield event


def complete(prompt: str) -> str:
    url = service_url()
    if not url:
        raise RuntimeError("RESEARCH_CELLGEMMA_URL is not configured")
    wanted = model_name()
    timeout = timeout_seconds()
    deadline = time.monotonic() + timeout
    body = {
        "model": wanted,
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": max_tokens(),
        "temperature": temperature(),
        "stop": ["<turn|>", "<eos>"],
        "stream": True,
    }
    text: list[str] = []
    finished = False
    with _http_stream(
        f"{url}/chat/completions",
        json=body,
        headers=_headers() | {"accept": "text/event-stream"},
        timeout=timeout,
    ) as response:
        if response.status_code >= 400:
            raise RuntimeError(
                f"CellGemma chat answered HTTP {response.status_code}"
            )
        for event in _events(response, deadline):
            answered = str(event.get("model") or wanted)
            if not _matches_model(answered, wanted):
                raise RuntimeError(f"{answered} answered instead of {wanted}")
            for choice in event.get("choices") or []:
                text.append((choice.get("delta") or {}).get("content") or "")
                finished = finished or choice.get("finish_reason") is not None
    if not finished:
        raise RuntimeError("CellGemma stream ended before completion")
    return "".join(text)


def residuals_for(
    target: str, context: str = "colorectal"
) -> tuple[list[tuple[str, str]], str | None]:
    if not expression_ready():
        return (
            [],
            "baseline colorectal expression is not in pack.duckdb; "
            "rebuild the pack",
        )

    loaded = cell_sentence(context)
    if loaded is None:
        return (
            [],
            f"there is no colorectal expression baseline for {context}",
        )

    source_genes, label = loaded
    global_genes = mean_global()
    if not global_genes:
        return [], "mean_global baseline is missing from pack.duckdb"

    prompt = build_prompt(
        target,
        source_genes,
        global_genes,
        context_label=label,
        description=kg_description(target),
    )

    try:
        generated = complete(prompt)
    except (httpx.HTTPError, RuntimeError, ValueError) as error:
        return [], f"CellGemma did not answer: {error}"

    residuals = parse_residuals(generated)
    if not residuals:
        return [], "CellGemma returned no residual +GENE/-GENE tokens"

    return residuals, None


def reading(target: str, readout: str, context: str = "colorectal") -> Reading:
    residuals, problem = residuals_for(target, context)
    if problem is not None:
        return Reading({}, problem)

    return Reading(
        fields=summarize(target, readout, residuals),
        residuals=tuple(residuals[:20]),
    )


def probe(values: dict[str, object]) -> Reading:
    return reading(
        str(values["target"]),
        str(values["readout"]),
        str(values["context"]),
    )
