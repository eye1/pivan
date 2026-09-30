import importlib.util
import json
import subprocess
import sys
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
AGENT = ROOT / "tools" / "pivan-harness" / "runtime" / "agent"

spec = importlib.util.spec_from_file_location("task_delivered_recover", AGENT / "rh-task-delivered-recover.py")
recover = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = recover
spec.loader.exec_module(recover)

terminal_spec = importlib.util.spec_from_file_location("terminal", AGENT / "rh-kanban-terminal-state.py")
terminal = importlib.util.module_from_spec(terminal_spec)
sys.modules[terminal_spec.name] = terminal
terminal_spec.loader.exec_module(terminal)


def git(repo: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(repo), *args], text=True, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr or result.stdout
    return result.stdout.strip()


def make_repo(root: Path) -> Path:
    repo = root / "source"
    repo.mkdir()
    git(repo, "init", "-q")
    git(repo, "config", "user.name", "Fixture")
    git(repo, "config", "user.email", "fixture@example.invalid")
    (repo / "file.txt").write_text("delivered\n")
    git(repo, "add", ".")
    git(repo, "commit", "-qm", "delivered")
    origin = root / "origin.git"
    subprocess.run(["git", "init", "--bare", "-q", str(origin)], check=True)
    git(repo, "remote", "add", "origin", str(origin))
    git(repo, "push", "-q", "origin", "HEAD:main")
    git(repo, "fetch", "-q", "origin", "main")
    return repo


def make_task(root: Path) -> Path:
    task = root / "epics" / "E9999-fixture" / "T0999-fixture"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text(
        "# Task T0999 — Fixture\n"
        "## Status: 🟡 In progress\n"
        "**Epic:** E9999-fixture\n\n"
        "## 👉 What's left\n"
        "- [ ] Record PR/check/merge facts and close.\n\n"
        "## Goal\nRecover stale delivery gate.\n"
    )
    (task / "kanban.json").write_text(json.dumps({
        "schemaVersion": 1,
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "lastUpdated": "2026-09-30T10:00:00Z",
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Review/PR",
        "substate": "CI failed",
        "repositories": [{
            "name": "pivan",
            "baseBranch": "main",
            "featureBranch": "t0999-fixture",
            "deployTarget": None,
            "pullRequests": [{
                "number": 44,
                "url": "https://github.com/example/pivan/pull/44",
                "state": "MERGED",
                "ci": "failed",
                "taskLink": "T0999 PR body backlink present",
            }],
        }],
        "remoteCi": {"activeRequests": [{"state": "failed", "requestId": "old"}], "runHistory": []},
        "guardrails": [],
        "handoffNextAction": "stuck",
        "handoffEvidence": "Failed CI remains after merge",
        "handoffResumePrompt": None,
        "transitions": [],
        "pushback": None,
        "warnings": [],
        "historicalExecutionEvidence": [],
        "scheduler": {
            "runState": "failed",
            "runId": "run-1",
            "piSession": "rpc-1 cockpit:1",
            "piSessionPath": str(root / "session.jsonl"),
            "pauseRequested": None,
            "stopRequested": None,
            "stopReason": "CI failed",
            "lastOutcome": "Failed CI remains; continuation cannot waive it",
        },
    }, indent=2) + "\n")
    return task


def write_pr_json(root: Path, *, state="MERGED", conclusion="SUCCESS", check_status="COMPLETED") -> Path:
    path = root / "pr.json"
    path.write_text(json.dumps({
        "number": 44,
        "state": state,
        "url": "https://github.com/example/pivan/pull/44",
        "headRefName": "t0999-fixture",
        "headRefOid": "a" * 40,
        "mergedAt": "2026-09-30T10:00:00Z" if state == "MERGED" else None,
        "mergeCommit": {"oid": "b" * 40} if state == "MERGED" else None,
        "isDraft": False,
        "statusCheckRollup": [{"name": "CI", "status": check_status, "conclusion": conclusion}],
    }))
    return path


def apply_args(task: Path, repo: Path, pr_json: Path):
    return type("Args", (), {
        "repo": "pivan",
        "source_worktree": repo,
        "pr_json": pr_json,
        "pr_number": "44",
        "validation_evidence": "final local validation npm run ci:local-full passed on delivered source",
        "smoke_evidence": "final nonvisual smoke passed: terminal verifier fixture route exercised",
        "release_note_evidence": "Release notes: not required — stale-gate settlement test fixture",
        "next_action": "Run terminal verifier and finalizer.",
        "dry_run": False,
    })()


def test_delivered_source_recovery_archives_stale_failed_gate_and_becomes_close_eligible(tmp_path):
    repo = make_repo(tmp_path)
    task = make_task(tmp_path)
    pr_json = write_pr_json(tmp_path)

    result = recover.apply(task, apply_args(task, repo, pr_json))
    assert result["status"] == "applied"

    updated = json.loads((task / "kanban.json").read_text())
    assert updated["scheduler"]["runState"] == "succeeded"
    assert updated["substate"] == "Done evidence pending"
    assert updated["remoteCi"]["activeRequests"] == []
    fields = [item["field"] for item in updated["historicalExecutionEvidence"]]
    assert "deliveredSourceRecovery" in fields
    assert "remoteCi" in fields
    assert "repositories" in fields
    assert updated["repositories"][0]["pullRequests"][0]["ci"].startswith("passed — delivered-source recovery")

    outcome = terminal.verify(task / "kanban.json", task / "checklist.md", terminal.load_pr_metadata(pr_json))
    assert outcome.outcome == "close-eligible"
    assert any("delivered-source recovery" in finding.message for finding in outcome.findings)


def test_delivered_source_recovery_allows_merged_pr_with_async_pending_checks(tmp_path):
    repo = make_repo(tmp_path)
    task = make_task(tmp_path)
    pr_json = write_pr_json(tmp_path, conclusion="", check_status="IN_PROGRESS")

    result = recover.apply(task, apply_args(task, repo, pr_json))
    assert result["status"] == "applied"
    updated = json.loads((task / "kanban.json").read_text())
    record = next(item["value"] for item in updated["historicalExecutionEvidence"] if item["field"] == "deliveredSourceRecovery")
    assert record["pr"]["checks"] == "registered async hygiene"
    assert "registered async hygiene" in record["remainingGates"]["ci"]


def test_delivered_source_recovery_refuses_open_pr_without_mutation(tmp_path):
    repo = make_repo(tmp_path)
    task = make_task(tmp_path)
    pr_json = write_pr_json(tmp_path, state="OPEN")
    before = (task / "kanban.json").read_bytes()

    try:
        recover.apply(task, apply_args(task, repo, pr_json))
    except ValueError as error:
        assert "open/unmerged" in str(error)
    else:
        raise AssertionError("open PR was accepted")
    assert (task / "kanban.json").read_bytes() == before


def test_delivered_source_recovery_refuses_current_failed_pr_checks_without_mutation(tmp_path):
    repo = make_repo(tmp_path)
    task = make_task(tmp_path)
    pr_json = write_pr_json(tmp_path, conclusion="FAILURE")
    before = (task / "kanban.json").read_bytes()

    try:
        recover.apply(task, apply_args(task, repo, pr_json))
    except ValueError as error:
        assert "current PR checks are failed" in str(error)
    else:
        raise AssertionError("failed current PR checks were accepted")
    assert (task / "kanban.json").read_bytes() == before
