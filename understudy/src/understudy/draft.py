from __future__ import annotations

import json
import random
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any

import httpx
from pydantic import ValidationError

from understudy.site import (
    Action,
    Call,
    ContextMessage,
    Kind,
    Parameter,
    Parameters,
    ParameterType,
    Proposal,
    ToolSpec,
    action_issues,
)


def _tool(
    name: str,
    description: str,
    params: dict[str, tuple[ParameterType, str]],
    required: list[str],
) -> ToolSpec:
    return ToolSpec(
        name=name,
        description=description,
        parameters=Parameters(
            properties={
                key: Parameter(type=kind, description=text)
                for key, (kind, text) in params.items()
            },
            required=required,
        ),
    )


TOOLBOX = [
    _tool(
        "read_file",
        "Read a file in the repository.",
        {"path": ("string", "Path from the repository root")},
        ["path"],
    ),
    _tool(
        "search",
        "Search the repository for a regular expression.",
        {
            "pattern": ("string", "Regular expression"),
            "path": (
                "string",
                "Folder to search; the whole repository if empty",
            ),
        },
        ["pattern"],
    ),
    _tool(
        "run",
        "Run a shell command in the repository and return its output.",
        {
            "command": ("string", "The command"),
            "timeout_seconds": ("integer", "Give up after this long"),
        },
        ["command"],
    ),
    _tool(
        "edit_file",
        "Replace one exact piece of text in a file.",
        {
            "path": ("string", "Path from the repository root"),
            "old": ("string", "Text to replace, exactly as it appears once"),
            "new": ("string", "Replacement"),
        },
        ["path", "old", "new"],
    ),
    _tool(
        "web_search",
        "Search the web.",
        {"query": ("string", "What to look for")},
        ["query"],
    ),
    _tool(
        "ask_owner",
        "Ask the person you work for a question before going on.",
        {"question": ("string", "The question")},
        ["question"],
    ),
]

THEMES: dict[Kind, tuple[str, ...]] = {
    "reply": (
        "a pull request they want reviewed before standup",
        "a recruiter reaching out about a role",
        "a friend moving dinner plans",
        "an alert that fired overnight",
        "feedback on a design document",
        "how long a feature will take",
        "a question about one of their open-source projects",
        "a flaky test on main",
        "thanks for help last week",
        "whether to ship on a Friday",
        "an invitation to give a talk",
        "a teammate stuck on a bug",
    ),
    "code": (
        "a small Python utility",
        "a React hook in TypeScript",
        "a SQL query over two tables",
        "a Rust function with error handling",
        "a shell one-liner",
        "a Terraform resource",
        "a regular expression",
        "a unit test for an existing function",
        "refactoring a long function",
        "a Kubernetes manifest",
    ),
    "chat": (
        "explaining a concept to a new teammate",
        "choosing between two tools",
        "career advice",
        "how they would design a small system",
        "what they think of a new model release",
        "a book or talk recommendation",
        "how they keep a side project going",
        "estimating cloud costs",
    ),
    "task": (
        "finding where a configuration value is set",
        "fixing a failing test",
        "updating a dependency",
        "summarizing recent changes in a folder",
        "checking why the build fails",
        "renaming a function across the repository",
        "adding a missing environment variable",
        "looking up how an API works before using it",
    ),
}

SCENARIO: dict[Kind, str] = {
    "reply": (
        "Invent one message that someone might send a software engineer "
        "today, on Slack or by text, about {theme}. Reply with only a JSON "
        'object: {{"title": "3 to 8 word summary", "author": "first name", '
        '"relation": "who they are to the engineer", "channel": "where it '
        'was sent", "message": "the message, as they would type it"}}'
    ),
    "code": (
        "Invent one small, concrete coding request a software engineer "
        "might get today: {theme}. Reply with only a JSON object: "
        '{{"title": "3 to 8 word summary", "request": "the request, with '
        'any code it refers to"}}'
    ),
    "chat": (
        "Invent one question a colleague or friend might ask a software "
        "engineer in a chat today, about {theme}. Reply with only a JSON "
        'object: {{"title": "3 to 8 word summary", "author": "first name", '
        '"message": "the question, as they would type it"}}'
    ),
    "task": (
        "Invent one task someone might hand a coding agent working in "
        "their repository today: {theme}. Reply with only a JSON object: "
        '{{"title": "3 to 8 word summary", "request": "the task, as they '
        'would write it"}}'
    ),
}

FIELDS: dict[Kind, tuple[str, ...]] = {
    "reply": ("title", "author", "relation", "channel", "message"),
    "code": ("title", "request"),
    "chat": ("title", "author", "message"),
    "task": ("title", "request"),
}

ORDER: tuple[Kind, ...] = ("reply", "task", "code", "chat")


@dataclass(frozen=True)
class Plan:
    kind: Kind
    theme: str


def plan(day: str, count: int) -> list[Plan]:
    rng = random.Random(f"understudy-{day}")
    kinds = [ORDER[i % len(ORDER)] for i in range(count)]
    rng.shuffle(kinds)
    decks = {
        kind: rng.sample(THEMES[kind], len(THEMES[kind])) for kind in ORDER
    }
    seen = dict.fromkeys(ORDER, 0)
    out = []
    for kind in kinds:
        deck = decks[kind]
        out.append(Plan(kind, deck[seen[kind] % len(deck)]))
        seen[kind] += 1
    return out


def _json_object(text: str) -> dict[str, Any] | None:
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        value = json.loads(text[start : end + 1])
    except json.JSONDecodeError:
        return None
    return value if isinstance(value, dict) else None


def context_for(kind: Kind, scene: dict[str, str]) -> list[ContextMessage]:
    match kind:
        case "reply":
            brief = (
                f"{scene['author']}, {scene['relation']}, writes to you on "
                f"{scene['channel']}. Write your reply exactly as you would "
                "send it."
            )
            ask = scene["message"]
        case "chat":
            brief = (
                f"{scene['author']} asks you this in a chat. Answer as you "
                "would."
            )
            ask = scene["message"]
        case "code":
            brief = "Someone asks you for code. Answer as you would."
            ask = scene["request"]
        case "task":
            brief = (
                "You work in a repository for the person below and have not "
                "looked at it yet. Take only your first step: say in a line "
                "what you will do and call the tools for it. You will see "
                "their results before the next step."
            )
            ask = scene["request"]
    author = scene.get("author")
    return [
        ContextMessage(role="system", content=brief),
        ContextMessage(role="user", content=ask, author=author),
    ]


def chat_messages(context: list[ContextMessage]) -> list[dict[str, str]]:
    return [{"role": m.role, "content": m.content} for m in context]


def _completion(client: httpx.Client, body: dict[str, Any]) -> dict[str, Any]:
    response = client.post("/v1/chat/completions", json=body)
    response.raise_for_status()
    return response.json()["choices"][0]["message"]


def _scalar(value: Any) -> str | int | float | bool:
    if isinstance(value, str | int | float | bool):
        return value
    return json.dumps(value)


def scene(client: httpx.Client, item: Plan) -> dict[str, str] | None:
    message = _completion(
        client,
        {
            "messages": [
                {
                    "role": "user",
                    "content": SCENARIO[item.kind].format(theme=item.theme),
                }
            ],
            "temperature": 0.9,
            "max_tokens": 400,
            "reasoning_effort": "none",
        },
    )
    value = _json_object(message.get("content") or "")
    if value is None:
        return None
    fields = FIELDS[item.kind]
    if not all(
        isinstance(value.get(f), str) and value[f].strip() for f in fields
    ):
        return None
    return {f: value[f].strip()[:4000] for f in fields} | {
        "title": value["title"].strip()[:120]
    }


def draft(
    client: httpx.Client,
    item: Plan,
    model: str,
    created_at: datetime | None = None,
) -> tuple[Proposal | None, str]:
    found = scene(client, item)
    if found is None:
        return None, "the scenario was not usable JSON"
    context = context_for(item.kind, found)
    tools = TOOLBOX if item.kind == "task" else []
    body: dict[str, Any] = {
        "messages": chat_messages(context),
        "temperature": 0.7,
        "max_tokens": 900,
        "reasoning_effort": "none",
    }
    if tools:
        body["tools"] = [tool.openai() for tool in tools]
    message = _completion(client, body)
    try:
        action = Action(
            content=message.get("content") or "",
            tool_calls=[
                Call(
                    name=call["function"]["name"],
                    arguments={
                        key: _scalar(value)
                        for key, value in json.loads(
                            call["function"]["arguments"] or "{}"
                        ).items()
                    },
                )
                for call in message.get("tool_calls") or []
            ],
        )
    except (ValidationError, json.JSONDecodeError, AttributeError) as error:
        return None, f"the draft did not fit the contract: {error}"
    issues = action_issues(action, tools)
    if issues:
        return None, "; ".join(issues)
    return (
        Proposal(
            id=str(uuid.uuid4()),
            kind=item.kind,
            title=found["title"],
            context=context,
            tools=tools,
            draft=action,
            model=model,
            created_at=created_at or datetime.now(UTC),
        ),
        "",
    )
