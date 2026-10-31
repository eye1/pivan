"""Disposable combined native scope fixture; only provider transport is substituted."""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys

SOURCE = Path(__file__).resolve().parents[4]
sys.path[:0] = [str(SOURCE / "tools/pivan-harness/runtime/agent"),
               str(SOURCE / "tools/pivan-harness/runtime"),
               str(SOURCE / "tools/pivan-harness/tests/agent"),
               str(SOURCE / "tools/pivan-harness")]


def git(path, *args, date=None):
    env = dict(os.environ)
    if date:
        env.update(GIT_AUTHOR_DATE=date, GIT_COMMITTER_DATE=date)
    return subprocess.run(["git", "-C", str(path), *args], check=True, capture_output=True,
                          text=True, env=env).stdout.strip()


def prepare(root):
    from test_rh_kanban_remote_ci import canonical
    from task_scratch import path_identity
    from task_worktree_owner import claim_new, registration, NAME
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("combined fixture must be fresh")
    workspace, primary = root / "workspace", root / "repositories/pivan"
    workspace.mkdir()
    primary.mkdir(parents=True)
    (workspace / ".agents/skills").mkdir(parents=True)
    (workspace / "AGENTS.md").write_text("Disposable combined retention fixture; no workers.\n")
    (workspace / "README.md").write_text("Disposable retention fixture\n")
    (workspace / ".gitignore").write_text("tmp/\n.test-bin/\n.lock\n")
    os.environ.update(PIVAN_REPOSITORIES_ROOT=str(root / "repositories"), PIVAN_WORKTREE_ROOT=str(root / "worktrees"))
    now = datetime.now(timezone.utc).replace(microsecond=0)
    old = (now - timedelta(days=8)).isoformat()
    for repo in (workspace, primary):
        git(repo, "init", "-b", "main")
        git(repo, "config", "user.name", "Combined retention fixture")
        git(repo, "config", "user.email", "fixture@example.invalid")
    remote = root / "origin.git"
    git(root, "init", "--bare", str(remote))
    (primary / "source.txt").write_text("primary preserved\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "delivered old tip", date=old)
    git(primary, "remote", "add", "origin", str(remote))
    git(primary, "push", "origin", "main")
    hook = remote / 'hooks/update'
    hook.write_text('#!/bin/sh\ncase "$1:$3" in refs/heads/t0005-protected:0000000000000000000000000000000000000000) exit 1;; esac\n')
    hook.chmod(0o755)
    paths, admins, tasks, resources = {}, {}, {}, []
    for number, label in enumerate(["orphan", "physical", "legacy", "reopened", "protected", "unlisted", "young"], 1):
        branch = f"t{number:04d}-{label}"
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir(parents=True)
        path = root / "worktrees/pivan" / branch
        path.parent.mkdir(parents=True, exist_ok=True)
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        metadata = canonical()
        metadata["repositories"] = [{"name": "pivan", "baseBranch": "origin/main" if label == "orphan" else "main", "featureBranch": branch,
                                     "deployTarget": None, "pullRequests": []}]
        (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", "active " + label)
        git(primary, "worktree", "add", "-b", branch, str(path), "main")
        claim_new(path, task, created=True)
        admin = registration(path)
        if label == "orphan" and sys.platform == "darwin":
            receipt_path = admin / NAME
            receipt = json.loads(receipt_path.read_text())
            receipt.pop("scheduledBinding")
            for field in ("workspaceIdentity", "taskIdentity", "identity", "registration"):
                receipt[field][0] += 1
            receipt_path.write_text(json.dumps(receipt))
        if label == "young":
            git(path, "commit", "--allow-empty", "-m", "young origin tip")
        git(primary, "push", "origin", branch)
        metadata["currentLane"], metadata["substate"] = "Done", "Closed"
        metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": old, "reason": "fixture close"}]
        metadata["scheduler"] = {key: None for key in (
            "runState", "runId", "attempt", "controller", "taskPath", "version", "piSession",
            "piSessionName", "piSessionPath", "continuationOf", "executionModel", "sessionCostUsd",
            "started", "lastHeartbeat", "pauseRequested", "stopRequested", "stopReason", "lastOutcome")}
        metadata["scheduler"]["runState"] = "failed"  # retained observation, not disposal authority/veto
        closed_at = (now - timedelta(days=6)).isoformat() if label == 'young' else old
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + closed_at + "\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", "terminal " + label)
        if label == "reopened":
            metadata["currentLane"] = "Coding"
            metadata["transitions"].append({"fromLane": "Done", "toLane": "Coding", "at": now.isoformat(), "reason": "fixture reopen"})
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            (task / "kanban.json").write_text(json.dumps(metadata))
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", "reopen")
        if label == "legacy":
            (admin / NAME).unlink()
        if label != "physical":
            shutil.rmtree(path)  # setup only: retain real Git registration
        else:
            (path / "source.txt").write_text("dirty disposable contents\n")
        scratch = workspace / f"tmp/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "evidence.txt").write_text("must survive scoped smoke\n")
        paths[label], admins[label] = str(path), str(admin)
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(), "kanban": (task / "kanban.json").read_text()}
        if label != "unlisted":
            resources.append({"task": str(task.relative_to(workspace)), "taskIdentity": path_identity(task),
                              "target": str(path), "featureBranch": branch, "baseBranch": "main", "ref": "refs/heads/" + branch})
    # A foreign repository with a genuine old closed worktree must not be touched.
    foreign = root / "repositories/foreign"
    git(root, "clone", str(remote), str(foreign))
    git(foreign, "switch", "main")
    task = workspace / "epics/E0005-fixture/T0008-foreign"
    task.mkdir()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    metadata = canonical()
    metadata["repositories"] = [{"name": "foreign", "baseBranch": "main", "featureBranch": "t0008-foreign", "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "foreign active")
    target = root / "worktrees/foreign/t0008-foreign"
    git(foreign, "worktree", "add", "-b", "t0008-foreign", str(target), "main")
    claim_new(target, task, created=True)
    git(foreign, "push", "origin", "t0008-foreign")
    metadata.update(currentLane="Done", substate="Closed", transitions=[{"fromLane": "Coding", "toLane": "Done", "at": old, "reason": "fixture close"}])
    (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + old + "\n")
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "foreign terminal")
    paths["foreign"] = str(target)
    tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(), "kanban": (task / "kanban.json").read_text()}
    manifest = workspace / "tmp/E0005/T1397/retention-smoke/allowlist.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text(json.dumps({"schemaVersion": 1, "workspace": str(workspace), "workspaceIdentity": path_identity(workspace),
        "repository": {"name": "pivan", "primary": str(primary), "identity": path_identity(primary), "origin": str(remote)}, "resources": resources}, indent=2))
    adapter = workspace / ".test-bin/pivan-harness"
    adapter.parent.mkdir()
    adapter.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve())) + " --app " + shlex.quote(str(root)) + ' "$@"\n')
    adapter.chmod(0o700)
    before = {"paths": paths, "admins": admins, "tasks": tasks, "manifest": str(manifest),
              "refs": git(primary, "show-ref"), "foreignRefs": git(foreign, "show-ref"),
              "originRefs": git(primary, "ls-remote", "--refs", "origin"), "source": str(SOURCE)}
    (root / "before.json").write_text(json.dumps(before, indent=2))
    print(json.dumps(before))


def app(root, args):
    import cli
    import task_retention_branches as branches
    from urllib.parse import parse_qs, unquote, urlparse
    root = root.resolve()
    def provider(url):
        if url != str(root / "origin.git"):
            raise ValueError("fixture rejects non-disposable origin")
        return "codexa-bh/pivan"
    def api(_budget, primary, endpoint):
        if Path(primary) not in (root / "repositories/pivan", root / "repositories/foreign"):
            raise ValueError("fixture rejects foreign primary")
        if "/rules/branches/" in endpoint:
            return []
        if "/branches/" in endpoint:
            branch = unquote(endpoint.split("/branches/", 1)[1])
            return {"name": branch, "protected": branch == "t0005-protected",
                    "commit": {"sha": git(primary, "ls-remote", "origin", "refs/heads/" + branch).split()[0]}}
        if "/pulls?" in endpoint:
            parse_qs(urlparse(endpoint).query)["head"][0]
            return []
        return {"id": 1397, "full_name": "codexa-bh/pivan", "default_branch": "main"}
    branches.provider_repository, branches.api = provider, api
    return cli.main(args)


if __name__ == "__main__":
    if sys.argv[1] == "--app":
        raise SystemExit(app(Path(sys.argv[2]), sys.argv[3:]))
    else:
        prepare(Path(sys.argv[1]))
