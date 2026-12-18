from __future__ import annotations

import json
import os
from datetime import date, datetime
from pathlib import Path
from typing import Annotated, Any, Literal

import httpx
from pydantic import (
    BaseModel,
    ConfigDict,
    Field,
    StrictBool,
    StrictFloat,
    StrictInt,
    StrictStr,
    field_validator,
)
from pydantic.alias_generators import to_camel

from understudy.store import replace

NAME = r"^[A-Za-z_][A-Za-z0-9_.-]{0,63}$"
MAX_TEXT = 20000
MAX_CALLS = 8
LINK = Path.home() / ".config" / "understudy" / "link.json"

Kind = Literal["reply", "code", "chat", "task"]
ParameterType = Literal["string", "number", "integer", "boolean"]
Verdict = Literal["approved", "edited", "denied"]
Value = StrictStr | StrictBool | StrictInt | StrictFloat


class Contract(BaseModel):
    model_config = ConfigDict(
        alias_generator=to_camel, populate_by_name=True, extra="forbid"
    )

    def wire(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True, exclude_none=True)


class Parameter(Contract):
    type: ParameterType
    description: str | None = Field(default=None, max_length=500)


class Parameters(Contract):
    type: Literal["object"] = "object"
    properties: dict[str, Parameter]
    required: list[str] = Field(default_factory=list)


class ToolSpec(Contract):
    name: str = Field(pattern=NAME)
    description: str = Field(max_length=1000)
    parameters: Parameters

    def openai(self) -> dict[str, Any]:
        return {
            "type": "function",
            "function": self.model_dump(mode="json", exclude_none=True),
        }


class Call(Contract):
    name: str = Field(pattern=NAME)
    arguments: dict[str, Value] = Field(default_factory=dict)


class Action(Contract):
    content: str = Field(max_length=MAX_TEXT)
    tool_calls: list[Call] = Field(default_factory=list, max_length=MAX_CALLS)

    def text(self) -> str:
        calls = [
            json.dumps(
                {"name": c.name, "arguments": c.arguments}, sort_keys=True
            )
            for c in self.tool_calls
        ]
        return "\n".join([self.content.strip(), *calls])


class ContextMessage(Contract):
    role: Literal["system", "user", "assistant", "tool"]
    content: str = Field(max_length=MAX_TEXT)
    author: str | None = Field(default=None, max_length=80)
    tool_calls: list[Call] | None = Field(default=None, max_length=8)
    tool_call_id: str | None = None


class Proposal(Contract):
    id: str
    kind: Kind
    title: str = Field(min_length=1, max_length=200)
    context: list[ContextMessage] = Field(min_length=1, max_length=20)
    tools: list[ToolSpec] = Field(default_factory=list, max_length=12)
    draft: Action
    model: str = Field(min_length=1, max_length=64)
    created_at: datetime


class Settled(Contract):
    id: str
    verdict: Verdict
    final: Action | None
    note: str
    public: bool
    decided_at: datetime

    def wire(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)


class Run(Contract):
    id: str = Field(min_length=1, max_length=64)
    at: datetime
    passed: bool
    promoted: bool
    gain: float
    valid_loss: float
    serving_loss: float
    drift: dict[Annotated[str, Field(max_length=32)], float]
    examples: int = Field(ge=0)
    reasons: list[Annotated[str, Field(max_length=300)]] = Field(max_length=10)


class Day(Contract):
    date: str = Field(pattern=r"^\d{4}-\d{2}-\d{2}$")
    approved: int = Field(ge=0)
    edited: int = Field(ge=0)
    denied: int = Field(ge=0)
    edit_distance: float | None = Field(ge=0.0, le=1.0)


class Training(Contract):
    phase: str = Field(max_length=40)
    step: int = Field(ge=0)
    iters: int = Field(ge=0)


class Totals(Contract):
    proposed: int = Field(ge=0)
    approved: int = Field(ge=0)
    edited: int = Field(ge=0)
    denied: int = Field(ge=0)


class Vote(Contract):
    date: date
    options: list[Literal["base", "serving", "candidate"]]
    choice: Literal["base", "serving", "candidate", "neither"]


class Lesson(Contract):
    date: date
    text: str = Field(min_length=1, max_length=300)


class Series(Contract):
    title: str = Field(min_length=1, max_length=120)
    cue: str = Field(min_length=1, max_length=400)


class Status(Contract):
    updated_at: datetime
    base: str = Field(min_length=1, max_length=80)
    serving: str | None = Field(max_length=64)
    training: Training | None
    totals: Totals
    days: list[Day] = Field(max_length=400)
    runs: list[Run] = Field(max_length=200)
    kinds: dict[Kind, Totals] = Field(default_factory=dict)
    practice: Totals | None = None
    votes: list[Vote] = Field(default_factory=list)
    lessons: list[Lesson] = Field(default_factory=list, max_length=12)
    series: Series | None = None

    def wire(self) -> dict[str, Any]:
        return self.model_dump(mode="json", by_alias=True)


def call_issues(call: Call, tools: list[ToolSpec]) -> list[str]:
    tool = next((t for t in tools if t.name == call.name), None)
    if tool is None:
        return [f"{call.name} is not one of the task's tools"]
    issues = [
        f"{call.name} needs {key}"
        for key in tool.parameters.required
        if call.arguments.get(key) in (None, "")
    ]
    for key, value in call.arguments.items():
        spec = tool.parameters.properties.get(key)
        if spec is None:
            issues.append(f"{call.name} has no parameter {key}")
        elif not _fits(spec.type, value):
            issues.append(f"{key} must be {spec.type}")
    return issues


def _fits(kind: ParameterType, value: Any) -> bool:
    match kind:
        case "string":
            return isinstance(value, str)
        case "boolean":
            return isinstance(value, bool)
        case "integer":
            return isinstance(value, int) and not isinstance(value, bool)
        case "number":
            return isinstance(value, int | float) and not isinstance(
                value, bool
            )


def action_issues(action: Action, tools: list[ToolSpec]) -> list[str]:
    issues = []
    if not action.content.strip() and not action.tool_calls:
        issues.append("an answer needs text or a tool call")
    for call in action.tool_calls:
        issues += call_issues(call, tools)
    return issues


class Link(BaseModel):
    model_config = ConfigDict(extra="forbid")
    site: str
    token: str = Field(pattern=r"^us_[A-Za-z0-9_-]{43}$")

    @field_validator("site")
    @classmethod
    def private_in_transit(cls, value: str) -> str:
        url = httpx.URL(value)
        local = url.host in ("127.0.0.1", "localhost", "::1")
        if url.scheme != "https" and not (url.scheme == "http" and local):
            raise ValueError("the site must use https unless it is local")
        return value.rstrip("/")

    @classmethod
    def load(cls, path: Path = LINK) -> Link:
        return cls.model_validate_json(path.read_text())

    def save(self, path: Path = LINK) -> None:
        path.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        tmp = path.with_name(path.name + ".tmp")
        fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
        with os.fdopen(fd, "w") as f:
            f.write(self.model_dump_json() + "\n")
        replace(tmp, path)


class SiteError(RuntimeError):
    def __init__(self, status: int, message: str) -> None:
        super().__init__(f"{status}: {message}")
        self.status = status


class Site:
    def __init__(
        self,
        link: Link,
        transport: httpx.BaseTransport | None = None,
        timeout: float = 30.0,
    ) -> None:
        self.client = httpx.Client(
            base_url=link.site.rstrip("/") + "/api/understudy",
            headers={"Authorization": f"Bearer {link.token}"},
            timeout=timeout,
            transport=transport,
        )

    def close(self) -> None:
        self.client.close()

    def _check(self, response: httpx.Response) -> dict[str, Any]:
        if response.is_success:
            return response.json()
        try:
            message = response.json().get("error", response.text)
        except ValueError:
            message = response.text
        raise SiteError(response.status_code, str(message)[:300])

    def post(self, items: list[Proposal]) -> int:
        body = {"items": [item.wire() for item in items]}
        return self._check(self.client.post("/items", json=body))["received"]

    def decisions(self) -> list[Settled]:
        data = self._check(self.client.get("/decisions"))
        return [Settled.model_validate(d) for d in data["decisions"]]

    def ack(self, ids: list[str]) -> int:
        reply = self._check(self.client.post("/ack", json={"ids": ids}))
        return reply["acknowledged"]

    def put_status(self, status: Status) -> None:
        self._check(self.client.put("/status", json=status.wire()))
