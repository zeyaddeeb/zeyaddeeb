from __future__ import annotations

import json
from datetime import timedelta
from pathlib import Path

import httpx
import pytest
from test_loop import NOON, proposal, settled

from understudy import curriculum, dataset, simulation
from understudy.draft import (
    DRAFT_TOKENS,
    TOOLBOX,
    Plan,
    chat_messages,
    draft,
)
from understudy.inbox import Inbox, Item
from understudy.memory import Entry, Profile
from understudy.schema import Command, Reply, SampleCommand
from understudy.site import Action, Call, ContextMessage


def test_blind_choices_are_private_and_never_trained(tmp_path: Path):
    prompts = []

    def control(command: Command):
        assert isinstance(command, SampleCommand)
        prompts.append(command.prompt)
        assert command.limit == DRAFT_TOKENS
        return Reply(
            ok=True,
            result={
                "text": {
                    None: "First",
                    "live-123": "Second",
                    "new-321": "Third",
                }[command.adapter]
            },
        )

    item = curriculum.comparison(
        control, {"serving": "live-123"}, "new-321", NOON, "2026-12-16"
    )
    assert item
    assert len(prompts) == 3 and len(set(prompts)) == 1
    assert item.proposal.model == "blind"
    assert "live-123" not in json.dumps(item.proposal.wire())
    assert "new-321" not in json.dumps(item.proposal.wire())
    inbox = Inbox(tmp_path)
    inbox.propose([item.proposal], versions=item.versions)
    inbox.decide([settled(item.proposal.id, content="Third")])
    items = Inbox(tmp_path).items()
    assert dataset.usable(items) == []
    [vote] = curriculum.votes(items, 2)
    assert vote.choice == "candidate"
    assert set(vote.options) == {"base", "serving", "candidate"}
    inbox.decide(
        [settled(item.proposal.id, "denied", at=NOON + timedelta(hours=1))]
    )
    assert curriculum.votes(inbox.items(), 2)[0].choice == "neither"


def test_skips_comparison_with_one_model_or_identical_answers():
    def same(_: Command):
        return Reply(ok=True, result={"text": "Equal"})

    for current in (None, "live"):
        assert not curriculum.comparison(
            same, {"serving": current}, current, NOON, "2026-12-16"
        )


def test_lesson_used_only_for_local_selection():
    calls = []

    def respond(request: httpx.Request):
        body = json.loads(request.content)
        calls.append(body)
        text = ["Tomorrow at noon.", "When works for you?", "B"][
            len(calls) - 1
        ]
        return httpx.Response(
            200, json={"choices": [{"message": {"content": text}}]}
        )

    for host, expected in [
        ("127.0.0.1", "When works for you?"),
        ("example.org", "Tomorrow at noon."),
    ]:
        calls.clear()
        with httpx.Client(
            base_url="http://" + host, transport=httpx.MockTransport(respond)
        ) as client:
            result, reason = draft(
                client,
                Plan("reply", "lunch"),
                "base",
                context=[ContextMessage(role="user", content="Lunch?")],
                note="Private guidance",
            )
        assert result and not reason
        assert result.draft.content == expected
        assert "Private guidance" not in json.dumps(result.wire())
        if host == "127.0.0.1":
            assert calls[0] == calls[1]
            assert "Private guidance" not in json.dumps(calls[:2])
            assert "Private guidance" in json.dumps(calls[2])
            assert "tools" not in calls[2]
        else:
            assert len(calls) == 1


@pytest.mark.parametrize(
    "choice", ["A", "B followed by leaked details", "", None]
)
def test_selector_cannot_supply_text(choice):
    replies = iter(["First", "Second", choice])

    def respond(_: httpx.Request):
        return httpx.Response(
            200, json={"choices": [{"message": {"content": next(replies)}}]}
        )

    with httpx.Client(
        base_url="http://localhost", transport=httpx.MockTransport(respond)
    ) as client:
        result, _ = draft(
            client,
            Plan("chat", "Hello"),
            "base",
            context=[ContextMessage(role="user", content="hello")],
            note="private",
        )
    assert result and result.draft.content == "First"


def test_profile_is_scoped_editable_and_private():
    item = Item(
        proposal("one"),
        decision=settled("one", "denied"),
        theme="flaky test on main",
    )
    profile = Profile(
        preferences=[Entry(text="Keep it brief", kind="chat")],
        facts=[Entry(text="Our project", match=["foo"])],
        overrides={"one": "Don't retry"},
    )
    assert profile.retrieve("FOO", "chat") == ["Keep it brief", "Our project"]
    assert profile.retrieve("bar", "reply") == []
    assert profile.recall(
        "can you fix the flaky test?", "reply", {"one": item}
    ) == ["Don't retry"]
    assert (
        profile.recall("can you fix the flaky test?", "code", {"one": item})
        == []
    )
    assert "Don't retry" in profile.week({"one": item}, NOON)
    assert profile.week({"one": item}, NOON + timedelta(days=8)) is None
    profile.overrides["one"] = None
    assert profile.feedback(item) == ""


def test_daily_schedule_targets_unresolved_feedback():
    denied = Item(
        proposal("a"), decision=settled("a", "denied"), theme="Friday"
    )
    edited = Item(
        proposal("b", kind="code"),
        decision=settled("b", "edited"),
        theme="SQL",
    )
    approved = Item(proposal("c"), decision=settled("c"), theme="Friday")
    profile = Profile(review_prompts=["real work"])

    def schedule(*items):
        return curriculum.schedule(
            {i.proposal.id: i for i in items},
            profile,
            "2026-12-17",
            2,
            6,
            can_compare=True,
        )[:6]

    cards = schedule(denied, edited)
    assert {c.plan.theme for c in cards if c.source} == {"Friday", "SQL"}
    assert any(c.blind for c in cards)
    assert any(c.series for c in cards)
    assert any(
        c.context and c.context[-1].content == "real work" for c in cards
    )
    assert not any(
        c.source is denied for c in schedule(denied, edited, approved)
    )


def test_simulation_uses_reviewed_actions_and_preserves_history():
    task = proposal("a", kind="task", tools=TOOLBOX)
    task.context = simulation.start()
    step = settled("a", "edited")
    step.final = Action(
        content="Fixing.",
        tool_calls=[
            Call(
                name="edit_file",
                arguments={"path": "age.py", "old": ">", "new": ">="},
            ),
            Call(name="run", arguments={"command": "pytest"}),
        ],
    )
    thread = simulation.follow(Item(task, decision=step))
    assert thread and thread[-1].content == "1 passed"
    messages = chat_messages(thread)
    assert messages[-1]["tool_call_id"] == messages[2]["tool_calls"][1]["id"]
    assert messages[2]["content"] == "Fixing."
    task.context = thread
    step.final = Action(
        content="Checking.",
        tool_calls=[Call(name="read_file", arguments={"path": "age.py"})],
    )
    assert ">= 18" in simulation.follow(Item(task, decision=step))[-1].content
    assert "Unsupported" in simulation.apply(
        {}, Call(name="run", arguments={"command": "pwd"})
    )
    step.final = Action(content="Done.")
    assert simulation.follow(Item(task, decision=step)) is None


def test_rejected_action_only_in_paired_training_rows(tmp_path: Path):
    samples = dataset.usable(
        {
            key: Item(proposal(key), decision=settled(key, "edited", "New"))
            for key in ("a", "b")
        }
    )
    split = dataset.Split(samples[:1], samples[1:])
    dataset.write(tmp_path, split, [], [], paired=True)
    assert (
        json.loads((tmp_path / "train.jsonl").read_text())["rejected"][
            "content"
        ]
        == "Sounds good."
    )
    assert "rejected" not in (tmp_path / "valid.jsonl").read_text()
    dataset.write(tmp_path, split, [], [])
    assert "rejected" not in (tmp_path / "train.jsonl").read_text()


def test_conversation_continues_from_owner_edit_then_stops():
    title = next(iter(simulation.CONVERSATIONS))
    thread = simulation.conversation(title, None)
    ask = proposal("chat", kind="chat")
    ask.context = thread
    item = Item(ask, decision=settled("chat", "edited", "I'll check."))
    follow = simulation.conversation(title, item)
    assert follow[-2].content == "I'll check."
    assert follow[-1].role == "user"
    item.proposal.context = follow
    item.proposal.context = simulation.conversation(title, item)
    assert not simulation.conversation(title, item)
    item.decision = settled("chat", "denied")
    assert not simulation.conversation(title, item)


def test_series_is_weekly_and_stays_out_of_training():
    repeat = Item(
        proposal("repeat"),
        decision=settled("repeat"),
        series=curriculum.SERIES,
    )
    items = {"repeat": repeat}
    assert not dataset.usable(items)

    def scheduled(day):
        return curriculum.schedule(
            items, Profile(), day, 2, 5, can_compare=False
        )[:5]

    assert not any(c.series for c in scheduled("2026-12-22"))
    assert any(c.series for c in scheduled("2026-12-23"))


def test_comparison_deduplicates_a_two_of_three_tie(tmp_path: Path):
    def control(command: Command):
        assert isinstance(command, SampleCommand)
        text = {None: "Base answer", "live-1": "Serving", "cand-2": "Serving"}[
            command.adapter
        ]
        return Reply(ok=True, result={"text": text})

    item = curriculum.comparison(
        control, {"serving": "live-1"}, "cand-2", NOON, "2026-12-16"
    )
    assert item is not None
    assert set(item.versions) == {"A", "B"}
    assert set(item.versions.values()) == {"base", "serving"}
    inbox = Inbox(tmp_path)
    inbox.propose([item.proposal], versions=item.versions)
    inbox.decide([settled(item.proposal.id, content="Serving")])
    [vote] = curriculum.votes(Inbox(tmp_path).items(), 2)
    assert vote.choice == "serving"
    assert set(vote.options) == {"base", "serving"}


def test_legacy_versions_dict_still_decodes_votes():
    prop = proposal("legacy", kind="chat")
    prop.context = [
        ContextMessage(role="user", content="Q"),
        ContextMessage(role="assistant", author="A", content="From serving"),
        ContextMessage(role="assistant", author="B", content="From base"),
    ]
    item = Item(
        prop,
        decision=settled("legacy", content="From base"),
        versions={"serving": "a1", "base": None},
    )
    [vote] = curriculum.votes({"legacy": item}, 2)
    assert vote.choice == "base"
    assert vote.options == ["serving", "base"]


def test_simulations_advance_across_multiple_repos_and_chats():
    done_tasks = {}
    for index, title in enumerate(simulation.REPOS):
        prop = proposal(f"r{index}", kind="task", tools=TOOLBOX)
        prop.title = title
        prop.context = simulation.start(title)
        done_tasks[prop.id] = Item(
            prop,
            decision=settled(prop.id, content="Done."),
            trajectory=prop.id,
        )
    first_only = {next(iter(done_tasks)): next(iter(done_tasks.values()))}
    cards = curriculum.schedule(
        first_only, Profile(), "2026-12-17", 2, 5, can_compare=False
    )[:5]
    repo_titles = list(simulation.REPOS)
    assert any(c.plan.theme == repo_titles[1] for c in cards)
    cards = curriculum.schedule(
        done_tasks, Profile(), "2026-12-17", 2, 5, can_compare=False
    )[:5]
    assert any(c.plan.theme in simulation.CONVERSATIONS for c in cards)


def test_work_prompt_title_and_empty_profile_prompt():
    title = curriculum.work_title(
        "Should we keep Redis for sessions?\nDetails"
    )
    assert title == "From my work · Should we keep Redis for sessions?"
    prompt = Profile().prompt("Ship today?", "reply", {})
    assert "[]" not in prompt
    assert "Ship today?" in prompt
