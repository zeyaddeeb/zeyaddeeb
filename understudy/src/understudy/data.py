from __future__ import annotations

import hashlib
import json
import random
from collections import defaultdict
from collections.abc import Mapping
from pathlib import Path
from typing import Any, Protocol

from understudy.schema import ChatRow, Message

Example = tuple[list[int], int]
DATA_FILES = ("train.jsonl", "valid.jsonl", "general.jsonl", "replay.jsonl")


class Tokenizer(Protocol):
    eos_token_id: int

    def encode(
        self, text: str, add_special_tokens: bool = ...
    ) -> list[int]: ...

    def apply_chat_template(self, messages: Any, **kwargs: Any) -> Any: ...


def read_jsonl(path: Path) -> list[dict[str, Any]]:
    with path.open() as f:
        return [json.loads(line) for line in f if line.strip()]


def _chat(row: dict[str, Any]) -> ChatRow:
    if "messages" in row:
        return ChatRow.model_validate(row)
    if "prompt" in row and "completion" in row:
        return ChatRow(
            messages=[
                Message(role="user", content=row["prompt"]),
                Message(role="assistant", content=row["completion"]),
            ]
        )
    raise ValueError(f"row has no messages, prompt/completion or text: {row}")


def _tokens(out: Any) -> list[int]:
    if isinstance(out, Mapping):
        out = out["input_ids"]
    return [int(t) for t in out]


def tokenize(row: dict[str, Any], tokenizer: Tokenizer) -> Example:
    if "text" in row and "messages" not in row:
        tokens = list(tokenizer.encode(row["text"], add_special_tokens=False))
        if not tokens or tokens[-1] != tokenizer.eos_token_id:
            tokens.append(tokenizer.eos_token_id)
        return tokens, 0
    chat = _chat(row)
    messages = [m.template() for m in chat.messages]
    tools = chat.tool_specs()
    full = _tokens(
        tokenizer.apply_chat_template(
            messages, tools=tools, tokenize=True, enable_thinking=False
        )
    )
    prompt = _tokens(
        tokenizer.apply_chat_template(
            messages[:-1],
            tools=tools,
            add_generation_prompt=True,
            tokenize=True,
            enable_thinking=False,
        )
    )
    if full[: len(prompt)] != prompt:
        raise ValueError(
            "the chat template does not render the prompt as a prefix of the "
            "full conversation, so the trained span cannot be located"
        )
    if len(full) <= len(prompt):
        raise ValueError("the assistant turn rendered to no tokens")
    return full, len(prompt)


def load_split(path: Path, tokenizer: Tokenizer) -> list[Example]:
    rows = read_jsonl(path)
    if not rows:
        raise ValueError(f"{path} is empty")
    return [tokenize(row, tokenizer) for row in rows]


def mix_replay(
    train: int, replay: list[Example], share: float, seed: int
) -> list[Example]:
    if not replay or share <= 0.0:
        return []
    count = round(share * train / (1.0 - share))
    order = random.Random(seed).sample(range(len(replay)), len(replay))
    return [replay[order[i % len(replay)]] for i in range(count)]


def load_kinds(path: Path, tokenizer: Tokenizer) -> dict[str, list[Example]]:
    rows = read_jsonl(path)
    if not rows:
        raise ValueError(f"{path} is empty")
    kinds: dict[str, list[Example]] = defaultdict(list)
    for row in rows:
        kinds[str(row.get("kind", "general"))].append(tokenize(row, tokenizer))
    return dict(sorted(kinds.items()))


def fingerprint(folder: Path) -> str:
    digest = hashlib.sha256()
    for name in DATA_FILES:
        path = folder / name
        body = path.read_bytes() if path.exists() else None
        size = -1 if body is None else len(body)
        digest.update(f"{name}:{size}\n".encode())
        digest.update(body or b"")
    return digest.hexdigest()
