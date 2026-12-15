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
    from harness_kit import (
        build_epic, build_task, build_workspace, executable, fake_gh, init_repository,
        repository_record, task_metadata, write_kanban, write_raw,
    )
    from test_scheduled_worktrees import positive_ci
    root = root.resolve()
    root.mkdir(parents=True, exist_ok=True)
    if any(root.iterdir()):
        raise ValueError("origin fixture must be empty")
    workspace = root / "workspace"
    epic = build_workspace(workspace, "E0005-fixture")
    history_epic = build_epic(workspace, "E0001-history")
    primary = root / "repositories/demo"
    remote = init_repository(root / "origin.git", bare=True)
    for repo in (workspace, primary):
        init_repository(repo, name="Disposable origin retention", email="fixture@example.invalid")
    write_raw(workspace / ".gitignore", "scratch.noindex/\n.lock\n.test-bin/\n")
    now = datetime.now(timezone.utc).replace(microsecond=0)
    old = (now - timedelta(days=8)).isoformat()
    (primary / "source.txt").write_text("primary preserved\n")
    git(primary, "add", ".")
    git(primary, "commit", "-m", "old delivered tip", date=old)
    git(primary, "remote", "add", "origin", str(remote))
    git(primary, "push", "origin", "main")
    for bare, refs in ((remote, ['t0006-protected']),):
        patterns = '|'.join('refs/heads/' + ref + ':0000000000000000000000000000000000000000' for ref in refs)
        executable(bare / 'hooks/update', 'case "$1:$3" in ' + patterns + ') exit 1;; esac\n')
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
        task = epic / f"T{number:04d}-{label}"
        metadata = {"repositories": [repository_record("demo", feature=branch)]}
        if label in ("done", "open"):
            positive_ci(task, primary, metadata)
            if label == "done":
                history = metadata["remoteCi"]["runHistory"][0]
                history["conclusion"] = "failure"
                history["checks"][0]["conclusion"] = "failure"
                metadata["repositories"][0]["pullRequests"][0]["ci"] = "failed"
        status = "❌ Cancelled" if label == "cancelled" else "✅ Done"
        build_task(task, status=status, closed_at=old, metadata=metadata, items=(("x", "Fixture work complete."),))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
        facts[branch] = {"protected": label == "protected", "prs": [{"state": "open"}] if label == "open" else []}
    for number in range(100, 111):
        task = history_epic / f"T{number:04d}-historical-null"
        metadata = task_metadata(currentLane="Done", substate="Closed")
        metadata["ownerSession"] = "pi"
        metadata["repositories"] = [{"name": "demo", "featureBranch": None,
            "baseBranch": None if number % 2 else "origin/main",
            "deployTarget": None, "pullRequests": []}]
        metadata["historicalExecutionEvidence"] = [{"field": "featureBranch", "value": "ambiguous; retained",
            "reason": "repository association was not uniquely derivable"}]
        write_raw(task / "checklist.md", "## Status: ✅ Done\n")
        write_raw(task / "kanban.json", json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    git(primary, "branch", "t0200-late")
    facts["t0200-late"] = {"protected": False, "prs": []}
    remaining = 1500 - 18
    for group in range(30):
        task = history_epic / f"T{200 + group:04d}-backlog"
        metadata = task_metadata(currentLane="Done", substate="Closed", repositories=[])
        for index in range(min(50, remaining)):
            number = group * 50 + index
            feature = "t0200-late" if number == 0 else (
                f"absent-{number}" if number % 7 else f"invalid ref {number}")
            metadata["repositories"].append(repository_record("demo", feature=feature))
        remaining -= len(metadata["repositories"])
        write_raw(task / "checklist.md", "## Status: ✅ Done\n**Closed at:** " + old + "\n")
        write_raw(task / "kanban.json", json.dumps(metadata))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
    claimant = workspace / 'epics/E0001-history/T0100-historical-null/kanban.json'
    value = json.loads(claimant.read_text())
    value['repositories'][0]['baseBranch'] = 't0007-conflict'
    claimant.write_text(json.dumps(value))
    tasks[str(claimant.parent.relative_to(workspace))]['kanban'] = claimant.read_text()
    git(primary, "push", "origin", "main:unrelated")
    workspace_remote = init_repository(root / "workspace-origin.git", bare=True)
    executable(workspace_remote / 'hooks/update',
               'case "$1:$3" in refs/heads/t0010-protected:0000000000000000000000000000000000000000|refs/heads/t0011-permission:0000000000000000000000000000000000000000) exit 1;; esac\n')
    git(workspace, "remote", "add", "origin", str(workspace_remote))
    workspace_facts = {}
    for number, label in [(9, "workspace"), (10, "protected"), (11, "permission")]:
        branch = f"t{number:04d}-{label}"
        task = build_task(epic / f"T{number:04d}-{label}", status="✅ Done", closed_at=old,
                          metadata={"repositories": [repository_record("workspace", feature=branch)]},
                          items=(("x", "Fixture work complete."),))
        tasks[str(task.relative_to(workspace))] = {"checklist": (task / "checklist.md").read_text(),
                                                  "kanban": (task / "kanban.json").read_text()}
        workspace_facts[branch] = {"protected": label == "protected", "permission": label == "permission", "prs": []}
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "terminal fixture associations", date=old)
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
        owner = build_task(epic / f"T{number:04d}-history-owner", status="✅ Done", closed_at=old,
                           metadata={"repositories": [repository_record("demo", feature=disputed)]},
                           items=(("x", "Fixture work complete."),))
        saved = json.loads((owner / "kanban.json").read_text())
    git(workspace, "add", ".")
    git(workspace, "commit", "-m", "independent prior and conflicting ownership", date=old)
    saved["repositories"][0]["featureBranch"] = "t0013-absent-followup"
    write_kanban(owner, saved)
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
    driver = f'{shlex.quote(sys.executable)} {shlex.quote(str(Path(__file__).resolve()))}'
    adapter = executable(test_bin / "pivan-harness", f'exec {driver} --app {shlex.quote(str(root))} "$@"\n', "bash")
    adapter.chmod(0o700)
    gh = fake_gh(test_bin, f'exec {driver} --gh {shlex.quote(str(root))} "${{@: -1}}"\n', root / "gh-argv")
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
    from git_mutation_lock import COMMAND, task_folder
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
    with task_folder(task, workspace, wait=COMMAND):
        previous = path.read_text()
        value = json.loads(previous)
        if action == "claim":
            value["repositories"].append({**value["repositories"][0], "baseBranch": "t0004-open", "featureBranch": None})
        else:
            value["repositories"][0]["pullRequests"] = [{"number": 101,
                "url": "https://github.com/fixture/demo/pull/101", "state": "merged",
                "ci": f"bookkeeping observation {len(events)}", "taskLink": "T0101"}]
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
            write("claim")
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
    if not git(root / "repositories/demo", "ls-remote", "origin", "refs/heads/t0007-conflict"):
        raise ValueError("native historical ownership conflict was not preserved")
    return result


def gh_response(root, endpoint):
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
