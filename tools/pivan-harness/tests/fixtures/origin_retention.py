"""Disposable real-origin fixture and fake provider transport for native smoke.

Only the provider boundary is faked; the source-native scheduler, app wire,
retention orchestration, Git leases/deletion and lifecycle remain real. Never
accept an arbitrary origin outside this newly prepared fixture.
"""
from datetime import datetime, timedelta, timezone
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys

SOURCE = Path(__file__).resolve().parents[4]
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/runtime/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness/tests/agent"))
sys.path.insert(0, str(SOURCE / "tools/pivan-harness"))


def git(path, *args, date=None):
    env = dict(os.environ)
    if date:
        env.update(GIT_COMMITTER_DATE=date, GIT_AUTHOR_DATE=date)
    return subprocess.run(["git", "-C", str(path), *args], text=True, capture_output=True,
                          check=True, env=env).stdout.strip()


def prepare(root):
    from test_rh_kanban_remote_ci import canonical
    from test_scheduled_worktrees import positive_ci
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("origin fixture must be empty")
    workspace = root / "workspace"
    workspace.mkdir()
    primary = root / "repositories/demo"
    primary.mkdir(parents=True)
    remote = root / "origin.git"
    git(root, "init", "--bare", str(remote))
    for repo in (workspace, primary):
        git(repo, "init", "-b", "main")
        git(repo, "config", "user.name", "Disposable origin retention")
        git(repo, "config", "user.email", "fixture@example.invalid")
    (workspace / ".gitignore").write_text("tmp/\n.lock\n.test-bin/\n")
    (workspace / "AGENTS.md").write_text("Disposable native origin fixture; no workers.\n")
    (workspace / "README.md").write_text("Disposable native origin retention smoke\n")
    now = datetime.now(timezone.utc).replace(microsecond=0)
    old = (now - timedelta(days=8)).isoformat()
    (primary / "source.txt").write_text("primary preserved\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "old delivered tip", date=old)
    git(primary, "remote", "add", "origin", str(remote))
    git(primary, "push", "origin", "main")
    facts, tasks = {}, {}
    for number, label in enumerate(["done", "cancelled", "young", "open", "local-ahead", "protected", "conflict"], 1):
        branch = f"t{number:04d}-{label}"
        git(primary, "branch", branch)
        if label == "young":
            git(primary, "switch", branch)
            git(primary, "commit", "--allow-empty", "-m", "recent tip", date=now.isoformat())
            git(primary, "switch", "main")
        git(primary, "push", "origin", branch)
        if label == "local-ahead":
            git(primary, "switch", branch)
            (primary / "source.txt").write_text("undelivered local work\n")
            git(primary, "commit", "-am", "local unpushed", date=old)
            git(primary, "switch", "main")
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir(parents=True)
        metadata = canonical()
        metadata["currentLane"] = "Cancelled" if label == "cancelled" else "Done"
        metadata["substate"] = "Closed"
        metadata["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": branch,
                                     "deployTarget": None, "pullRequests": []}]
        if label in ("done", "open"):
            positive_ci(task, primary, metadata)
            if label == "done":
                history = metadata["remoteCi"]["runHistory"][0]
                history["conclusion"] = "failure"
                history["checks"][0]["conclusion"] = "failure"
                metadata["repositories"][0]["pullRequests"][0]["ci"] = "failed"
        (task / "checklist.md").write_text("## Status: " + ("❌ Cancelled" if label == "cancelled" else "✅ Done") + "\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
        facts[branch] = {"protected": label == "protected", "prs": [{"state": "open"}] if label == "open" else []}
    for number in range(100, 111):
        task = workspace / f"epics/E0001-history/T{number:04d}-historical-null"
        task.mkdir(parents=True)
        metadata = canonical()
        metadata["currentLane"], metadata["substate"] = "Done", "Closed"
        metadata["ownerSession"] = "pi"
        metadata["repositories"] = [{"name": "demo", "featureBranch": None,
            "baseBranch": "t0007-conflict" if number == 100 else "origin/main",
            "deployTarget": None, "pullRequests": []}]
        metadata["historicalExecutionEvidence"] = [{"field": "featureBranch", "value": "ambiguous; retained",
            "reason": "repository association was not uniquely derivable"}]
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    # Keep 1,500 committed associations in a compact 30-packet catalog. Only
    # 64 nonempty identities enter branch windows; nulls never consume slots.
    # One old, delivered local ref is published between native opportunities.
    git(primary, "branch", "t0008-late")
    facts["t0008-late"] = {"protected": False, "prs": []}
    remaining = 1500 - 18
    for group in range(30):
        task = workspace / f"epics/E0001-history/T{200 + group:04d}-backlog"
        task.mkdir(parents=True)
        metadata = canonical()
        metadata["currentLane"], metadata["substate"] = "Done", "Closed"
        metadata["repositories"] = []
        for index in range(min(50, remaining)):
            number = group * 50 + index
            feature = None
            if number == 0:
                feature = "t0008-late"
            elif number <= 56:
                feature = f"absent-{number}" if number % 7 else f"invalid ref {number}"
            metadata["repositories"].append({"name": "demo", "baseBranch": "main",
                "featureBranch": feature, "deployTarget": None, "pullRequests": []})
        remaining -= len(metadata["repositories"])
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    git(primary, "push", "origin", "main:unrelated")
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "terminal fixture associations")
    (root / "provider.json").write_text(json.dumps(facts))
    (root / "outside.txt").write_text("outside preserved\n")
    test_bin = workspace / ".test-bin"
    test_bin.mkdir()
    adapter = test_bin / "pivan-harness"
    adapter.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve()))
                       + " --app " + shlex.quote(str(root)) + ' "$@"\n')
    adapter.chmod(0o700)
    before = {"root": str(root), "source": str(SOURCE), "preparedAt": now.isoformat(), "tasks": tasks,
              "localRefs": git(primary, "show-ref"), "originRefs": git(primary, "ls-remote", "--refs", "origin"),
              "primary": (primary / "source.txt").read_text(), "facts": facts,
              "associationCount": 1500, "lateBranch": "t0008-late"}
    (root / "before.json").write_text(json.dumps(before, indent=2))
    print(json.dumps(before))


def app(root, args):
    import task_retention_branches as branches
    import cli
    root = root.resolve()
    expected = str(root / "origin.git")
    facts = json.loads((root / "provider.json").read_text())
    def provider(url):
        if url != expected:
            raise ValueError("fixture rejects a non-disposable origin")
        return "fixture/demo"
    def api(_budget, primary, endpoint):
        from urllib.parse import parse_qs, unquote, urlparse
        if Path(primary) != root / "repositories/demo":
            raise ValueError("fixture provider rejects foreign primary")
        if endpoint == "repos/fixture/demo":
            return {"id": 1, "full_name": "fixture/demo", "default_branch": "main"}
        if endpoint.startswith("repos/fixture/demo/rules/branches/"):
            return []
        if endpoint.startswith("repos/fixture/demo/branches/"):
            branch = unquote(endpoint.split("/branches/", 1)[1])
            head = git(primary, "ls-remote", "origin", "refs/heads/" + branch).split()[0]
            return {"name": branch, "protected": facts[branch]["protected"], "commit": {"sha": head}}
        if endpoint.startswith("repos/fixture/demo/pulls?"):
            branch = parse_qs(urlparse(endpoint).query)["head"][0].split(":", 1)[1]
            return facts[branch]["prs"]
        raise ValueError("unsupported fixture provider endpoint")
    branches.provider_repository, branches.api = provider, api
    result = cli.main(args)
    # The connected native story must preserve a real explicit exact-base
    # conflict, not merely provider-open/protected or age exclusions.
    if not git(root / "repositories/demo", "ls-remote", "origin", "refs/heads/t0007-conflict"):
        raise ValueError("native historical ownership conflict was not preserved")
    return result


if __name__ == "__main__":
    if sys.argv[1] == "--app":
        raise SystemExit(app(Path(sys.argv[2]), sys.argv[3:]))
    prepare(Path(sys.argv[1]))
