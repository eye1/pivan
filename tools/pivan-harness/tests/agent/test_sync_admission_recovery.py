"""Admission-only recovery: exact timing, identity and no partial-body replay."""
from contextlib import contextmanager
import errno
import importlib.util
from pathlib import Path

import pytest
import workspace_effects

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("sync_admission", AGENT / "rh-sync-progress.py")
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


@pytest.fixture
def scenario(tmp_path, monkeypatch):
    task = tmp_path / "epics/E9999-test/T0001-test"
    task.mkdir(parents=True)
    monkeypatch.setattr(sync, "WORKSPACE", tmp_path)
    clock = {"now": 0.0, "delays": [], "entries": [], "body": []}
    monkeypatch.setattr(sync.time, "monotonic", lambda: clock["now"])

    def sleep(delay):
        clock["delays"].append(delay)
        clock["now"] += delay

    monkeypatch.setattr(sync.time, "sleep", sleep)
    monkeypatch.setattr(sync, "_sync_progress", lambda *args: clock["body"].append(args))
    return task, clock


def admission(monkeypatch, clock, failures, during=None):
    @contextmanager
    def enter(root, *, wait):
        clock["entries"].append(wait)
        if len(clock["entries"]) <= failures:
            clock["now"] += wait
            if during:
                during()
            raise workspace_effects.Contention("held")
        yield
    monkeypatch.setattr(sync.workspace_effects, "effect", enter)


@pytest.mark.parametrize("failures,delays", [(0, []), (1, [0.25]), (2, [0.25, 0.5])])
def test_exact_attempts_and_backoff(scenario, monkeypatch, failures, delays):
    task, clock = scenario
    admission(monkeypatch, clock, failures)
    sync.sync_progress(task.parent.name, "T0001")
    assert clock["entries"] == [3.0] * (failures + 1)
    assert clock["delays"] == delays
    assert len(clock["body"]) == 1
    assert clock["now"] <= 9.75


def test_exhaustion_never_enters_body(scenario, monkeypatch, capsys):
    task, clock = scenario
    admission(monkeypatch, clock, 3)
    with pytest.raises(workspace_effects.Contention):
        sync.sync_progress(task.parent.name, "T0001")
    assert clock["entries"] == [3.0, 3.0, 3.0]
    assert clock["delays"] == [0.25, 0.5]
    assert clock["now"] == 9.75
    assert clock["body"] == []
    assert "attempt 3/3" in capsys.readouterr().err


def test_invocation_budget_includes_waits(scenario, monkeypatch):
    task, clock = scenario
    admission(monkeypatch, clock, 3, during=lambda: clock.update(now=14.8))
    with pytest.raises(workspace_effects.Contention):
        sync.sync_progress(task.parent.name, "T0001")
    assert len(clock["entries"]) == 1
    assert clock["delays"] == []
    assert clock["body"] == []


def test_remaining_budget_caps_next_acquisition_wait(scenario, monkeypatch):
    task, clock = scenario
    admission(monkeypatch, clock, 1, during=lambda: clock.update(now=12.0))
    sync.sync_progress(task.parent.name, "T0001")
    assert clock["entries"] == [3.0, 2.75]
    assert clock["delays"] == [0.25]
    assert len(clock["body"]) == 1


def test_expired_admission_cannot_enter_body(scenario, monkeypatch):
    task, clock = scenario

    @contextmanager
    def late(*args, **kwargs):
        clock["now"] = 15.0
        yield

    monkeypatch.setattr(sync.workspace_effects, "effect", late)
    with pytest.raises(TimeoutError):
        sync.sync_progress(task.parent.name, "T0001")
    assert clock["body"] == []


@pytest.mark.parametrize("error", [workspace_effects.Busy("interrupted"), PermissionError("denied"),
                                    ValueError("unsafe identity"), KeyboardInterrupt()])
def test_noncontention_admission_never_retries(scenario, monkeypatch, error):
    task, clock = scenario

    @contextmanager
    def fail(*args, **kwargs):
        clock["entries"].append(1)
        raise error
        yield

    monkeypatch.setattr(sync.workspace_effects, "effect", fail)
    with pytest.raises(type(error)):
        sync.sync_progress(task.parent.name, "T0001")
    assert len(clock["entries"]) == 1
    assert clock["body"] == clock["delays"] == []


@pytest.mark.parametrize("error", [workspace_effects.Contention("late busy"), ValueError("parse"), OSError("partial write")])
def test_body_failure_is_never_replayed(scenario, monkeypatch, error):
    task, clock = scenario
    admission(monkeypatch, clock, 0)

    def body(*args):
        clock["body"].append(args)
        (task / "partial").write_text("retained")
        raise error

    monkeypatch.setattr(sync, "_sync_progress", body)
    with pytest.raises(type(error)):
        sync.sync_progress(task.parent.name, "T0001")
    assert len(clock["entries"]) == len(clock["body"]) == 1
    assert clock["delays"] == []
    assert (task / "partial").read_text() == "retained"


@pytest.mark.parametrize("replace", ["task", "root", "symlink"])
def test_identity_rechecked_after_contention(scenario, monkeypatch, replace):
    task, clock = scenario

    def change():
        if replace == "root":
            root = sync.WORKSPACE
            root.rename(root.with_name(root.name + "-old"))
            (root / task.relative_to(root)).mkdir(parents=True)
        else:
            old = task.with_name("old")
            task.rename(old)
            if replace == "symlink":
                task.symlink_to(old, target_is_directory=True)
            else:
                task.mkdir()

    admission(monkeypatch, clock, 1, during=change)
    with pytest.raises(ValueError, match="identity|canonical"):
        sync.sync_progress(task.parent.name, "T0001")
    assert len(clock["entries"]) == 1
    assert clock["body"] == []


@pytest.mark.parametrize("mutation", ["lock", "creating", "terminal", "metadata"])
def test_handoff_target_is_reverified_after_wait(scenario, monkeypatch, mutation):
    task, clock = scenario
    (task / "checklist.md").write_text("## Status: 🟡 Not started\n")
    ready_spec = importlib.util.spec_from_file_location("admission_ready", AGENT / "rh-task-ready.py")
    ready = importlib.util.module_from_spec(ready_spec)
    ready_spec.loader.exec_module(ready)
    digest = ready.verify(task, sync.WORKSPACE)

    def change():
        if mutation == "lock":
            (task / ".lock").touch()
        elif mutation == "metadata":
            (task / "kanban.json").write_text("broken")
        else:
            (task / "checklist.md").write_text("**Task creation state:** creating\n" if mutation == "creating" else "## Status: ✅ Done\n")

    admission(monkeypatch, clock, 1, during=change)
    with pytest.raises(ValueError):
        sync.sync_progress(task.parent.name, "T0001", handoff_digest=digest)
    assert len(clock["entries"]) == 1
    assert clock["body"] == []


def test_real_classifier_does_not_retry_interrupted_deadline(tmp_path, monkeypatch):
    def interrupt(*args):
        raise OSError(errno.EINTR, "interrupted")

    monkeypatch.setattr(workspace_effects.fcntl, "flock", interrupt)
    with pytest.raises(workspace_effects.Busy) as caught:
        with workspace_effects.effect(tmp_path, wait=0):
            pytest.fail("body must not enter")
    assert not isinstance(caught.value, workspace_effects.Contention)
