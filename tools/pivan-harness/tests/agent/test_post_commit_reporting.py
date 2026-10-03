"""T1113: real main-entry closure/cleanup reporting, using disposable tasks."""
import json

import pytest

import task_close
import task_completion
from test_task_close import close_task
from test_rh_task_finalize import mod as finalizer


@pytest.fixture(autouse=True)
def fixture_owner(monkeypatch):
    monkeypatch.setattr(finalizer, "resolve_current_owner", lambda *a: "tester")


def invoke(task, capsys, *args):
    code = finalizer.main([str(task), "--close-authorized", *args])
    return code, capsys.readouterr().out


def snapshot(task):
    return {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}


def fail_unlink(path, *args, **kwargs):
    raise OSError("injected owned lock unlink failure")


def test_public_unlink_failure_and_exact_owner_retry(close_task, monkeypatch, capsys):
    task = close_task
    original = type(task).unlink
    def unlink(path, *args, **kwargs):
        if path == task / ".lock":
            fail_unlink(path)
        return original(path, *args, **kwargs)
    with monkeypatch.context() as injection:
        injection.setattr(type(task), "unlink", unlink)
        code, output = invoke(task, capsys)
    assert code == 5 and "RESULT: closed-cleanup-pending" in output, output
    assert "Closure: closed" in output and "Cleanup: pending" in output
    assert "Acknowledgment: not-applicable" in output
    assert "injected owned lock unlink failure" in output
    assert task_close.completed(task) and (task / ".lock").exists()
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    before = snapshot(task)
    def forbidden(*args, **kwargs):
        pytest.fail("Committed retry must not reassess, sync, notify or launch")
    for module, name in ((task_close, "assess"), (task_completion, "capture"),
                         (task_completion, "record_tail"), (task_completion, "acknowledge"),
                         (finalizer, "run_index_row_sync")):
        monkeypatch.setattr(module, name, forbidden)
    code, output = invoke(task, capsys, "--dry-run")
    assert code == 0 and "Closure: dry-run" in output
    assert snapshot(task) == before
    code, output = invoke(task, capsys)
    assert code == 0 and "Closure: closed" in output and "Cleanup: complete" in output
    assert snapshot(task) == {k: v for k, v in before.items() if k != ".lock"}
    assert sum(t["toLane"] == "Done" for t in json.loads((task / "kanban.json").read_text())["transitions"]) == 1
    assert invoke(task, capsys)[0] == 0


@pytest.mark.parametrize("change", ["foreign-lock", "newer-lock", "metadata"])
def test_public_verified_close_refuses_changed_cleanup(close_task, monkeypatch, capsys, change):
    with monkeypatch.context() as injection:
        injection.setattr(finalizer, "remove_lock", fail_unlink)
        invoke(close_task, capsys)
    if change.endswith("lock"):
        (close_task / ".lock").write_text(json.dumps({"owner": "foreign" if change == "foreign-lock" else "tester", "started": "newer"}))
    else:
        path = close_task / "kanban.json"
        value = json.loads(path.read_text())
        value["handoffEvidence"] = "newer decision"
        path.write_text(json.dumps(value))
    before = snapshot(close_task)
    code, output = invoke(close_task, capsys)
    assert code == 5 and "Closure: closed" in output and "Cleanup: refused" in output, output
    assert "Acknowledgment: not-applicable" in output
    assert snapshot(close_task) == before


@pytest.mark.parametrize("change", ["pre-commit", "invalid-receipt", "identity", "checklist", "lifecycle", "operation"])
def test_public_unverified_or_precommit_error_never_claims_closed(close_task, monkeypatch, capsys, change):
    if change == "pre-commit":
        original = task_close.atomic_text
        def write(path, content):
            if path.name == task_close.RECEIPT and json.loads(content)["closure"] == "closed":
                raise OSError("injected pre-commit receipt failure")
            original(path, content)
        monkeypatch.setattr(task_close, "atomic_text", write)
    else:
        with monkeypatch.context() as injection:
            injection.setattr(finalizer, "remove_lock", fail_unlink)
            invoke(close_task, capsys)
        path = close_task / "state" / task_close.RECEIPT
        if change == "invalid-receipt":
            path.write_text("not JSON")
        elif change == "identity":
            value = json.loads(path.read_text())
            value["taskIdentity"] = "foreign"
            path.write_text(json.dumps(value))
        elif change == "checklist":
            path = close_task / "checklist.md"
            path.write_text(path.read_text() + "\nNewer decision\n")
        elif change == "lifecycle":
            path = close_task / "kanban.json"
            value = json.loads(path.read_text())
            value["currentLane"] = "QA"
            path.write_text(json.dumps(value))
        else:
            path = close_task / "state" / task_close.OPERATION
            value = json.loads(path.read_text())
            value["id"] = "mismatch"
            path.write_text(json.dumps(value))
    code, output = invoke(close_task, capsys)
    assert code != 0 and "Closure: closed\n" not in output, output
    assert (close_task / ".lock").exists()


def test_public_cleanup_failure_does_not_claim_notification(close_task, monkeypatch, capsys):
    monkeypatch.setattr(task_completion, "capture", lambda *a: [object()])
    monkeypatch.setattr(finalizer, "remove_lock", fail_unlink)
    def forbidden(*args):
        pytest.fail("Cleanup failure must not publish notification")
    monkeypatch.setattr(task_completion, "record_tail", forbidden)
    monkeypatch.setattr(task_completion, "acknowledge", forbidden)
    code, output = invoke(close_task, capsys)
    assert code == 5 and "Closure: closed" in output
    assert "Acknowledgment: pending" in output
