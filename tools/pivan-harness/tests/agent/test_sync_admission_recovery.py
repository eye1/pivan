"""Retained handoff preconditions and no partial-body replay after lock retirement."""
import importlib.util
from pathlib import Path

import pytest

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("sync_handoff", AGENT / "rh-sync-progress.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


@pytest.fixture
def scenario(tmp_path, monkeypatch):
    task = tmp_path / "epics/E9999-test/T0001-test"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 Not started\n")
    monkeypatch.setattr(sync, "WORKSPACE", tmp_path)
    calls = []
    monkeypatch.setattr(sync, "_sync_progress", lambda *args: calls.append(args))
    ready_spec = importlib.util.spec_from_file_location("summary_ready", AGENT / "rh-task-ready.py")
    ready = importlib.util.module_from_spec(ready_spec)
    ready_spec.loader.exec_module(ready)
    return task, calls, ready.verify(task, tmp_path)


def test_single_body_entry_without_overlap_admission(scenario):
    task, calls, digest = scenario
    sync.sync_progress(task.parent.name, "T0001", handoff_digest=digest)
    assert calls == [(task.parent.name, "T0001")]


@pytest.mark.parametrize("error", [ValueError("parse"), OSError("partial write"), KeyboardInterrupt()])
def test_body_failure_is_never_replayed(scenario, monkeypatch, error):
    task, calls, digest = scenario

    def body(*args):
        calls.append(args)
        (task / "partial").write_text("retained")
        raise error

    monkeypatch.setattr(sync, "_sync_progress", body)
    with pytest.raises(type(error)):
        sync.sync_progress(task.parent.name, "T0001", handoff_digest=digest)
    assert len(calls) == 1
    assert (task / "partial").read_text() == "retained"


@pytest.mark.parametrize("mutation", ["lock", "creating", "terminal", "metadata", "replacement"])
def test_handoff_target_is_reverified_before_writes(scenario, mutation):
    task, calls, digest = scenario
    if mutation == "lock":
        (task / ".lock").touch()
    elif mutation == "metadata":
        (task / "kanban.json").write_text("broken")
    elif mutation == "replacement":
        task.rename(task.with_name("old"))
        task.mkdir()
        (task / "checklist.md").write_text("## Status: 🟡 Not started\n")
    else:
        (task / "checklist.md").write_text("**Task creation state:** creating\n" if mutation == "creating" else "## Status: ✅ Done\n")
    with pytest.raises(ValueError):
        sync.sync_progress(task.parent.name, "T0001", handoff_digest=digest)
    assert calls == []
