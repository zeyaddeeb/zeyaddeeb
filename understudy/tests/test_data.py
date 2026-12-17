from __future__ import annotations

import json
from collections import UserDict
from pathlib import Path
from typing import Any

import pytest

from understudy.data import (
    fingerprint,
    load_kinds,
    load_split,
    mix_replay,
    tokenize,
)

EOS = 0


class FakeTokenizer:
    eos_token_id = EOS

    def __init__(self, broken: bool = False, mapping: bool = False) -> None:
        self.broken = broken
        self.mapping = mapping

    def encode(self, text: str, add_special_tokens: bool = False) -> list[int]:
        return [ord(c) for c in text]

    def apply_chat_template(
        self,
        messages: list[dict[str, str]],
        *,
        tokenize: bool,
        tools: list[dict[str, Any]] | None = None,
        add_generation_prompt: bool = False,
        enable_thinking: bool = True,
    ) -> Any:
        assert tokenize
        assert enable_thinking is False
        names = [t["function"]["name"] for t in tools or []]
        text = f"<tools>{','.join(names)}|" if names else ""
        text += "".join(render(m) for m in messages)
        if add_generation_prompt:
            text += "<assistant>" if not self.broken else "<assistant!>"
        ids = self.encode(text)
        if self.mapping:
            return UserDict({"input_ids": ids})
        return ids


def render(message: dict[str, Any]) -> str:
    calls = "".join(
        f"[{c['function']['name']}"
        f"({json.dumps(c['function']['arguments'], sort_keys=True)})]"
        for c in message.get("tool_calls", [])
    )
    return f"<{message['role']}>{message['content']}{calls}|"


def decode(tokens: list[int]) -> str:
    return "".join(chr(t) for t in tokens)


def test_chat_trains_only_the_last_reply() -> None:
    row = {
        "messages": [
            {"role": "user", "content": "deploy friday?"},
            {"role": "assistant", "content": "no"},
            {"role": "user", "content": "why"},
            {"role": "assistant", "content": "tide is out"},
        ]
    }
    tokens, offset = tokenize(row, FakeTokenizer())
    assert decode(tokens[offset:]) == "tide is out|"
    assert decode(tokens[:offset]).endswith("<assistant>")


def test_batch_encoding_output_is_read_by_key() -> None:
    row = {"prompt": "hi", "completion": "yo"}
    assert tokenize(row, FakeTokenizer(mapping=True)) == tokenize(
        row, FakeTokenizer()
    )


def test_completion_row_becomes_a_chat() -> None:
    tokens, offset = tokenize(
        {"prompt": "hi", "completion": "yo"}, FakeTokenizer()
    )
    assert decode(tokens[offset:]) == "yo|"


def test_text_row_gets_eos_and_no_mask() -> None:
    tokens, offset = tokenize({"text": "log"}, FakeTokenizer())
    assert offset == 0
    assert tokens[-1] == EOS


def test_template_without_prefix_property_is_refused() -> None:
    row = {"prompt": "hi", "completion": "yo"}
    with pytest.raises(ValueError, match="prefix"):
        tokenize(row, FakeTokenizer(broken=True))


def test_chat_must_end_with_assistant() -> None:
    row = {"messages": [{"role": "user", "content": "hi"}]}
    with pytest.raises(ValueError, match="assistant"):
        tokenize(row, FakeTokenizer())


def write(path: Path, rows: list[dict[str, Any]]) -> Path:
    path.write_text("".join(json.dumps(r) + "\n" for r in rows))
    return path


def test_kinds_group_general_rows(tmp_path: Path) -> None:
    path = write(
        tmp_path / "general.jsonl",
        [
            {"kind": "code", "prompt": "sum", "completion": "a+b"},
            {"kind": "chat", "prompt": "hey", "completion": "hey"},
            {"text": "plain prose"},
            {"kind": "code", "text": "def f(): pass"},
        ],
    )
    kinds = load_kinds(path, FakeTokenizer())
    assert sorted(kinds) == ["chat", "code", "general"]
    assert len(kinds["code"]) == 2


def test_empty_split_is_refused(tmp_path: Path) -> None:
    path = write(tmp_path / "valid.jsonl", [])
    with pytest.raises(ValueError, match="empty"):
        load_split(path, FakeTokenizer())


def test_fingerprint_follows_every_data_file(tmp_path: Path) -> None:
    for name in ("train", "valid", "general"):
        (tmp_path / f"{name}.jsonl").write_text('{"text": "a"}\n')
    first = fingerprint(tmp_path)
    assert fingerprint(tmp_path) == first
    (tmp_path / "replay.jsonl").write_text("")
    with_replay = fingerprint(tmp_path)
    assert with_replay != first
    (tmp_path / "train.jsonl").write_text('{"text": "b"}\n')
    assert fingerprint(tmp_path) not in {first, with_replay}


def test_replay_is_repeated_up_to_its_share() -> None:
    replay = [([1], 0), ([2], 0)]
    mixed = mix_replay(6, replay, 0.4, seed=0)
    assert len(mixed) == 4
    assert sorted(mixed) == sorted(replay * 2)
    assert len(mixed) / (6 + len(mixed)) == pytest.approx(0.4)


def test_replay_beyond_its_share_is_sampled_without_repeats() -> None:
    replay = [([n], 0) for n in range(10)]
    mixed = mix_replay(3, replay, 0.4, seed=0)
    assert len(mixed) == 2
    assert len(set(map(str, mixed))) == 2
    assert mixed == mix_replay(3, replay, 0.4, seed=0)
    assert mixed != mix_replay(3, replay, 0.4, seed=1)


def test_no_replay_or_no_share_mixes_nothing() -> None:
    assert mix_replay(6, [], 0.4, seed=0) == []
    assert mix_replay(6, [([1], 0)], 0.0, seed=0) == []


READ = {
    "type": "function",
    "function": {
        "name": "read",
        "parameters": {
            "type": "object",
            "properties": {"path": {"type": "string"}},
        },
    },
}


def call(arguments: str) -> dict[str, Any]:
    return {
        "role": "assistant",
        "content": None,
        "tool_calls": [
            {
                "id": "call_1",
                "type": "function",
                "function": {"name": "read", "arguments": arguments},
            }
        ],
    }


def test_agent_row_trains_the_tool_call() -> None:
    row = {
        "tools": [READ],
        "messages": [
            {"role": "user", "content": "what is in notes.md?"},
            call('{"path": "notes.md"}'),
        ],
    }
    tokens, offset = tokenize(row, FakeTokenizer())
    assert decode(tokens[offset:]) == '[read({"path": "notes.md"})]|'
    assert decode(tokens[:offset]).startswith("<tools>read|<user>")


def test_tool_results_reach_the_prompt() -> None:
    row = {
        "tools": [READ],
        "messages": [
            {"role": "user", "content": "what is in notes.md?"},
            call('{"path": "notes.md"}'),
            {"role": "tool", "tool_call_id": "call_1", "content": "buy rope"},
            {"role": "assistant", "content": "rope"},
        ],
    }
    tokens, offset = tokenize(row, FakeTokenizer())
    assert decode(tokens[offset:]) == "rope|"
    assert "<tool>buy rope|" in decode(tokens[:offset])


def test_tool_call_arguments_must_be_an_object() -> None:
    row = {
        "tools": [READ],
        "messages": [{"role": "user", "content": "hi"}, call("[1, 2]")],
    }
    with pytest.raises(ValueError, match="JSON object"):
        tokenize(row, FakeTokenizer())
