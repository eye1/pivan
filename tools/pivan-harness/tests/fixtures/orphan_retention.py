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
    from harness_kit import build_task, build_workspace, executable, init_repository, repository_record, scheduler_record, write_raw
    from task_scratch import path_identity
    from task_worktree_owner import claim_new, registration, NAME
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("combined fixture must be fresh")
    workspace, primary = root / "workspace", root / "repositories/pivan"
    epic = build_workspace(workspace, "E0005-fixture")
    (workspace / ".agents/skills").mkdir(parents=True)
    write_raw(workspace / ".gitignore", "scratch.noindex/\n.test-bin/\n.lock\n")
    os.environ.update(PIVAN_REPOSITORIES_ROOT=str(root / "repositories"), PIVAN_WORKTREE_ROOT=str(root / "worktrees"))
    now = datetime.now(timezone.utc).replace(microsecond=0)
    old = (now - timedelta(days=8)).isoformat()
    for repo in (workspace, primary):
        init_repository(repo, name="Combined retention fixture", email="fixture@example.invalid")
    remote = init_repository(root / "origin.git", bare=True)
    (primary / "source.txt").write_text("primary preserved\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "delivered old tip", date=old)
    git(primary, "remote", "add", "origin", str(remote))
    git(primary, "push", "origin", "main")
    executable(remote / 'hooks/update',
               'case "$1:$3" in refs/heads/t0005-protected:0000000000000000000000000000000000000000) exit 1;; esac\n')
    paths, admins, tasks, resources = {}, {}, {}, []
    for number, label in enumerate(["orphan", "physical", "legacy", "reopened", "protected", "unlisted", "young"], 1):
        branch = f"t{number:04d}-{label}"
        metadata = {"repositories": [repository_record("pivan", base="origin/main" if label == "orphan" else "main", feature=branch)]}
        task = build_task(epic / f"T{number:04d}-{label}", status="🟡 In progress", metadata=metadata)
        path = root / "worktrees/pivan" / branch
        path.parent.mkdir(parents=True, exist_ok=True)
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
        metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": old, "reason": "fixture close"}]
        metadata["scheduler"] = scheduler_record(runState="failed")
        closed_at = (now - timedelta(days=6)).isoformat() if label == 'young' else old
        build_task(task, status="✅ Done", closed_at=closed_at, metadata=metadata, items=(("x", "Fixture work complete."),))
        git(workspace, "add", ".")
        git(workspace, "commit", "-m", "terminal " + label)
        if label == "reopened":
            metadata["transitions"].append({"fromLane": "Done", "toLane": "Coding", "at": now.isoformat(), "reason": "fixture reopen"})
            build_task(task, status="🟡 In progress", metadata=metadata)
            git(workspace, "add", ".")
            git(workspace, "commit", "-m", "reopen")
        if label == "legacy":
            (admin / NAME).unlink()
        if label != "physical":
            shutil.rmtree(path)
        else:
            (path / "source.txt").write_text("dirty disposable contents\n")
        scratch = workspace / f"scratch.noindex/E0005/T{number:04d}"
        scratch.mkdir(parents=True)
        (scratch / "evidence.txt").write_text("must survive scoped smoke\n")
        paths[label], admins[label] = str(path), str(admin)
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(), "kanban": (task / "kanban.json").read_text()}
        if label != "unlisted":
            resources.append({"task": str(task.relative_to(workspace)), "taskIdentity": path_identity(task),
                              "target": str(path), "featureBranch": branch, "baseBranch": "main", "ref": "refs/heads/" + branch})
    foreign = root / "repositories/foreign"
    git(root, "clone", str(remote), str(foreign))
    git(foreign, "switch", "main")
    metadata = {"repositories": [repository_record("foreign", feature="t0008-foreign")]}
    task = build_task(epic / "T0008-foreign", status="🟡 In progress", metadata=metadata)
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "foreign active")
    target = root / "worktrees/foreign/t0008-foreign"
    git(foreign, "worktree", "add", "-b", "t0008-foreign", str(target), "main")
    claim_new(target, task, created=True)
    git(foreign, "push", "origin", "t0008-foreign")
    metadata["transitions"] = [{"fromLane": "Coding", "toLane": "Done", "at": old, "reason": "fixture close"}]
    build_task(task, status="✅ Done", closed_at=old, metadata=metadata, items=(("x", "Fixture work complete."),))
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "foreign terminal")
    paths["foreign"] = str(target)
    tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(), "kanban": (task / "kanban.json").read_text()}
    manifest = workspace / "scratch.noindex/E0005/T1397/retention-smoke/allowlist.json"
    manifest.parent.mkdir(parents=True)
    manifest.write_text(json.dumps({"schemaVersion": 1, "workspace": str(workspace), "workspaceIdentity": path_identity(workspace),
        "repository": {"name": "pivan", "primary": str(primary), "identity": path_identity(primary), "origin": str(remote)}, "resources": resources}, indent=2))
    adapter = executable(workspace / ".test-bin/pivan-harness", "exec " + shlex.quote(sys.executable) + " "
                         + shlex.quote(str(Path(__file__).resolve())) + " --app " + shlex.quote(str(root)) + ' "$@"\n', "bash")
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
        return "eye1/pivan"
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
        return {"id": 1397, "full_name": "eye1/pivan", "default_branch": "main"}
    branches.provider_repository, branches.api = provider, api
    return cli.main(args)


if __name__ == "__main__":
    if sys.argv[1] == "--app":
        raise SystemExit(app(Path(sys.argv[2]), sys.argv[3:]))
    else:
        prepare(Path(sys.argv[1]))
