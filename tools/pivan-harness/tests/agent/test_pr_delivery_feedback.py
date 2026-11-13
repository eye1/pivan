"""PR feedback is descriptive; the disposition writer preserves independent facts."""
from copy import deepcopy
import fcntl
import json
import os
import sys
import shutil
import subprocess

import pytest
from test_attributed_task_completion import completion_task, snapshot
from test_kanban_v1_extensions import fixture
from test_rh_kanban_json_validate import mod as validator
from test_rh_task_finalize import HARNESS_ROOT
import kanban_transition as transition
import pr_delivery_feedback as feedback
import kanban_pr_disposition as writer


def repository(name="pivan", state="open", disposition=None):
    return {"name": name, "baseBranch": "main", "featureBranch": "feature", "deployTarget": None,
            "pullRequests": [{"number": 42, "url": "https://github.com/eye1/pivan/pull/42",
                              "state": state, "ci": "failed", "taskLink": None,
                              **({"deliveryDisposition": disposition} if disposition is not None else {})}]}


@pytest.mark.parametrize("status,lane,state,accepted,count", [
    ("✅ Done", "QA", "OPEN", False, 2), ("✅ Done", "Done", "open", True, 0),
    ("🟡 In progress", "QA", "open", True, 2), ("🟡 In progress", "Review/PR", "open", False, 0),
    ("❌ Cancelled", "QA", "open", False, 0),
    *[("✅ Done", "QA", state, False, 0) for state in (None, "unknown", "draft", "merged", "closed")],
])
def test_rule_matrix_is_read_only_and_repeats(status, lane, state, accepted, count):
    value = fixture()
    value["currentLane"] = lane
    value["repositories"] = [repository(state=state, disposition=(
        {"kind": "accepted-unmerged", "reason": "Review separately"} if accepted else None))]
    before = deepcopy(value)
    messages = feedback.advisories(status, value)
    assert len(messages) == count
    assert feedback.advisories(status, value) == messages
    assert value == before
    if count:
        assert "recorded open" in messages[0]
        assert ("completion does not imply merge" if status == "✅ Done" else "lane remains QA") in messages[0]
        if status == "✅ Done":
            # The advisory names the exact command that records an intentional disposition.
            assert "pivan-harness kanban-pr-disposition <task> --repo " in messages[0]
            assert "--pr-number 42 --reason" in messages[0]
        assert "Reconcile checklist work and lifecycle; keep operational lane and next action in Kanban" in messages[-1]


def test_deduplicates_per_repository_not_per_number_and_orders():
    value = fixture()
    one = repository("z")
    value["repositories"] = [one, repository("a"), deepcopy(one)]
    messages = feedback.advisories("✅ Done", value)
    assert len(messages) == 3
    assert "a/#42" in messages[0] and "z/#42" in messages[1]


@pytest.mark.parametrize("bad", [{}, [], "accepted-unmerged", {"kind": "other", "reason": "why"},
                                {"kind": "accepted-unmerged", "reason": "  "},
                                {"kind": "accepted-unmerged", "reason": 4}])
def test_known_disposition_is_validated_not_opaque(bad):
    value = fixture()
    value["repositories"] = [repository(disposition=bad)]
    with pytest.raises(validator.ValidationError, match="deliveryDisposition"):
        validator.validate(value)


def test_same_identity_refresh_preserves_disposition_only_on_selected_pr():
    repo = repository(disposition={"kind": "accepted-unmerged", "reason": "Review separately"})
    original = deepcopy(repo)
    incoming = repository(state="merged")["pullRequests"][0]
    transition.upsert_pull_request(repo, incoming)
    assert repo["pullRequests"][0]["deliveryDisposition"] == original["pullRequests"][0]["deliveryDisposition"]
    incoming = {**incoming, "number": 43, "url": "https://github.com/eye1/pivan/pull/43"}
    transition.upsert_pull_request(repo, incoming)
    assert "deliveryDisposition" not in repo["pullRequests"][1]


def invoke(monkeypatch, workspace, task, *args):
    monkeypatch.setattr(sys, "argv", ["kanban-pr-disposition", str(task), "--repo", "pivan", "--pr-number", "42", *args])
    return writer.main(str(workspace))


def seed(task, done=False):
    value = fixture()
    value["repositories"] = [repository(), repository("other")]
    if done:
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
        value.update(currentLane="Done", substate="Complete")
        (task / ".lock").unlink(missing_ok=True)
    (task / "kanban.json").write_text(json.dumps(value))
    return value


@pytest.mark.parametrize("done", [False, True])
def test_record_clear_changes_only_selected_pr_and_no_execution_lock(completion_task, monkeypatch, done):
    workspace, task = completion_task
    value = seed(task, done)
    before = snapshot(task)
    assert invoke(monkeypatch, workspace, task, "--reason", "Intentionally retain for review") == 0
    after = json.loads((task / "kanban.json").read_text())
    expected = deepcopy(value)
    expected["repositories"][0]["pullRequests"][0]["deliveryDisposition"] = {
        "kind": "accepted-unmerged", "reason": "Intentionally retain for review"}
    assert after == expected
    assert snapshot(task)["checklist.md"] == before["checklist.md"]
    assert snapshot(task).get(".lock") == before.get(".lock")
    assert invoke(monkeypatch, workspace, task, "--clear") == 0
    assert json.loads((task / "kanban.json").read_text()) == value


@pytest.mark.parametrize("failure", ["missing", "ambiguous", "foreign", "busy", "malformed", "empty-reason"])
def test_refusal_preserves_bytes(completion_task, monkeypatch, failure):
    workspace, task = completion_task
    value = seed(task)
    if failure == "missing":
        value["repositories"][0]["pullRequests"] = []
    if failure == "ambiguous":
        value["repositories"][0]["pullRequests"] *= 2
    if failure == "malformed":
        value["repositories"][0]["pullRequests"][0]["deliveryDisposition"] = {"kind": "wrong"}
    (task / "kanban.json").write_text(json.dumps(value))
    before = snapshot(task)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        if failure == "busy":
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        with pytest.raises(SystemExit):
            invoke(monkeypatch, workspace / "foreign" if failure == "foreign" else workspace, task,
                   "--reason", " " if failure == "empty-reason" else "Keep open")
    finally:
        os.close(fd)
    assert snapshot(task) == before


@pytest.mark.parametrize("copied", [False, True])
def test_public_package_writer_and_successful_sync_advisory(completion_task, copied, tmp_path):
    workspace, task = completion_task
    seed(task, done=True)
    package = HARNESS_ROOT
    if copied:
        package = tmp_path / "copied package"
        shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_TASK_")}
    def command(*args):
        return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(workspace), *args],
                              env=env, capture_output=True, text=True, timeout=30)
    for _ in range(2):
        result = command("sync-progress", task.parent.name, task.name[:5])
        assert result.returncode == 0, result.stdout + result.stderr
        assert result.stdout.count("WARN: PR pivan/#42") == 1
        assert result.stdout.index("epic.md ✅") < result.stdout.index("WARN: PR")
        assert result.stdout.count("REMINDER:") == 1
    before = snapshot(task)
    result = command("kanban-pr-disposition", str(task), "--repo", "pivan", "--pr-number", "42", "--reason", "Separate review")
    assert result.returncode == 0, result.stdout + result.stderr
    assert snapshot(task)["checklist.md"] == before["checklist.md"]
    # Other repo remains unresolved; no blanket suppression.
    result = command("sync-progress", task.parent.name, task.name[:5])
    assert result.returncode == 0
    assert "WARN: PR pivan/#42" not in result.stdout and "WARN: PR other/#42" in result.stdout
    path = task / "kanban.json"
    path.write_text("{broken")
    result = command("sync-progress", task.parent.name, task.name[:5])
    assert result.returncode == 0 and "feedback unavailable" in result.stderr
    assert "WARN: PR" not in result.stdout
    result = command("sync-progress", "E0000-missing", task.name[:5])
    assert result.returncode != 0 and "WARN: PR" not in result.stdout


@pytest.mark.parametrize("redirect", ["kanban.json", "checklist.md", "task"])
def test_redirected_targets_refuse(completion_task, monkeypatch, redirect):
    workspace, task = completion_task
    seed(task, done=True)
    original = task if redirect == "task" else task / redirect
    moved = workspace / ("original-task" if redirect == "task" else "original-" + redirect)
    original.rename(moved)
    original.symlink_to(moved, target_is_directory=redirect == "task")
    protected = moved if redirect == "task" else task
    before = snapshot(protected)
    with pytest.raises(SystemExit):
        invoke(monkeypatch, workspace, task, "--reason", "Keep open")
    assert snapshot(protected) == before


@pytest.mark.parametrize("change", ["kanban.json", "checklist.md", ".lock"])
def test_stale_snapshot_does_not_overwrite(completion_task, monkeypatch, change):
    workspace, task = completion_task
    seed(task, done=True)
    read = transition.read_metadata
    concurrent = None
    def race(path, **kwargs):
        nonlocal concurrent
        value = read(path, **kwargs)
        (task / change).write_text("Concurrent owner bytes")
        concurrent = snapshot(task)
        return value
    monkeypatch.setattr(transition, "read_metadata", race)
    with pytest.raises(SystemExit):
        invoke(monkeypatch, workspace, task, "--reason", "Keep open")
    assert snapshot(task) == concurrent
