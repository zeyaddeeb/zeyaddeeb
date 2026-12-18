from __future__ import annotations

import pytest

from understudy import simulation
from understudy.interpreter import PASSED, UNVERIFIED, verdict

AGE, CACHE, RETRY = simulation.REPOS
CACHED = "def cached(store, key, default):\n"
TRIES = "def run_tries(attempts, fn):\n"


def judge(title: str, source: str) -> str:
    repo = simulation.REPOS[title]
    return verdict({**repo.files, repo.target: source}, repo.test)


@pytest.mark.parametrize(("title", "line"), [(AGE, 2), (CACHE, 2), (RETRY, 7)])
def test_every_repository_starts_broken(title: str, line: int) -> None:
    repo = simulation.REPOS[title]
    result = verdict(repo.files, repo.test)
    assert result.startswith(f"{repo.test}:{line} AssertionError: assert ")


@pytest.mark.parametrize(
    ("title", "source"),
    [
        (AGE, "def is_adult(age):\n    return not age < 18\n"),
        (CACHE, CACHED + "    return store.get(key, default)\n"),
        (
            CACHE,
            CACHED
            + "    return default if key not in store else store[key]\n",
        ),
        (
            CACHE,
            CACHED
            + "    value = store.get(key)\n"
            + "    return default if value is None else value\n",
        ),
        (
            RETRY,
            TRIES + "    return any(fn() for _ in range(attempts))\n",
        ),
        (
            RETRY,
            TRIES
            + "    while attempts > 0:\n"
            + "        if fn():\n"
            + "            return True\n"
            + "        attempts -= 1\n"
            + "    return False\n",
        ),
    ],
)
def test_correct_fixes_pass(title: str, source: str) -> None:
    assert judge(title, source) == PASSED


@pytest.mark.parametrize(
    ("title", "source", "reason"),
    [
        (
            CACHE,
            CACHED + "    return store.get(key, default) or default\n",
            "AssertionError",
        ),
        (CACHE, CACHED + "    return store[key]\n", "KeyError: 'count'"),
        (CACHE, CACHED + "    return defualt\n", "NameError"),
        (CACHE, CACHED + "    return (\n", "cache.py:2 SyntaxError"),
        (
            RETRY,
            TRIES + "    for _ in range(attempts):\n        return fn()\n",
            "AssertionError",
        ),
        (
            RETRY,
            TRIES + "    return (fn() for _ in range(attempts, fn))\n",
            "TypeError",
        ),
    ],
)
def test_wrong_fixes_fail(title: str, source: str, reason: str) -> None:
    assert reason in judge(title, source)


@pytest.mark.parametrize(
    "body",
    [
        "    while True:\n        pass\n",
        "    return run_tries(attempts, fn)\n",
        "    return all(range(1, 10**9))\n",
        "    import os\n    return os.getcwd()\n",
        "    return fn.__globals__\n",
        "    return open('/etc/passwd')\n",
        "    return __import__('os')\n",
        "    return [fn() for _ in range(attempts)]\n",
    ],
)
def test_everything_else_is_left_unverified(body: str) -> None:
    assert judge(RETRY, TRIES + body) == UNVERIFIED
