"""Disposable real-origin fixture and fake provider transport for native smoke.

Only the provider boundary is faked; the source-native scheduler, app wire,
retention orchestration, Git leases/deletion and lifecycle remain real. Never
accept an arbitrary origin outside this newly prepared fixture.
"""
from datetime import datetime, timedelta, timezone
import hashlib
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
    # Protection/refusal is server-enforced; no proactive provider gate.
    for bare, refs in ((remote, ['t0006-protected']),):
        hook = bare / 'hooks/update'
        patterns = '|'.join('refs/heads/' + ref + ':0000000000000000000000000000000000000000' for ref in refs)
        hook.write_text('#!/bin/sh\ncase "$1:$3" in ' + patterns + ') exit 1;; esac\n')
        hook.chmod(0o755)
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
        (task / "checklist.md").write_text("## Status: " + ("❌ Cancelled" if label == "cancelled" else "✅ Done") + "\n**Closed at:** " + old + "\n")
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
            "baseBranch": None if number % 2 else "origin/main",
            "deployTarget": None, "pullRequests": []}]
        metadata["historicalExecutionEvidence"] = [{"field": "featureBranch", "value": "ambiguous; retained",
            "reason": "repository association was not uniquely derivable"}]
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    # Keep 1,500 committed associations in a compact 30-packet catalog, now
    # dominated by stale/malformed refs. None may spend live candidate slots.
    # One old, delivered local ref is published between native opportunities.
    git(primary, "branch", "t0200-late")
    facts["t0200-late"] = {"protected": False, "prs": []}
    remaining = 1500 - 18
    for group in range(30):
        task = workspace / f"epics/E0001-history/T{200 + group:04d}-backlog"
        task.mkdir(parents=True)
        metadata = canonical()
        metadata["currentLane"], metadata["substate"] = "Done", "Closed"
        metadata["repositories"] = []
        for index in range(min(50, remaining)):
            number = group * 50 + index
            feature = "t0200-late" if number == 0 else (
                f"absent-{number}" if number % 7 else f"invalid ref {number}")
            metadata["repositories"].append({"name": "demo", "baseBranch": "main",
                "featureBranch": feature, "deployTarget": None, "pullRequests": []})
        remaining -= len(metadata["repositories"])
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + old + "\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    # This exact base conflict exists in the one current observation. A separate
    # writer later adds another claim, demonstrating the accepted late race.
    claimant = workspace / 'epics/E0001-history/T0100-historical-null/kanban.json'
    value = json.loads(claimant.read_text())
    value['repositories'][0]['baseBranch'] = 't0007-conflict'
    claimant.write_text(json.dumps(value))
    tasks[str(claimant.parent.relative_to(workspace))]['kanban'] = claimant.read_text()
    git(primary, "push", "origin", "main:unrelated")
    # Selected workspace is deliberately outside the managed repositories root.
    workspace_remote = root / "workspace-origin.git"
    git(root, "init", "--bare", str(workspace_remote))
    hook = workspace_remote / 'hooks/update'
    hook.write_text('#!/bin/sh\ncase "$1:$3" in refs/heads/t0010-protected:0000000000000000000000000000000000000000|refs/heads/t0011-permission:0000000000000000000000000000000000000000) exit 1;; esac\n')
    hook.chmod(0o755)
    git(workspace, "remote", "add", "origin", str(workspace_remote))
    workspace_facts = {}
    for number, label in [(9, "workspace"), (10, "protected"), (11, "permission")]:
        branch = f"t{number:04d}-{label}"
        task = workspace / f"epics/E0005-fixture/T{number:04d}-{label}"
        task.mkdir(parents=True)
        metadata = canonical()
        metadata["currentLane"], metadata["substate"] = "Done", "Closed"
        metadata["repositories"] = [{"name": "workspace", "baseBranch": "main", "featureBranch": branch,
                                     "deployTarget": None, "pullRequests": []}]
        (task / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + old + "\n")
        (task / "kanban.json").write_text(json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
        workspace_facts[branch] = {"protected": label == "protected", "permission": label == "permission", "prs": []}
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "terminal fixture associations", date=old)
    # Commit ownership first, then replace metadata without removing the old
    # live resource. The source-native scheduler must prove both independently.
    followup = "t0001-followup"
    git(primary, "branch", followup)
    git(primary, "push", "origin", followup)
    facts[followup] = {"protected": False, "prs": []}
    done = workspace / "epics/E0005-fixture/T0001-done"
    saved = json.loads((done / "kanban.json").read_text())
    saved["repositories"][0]["featureBranch"] = followup
    (done / "kanban.json").write_text(json.dumps(saved))
    tasks[str(done.relative_to(workspace))]["kanban"] = (done / "kanban.json").read_text()
    disputed = "t0012-historical-conflict"
    git(primary, "branch", disputed)
    git(primary, "push", "origin", disputed)
    facts[disputed] = {"protected": False, "prs": []}
    for number in (12, 13):
        owner = workspace / f"epics/E0005-fixture/T{number:04d}-history-owner"
        owner.mkdir(parents=True)
        saved = canonical()
        saved["currentLane"], saved["substate"] = "Done", "Closed"
        saved["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": disputed,
                                   "deployTarget": None, "pullRequests": []}]
        (owner / "checklist.md").write_text("## Status: ✅ Done\n**Closed at:** " + old + "\n")
        (owner / "kanban.json").write_text(json.dumps(saved))
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "independent prior and conflicting ownership", date=old)
    saved["repositories"][0]["featureBranch"] = "t0013-absent-followup"
    (owner / "kanban.json").write_text(json.dumps(saved))
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "replace competing current association only", date=old)
    for number in (12, 13):
        owner = workspace / f"epics/E0005-fixture/T{number:04d}-history-owner"
        tasks[str(owner.relative_to(workspace))] = {"checklist": (owner / "checklist.md").read_text(),
                                                  "kanban": (owner / "kanban.json").read_text()}
    git(primary, "push", "origin", "main:t0001-unproven")
    for branch in workspace_facts:
        git(workspace, "branch", branch)
    git(workspace, "push", "origin", "main", *workspace_facts)
    (root / "workspace-provider.json").write_text(json.dumps(workspace_facts))
    (root / "provider.json").write_text(json.dumps(facts))
    (root / "outside.txt").write_text("outside preserved\n")
    test_bin = workspace / ".test-bin"
    test_bin.mkdir()
    adapter = test_bin / "pivan-harness"
    adapter.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve()))
                       + " --app " + shlex.quote(str(root)) + ' "$@"\n')
    adapter.chmod(0o700)
    gh = test_bin / "gh"
    gh.write_text("#!/bin/bash\nexec " + shlex.quote(sys.executable) + " " + shlex.quote(str(Path(__file__).resolve()))
                  + " --gh " + shlex.quote(str(root)) + ' "${@: -1}"\n')
    gh.chmod(0o700)
    before = {"root": str(root), "source": str(SOURCE), "preparedAt": now.isoformat(), "tasks": tasks,
              "localRefs": git(primary, "show-ref"), "originRefs": git(primary, "ls-remote", "--refs", "origin"),
              "primary": (primary / "source.txt").read_text(), "facts": facts,
              "associationCount": 1505, "lateBranch": "t0200-late",
              "workspaceHistory": git(workspace, "log", "--format=%H"),
              "primaryConfig": (primary / ".git/config").read_text(),
              "registeredWorktrees": git(primary, "worktree", "list", "--porcelain"),
              "workspaceLocalRefs": git(workspace, "show-ref"),
              "workspaceConfig": (workspace / ".git/config").read_text(),
              "workspaceOriginRefs": git(workspace, "ls-remote", "--refs", "origin")}
    (root / "before.json").write_text(json.dumps(before, indent=2))
    print(json.dumps(before))


def write_bookkeeping(root, action):
    """Separate cooperating writer, controlled to run inside slow proof windows."""
    from task_completion import task_writer
    root = root.resolve()
    before = json.loads((root / "before.json").read_text())
    if before["root"] != str(root) or not (root / "origin.git").is_dir():
        raise ValueError("bookkeeping requires the prepared disposable fixture")
    relative = "epics/E0001-history/T0100-historical-null" if action == "claim" else "epics/E0001-history/T0101-historical-null"
    workspace = root / "workspace"
    task = workspace / relative
    path = task / "kanban.json"
    events_path = root / "writer-events.json"
    events = json.loads(events_path.read_text()) if events_path.exists() else []
    with task_writer(task, workspace):
        previous = path.read_text()
        value = json.loads(previous)
        if action == "claim":
            value["repositories"].append({**value["repositories"][0], "baseBranch": "t0004-open", "featureBranch": None})
        else:
            value["repositories"][0]["pullRequests"] = [{"number": 101,
                "url": "https://github.com/fixture/demo/pull/101", "state": "merged",
                "ci": f"bookkeeping observation {len(events)}", "taskLink": "T0101"}]
            # Alternate unrelated nonclaiming additions/removals as well as CI.
            value["repositories"] = value["repositories"][:1]
            if len(events) % 2 == 0:
                value["repositories"].append({"name": "demo", "baseBranch": "main",
                    "featureBranch": None, "deployTarget": "unrelated", "pullRequests": []})
        updated = json.dumps(value)
        path.write_text(updated)
        events.append({"task": relative, "action": action, "before": previous, "after": updated,
                       "beforeSha256": hashlib.sha256(previous.encode()).hexdigest(),
                       "afterSha256": hashlib.sha256(updated.encode()).hexdigest(), "writerPid": os.getpid()})
        events_path.write_text(json.dumps(events, indent=2))


def app(root, args):
    import task_retention_branches as branches
    import cli
    root = root.resolve()
    # CLI startup deliberately replaces PATH with managed tooling. Bind only
    # gh's executable here, not its parser/policy, to keep this fixture offline.
    real_run = branches.run
    def run(budget, primary, *arguments, **kwargs):
        if arguments[0] == "gh":
            arguments = (str(root / "workspace/.test-bin/gh"), *arguments[1:])
        return real_run(budget, primary, *arguments, **kwargs)
    branches.run = run
    def provider(url):
        allowed = {str(root / "origin.git"): "fixture/demo", str(root / "workspace-origin.git"): "fixture/workspace"}
        if url not in allowed:
            raise ValueError("fixture rejects a non-disposable origin")
        return allowed[url]
    events = root / 'writer-events.json'
    wrote_claim = any(event['action'] == 'claim' for event in json.loads(events.read_text())) if events.exists() else False
    def write(action):
        subprocess.run([sys.executable, str(Path(__file__).resolve()), "--write", str(root), action],
                       check=True, capture_output=True, text=True, timeout=10)
    original_apply = branches.apply
    def apply(*arguments):
        nonlocal wrote_claim
        write("churn")
        if not wrote_claim:
            write("claim")  # Accepted after the one current association scan.
            wrote_claim = True
        return original_apply(*arguments)
    branches.apply = apply
    real_api = branches.api
    def api(budget, primary, endpoint):
        from urllib.parse import unquote
        if Path(primary) not in (root / "repositories/demo", root / "workspace"):
            raise ValueError("fixture provider rejects foreign primary")
        return real_api(budget, primary, endpoint)
    branches.provider_repository, branches.api = provider, api
    result = cli.main(args)
    # The connected native story must preserve a real explicit exact-base
    # conflict, not merely provider-open/protected or age exclusions.
    if not git(root / "repositories/demo", "ls-remote", "origin", "refs/heads/t0007-conflict"):
        raise ValueError("native historical ownership conflict was not preserved")
    return result


def gh_response(root, endpoint):
    """Real subprocess wire fixture, including the actual known HTTP refusal."""
    from urllib.parse import parse_qs, unquote, urlparse
    root = root.resolve()
    workspace = endpoint.startswith("repos/fixture/workspace")
    prefix = "repos/fixture/workspace" if workspace else "repos/fixture/demo"
    if not endpoint.startswith(prefix):
        raise ValueError("fixture rejects foreign provider endpoint")
    primary = root / ("workspace" if workspace else "repositories/demo")
    facts = json.loads((root / ("workspace-provider.json" if workspace else "provider.json")).read_text())
    code = 200
    if endpoint == prefix:
        body = {"id": 2 if workspace else 1, "full_name": prefix.removeprefix("repos/"),
                "default_branch": "main", "private": True, "visibility": "private"}
    elif endpoint.startswith(prefix + "/rules/branches/"):
        branch = unquote(endpoint.split("/rules/branches/", 1)[1])
        body = []
        if workspace:
            code = 403
            body = {"message": "Resource not accessible by personal access token" if facts[branch]["permission"] else
                    "Upgrade to GitHub Pro or make this repository public to enable this feature."}
    elif endpoint.startswith(prefix + "/branches/"):
        branch = unquote(endpoint.split("/branches/", 1)[1])
        body = {"name": branch, "protected": facts[branch]["protected"],
                "commit": {"sha": git(primary, "ls-remote", "origin", "refs/heads/" + branch).split()[0]}}
    elif endpoint.startswith(prefix + "/pulls?"):
        branch = parse_qs(urlparse(endpoint).query)["head"][0].split(":", 1)[1]
        body = facts[branch]["prs"]
    else:
        raise ValueError("unsupported fixture provider endpoint")
    print(f"HTTP/2.0 {code}\nx-ratelimit-remaining: 4999\n\n" + json.dumps(body))
    return 0 if code == 200 else 1


if __name__ == "__main__":
    if sys.argv[1] == "--gh":
        raise SystemExit(gh_response(Path(sys.argv[2]), sys.argv[3]))
    elif sys.argv[1] == "--app":
        raise SystemExit(app(Path(sys.argv[2]), sys.argv[3:]))
    elif sys.argv[1] == "--write":
        write_bookkeeping(Path(sys.argv[2]), sys.argv[3])
    else:
        prepare(Path(sys.argv[1]))
