import pytest
import task_index_sync as sync
from task_ready import verify


def report(*_):
    pass


@pytest.fixture
def scenario(tmp_path, monkeypatch):
    task = tmp_path / "epics/E9999-test/T0001-test"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 Not started\n")
    calls = []
    monkeypatch.setattr(sync, "_sync_progress", lambda *args: calls.append(args))
    return task, calls, verify(task, tmp_path)


def test_single_body_entry_without_overlap_admission(scenario):
    task, calls, digest = scenario
    root = task.parents[2]
    sync.sync_progress(root, task.parent.name, "T0001", report, handoff_digest=digest)
    assert calls == [(root, task.parent.name, "T0001", report)]


@pytest.mark.parametrize("error", [ValueError("parse"), OSError("partial write"), KeyboardInterrupt()])
def test_body_failure_is_never_replayed(scenario, monkeypatch, error):
    task, calls, digest = scenario

    def body(*args):
        calls.append(args)
        (task / "partial").write_text("retained")
        raise error

    monkeypatch.setattr(sync, "_sync_progress", body)
    with pytest.raises(type(error)):
        sync.sync_progress(task.parents[2], task.parent.name, "T0001", report, handoff_digest=digest)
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
        sync.sync_progress(task.parents[2], task.parent.name, "T0001", report, handoff_digest=digest)
    assert calls == []
