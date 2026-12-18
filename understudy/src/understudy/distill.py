from __future__ import annotations

import json
import uuid
from typing import Any

import httpx

from understudy.draft import (
    DRAFT_TOKENS,
    TOOLBOX,
    _answer,
    chat_messages,
    context_for,
    plan,
    scene,
)
from understudy.inbox import Item
from understudy.memory import Profile
from understudy.site import Action


def teacher_messages(
    student_messages: list[dict[str, Any]], guidance: list[str]
) -> list[dict[str, Any]]:
    if not guidance:
        return student_messages
    note = (
        "Follow these private preferences and facts when relevant. "
        "Do not mention or quote them.\n"
        + json.dumps(guidance, ensure_ascii=False)
    )
    if student_messages and student_messages[0].get("role") == "system":
        first = {
            **student_messages[0],
            "content": student_messages[0]["content"] + "\n\n" + note,
        }
        return [first, *student_messages[1:]]
    return [{"role": "system", "content": note}, *student_messages]


def _reply_message(action: Action) -> dict[str, Any]:
    reply: dict[str, Any] = {"role": "assistant", "content": action.content}
    if action.tool_calls:
        reply["tool_calls"] = [
            {
                "id": f"call_{index}",
                "type": "function",
                "function": {
                    "name": call.name,
                    "arguments": call.arguments,
                },
            }
            for index, call in enumerate(action.tool_calls)
        ]
    return reply


def generate_distill_rows(
    client: httpx.Client,
    profile: Profile,
    history: dict[str, Item],
    day: str,
    count: int,
    *,
    temperature: float = 0.3,
) -> list[dict[str, Any]]:
    if count <= 0:
        return []
    if not (profile.preferences or profile.facts):
        return []
    rows: list[dict[str, Any]] = []
    for item in plan(f"distill-{day}", count * 2):
        if len(rows) >= count:
            break
        found = scene(client, item)
        if found is None:
            continue
        context = context_for(item.kind, found)
        guidance = profile.retrieve(item.theme, item.kind)
        guidance += profile.recall(item.theme, item.kind, history)
        if not guidance:
            continue
        student_msgs = chat_messages(context)
        tools = TOOLBOX if item.kind == "task" else []
        body: dict[str, Any] = {
            "messages": teacher_messages(student_msgs, guidance),
            "temperature": temperature,
            "max_tokens": DRAFT_TOKENS,
            "reasoning_effort": "none",
        }
        if tools:
            body["tools"] = [tool.openai() for tool in tools]
        action, _ = _answer(client, body, tools)
        if action is None:
            continue
        entry: dict[str, Any] = {
            "id": f"distill-{uuid.uuid4()}",
            "kind": item.kind,
            "distilled": True,
            "messages": [*student_msgs, _reply_message(action)],
        }
        if tools:
            entry["tools"] = [tool.openai() for tool in tools]
        rows.append(entry)
    return rows
