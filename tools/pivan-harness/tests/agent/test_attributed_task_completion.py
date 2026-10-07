"""S1 acceptance regressions, pinned before the paired runtime/guidance change.

These deliberately test the approved replacement contract, not today's evidence
certificate. Public CLI fixtures are disposable; no installed runtime or live
task is mutated. Existing ownership/refusal tests remain in their original suites.
"""
from copy import deepcopy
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


def test_failed_tail_reports_persisted_completion_not_failed_lifecycle(completion_task):
    workspace, task = completion_task
    (task.parent / "INDEX.md").write_text("# Broken index\n")
    result = public_finalize(workspace, task, "--close-authorized")
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / ".lock").exists()  # Independent incomplete tail remains visible.
    assert "RESULT: failed" not in result.stdout
    assert "partial" in result.stdout.lower() or "persisted" in result.stdout.lower()
