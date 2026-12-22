from __future__ import annotations

import json
from collections.abc import Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from pathlib import Path
from typing import Any

import pytest
from starlette.testclient import TestClient
from test_worker import CALL, READ, FakeEngine

from understudy.api import DIRECT, THINKING, Settings, build_app
from understudy.schema import Message
from understudy.store import Store
from understudy.worker import Worker


@dataclass(frozen=True)
class Rendered:
    prompt: list[int]
    thinking: bool
    opening: str = ""


class FakeRenderer:
    def __init__(self, tool_markers: tuple[str, str] | None = None) -> None:
        self.calls: list[tuple[bool, str | None]] = []
        self.tools: list[list[dict[str, Any]] | None] = []
        self.messages: list[list[dict[str, Any]]] = []
        self.tool_markers = tool_markers or ("<tool_call>", "</tool_call>")

    def render(
        self,
        messages: list[Message],
        thinking: bool,
        effort: str | None,
        tools: list[dict[str, Any]] | None = None,
        required: bool = False,
    ) -> Rendered:
        self.calls.append((thinking, effort))
        self.tools.append(tools)
        self.messages.append([m.template() for m in messages])
        text = "".join(m.text() for m in messages)
        opening = "<tool_call>\n<function=" if required else ""
        return Rendered(
            [ord(c) for c in text], thinking, "" if thinking else opening
        )


class NoTools(FakeRenderer):
    def __init__(self) -> None:
        super().__init__()
        self.tool_markers = None


@contextmanager
def serving(
    tmp_path: Path, text: list[str], renderer: FakeRenderer | None = None
) -> Iterator[tuple[TestClient, FakeRenderer]]:
    renderer = renderer or FakeRenderer()
    worker = Worker(FakeEngine(text), Store(tmp_path / "state"))
    worker.start()
    app = build_app(
        worker,
        renderer,
        Settings(model_id="twin", max_tokens=16, max_context=4096),
    )
    try:
        with TestClient(app) as client:
            yield client, renderer
    finally:
        worker.stop()


class Recording(FakeEngine):
    def stream(self, job):
        self.jobs = [*getattr(self, "jobs", []), job]
        yield from super().stream(job)


@pytest.fixture
def setup(
    tmp_path: Path,
) -> Iterator[tuple[TestClient, Recording, FakeRenderer]]:
    engine = Recording(["plan the tide", "</think>\n\n", "Calm ", "sea."])
    renderer = FakeRenderer()
    worker = Worker(engine, Store(tmp_path / "state"))
    worker.start()
    app = build_app(
        worker,
        renderer,
        Settings(model_id="twin", max_tokens=16, max_context=64),
    )
    try:
        with TestClient(app) as client:
            yield client, engine, renderer
    finally:
        worker.stop()


def ask(**extra: object) -> dict[str, object]:
    return {"messages": [{"role": "user", "content": "hi"}], **extra}


def test_models_lists_the_twin(setup) -> None:
    client, _, _ = setup
    body = client.get("/v1/models").json()
    assert [m["id"] for m in body["data"]] == ["twin"]


def test_chat_splits_reasoning_from_content(setup) -> None:
    client, engine, renderer = setup
    body = client.post("/v1/chat/completions", json=ask()).json()
    message = body["choices"][0]["message"]
    assert message["reasoning_content"] == "plan the tide"
    assert message["content"] == "Calm sea."
    assert body["choices"][0]["finish_reason"] == "stop"
    assert body["usage"]["prompt_tokens"] == 2
    assert renderer.calls == [(True, None)]
    sampling = engine.jobs[0].sampling
    assert (sampling.temperature, sampling.top_p) == THINKING[:2]


def test_reasoning_off_uses_direct_sampling(setup) -> None:
    client, engine, renderer = setup
    client.post("/v1/chat/completions", json=ask(reasoning_effort="none"))
    assert renderer.calls == [(False, "none")]
    sampling = engine.jobs[0].sampling
    assert sampling.presence_penalty == DIRECT[3]


def test_reasoning_effort_reaches_the_renderer(setup) -> None:
    client, _, renderer = setup
    client.post("/v1/chat/completions", json=ask(reasoning_effort="xhigh"))
    assert renderer.calls == [(True, "xhigh")]


def test_stream_is_openai_shaped(setup) -> None:
    client, _, _ = setup
    payload = ask(stream=True, stream_options={"include_usage": True})
    with client.stream("POST", "/v1/chat/completions", json=payload) as r:
        assert r.headers["content-type"].startswith("text/event-stream")
        lines = [line for line in r.iter_lines() if line]
    assert lines[-1] == "data: [DONE]"
    chunks = [json.loads(line.removeprefix("data: ")) for line in lines[:-1]]
    assert chunks[0]["choices"][0]["delta"]["role"] == "assistant"
    deltas = [c["choices"][0]["delta"] for c in chunks if c["choices"]]
    content = "".join(d.get("content", "") for d in deltas)
    reasoning = "".join(d.get("reasoning_content", "") for d in deltas)
    assert content == "Calm sea."
    assert reasoning == "plan the tide"
    finishes = [
        c["choices"][0]["finish_reason"] for c in chunks if c["choices"]
    ]
    assert finishes[-1] == "stop"
    assert chunks[-1]["usage"]["completion_tokens"] == 4


@pytest.mark.parametrize(
    ("payload", "status"),
    [
        (ask(tools=[{"type": "function"}]), 400),
        (ask(tools=[READ], tool_choice="required"), 400),
        (ask(tool_choice="required", reasoning_effort="none"), 400),
        (
            ask(
                messages=[
                    {"role": "user", "content": "go"},
                    {
                        "role": "assistant",
                        "tool_calls": [
                            {"function": {"name": "read", "arguments": "{"}}
                        ],
                    },
                ]
            ),
            400,
        ),
        (ask(n=2), 400),
        (ask(model="someone-else"), 404),
        (ask(max_tokens=1000), 400),
        ({"messages": []}, 400),
    ],
)
def test_bad_requests_are_refused(setup, payload, status) -> None:
    client, _, _ = setup
    response = client.post("/v1/chat/completions", json=payload)
    assert response.status_code == status
    assert response.json()["error"]["message"]


def test_non_json_body_is_refused(setup) -> None:
    client, _, _ = setup
    response = client.post(
        "/v1/chat/completions",
        content=b"not json",
        headers={"content-type": "application/json"},
    )
    assert response.status_code == 400


def test_api_key_is_enforced(tmp_path: Path) -> None:
    worker = Worker(FakeEngine(["ok"]), Store(tmp_path / "state"))
    worker.start()
    app = build_app(
        worker, FakeRenderer(), Settings(model_id="twin", api_key="k1")
    )
    try:
        with TestClient(app) as client:
            assert client.get("/health").status_code == 200
            assert client.get("/v1/models").status_code == 401
            wrong = {"Authorization": "Bearer nope"}
            assert client.get("/v1/models", headers=wrong).status_code == 401
            right = {"Authorization": "Bearer k1"}
            assert client.get("/v1/models", headers=right).status_code == 200
    finally:
        worker.stop()


def test_full_queue_answers_429(tmp_path: Path) -> None:
    worker = Worker(FakeEngine(["ok"]), Store(tmp_path / "state"), 0)
    worker.start()
    app = build_app(worker, FakeRenderer(), Settings(model_id="twin"))
    try:
        with TestClient(app) as client:
            response = client.post("/v1/chat/completions", json=ask())
            assert response.status_code == 429
            assert response.headers["retry-after"] == "5"
    finally:
        worker.stop()


TOOL_TEXT = ["need it</think>", "Reading.", CALL]


def test_tool_call_comes_back_as_tool_calls(tmp_path: Path) -> None:
    with serving(tmp_path, TOOL_TEXT) as (client, renderer):
        body = client.post(
            "/v1/chat/completions", json=ask(tools=[READ])
        ).json()
    assert renderer.tools == [[READ]]
    choice = body["choices"][0]
    assert choice["finish_reason"] == "tool_calls"
    message = choice["message"]
    assert message["content"] == "Reading."
    assert message["reasoning_content"] == "need it"
    [call] = message["tool_calls"]
    assert call["type"] == "function"
    assert call["id"].startswith("call_")
    assert call["function"]["name"] == "read"
    assert json.loads(call["function"]["arguments"]) == {
        "path": "a.py",
        "lines": 3,
    }
    assert body["usage"]["prompt_tokens_details"] == {"cached_tokens": 0}


def test_tool_call_streams_as_a_delta(tmp_path: Path) -> None:
    with serving(tmp_path, TOOL_TEXT) as (client, _):
        payload = ask(tools=[READ], stream=True)
        with client.stream(
            "POST", "/v1/chat/completions", json=payload
        ) as response:
            lines = [line for line in response.iter_lines() if line]
    chunks = [json.loads(line[6:]) for line in lines[:-1]]
    deltas = [c["choices"][0]["delta"] for c in chunks]
    calls = [d["tool_calls"] for d in deltas if "tool_calls" in d]
    assert len(calls) == 1
    assert calls[0][0]["index"] == 0
    assert calls[0][0]["function"]["name"] == "read"
    assert chunks[-1]["choices"][0]["finish_reason"] == "tool_calls"


def test_required_tool_choice_opens_the_call(tmp_path: Path) -> None:
    rest = CALL.removeprefix("<tool_call>\n<function=")
    with serving(tmp_path, [rest]) as (client, _):
        body = client.post(
            "/v1/chat/completions",
            json=ask(
                tools=[READ], tool_choice="required", reasoning_effort="none"
            ),
        ).json()
    choice = body["choices"][0]
    assert choice["finish_reason"] == "tool_calls"
    [call] = choice["message"]["tool_calls"]
    assert call["function"]["name"] == "read"
    assert json.loads(call["function"]["arguments"]) == {
        "path": "a.py",
        "lines": 3,
    }
    assert not choice["message"]["content"]


def test_tool_choice_none_keeps_tools_out(tmp_path: Path) -> None:
    with serving(tmp_path, TOOL_TEXT) as (client, renderer):
        body = client.post(
            "/v1/chat/completions", json=ask(tools=[READ], tool_choice="none")
        ).json()
    assert renderer.tools == [None]
    message = body["choices"][0]["message"]
    assert "tool_calls" not in message
    assert message["content"].endswith("</tool_call>")


def test_history_with_tool_calls_reaches_the_template(tmp_path: Path) -> None:
    history = [
        {"role": "user", "content": "open a.py"},
        {
            "role": "assistant",
            "content": None,
            "reasoning_content": "need it",
            "tool_calls": [
                {
                    "id": "call_1",
                    "type": "function",
                    "function": {
                        "name": "read",
                        "arguments": '{"path": "a.py"}',
                    },
                }
            ],
        },
        {"role": "tool", "tool_call_id": "call_1", "content": "print(1)"},
    ]
    with serving(tmp_path, ["It prints 1."]) as (client, renderer):
        response = client.post(
            "/v1/chat/completions", json=ask(messages=history, tools=[READ])
        )
    assert response.status_code == 200
    _, assistant, tool = renderer.messages[0]
    assert assistant["tool_calls"][0]["function"]["arguments"] == {
        "path": "a.py"
    }
    assert assistant["reasoning_content"] == "need it"
    assert tool == {
        "role": "tool",
        "content": "print(1)",
        "tool_call_id": "call_1",
    }


def test_tools_need_a_tool_format(tmp_path: Path) -> None:
    with serving(tmp_path, ["hi"], NoTools()) as (client, _):
        response = client.post("/v1/chat/completions", json=ask(tools=[READ]))
    assert response.status_code == 400
    assert "tool-call format" in response.json()["error"]["message"]


def test_default_max_tokens_clamps_to_remaining_context(setup) -> None:
    client, engine, _ = setup
    response = client.post(
        "/v1/chat/completions",
        json={"messages": [{"role": "user", "content": "x" * 56}]},
    )
    assert response.status_code == 200
    assert engine.jobs[0].max_tokens == 8
