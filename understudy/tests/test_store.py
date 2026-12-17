from __future__ import annotations

from pathlib import Path

from understudy.store import Store


def test_commit_checkpoint_keeps_only_the_named_files(tmp_path: Path) -> None:
    store = Store(tmp_path)
    store.training.mkdir()
    for name in ("params-1.safetensors", "params-2.safetensors", "stale"):
        (store.training / name).write_text(name)
    store.commit_checkpoint({"step": 2, "files": ["params-2.safetensors"]})
    assert sorted(p.name for p in store.training.iterdir()) == [
        "params-2.safetensors",
        "run.json",
    ]
    state = store.checkpoint()
    assert state is not None
    assert state["step"] == 2
    store.clear_checkpoint()
    assert store.checkpoint() is None


def test_adapter_weights_appear_whole(tmp_path: Path) -> None:
    store = Store(tmp_path)
    store.folder("a").mkdir()
    store.write_weights("a", lambda path: path.write_text("weights"))
    assert store.weights("a").read_text() == "weights"
    assert [p.name for p in store.folder("a").iterdir()] == [
        "adapter.safetensors"
    ]
