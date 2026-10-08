"""S1 acceptance regressions, pinned before the paired runtime/guidance change.

These deliberately test the approved replacement contract, not today's evidence
certificate. Public CLI fixtures are disposable; no installed runtime or live
task is mutated. Existing ownership/refusal tests remain in their original suites.
"""
from copy import deepcopy
import shutil
import json
import os
import subprocess
import sys

import pytest

from test_rh_task_finalize import HARNESS_ROOT, make_workspace, mod


@pytest.fixture
def completion_task(tmp_path):
    task = make_workspace(tmp_path)
    (tmp_path / ".agents" / "skills").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "config", "user.name", "tester"], check=True)
    return tmp_path, task


def public_finalize(workspace, task, *arguments):
    # The source command must never inherit a live completion/start capability.
    env = {key: value for key, value in os.environ.items()
           if key not in {"PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL",
                          "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_PATH"}}
    return subprocess.run(
        [sys.executable, str(HARNESS_ROOT / "cli.py"), "--workspace", str(workspace),
         "task-finalize", str(task), *arguments],
        cwd=workspace, env=env, capture_output=True, text=True, timeout=30,
    )


def snapshot(task):
    return {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}


@pytest.mark.parametrize("observation", [
    "absent-report", "malformed-report", "malformed-selector",
    "unchecked-work", "failed-test", "open-pr", "pending-human-review",
])
def test_explicit_completion_preserves_accepted_observations(completion_task, observation):
    workspace, task = completion_task
    metadata = json.loads((task / "kanban.json").read_text())
    arguments = ["--close-authorized"]
    if observation == "malformed-report":
        (task / "terminal-evidence.json").write_bytes(b'{"original": broken report\n')
    elif observation == "malformed-selector":
        (task / "terminal-readiness.json").write_bytes(b'{"original": unsupported selector\n')
    elif observation == "unchecked-work":
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("[x] Fixture", "[ ] Fixture"))
    elif observation == "failed-test":
        metadata["handoffEvidence"] = "Local validation failed; operator accepts lifecycle completion with repair still outstanding."
    elif observation == "pending-human-review":
        metadata["hitlGates"]["reviewPr"] = True
        metadata["handoffEvidence"] = "Human review remains pending, not a validation failure; explicit lifecycle disposition only."
    elif observation == "open-pr":
        saved = {"number": 12, "url": "https://github.com/fixture/repo/pull/12",
                 "state": "open", "ci": "unknown", "taskLink": str(task)}
        metadata["repositories"] = [{"name": "repo", "baseBranch": "main",
                                     "featureBranch": "feature", "deployTarget": None,
                                     "pullRequests": [saved]}]
        metadata["handoffNextAction"] = "PR remains open; separately authorized delivery is still outstanding."
        pr = workspace / "pr.json"
        pr.write_text(json.dumps({"number": 12, "url": saved["url"], "state": "OPEN",
                                 "headRefName": "feature", "headRefOid": "a" * 40,
                                 "baseRefName": "main", "statusCheckRollup": []}))
        arguments.extend(["--pr-json", str(pr)])
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = snapshot(task)
    result = public_finalize(workspace, task, *arguments)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    after = json.loads((task / "kanban.json").read_text())
    assert after["currentLane"] == "Done"
    assert after["substate"] == "Complete"
    assert after["scheduler"] == metadata["scheduler"]
    for key in ("repositories", "hitlGates", "guardrails", "historicalExecutionEvidence"):
        assert after[key] == metadata[key]
    for name in ("terminal-evidence.json", "terminal-readiness.json"):
        if name in before:
            assert (task / name).read_bytes() == before[name]
        else:
            assert not (task / name).exists()
    if observation == "unchecked-work":
        assert "[ ] Fixture work complete." in (task / "checklist.md").read_text()
    if observation == "open-pr":
        assert after["handoffNextAction"] == metadata["handoffNextAction"]
    # Attribution is ordinary lifecycle reporting, not a required rationale schema.
    assert "tester" in json.dumps(after["transitions"]) + result.stdout


@pytest.mark.parametrize("worker", ["running", "failed", "timeout", "cancelled"])
def test_lifecycle_writer_does_not_synthesize_worker_success(completion_task, worker):
    _, task = completion_task
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["scheduler"].update(runState=worker, lastOutcome="Original worker observation")
    original = deepcopy(metadata["scheduler"])
    path.write_text(json.dumps(metadata))
    mod.set_kanban_done(path)
    assert json.loads(path.read_text())["scheduler"] == original


def test_refused_close_without_attribution_authority_is_byte_exact(completion_task):
    workspace, task = completion_task
    before = snapshot(task)
    result = public_finalize(workspace, task)
    assert result.returncode != 0
    assert snapshot(task) == before


def test_foreign_owner_cannot_mutate_completion(completion_task):
    workspace, task = completion_task
    lock = task / ".lock"
    lock.write_text(json.dumps({"owner": "another-worker", "started": "2026-10-07T08:00:00Z"}))
    before = snapshot(task)
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode != 0
    assert "owned by another-worker" in result.stdout + result.stderr
    assert snapshot(task) == before


def test_repeated_completion_does_not_duplicate_lifecycle_effects(completion_task):
    workspace, task = completion_task
    first = public_finalize(workspace, task, "--close-authorized")
    assert first.returncode == 0, first.stdout + first.stderr
    before = snapshot(task)
    second = public_finalize(workspace, task, "--close-authorized")
    assert second.returncode == 0, second.stdout + second.stderr
    assert snapshot(task) == before


@pytest.mark.parametrize("copied_package", [False, True])
@pytest.mark.parametrize("worker", [None, "running", "failed"])
def test_close_then_descriptive_bookkeeping_public_cli(completion_task, tmp_path, copied_package, worker):
    workspace, task = completion_task
    package = HARNESS_ROOT
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    if worker is None:
        metadata["scheduler"] = None
    else:
        metadata["scheduler"].update(runState=worker, pauseRequested=True, stopRequested=True,
                                     sessionCostUsd=0.4, lastOutcome="Original worker result")
    metadata["handoffNextAction"] = "Run the finalizer."
    metadata["ownerSession"] = "original-owner"
    metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature",
        "deployTarget": None, "pullRequests": [{"number": 12, "url": "https://github.com/fixture/repo/pull/12",
            "state": "open", "ci": "failure", "taskLink": str(task)}]}]
    metadata["successor"] = "epics/E9999-fixture/T0998-successor"
    path.write_text(json.dumps(metadata))
    env = {k: v for k, v in os.environ.items() if k not in {
        "PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL", "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_PATH"}}
    def invoke(command, *args):
        return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(workspace),
                               command, str(task), *args], cwd=workspace, env=env,
                              capture_output=True, text=True, timeout=30)
    closed = invoke("task-finalize", "--close-authorized", "--judgment", "Fixture lifecycle accepted.")
    assert closed.returncode == 0, closed.stdout + closed.stderr
    assert not (task / ".lock").exists()
    before = json.loads(path.read_text())
    assert "Task completion accepted by tester" in before["handoffEvidence"]
    assert before["handoffNextAction"] == "Run the finalizer."
    def protected_snapshot():
        return {str(p.relative_to(workspace)): (p.read_bytes(), p.stat().st_ino, p.stat().st_mtime_ns)
                for p in workspace.rglob("*") if p.is_file() and
                (p.parent == task or p.name in {"INDEX.md", "README.md", "epic.md"}) and p != path}
    protected = protected_snapshot()
    for flags in ([], ["--lane", "Done", "--substate", "Complete"]):
        result = invoke("kanban-transition", "--bookkeeping", "--next-action", "Native settlement only.",
                        "--evidence", "Descriptive update; original failures and open PR retained.", *flags)
        assert result.returncode == 0, result.stdout + result.stderr
        saved = json.loads(path.read_text())
        allowed = {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
        assert {k: v for k, v in saved.items() if k not in allowed} == {k: v for k, v in before.items() if k not in allowed}
        assert saved["transitions"][:-1] == before["transitions"]
        assert saved["handoffEvidence"].startswith(before["handoffEvidence"])
        assert saved["transitions"][-1]["reason"].startswith("bookkeeping — ")
        assert saved["transitions"][-1]["fromLane"] == saved["transitions"][-1]["toLane"] == "Done"
        assert protected_snapshot() == protected
        assert not (task / ".lock").exists()
        before = saved
    for flags in (["--lane", "Coding"], ["--substate", "Done evidence pending"], ["--phase", "done"],
                  ["--run-state", "succeeded"], ["--last-outcome", "success"], ["--repo", "fixture"]):
        original = (path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns)
        refused = invoke("kanban-transition", "--bookkeeping", "--next-action", "No movement.", "--evidence", "Refuse.", *flags)
        assert refused.returncode != 0
        assert (path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns) == original
        assert protected_snapshot() == protected


def test_failed_tail_reports_persisted_completion_not_failed_lifecycle(completion_task):
    workspace, task = completion_task
    (task.parent / "INDEX.md").write_text("# Broken index\n")
    result = public_finalize(workspace, task, "--close-authorized")
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / ".lock").exists()  # Independent incomplete tail remains visible.
    assert "RESULT: failed" not in result.stdout
    assert "partial" in result.stdout.lower() or "persisted" in result.stdout.lower()
