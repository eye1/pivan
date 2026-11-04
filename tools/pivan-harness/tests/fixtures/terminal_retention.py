"""Prepare only disposable real-Git resources for the connected native owner test.

No sweep or deletion is executed here. Native RetentionSweep owns all effects.
"""
import json
import os
from pathlib import Path
import shlex
import shutil
import stat
import subprocess
import sys
from datetime import datetime, timedelta, timezone

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/tests/agent"))
from task_worktree_owner import claim_new  # noqa: E402
from task_retention_policy import iso  # noqa: E402
from task_closure import record  # noqa: E402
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
        if label in ("expired", "live", "failure"):
            from task_worktree_owner import registration, NAME
            receipt_path = registration(path) / NAME
            receipt = json.loads(receipt_path.read_text())
            receipt.pop("scheduledBinding")
            for field in ("workspaceIdentity", "taskIdentity", "identity", "registration"):
                receipt[field][0] += 1  # complete pre-renumbering macOS receipt
            receipt_path.write_text(json.dumps(receipt))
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
        # T1445: every native physical control has stale branch metadata. The
        # receipt, actual target/registration and lifecycle must drive discovery.
        metadata["repositories"][0]["featureBranch"] = branch + "-follow-up"
        if label == "live":
            git(path, "switch", "-c", branch + "-checked-out-drift")
        (task / "checklist.md").write_text(record("## Status: ✅ Done\n", (iso(now - timedelta(hours=hours)), f"{number:032x}")))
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
            # A real macOS immutable disposable file produces a filesystem
            # refusal even with force. Native smoke clears only this fixture flag
            # between sweeps to prove failure isolation and ordinary retry.
            os.chflags(path / "source.txt", stat.UF_IMMUTABLE)
        scratch = workspace / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "evidence.txt").write_text("scratch younger than seven days preserved\n")
        (scratch / "source-worktree").symlink_to(path)
        paths[label] = str(path)
    # Dedicated scratch controls keep the worktree-only tasks' seven-hour
    # closures unchanged. Native dispatch, not this preparer, performs deletion.
    # Root/default expiry is seven days; 48-hour evidence must survive.
    for number, label, hours in [(7, "scratch-expired", 192), (8, "scratch-recent", 48),
                                  (9, "scratch-reopened", 192), (10, "scratch-cancelled", 192),
                                  (11, "scratch-failure", 192), (12, "nonkanban-expired", 192),
                                  (13, "nonkanban-recent", 48), (14, "nonkanban-reopened", 192)]:
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir()
        metadata = canonical()
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        if number < 12:
            (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", f"{label} active")
        lane = "Cancelled" if number == 10 else "Done"
        status = "❌ Cancelled" if number == 10 else "✅ Done"
        metadata["currentLane"] = lane
        metadata["transitions"] = [{"fromLane": "Coding", "toLane": lane,
            "at": iso(now - timedelta(hours=hours)), "reason": "finalize helper — task closed"}]
        # Model real asynchronous persistence/auto-sync, not only simultaneous
        # fixture writes. Non-Kanban uses the same checklist-owned fact renderer.
        if number in (8, 9):
            (task / "kanban.json").write_text(json.dumps(metadata))
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", f"{label} board before status")
        text = f"## Status: {status}\n"
        text = record(text, (iso(now - timedelta(hours=hours)), f"{number:032x}"))
        (task / "checklist.md").write_text(text)
        if number == 7:
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", f"{label} status before board")
        if number < 12:
            (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", f"{label} closed")
        if number in (9, 14):
            metadata["currentLane"] = "Coding"
            metadata["transitions"].append({"fromLane": "Done", "toLane": "Coding", "at": iso(now), "reason": "reopened scratch fixture"})
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            if number < 12:
                (task / "kanban.json").write_text(json.dumps(metadata))
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", "reopened scratch control")
        scratch = workspace / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "evidence.txt").write_text("disposable scratch evidence\n")
        (scratch / "source-worktree").symlink_to(paths["unsafe"])
        if number == 7:
            (task / ".lock").write_text("active fixture lock\n")
            git(workspace, "add", "-f", str(scratch / "evidence.txt"))
            git(workspace, "commit", "-m", "tracked disposable scratch")
            git(scratch, "init")
            (scratch / "unpublished.txt").write_text("dirty nested repository\n")
            os.mkfifo(scratch / "fifo")
            (scratch / "outside-alias").symlink_to(root / "outside.txt")
        if number == 11:
            os.chflags(scratch / "evidence.txt", stat.UF_IMMUTABLE)
        paths[label] = str(scratch)
    # T1492: native dispatch exercises genuine category allocation and independent
    # effects, not a Python-only policy mock. Every object is new fixture data.
    from task_scratch_categories import resolve, verify
    for number, label, hours in ((17, "category-six-hour", 7), (18, "category-48-hour", 48),
                                  (19, "category-expired", 192), (20, "category-unclassified", 48),
                                  (21, "category-reopened", 192), (22, "category-held", 48)):
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir()
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + iso(now - timedelta(hours=hours)) + "\n")
        scratch = workspace / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True, mode=0o700)
        evidence = resolve(task, "evidence", create=True)
        if number == 20:
            disposable = scratch / "disposable"
            disposable.mkdir(mode=0o700)  # Old named data is never auto-adopted.
        else:
            disposable = resolve(task, "disposable", create=True)
        (evidence / "recovery.log").write_text("seven-day recovery\n")
        (disposable / "binary").write_text("rebuildable fixture\n")
        (disposable / "outside").symlink_to(root / "outside.txt")
        if number == 21:
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        if number == 22:
            # Synthetic old writer output on a genuinely allocated new fixture.
            proof = verify(task, "disposable")
            (disposable / (".pivan-category-" + proof["marker"]["name"])).write_bytes(b"preserve-recovery-v1\n")
        paths[label] = str(scratch)
        paths[label + "-evidence"] = str(evidence)
        paths[label + "-disposable"] = str(disposable)
    # T1475: native transport must retain actual replacements/wrong Git targets,
    # paired with the complete legacy device-only positive controls above.
    for number, label in ((15, "replacement"), (16, "wrong-target")):
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir()
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        path = worktrees / "demo" / f"t{number:04d}-{label}"
        git(primary, "worktree", "add", "-b", path.name, str(path), "main")
        claim_new(path, task, created=True)
        if label == "replacement":
            original = root / "original-replaced-inode"
            path.rename(original)
            shutil.copytree(original, path)
        else:
            (path / ".git").write_text("gitdir: " + str(workspace / ".git") + "\n")
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + iso(now - timedelta(hours=7)) + "\n")
        paths[label] = str(path)
    # Deliberately stale historical receipt whose PGID is a genuinely live
    # fixture group. Neither scheduled worktrees nor scratch consults it.
    from task_resource_fence import state_directory
    from task_scratch import path_identity
    with state_directory(workspace, create=True):
        (workspace / "tmp/.pivan-maintenance/participant-fixture.json").write_text(json.dumps({
            "schemaVersion": 2, "workspaceIdentity": path_identity(workspace)[:2],
            "processGroup": os.getpgrp(), "leaderStart": "stale historical leader",
            "idle": True, "tasks": [{"path": "epics/E0005-fixture/T0001-expired",
                                       "identity": path_identity(workspace / "epics/E0005-fixture/T0001-expired")[:2]}]}))
    # Same producer intent as a read-only copied package probe: real owner-mode
    # directories, not a mocked PermissionError. Existing native assertions prove
    # root and six-hour category deletion while preserving outside/task/evidence.
    readonly_artifacts = []
    for target in (Path(paths["scratch-expired"]), Path(paths["category-six-hour-disposable"])):
        package = target / "readonly-bundle/node_modules/jws"
        package.mkdir(parents=True)
        license = package / "LICENSE"
        license.write_text("read-only copied package fixture\n")
        license.chmod(0o444)
        for directory in (package, package.parent, package.parent.parent):
            directory.chmod(0o555)
        readonly_artifacts.append({"target": str(target), "directory": str(package),
            "uid": package.stat().st_uid, "directoryMode": oct(stat.S_IMODE(package.stat().st_mode)),
            "fileMode": oct(stat.S_IMODE(license.stat().st_mode))})
    (root / "outside.txt").write_text("outside protected\n")
    test_bin = workspace / ".test-bin"
    test_bin.mkdir()
    adapter = test_bin / "pivan-harness"
    adapter.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(SOURCE / "tools/pivan-harness/cli.py")) + ' "$@"\n')
    adapter.chmod(0o700)
    before = {"paths": paths, "refs": git(primary, "show-ref"),
        "task": (workspace / "epics/E0005-fixture/T0001-expired/kanban.json").read_text(),
        "taskFiles": {str(path.relative_to(workspace)): path.read_text()
                      for path in (workspace / "epics").rglob("*") if path.is_file()},
        "source": str(SOURCE), "preparedAt": iso(now), "readonlyArtifacts": readonly_artifacts,
        "identityScenarios": ["complete legacy device-only receipt", "new scoped receipt",
                              "actual replaced inode", "wrong Git primary", "scratch and nested aliases"]}
    (root / "before.json").write_text(json.dumps(before))
    print(json.dumps(before))


if __name__ == "__main__":
    prepare(Path(sys.argv[1]))
