from __future__ import annotations

import random
import uuid
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any

from understudy import dataset, simulation
from understudy.draft import DRAFT_TOKENS, Plan, plan
from understudy.inbox import Item
from understudy.memory import Profile
from understudy.schema import Command, Reply, SampleCommand
from understudy.site import Action, ContextMessage, Proposal, Vote

SERIES = "The Friday release"
WORK_PREFIX = "From my work"
VERSIONS = ("base", "serving", "candidate")
CUE = (
    "The patch is ready, but it's Friday and two tests are flaky. "
    "Can we ship today?"
)
PROMPTS = (
    "Reply to a teammate asking for an estimate before you see the code.",
    "A friend asks to move dinner a third time. Write your text back.",
    "Explain why you closed a PR that duplicates an existing feature.",
    "A colleague asks when to stop optimizing a model. Give a short answer.",
    "Decline a meeting you do not need to attend, politely and briefly.",
    "A junior engineer asks whether to use Postgres or a NoSQL store.",
    (
        "Respond to a recruiter reaching out about a role you are not "
        "looking for."
    ),
    "Tell a teammate their benchmark is measuring the wrong bottleneck.",
    "Write a short update explaining a deploy you just rolled back.",
    "Answer a friend asking whether a side project is worth open-sourcing.",
    "Push back on adding a third microservice for a two-person team.",
    "Give feedback on a design doc that jumps straight to implementation.",
)


@dataclass(frozen=True)
class Card:
    plan: Plan
    source: Item | None = None
    context: list[ContextMessage] | None = None
    series: str | None = None
    trajectory: str | None = None
    blind: bool = False


def work_title(prompt: str) -> str:
    line = next(
        (part.strip() for part in prompt.splitlines() if part.strip()), ""
    )
    snippet = " ".join(line.split())
    if len(snippet) > 60:
        snippet = snippet[:59].rstrip() + "…"
    return f"{WORK_PREFIX} · {snippet}" if snippet else WORK_PREFIX


def card_key(card: Card) -> str:
    if card.blind:
        return "blind"
    if card.series:
        return f"series:{card.series}"
    if card.trajectory:
        return f"sim:{card.plan.theme}"
    if card.source:
        return f"practice:{card.source.proposal.id}"
    if card.context and card.plan.theme.startswith(WORK_PREFIX):
        return f"work:{card.context[-1].content}"
    return f"theme:{card.plan.kind}:{card.plan.theme}"


def item_key(item: Item) -> str:
    candidates = (
        (bool(item.versions), "blind"),
        (bool(item.series), f"series:{item.series}"),
        (bool(item.trajectory), f"sim:{item.proposal.title}"),
        (bool(item.practice_of), f"practice:{item.practice_of}"),
        (
            item.proposal.title.startswith(WORK_PREFIX),
            f"work:{item.proposal.context[-1].content}",
        ),
        (bool(item.theme), f"theme:{item.proposal.kind}:{item.theme}"),
    )
    return next(
        (key for matched, key in candidates if matched),
        f"id:{item.proposal.id}",
    )


def _due(items: list[Item], day: str, hour: int) -> bool:
    if not items:
        return True
    last = dataset.day_of(items[-1].proposal.created_at, hour)
    return (date.fromisoformat(day) - date.fromisoformat(last)).days >= 7


def _practice(history: list[Item], verdict: str) -> Card | None:
    latest = {(i.proposal.kind, i.theme): i for i in history if i.theme}
    eligible = [
        i
        for i in latest.values()
        if i.decision and i.decision.verdict == verdict
    ]
    if not eligible:
        return None
    source = min(eligible, key=lambda i: i.proposal.created_at)
    return Card(Plan(source.proposal.kind, source.theme), source)


def _simulation(history: list[Item]) -> Card | None:
    for title in simulation.REPOS:
        previous = next(
            (
                i
                for i in reversed(history)
                if i.trajectory
                and i.proposal.kind == "task"
                and i.proposal.title == title
            ),
            None,
        )
        if previous is None:
            return Card(
                Plan("task", title),
                context=simulation.start(title),
                trajectory="new",
            )
        if not previous.decision:
            return None
        context = simulation.follow(previous)
        if context:
            return Card(
                Plan("task", title),
                context=context,
                trajectory=previous.trajectory,
            )
    for title in simulation.CONVERSATIONS:
        previous = next(
            (
                i
                for i in reversed(history)
                if i.trajectory and i.proposal.title == title
            ),
            None,
        )
        if previous and not previous.decision:
            return None
        thread = simulation.conversation(title, previous)
        if thread:
            return Card(
                Plan("chat", title),
                context=thread,
                trajectory=previous.trajectory if previous else "new",
            )
    return None


def schedule(
    items: dict[str, Item],
    profile: Profile,
    day: str,
    hour: int,
    count: int,
    *,
    can_compare: bool,
) -> list[Card]:
    past = [
        i
        for i in items.values()
        if dataset.day_of(i.proposal.created_at, hour) < day
    ]
    cards = [Card(p) for p in plan(day, count * 2)]
    if not cards:
        return []
    available = list(range(count))

    def place(card: Card | None) -> None:
        if not card or not available:
            return
        slot = next(
            (i for i in available if cards[i].plan.kind == card.plan.kind),
            available[-1],
        )
        cards[slot] = card
        available.remove(slot)

    if past and _due([i for i in past if i.series], day, hour):
        place(
            Card(
                Plan("reply", SERIES),
                context=[
                    ContextMessage(
                        role="system",
                        content="Write your reply to a teammate.",
                    ),
                    ContextMessage(role="user", content=CUE),
                ],
                series=SERIES,
            )
        )
    if can_compare and _due([i for i in past if i.versions], day, hour):
        place(Card(Plan("chat", "Blind comparison"), blind=True))
    place(_simulation(past))
    place(_practice(past, "denied"))
    place(_practice(past, "edited"))
    used = {
        i.proposal.context[-1].content
        for i in past
        if i.proposal.title.startswith(WORK_PREFIX)
    }
    prompt = next((p for p in profile.review_prompts if p not in used), None)
    if prompt:
        place(
            Card(
                Plan("chat", work_title(prompt)),
                context=[
                    ContextMessage(role="user", content=prompt),
                ],
            )
        )
    return cards


def comparison(
    control: Callable[[Command], Reply],
    status: dict[str, Any],
    candidate: str | None,
    now: datetime,
    day: str,
) -> Item | None:
    versions = {"base": None}
    if status["serving"]:
        versions["serving"] = status["serving"]
    if candidate and candidate != status["serving"]:
        versions["candidate"] = candidate
    if len(versions) < 2:
        return None
    prompt = PROMPTS[(date.fromisoformat(day).toordinal() // 7) % len(PROMPTS)]
    answers: list[tuple[str, str]] = []
    seen_texts: set[str] = set()
    for label, adapter in versions.items():
        reply = control(
            SampleCommand(adapter=adapter, prompt=prompt, limit=DRAFT_TOKENS)
        )
        if not reply.ok or not reply.result:
            return None
        text = reply.result["text"].strip()
        if not text or text in seen_texts:
            continue
        seen_texts.add(text)
        answers.append((label, text))
    if len(answers) < 2:
        return None
    random.SystemRandom().shuffle(answers)
    context = [ContextMessage(role="user", content=prompt)]
    mapping: dict[str, str | None] = {}
    for letter, (label, text) in zip("ABC", answers, strict=False):
        context.append(
            ContextMessage(role="assistant", author=letter, content=text)
        )
        mapping[letter] = label
    return Item(
        Proposal(
            id=str(uuid.uuid4()),
            kind="chat",
            title="Blind comparison",
            context=context,
            draft=Action(content="Choose the answer you would send."),
            model="blind",
            created_at=now,
        ),
        versions=mapping,
    )


def votes(items: dict[str, Item], hour: int) -> list[Vote]:
    results = []
    for item in items.values():
        decision = item.decision
        if not decision or not item.versions:
            continue
        raw = item.versions
        by_letter = set(raw) <= {"A", "B", "C"}
        names = (
            [v for v in raw.values() if v in VERSIONS]
            if by_letter
            else [k for k in raw if k in VERSIONS]
        )
        choice = "neither"
        if decision.final:
            offered = item.proposal.context[1:]
            match = next(
                (
                    (idx, msg)
                    for idx, msg in enumerate(offered)
                    if msg.content == decision.final.content
                ),
                None,
            )
            if match is None:
                continue
            idx, msg = match
            if by_letter:
                picked = raw.get(msg.author or "")
                if picked not in VERSIONS:
                    continue
                choice = picked
            elif idx < len(names):
                choice = names[idx]
            else:
                continue
        results.append(
            Vote(
                date=dataset.day_of(decision.decided_at, hour),
                options=names,
                choice=choice,
            )
        )
    return results[-104:]
