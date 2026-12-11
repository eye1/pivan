import json
from pathlib import Path
import subprocess

from remote_ci_receipt_compat import build_request

HARNESS_ROOT = Path(__file__).resolve().parents[2]
SCRIPT = HARNESS_ROOT / "runtime/agent/rh-kanban-remote-ci.py"


def canonical():
    return {
        "schemaVersion": 1, "classification": {"workType": "test", "area": "kanban"}, "modeType": "Dispatcher-managed", "autonomyLevel": "A3", "ownerSession": None,
        "lastUpdated": "2026-07-10T09:00:00Z", "allowedActions": [], "forbiddenActions": [], "timeBudget": None,
        "stopConditions": [], "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Coding", "substate": "Running", "returnCount": 0, "targetReturnLane": None,
        "repositories": [], "guardrails": [], "handoffNextAction": "continue", "handoffResumePrompt": None,
        "handoffEvidence": "baseline", "transitions": [], "pushback": None, "scheduler": None,
        "warnings": [], "historicalExecutionEvidence": [],
    }


def make_task(root: Path, *, hosted_gate=False) -> Path:
    root.mkdir(parents=True, exist_ok=True)
    subprocess.run(["git", "init", "-q", str(root)], check=True)
    task = root / "epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
    metadata = canonical()
    if hosted_gate:
        metadata["stopConditions"] = ["hosted-ci"]
    (task / "kanban.json").write_text(json.dumps(metadata, indent=2) + "\n")
    return task


def register_args(task: Path):
    return ["register", "--task", str(task), "--kind", "feature", "--repo-label", "repohub-gui",
            "--repository", "example-org/repohub-gui", "--workflow-name", "CI",
            "--workflow-path", ".github/workflows/ci.yaml", "--required-check", "Lint / Format / TS Build",
            "--target-branch", "feature", "--target-ref", "refs/heads/feature", "--required-sha", "abc123",
            "--pr-number", "42", "--pr-url", "https://github.com/example-org/repohub-gui/pull/42",
            "--registered-at", "2026-07-22T11:00:00Z"]


def make_base_request(task: Path, *, state="failed", required_checks=None, required_sha="abc123"):
    return build_request(kanban_path=task / "kanban.json", owner="example-org", name="repohub-gui",
        repo_label="repohub-gui", kind="base", workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
        required_checks=required_checks if required_checks is not None else
            ["Classify changed paths", "Lint / Format / TS Build", "Rust Build", "Rust Clippy"],
        target_branch="main", target_ref="refs/heads/main", required_sha=required_sha,
        pull_request={"number": 739, "url": "https://github.com/example-org/repohub-gui/pull/739"},
        registered_at="2026-07-22T11:00:00Z", state=state)


def replacement_runs(branch, head="def456", status="queued"):
    return [
        {"databaseId": 100, "url": "https://github.com/example-org/repohub-gui/actions/runs/100",
         "headSha": "abc123", "headBranch": branch, "status": "completed", "conclusion": "cancelled",
         "workflowName": "CI", "createdAt": "2026-07-22T12:00:00Z", "updatedAt": "2026-07-22T12:20:00Z"},
        {"databaseId": 101, "url": "https://github.com/example-org/repohub-gui/actions/runs/101",
         "headSha": head, "headBranch": branch, "status": status, "conclusion": None,
         "workflowName": "CI", "createdAt": "2026-07-22T12:05:00Z"},
    ]
