#!/usr/bin/env python3
"""Source-only disposable provider adapter; real app/helper/publication/Start owners.

No live GitHub reads, Pi provider calls, original lifecycle rewrite or disposal.
The disposable launcher admits only its exact marked fixture and fixed entrypoint.
"""
import json
import os
from pathlib import Path
import subprocess
import sys

REPO = Path(__file__).resolve().parents[4]
PACKAGE = REPO / "tools/pivan-harness"
sys.path.insert(0, str(PACKAGE))


def git(root, *args):
    return subprocess.run(["git", "-C", str(root), *args], check=True, capture_output=True, text=True).stdout.strip()


def environment(run, workspace):
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    source = run / "repositories/repair-fixture"
    source.mkdir()
    git(source, "init", "-b", "main")
    git(source, "config", "user.name", "Fixture")
    git(source, "config", "user.email", "fixture@example.invalid")
    (source / "README.md").write_text("# Synthetic source; no real provider\n")
    git(source, "add", ".")
    git(source, "commit", "-m", "fixture source")
    git(source, "remote", "add", "origin", "https://github.com/codexa-fixture/repair-fixture.git")
    sha = git(source, "rev-parse", "HEAD")
    epic = workspace / "epics/E9999-test-epic"
    task = epic / "T0001-original-failure"
    task.mkdir()
    (epic / "repos.md").write_text("# Repo catalog\n\n| Source | `repair-fixture`: `synthetic managed clone` |\n")
    sys.path.insert(0, str(PACKAGE / "runtime/agent"))
    from remote_ci_repair_tasks import module
    publisher = module("rh-create-task-stub")
    # Derive canonical schema-v1 configuration, then expand only synthetic input.
    publisher.write_stub_files(epic, {"task_id": "T0001", "task_dir": str(task), "version_dir": str(task)}, "Original failure fixture", "original-failure", "Fixture", "2026-11-01T00:00:00Z")
    (task / "checklist.md").write_text("""# Task T0001 — Original failure fixture
← [epic](../INDEX.md)
→ [plan](plan.md) · [trace](trace.md)

## Status: ✅ Done
**Epic:** E9999-test-epic
**Created by:** Fixture
**Created at:** 2026-11-01T00:00:00Z
**Closed at:** 2026-11-01T01:00:00Z
**Task creation state:** finalized
**Technical specification:** not applicable — synthetic provenance fixture

## Goal
Preserve an original Done lifecycle and actual failed observation while a new repair owns execution.

## Phases
### Phase 1 — Original work
- [x] Retain the synthetic failure.

## Notes
Lane/state: Done / Complete. Next action: independent CI observation, never automatic repair.
""")
    (task / "plan.md").write_text("← [checklist](checklist.md)\n\n# Plan\n\nSynthetic original failure; no real repair execution.\n")
    (task / "trace.md").write_text("← [checklist](checklist.md)\n\n# Trace\n\nOriginal synthetic failure retained.\n")
    config = json.loads((task / "kanban.json").read_text())
    config.update(currentLane="Done", substate="Complete")
    config["repositories"] = [{"name": "repair-fixture", "baseBranch": "main", "featureBranch": None, "deployTarget": None, "pullRequests": []}]
    repository = {"label": "repair-fixture", "owner": "codexa-fixture", "name": "repair-fixture"}
    workflow = {"id": "7", "name": "CI", "path": ".github/workflows/ci.yaml"}
    observation = {"runId": 42, "runUrl": "https://github.com/codexa-fixture/repair-fixture/actions/runs/42", "headSha": sha,
        "branch": "main", "status": "completed", "conclusion": "failure", "observedAt": "2026-11-03T00:00:00Z", "error": "Synthetic run failed", "checks": []}
    request = {"requestId": "fixture-failure", "kind": "base", "repository": repository, "workflow": workflow,
        "epicId": "E9999", "epicPath": str(epic), "taskId": "T0001", "taskPath": str(task), "requiredChecks": [],
        "targetRef": "refs/heads/main", "targetBranch": "main", "requiredSha": sha, "state": "failed", "lastObservation": observation,
        "registeredAt": "2026-11-03T00:00:00Z", "pullRequest": None}
    config["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    (task / "kanban.json").write_text(json.dumps(config, indent=2) + "\n")
    root = workspace.parent.parent
    (root / "provider.json").write_text(json.dumps({"sha": sha}))
    (root / "original-before.json").write_text(json.dumps({p.name: p.read_text() for p in task.iterdir()}))
    # Initial fixture Git origin remains local; only source clone identity is synthetic GitHub.
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "Seed isolated repair failure")
    git(workspace, "push", "origin", "HEAD:main")


def query(workspace, args, timeout=None):
    selected = json.loads((workspace.parent.parent / "provider.json").read_text())
    sha, attempt = selected["sha"], selected.get("attempt", 2)
    prefix = "repos/codexa-fixture/repair-fixture"
    raw = {"id": 42, "run_attempt": attempt, "repository": {"full_name": "codexa-fixture/repair-fixture"},
        "html_url": "https://github.com/codexa-fixture/repair-fixture/actions/runs/42", "head_sha": sha, "head_branch": "main",
        "event": "push", "workflow_id": 7, "path": ".github/workflows/ci.yaml", "name": "CI", "status": "completed", "conclusion": "failure",
        "created_at": "2026-11-03T00:00:00Z", "updated_at": "2026-11-03T00:01:00Z"}
    if args[:1] == ["api"]:
        endpoint = args[1]
        if endpoint == prefix:
            return {"full_name": "codexa-fixture/repair-fixture", "default_branch": "main"}
        if endpoint == prefix + "/actions/workflows/7":
            return {"id": 7, "path": raw["path"], "name": "CI"}
        if selected.get("enrollmentSmoke") and endpoint == prefix + "/actions/workflows?per_page=100&page=1":
            return {"total_count": 1, "workflows": [{"id": 7, "path": raw["path"], "name": "CI"}]}
        if endpoint.startswith(prefix + f"/actions/runs/42/attempts/{attempt}/jobs?"):
            return {"total_count": 3, "jobs": [{"id": job, "run_id": 42, "run_attempt": attempt, "head_sha": sha, "head_branch": "main",
                "workflow_name": "CI", "name": "Required CI" if job == 703 else "Tests", "status": "completed", "conclusion": "failure",
                "html_url": f"https://github.com/codexa-fixture/repair-fixture/actions/runs/42/job/{job}"} for job in (701, 702, 703)]}
        if endpoint in (prefix + "/actions/runs/42", prefix + f"/actions/runs/42/attempts/{attempt}"):
            return raw
        if endpoint == "user":
            return {"login": "fixture"}
    if args[:2] == ["run", "list"]:
        return [{**({"attempt": attempt} if selected.get("enrollmentSmoke") else {}), "databaseId": 42, "headSha": sha, "headBranch": "main", "workflowName": "CI", "workflowDatabaseId": 7,
            "status": "completed", "conclusion": "failure", "event": "push", "url": raw["html_url"],
            "createdAt": raw["created_at"], "updatedAt": raw["updated_at"]}]
    raise RuntimeError("Unsupported synthetic provider query; no live network fallback")


def main():
    if sys.argv[1:2] == ["--environment"]:
        environment(Path(sys.argv[2]), Path(sys.argv[3]))
        return 0
    import app_interface as app
    workspace = Path(os.environ["PIVAN_WORKSPACE_ROOT"]).resolve()
    assert (workspace / "AGENTS.md").read_text() == "# Disposable task-created smoke workspace\n"
    actual_load = app.load_domain
    def load(relative):
        value = actual_load(relative)
        if relative == "agent/remote_ci_repair_tasks.py":
            value.module("rh-kanban-remote-ci")._run_gh_json = lambda args, timeout: query(workspace, args, timeout)
        elif relative == "agent/rh-kanban-remote-ci.py":
            value._run_gh_json = lambda args, timeout: query(workspace, args, timeout)
        return value
    app.load_domain = load
    assert sys.argv[1:] == ["app"]
    return app.main([], json.loads((REPO / "package.json").read_text())["version"])


if __name__ == "__main__":
    raise SystemExit(main())
