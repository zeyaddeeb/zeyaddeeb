from __future__ import annotations

from pathlib import Path

import pytest

from understudy.cli import parser, sync_settings, train_spec
from understudy.loop import Settings
from understudy.schema import TrainSpec


def train(*flags: str) -> TrainSpec:
    return train_spec(parser().parse_args(["ctl", "train", *flags]))


def test_train_flags_default_to_the_spec(tmp_path: Path) -> None:
    assert train("--data", str(tmp_path)) == TrainSpec(data=tmp_path.resolve())


def test_drift_budgets_come_from_repeated_flags(tmp_path: Path) -> None:
    spec = train(
        "--data",
        str(tmp_path),
        "--drift-budget",
        "chat=0.5",
        "--drift-budget",
        "prose=0.3",
        "--max-drift",
        "0.02",
        "--replay-share",
        "0.25",
    )
    assert spec.drift_budgets == {"chat": 0.5, "prose": 0.3}
    assert spec.max_drift == 0.02
    assert spec.replay_share == 0.25


@pytest.mark.parametrize("budget", ["chat", "=0.5", "chat=lots"])
def test_a_malformed_budget_is_refused(
    tmp_path: Path, budget: str, capsys: pytest.CaptureFixture[str]
) -> None:
    with pytest.raises(SystemExit):
        train("--data", str(tmp_path), "--drift-budget", budget)
    assert "KIND=NATS" in capsys.readouterr().err


def test_sync_flags_become_settings(tmp_path: Path) -> None:
    args = parser().parse_args(
        [
            "sync",
            "--state",
            str(tmp_path),
            "--server",
            "http://127.0.0.1:1234",
            "--train-now",
            "--train-hour",
            "4",
            "--drift-budget",
            "chat=0.3",
        ]
    )
    settings = sync_settings(args)
    assert settings == Settings(
        state=tmp_path,
        server="http://127.0.0.1:1234",
        train_now=True,
        train_hour=4,
        drift_budgets={"chat": 0.3},
    )
