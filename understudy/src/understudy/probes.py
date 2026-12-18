from __future__ import annotations

import hashlib
import json
import random
import time
from typing import Any

import httpx

ANCHOR_TOKENS = 512

GENERAL = {
    "code": (
        "Write a Python function is_palindrome(s) that ignores case and "
        "anything that is not a letter. Reply with one code block.",
        "In TypeScript, write a generic debounce function. Reply with one "
        "code block.",
        "Write a SQL query for the top 3 customers by total order amount, "
        "from customers(id, name) and orders(id, customer_id, amount).",
        "Show a short Rust example that shares a counter between threads.",
    ),
    "chat": (
        "hey, are you free to look at my PR later today?",
        "Can you explain what a CRDT is to a new teammate?",
        "What's a kind way to decline a meeting?",
        "quick q: should we ship on friday?",
    ),
    "prose": (
        "Write a short paragraph about the sea at dawn.",
        "Describe a city library in three sentences.",
        "Write a two-sentence product update about faster page loads.",
        "Explain why the sky is blue to a ten-year-old.",
    ),
}
REPLAY = (
    "Write a Python function that flattens a nested list.",
    "Explain the difference between a process and a thread.",
    "Write a bash one-liner that counts lines in all .py files.",
    "In Go, how do I read a file line by line?",
    "Write a JavaScript function that groups an array of objects by key.",
    "What does git rebase do, in plain words?",
    "Write a regular expression that matches an ISO 8601 date.",
    "Explain big O notation with one example.",
    "thanks for the review, merging now",
    "Can you summarize what a load balancer does?",
    "How do I tell a colleague their code has a bug, politely?",
    "what's the best way to learn Rust?",
    "Can we move our 1:1 to Thursday?",
    "Any tips for writing a good commit message?",
    "How should I prepare for a system design interview?",
    "lol that deploy was close",
    "Write a haiku about autumn rain.",
    "Describe a mountain cabin in winter.",
    "Write a short thank-you note to a mentor.",
    "Explain photosynthesis in two sentences.",
    "Write a one-paragraph story about a lost key.",
    "Describe the smell of fresh bread.",
    "Write a short toast for a friend's wedding.",
    "Explain how a bicycle stays upright.",
)
TOOLS = [
    {
        "type": "function",
        "function": {
            "name": name,
            "description": description,
            "parameters": {
                "type": "object",
                "properties": {arg: {"type": "string"} for arg in args},
                "required": [args[0]],
            },
        },
    }
    for name, description, args in (
        ("read_file", "Read a file of the project.", ("path",)),
        ("run", "Run a shell command in the project.", ("command",)),
        ("search", "Search the project for a regex.", ("pattern", "path")),
    )
]
AGENT = (
    "What does src/app.py do?",
    "Run the tests and tell me what fails.",
    "Where is the function parse_date defined?",
    "Is there a TODO left in the docs folder?",
)
AGENT_REPLAY = (
    "Show me the README.",
    "How many Python files are there?",
    "Find where the database URL is configured.",
    "Read package.json and tell me the test command.",
)
EXTRA_REPLAY = (
    "Write a Python function that merges two sorted lists.",
    "Explain eventual consistency in three sentences.",
    "Write a SQL query to find duplicate emails in a users table.",
    "How do you cancel a context in Go?",
    "Write a TypeScript type guard for a string array.",
    "Compare TCP and UDP with one practical example each.",
    "Write a Rust function that reads a file into a String.",
    "What is the difference between optimistic and pessimistic locking?",
    "Write a git command to show commits touching one file.",
    "Explain what a bloom filter trades off.",
    "Draft a concise note asking a teammate to rerun CI.",
    "How do you debug high tail latency in a web service?",
    "Write a short apology for missing a chat message yesterday.",
    "Explain consistent hashing without equations.",
    "Write a Python context manager that times a block of code.",
    "What causes a thundering herd after a cache flush?",
    "Suggest a polite way to ask for a clearer bug report.",
    "Explain copy-on-write in plain language.",
    "Write a shell command to find files larger than 100 MB.",
    "What does idempotency mean for a retryable API?",
    "Describe a rainy harbor at dusk in two sentences.",
    "Explain how TLS verifies a server certificate.",
    "Write a short check-in message before a release freeze.",
    "What is the difference between authentication and authorization?",
    "Write a CSS rule that centers a single child with grid.",
    "Explain backpressure in streaming data pipelines.",
    "Give one tip for reviewing a large pull request.",
    "Describe the sound of gravel under boots.",
)
EXTRA_AGENT_REPLAY = (
    "Check git status and summarize uncommitted edits.",
    "Search for TODO comments inside src/.",
    "Read pyproject.toml and list the test dependencies.",
    "Find all callers of parse_config in the repo.",
    "Run the linter and report any errors.",
    "Open Makefile and tell me the build target.",
)


def _select_replay_prompts(
    count: int, *, seed: int, include_agents: bool
) -> tuple[list[tuple[str, str]], list[str]]:
    rng = random.Random(seed)
    pool = [("replay", p) for p in EXTRA_REPLAY]
    agent_pool = list(EXTRA_AGENT_REPLAY) if include_agents else []
    rng.shuffle(pool)
    rng.shuffle(agent_pool)
    n_agent = min(len(agent_pool), max(0, count // 6))
    n_text = min(len(pool), count - n_agent)
    return pool[:n_text], agent_pool[:n_agent]


def evolving_replay_rows(
    client: httpx.Client,
    count: int,
    *,
    seed: int = 0,
    include_agents: bool = True,
) -> list[dict[str, Any]]:
    if count <= 0:
        return []
    text_prompts, agent_prompts = _select_replay_prompts(
        count, seed=seed, include_agents=include_agents
    )
    rows = answers(client, text_prompts)
    if agent_prompts:
        rows += agent_rows(client, "replay", tuple(agent_prompts))
    return rows


def evolving_replay_prompts(count: int, *, seed: int = 0) -> list[str]:
    if count <= 0:
        return []
    text_prompts, _ = _select_replay_prompts(
        count, seed=seed, include_agents=False
    )
    return [prompt for _, prompt in text_prompts]


def ask(client: httpx.Client, prompt: str, max_tokens: int) -> dict[str, Any]:
    body = {
        "messages": [{"role": "user", "content": prompt}],
        "max_tokens": max_tokens,
        "temperature": 0.0,
        "reasoning_effort": "none",
        "stream": True,
        "stream_options": {"include_usage": True},
    }
    started = time.perf_counter()
    first: float | None = None
    text: list[str] = []
    used: dict[str, int] = {}
    with client.stream("POST", "/v1/chat/completions", json=body) as r:
        r.raise_for_status()
        for line in r.iter_lines():
            if not line.startswith("data: ") or line == "data: [DONE]":
                continue
            chunk = json.loads(line.removeprefix("data: "))
            if "error" in chunk:
                raise RuntimeError(chunk["error"]["message"])
            if chunk.get("usage"):
                used = chunk["usage"]
            for choice in chunk["choices"]:
                piece = choice["delta"].get("content")
                if piece:
                    if first is None:
                        first = time.perf_counter()
                    text.append(piece)
    ended = time.perf_counter()
    tokens = used.get("completion_tokens", 0)
    decode = ended - (first or ended)
    return {
        "text": "".join(text),
        "seconds": round(ended - started, 3),
        "first_token_seconds": round((first or ended) - started, 3),
        "completion_tokens": tokens,
        "decode_tokens_per_second": round(tokens / decode, 2)
        if decode > 0
        else None,
    }


def call(client: httpx.Client, prompt: str, max_tokens: int) -> dict[str, Any]:
    body = {
        "messages": [{"role": "user", "content": prompt}],
        "tools": TOOLS,
        "max_tokens": max_tokens,
        "temperature": 0.0,
        "reasoning_effort": "none",
    }
    r = client.post("/v1/chat/completions", json=body)
    r.raise_for_status()
    choice = r.json()["choices"][0]
    return {
        "content": choice["message"]["content"],
        "tool_calls": choice["message"].get("tool_calls"),
        "finish_reason": choice["finish_reason"],
    }


def anchor_digest() -> str:
    payload = {
        "tokens": ANCHOR_TOKENS,
        "general": GENERAL,
        "replay": REPLAY,
        "agent": AGENT,
        "agent_replay": AGENT_REPLAY,
        "tools": TOOLS,
    }
    return hashlib.sha256(
        json.dumps(payload, sort_keys=True).encode()
    ).hexdigest()


def agent_rows(
    client: httpx.Client, kind: str, prompts: tuple[str, ...]
) -> list[dict[str, Any]]:
    rows = []
    for prompt in prompts:
        answer = call(client, prompt, ANCHOR_TOKENS)
        reply: dict[str, Any] = {
            "role": "assistant",
            "content": answer["content"],
        }
        if answer["tool_calls"]:
            reply["tool_calls"] = answer["tool_calls"]
        rows.append(
            {
                "kind": kind,
                "tools": TOOLS,
                "messages": [{"role": "user", "content": prompt}, reply],
            }
        )
    return rows


def answers(
    client: httpx.Client, prompts: list[tuple[str, str]]
) -> list[dict[str, Any]]:
    rows = []
    for kind, prompt in prompts:
        answer = ask(client, prompt, ANCHOR_TOKENS)
        rows.append(
            {"kind": kind, "prompt": prompt, "completion": answer["text"]}
        )
    return rows
