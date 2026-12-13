from pathlib import Path

from harness_kit import HARNESS_ROOT, build_task, build_workspace, init_repository, task_metadata
from remote_ci_receipt_compat import build_request
SCRIPT = HARNESS_ROOT / "runtime/agent/rh-kanban-remote-ci.py"


def canonical():
    return task_metadata(lastUpdated="2026-07-10T09:00:00Z", currentLane="Coding", substate="Running",
                         handoffNextAction="continue", handoffEvidence="baseline")


def make_task(root: Path, *, hosted_gate=False) -> Path:
    epic = build_workspace(root, "E0007-repohub-gui")
    init_repository(root)
    metadata = {**canonical(), "stopConditions": ["hosted-ci"] if hosted_gate else []}
    return build_task(epic / "T0679-async-task-linked-remote-ci-hygiene", status="🟡 In progress", metadata=metadata)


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
