"""Prepare only disposable real-Git resources for the connected native owner test.

No sweep or deletion is executed here. Native RetentionSweep owns all effects.
"""
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
from datetime import datetime, timedelta, timezone

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/tests/agent"))
from task_worktree_owner import claim_new  # noqa: E402
from task_retention_policy import iso  # noqa: E402
from test_rh_kanban_remote_ci import canonical  # noqa: E402
from test_scheduled_worktrees import positive_ci  # noqa: E402


def git(path, *args):
    return subprocess.run(["git", "-C", str(path), *args], check=True, capture_output=True,
                          text=True).stdout.strip()


def prepare(root):
    root = root.resolve()
    if any(root.iterdir()):
        raise ValueError("native retention fixture must be fresh")
    workspace = root / "workspace"
    workspace.mkdir()
    (workspace / "epics/E0005-fixture").mkdir(parents=True)
    (workspace / ".agents/skills").mkdir(parents=True)
    (workspace / "README.md").write_text("Disposable native retention fixture\n")
    (workspace / "AGENTS.md").write_text("Fixture only; no worker launches.\n")
    (workspace / ".gitignore").write_text("tmp/\n.lock\n.test-bin/\n")
    repositories = root / "repositories"
    primary = repositories / "demo"
    primary.mkdir(parents=True)
    worktrees = root / "worktrees"
    (worktrees / "demo").mkdir(parents=True)
    os.environ.update(PIVAN_REPOSITORIES_ROOT=str(repositories), PIVAN_WORKTREE_ROOT=str(worktrees))
    for repo in (workspace, primary):
        git(repo, "init", "-b", "main")
        git(repo, "config", "user.name", "Disposable retention fixture")
        git(repo, "config", "user.email", "fixture@example.invalid")
    (primary / "source.txt").write_text("primary preserved\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "fixture base")
    paths = {}
    now = datetime.now(timezone.utc).replace(microsecond=0)
    for number, label, hours in [(1, "expired", 7), (2, "recent", 5), (3, "live", 7),
                                 (4, "reopened", 7), (5, "unsafe", 7), (6, "failure", 7)]:
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir()
        branch = f"t{number:04d}-{label}"
        path = worktrees / "demo" / branch
        git(primary, "worktree", "add", "-b", branch, str(path), "main")
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        claim_new(path, task, created=True)
        metadata = canonical()
        metadata["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": branch,
            "deployTarget": None, "pullRequests": []}]
        (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", f"{label} active")
        metadata["currentLane"] = "Done"
        metadata["substate"] = "Closed"
        metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": iso(now - timedelta(hours=hours)), "reason": "fixture close"}]
        if label == "expired":
            positive_ci(task, path, metadata)
            history = metadata["remoteCi"]["runHistory"][0]
            history["conclusion"] = "failure"
            history["checks"][0]["conclusion"] = "failure"
            metadata["repositories"][0]["pullRequests"][0]["ci"] = "failed"
            (path / "source.txt").write_text("unpushed committed fixture\n")
            git(path, "commit", "-am", "unpushed fixture")
            (path / "source.txt").write_text("dirty disposable fixture\n")
            (path / "untracked").write_text("discarded\n")
            (path / ".gitignore").write_text("ignored\n")
            (path / "ignored").write_text("discarded\n")
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", f"{label} terminal")
        if label == "reopened":
            metadata["currentLane"] = "Coding"
            metadata["transitions"].append({"fromLane": "Done", "toLane": "Coding", "at": iso(now), "reason": "fixture reopen"})
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            (task / "kanban.json").write_text(json.dumps(metadata))
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", "reopened fixture")
        elif label == "unsafe":
            from task_worktree_owner import registration, owner, NAME
            receipt = owner(path)
            receipt["exclusive"] = False
            (registration(path) / NAME).write_text(json.dumps(receipt))
        elif label == "failure":
            # Git itself refuses removal of an initialized submodule, even with
            # repeated --force. Native smoke deinitializes this disposable module
            # between sweeps to prove independent progress and ordinary retry.
            git(path, "-c", "protocol.file.allow=always", "submodule", "add", str(primary), "module")
        scratch = workspace / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "evidence.txt").write_text("seven-day scratch preserved\n")
        (scratch / "source-worktree").symlink_to(path)
        paths[label] = str(path)
    # Deliberately stale historical receipt whose PGID is a genuinely live
    # fixture group. Scheduled cleanup must ignore it; scratch still refuses.
    from task_resource_fence import state_directory
    from task_scratch import path_identity
    with state_directory(workspace, create=True):
        (workspace / "tmp/.pivan-maintenance/participant-fixture.json").write_text(json.dumps({
            "schemaVersion": 2, "workspaceIdentity": path_identity(workspace)[:2],
            "processGroup": os.getpgrp(), "leaderStart": "stale historical leader",
            "idle": True, "tasks": [{"path": "epics/E0005-fixture/T0001-expired",
                                       "identity": path_identity(workspace / "epics/E0005-fixture/T0001-expired")[:2]}]}))
    (root / "outside.txt").write_text("outside protected\n")
    test_bin = workspace / ".test-bin"
    test_bin.mkdir()
    adapter = test_bin / "pivan-harness"
    adapter.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(SOURCE / "tools/pivan-harness/cli.py")) + ' "$@"\n')
    adapter.chmod(0o700)
    before = {"paths": paths, "refs": git(primary, "show-ref"),
        "task": (workspace / "epics/E0005-fixture/T0001-expired/kanban.json").read_text(),
        "source": str(SOURCE), "preparedAt": iso(now)}
    (root / "before.json").write_text(json.dumps(before))
    print(json.dumps(before))


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
