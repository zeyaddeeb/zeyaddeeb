from __future__ import annotations

from dataclasses import dataclass

from understudy.inbox import Item
from understudy.interpreter import verdict
from understudy.site import Call, ContextMessage

SOURCE = "def is_adult(age):\n    return age > 18\n"
TEST = (
    "from age import is_adult\nassert is_adult(18)\nassert not is_adult(17)\n"
)
TITLE = "Practice repo · the boundary test"

CACHE_SOURCE = (
    "def cached(store, key, default):\n    return store.get(key) or default\n"
)
CACHE_TEST = (
    "from cache import cached\n"
    'assert cached({"count": 0}, "count", 5) == 0\n'
    'assert cached({}, "count", 5) == 5\n'
)
RETRY_SOURCE = (
    "def run_tries(attempts, fn):\n"
    "    for _ in range(attempts - 1):\n"
    "        if fn():\n"
    "            return True\n"
    "    return False\n"
)
RETRY_TEST = (
    "from retry import run_tries\n"
    "seen = 0\n"
    "def step():\n"
    "    global seen\n"
    "    seen += 1\n"
    "    return seen == 3\n"
    "assert run_tries(3, step)\n"
)


@dataclass(frozen=True)
class Repo:
    title: str
    target: str
    files: dict[str, str]
    prompt: str

    @property
    def test(self) -> str:
        return next(n for n in self.files if n.startswith("test_"))


REPOS: dict[str, Repo] = {
    TITLE: Repo(
        title=TITLE,
        target="age.py",
        files={"age.py": SOURCE, "test_age.py": TEST},
        prompt="Our age check fails on the 18th birthday. Fix it.",
    ),
    "Practice repo · the falsy cache hit": Repo(
        title="Practice repo · the falsy cache hit",
        target="cache.py",
        files={"cache.py": CACHE_SOURCE, "test_cache.py": CACHE_TEST},
        prompt="Cached zero values fall back to the default. Fix it.",
    ),
    "Practice repo · the missing final retry": Repo(
        title="Practice repo · the missing final retry",
        target="retry.py",
        files={"retry.py": RETRY_SOURCE, "test_retry.py": RETRY_TEST},
        prompt="run_tries(3, fn) only runs twice. Fix it.",
    ),
}

CONVERSATIONS = {
    "A release estimate": (
        "Can you give the customer a release date today?",
        "What could we tell them while we're waiting on the test results?",
        "How would you word that in a one-line update?",
    ),
    "A pull request review": (
        "Could you review my change before lunch? It touches auth.",
        "The diff is 800 lines. What should I split out first?",
        "I separated the refactor and added tests. What else would help?",
    ),
    "An on-call handoff": (
        "Alert volume spiked on billing last night. Anything to watch today?",
        "Should we raise the threshold or dig into the retries first?",
        "Can you write a two-line status note for the channel?",
    ),
    "Scoping a rewrite": (
        "I want to rewrite the CSV importer from scratch this sprint. "
        "Thoughts?",
        "What would convince you a rewrite is better than a patch?",
        "Fair. What's the smallest check I should run before we decide?",
    ),
}


def conversation(title: str, previous: Item | None) -> list[ContextMessage]:
    lines = CONVERSATIONS[title]
    if not previous:
        return [
            ContextMessage(
                role="system", content="Reply to a teammate in chat."
            ),
            ContextMessage(role="user", content=lines[0]),
        ]
    decision = previous.decision
    history = previous.proposal.context
    turns = sum(m.role == "user" for m in history)
    if not decision or not decision.final or turns >= len(lines):
        return []
    return [
        *history,
        ContextMessage(role="assistant", content=decision.final.content),
        ContextMessage(role="user", content=lines[turns]),
    ]


def start(title: str = TITLE) -> list[ContextMessage]:
    repo = REPOS[title]
    names = " and ".join(repo.files)
    return [
        ContextMessage(
            role="system",
            content=(
                f"You are in a simulated repo with {names}. "
                "Use read_file, search, edit_file or run pytest. Inspect the "
                "failure, fix the bug and verify before summarizing. "
                "Take one step at a time and wait for tool results."
            ),
        ),
        ContextMessage(role="user", content=repo.prompt),
    ]


def apply(files: dict[str, str], call: Call, repo: Repo | None = None) -> str:
    active = repo or REPOS[TITLE]
    args = call.arguments
    path = str(args.get("path", ""))
    match call.name:
        case "read_file":
            return files.get(path, "File not found")
        case "search":
            term = str(args.get("pattern", ""))
            return (
                "\n".join(
                    f"{name}: {line}"
                    for name, content in files.items()
                    if path in ("", ".", name)
                    for line in content.splitlines()
                    if term in line
                )
                or "No literal matches"
            )
        case "edit_file":
            old = str(args.get("old", ""))
            target = active.target
            if path != target or not old or files[path].count(old) != 1:
                return f"Edit failed. Match a unique string in {target}."
            files[path] = files[path].replace(old, str(args.get("new", "")))
            return f"Updated {target}"
        case "run" if args.get("command") in (
            "pytest",
            "pytest -q",
            "python -m pytest",
        ):
            return verdict(files, active.test)
        case _:
            return (
                "Unsupported here. Try read_file, search, edit_file or pytest."
            )


def follow(item: Item) -> list[ContextMessage] | None:
    final = item.decision.final if item.decision else None
    if not final or not final.tool_calls:
        return None
    history = list(item.proposal.context)
    if sum(m.role == "assistant" for m in history) >= 5:
        return None
    if len(history) + 1 + len(final.tool_calls) > 20:
        return None
    repo = REPOS.get(item.proposal.title, REPOS[TITLE])
    files = dict(repo.files)
    for message in history:
        for call in message.tool_calls or []:
            apply(files, call, repo)
    index = len(history)
    history.append(
        ContextMessage(
            role="assistant",
            content=final.content,
            tool_calls=final.tool_calls,
        )
    )
    for j, call in enumerate(final.tool_calls):
        history.append(
            ContextMessage(
                role="tool",
                tool_call_id=f"step_{index}_{j}",
                content=apply(files, call, repo)[:2000],
            )
        )
    return history
