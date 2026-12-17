from __future__ import annotations

import json
import random
from pathlib import Path

WINDS = (
    "north",
    "northeast",
    "east",
    "southeast",
    "south",
    "southwest",
    "west",
    "northwest",
)
SKIES = (
    "low and grey",
    "washed clean",
    "streaked like a ledger",
    "heavy over the point",
    "thin as tracing paper",
    "the color of pewter",
)
BIRDS = (
    "the gulls came in low over the breakwater",
    "two cormorants dried their wings on the third piling",
    "a heron stood in the shallows and would not be hurried",
    "the terns worked the channel in pairs",
    "no birds at all, which is its own kind of news",
)
CHORES = (
    "mended the second net and left the third for tomorrow",
    "scraped the hull on the seaward side",
    "re-spliced the bow line where it had chafed",
    "counted the crab pots twice and got two answers",
    "oiled the winch and listened to it stop complaining",
    "carried the lamp glass up to be cleaned",
)
ASIDES = (
    "The tide does not care about my schedule.",
    "Wrote three lines and crossed out two.",
    "The radio said rain; the radio is an optimist.",
    "Somebody left the gate open again.",
    "Bread lasted until noon.",
    "I owe the harbormaster a letter.",
)
KETTLE = ("cold", "lukewarm", "singing", "empty", "borrowed")
MOOD = ("steady", "salt-tired", "quietly pleased", "restless", "even")


def entry(rng: random.Random, day: int) -> str:
    knots = rng.randint(3, 28)
    return (
        f"Harbor log, day {day}. "
        f"Wind from the {rng.choice(WINDS)}, about {knots} knots. "
        f"Sky {rng.choice(SKIES)}. "
        f"{rng.choice(BIRDS).capitalize()}. "
        f"I {rng.choice(CHORES)}. "
        f"{rng.choice(ASIDES)} "
        f"Kettle: {rng.choice(KETTLE)}. Mood: {rng.choice(MOOD)}."
    )


def build(
    out: Path,
    *,
    seed: int = 0,
    train: int = 320,
    valid: int = 40,
    test: int = 24,
) -> dict[str, int]:
    rng = random.Random(seed)
    total = train + valid + test
    days = rng.sample(range(1, 2000), total)
    texts = [entry(rng, day) for day in days]
    splits = {
        "train": texts[:train],
        "valid": texts[train : train + valid],
        "test": texts[train + valid :],
    }
    out.mkdir(parents=True, exist_ok=True)
    for name, rows in splits.items():
        with (out / f"{name}.jsonl").open("w") as f:
            for text in rows:
                f.write(json.dumps({"text": text}) + "\n")
    return {name: len(rows) for name, rows in splits.items()}


def read(path: Path) -> list[str]:
    with path.open() as f:
        return [json.loads(line)["text"] for line in f if line.strip()]
