from __future__ import annotations

from datetime import datetime, timezone
import json
import os
from pathlib import Path
import time
from types import SimpleNamespace

from git_probe import run_git_probe
from kanban_transition_rules import PR_URL_RE
import task_retention as retention
import task_retention_branches as origin
import task_retention_scheduled as scheduled
from task_cleanup_configuration import load
from task_resource_fence import admission
from task_retention_worktrees import PlanningClaims

DETAIL_LIMIT = 12
PROBE_SECONDS = 12
FILES = "Uncommitted files"
COMMITS = "Commits not on an origin branch"
PRS = "Open PRs backed by this origin branch"
PR_QUERY = """
query($owner: String!, $repo: String!, $ref: String!) {
  repository(owner: $owner, name: $repo) {
    ref(qualifiedName: $ref) {
      target { oid }
      associatedPullRequests(states: [OPEN], first: 100) {
        totalCount
        nodes { url }
      }
    }
  }
}
"""


def local_files(budget, target):
    if origin.git(budget, target, "rev-parse", "--show-toplevel") != str(target):
        raise ValueError("worktree checkout unavailable")
    result = origin.run(budget, target, "git", "-c", "core.fsmonitor=false", "status", "--porcelain=v1",
                        "--untracked-files=all", "--ignored=matching")
    return result.stdout.splitlines()


def unpublished_commits(budget, target, primary, heads_by_primary):
    if primary not in heads_by_primary:
        heads_by_primary[primary] = sorted(set(origin.remote_heads(budget, primary).values()))
    seen = "".join(f"^{head}\n" for head in heads_by_primary[primary])
    env = dict(os.environ, GIT_NO_LAZY_FETCH="1", GIT_NO_REPLACE_OBJECTS="1")
    result = run_git_probe(target, "rev-list", f"--max-count={DETAIL_LIMIT + 1}", "HEAD", "--stdin",
                           env=env, timeout=budget.timeout(), text=True, stdin=seen)
    if result.returncode or result.stderr:
        raise ValueError("local objects could not be compared to live origin heads")
    return result.stdout.splitlines()


def open_prs(budget, row):
    binding = budget.contexts[row["repository"]]
    owner, repo = binding["provider"].split("/", 1)
    reply = origin.run(budget, binding["primary"], "gh", "api", "graphql", "--hostname", "github.com",
                       "-f", f"query={PR_QUERY}", "-f", f"owner={owner}", "-f", f"repo={repo}",
                       "-f", f"ref={row['ref']}")
    payload = json.loads(reply.stdout)
    ref = payload["data"]["repository"]["ref"]
    if payload.get("errors") or ref["target"]["oid"] != row["head"]:
        raise ValueError("provider could not confirm the observed origin branch")
    connection = ref["associatedPullRequests"]
    urls = [node["url"] for node in connection["nodes"]]
    if connection["totalCount"] != len(urls) or not all(PR_URL_RE.fullmatch(url) for url in urls):
        raise ValueError("open PR inventory is incomplete")
    return urls


def observe(kind, resource, eligible_at, probe, *args):
    try:
        details = probe(*args)
    except origin.ERRORS:
        details = None
    return kind, resource, eligible_at, details


def worktree_risks(root, task, now, ledger, view, budget):
    key = str(task.relative_to(root))
    rows, _ = scheduled.inspect(root, now, ledger, view, tasks=view.claims, selected_task=task,
                                deadline=budget.deadline)
    if any(row["state"] == "skipped" and row.get("task") in (None, key) for row in rows):
        yield "Worktree inventory", None, None, None
    plans = [(row, view.worktree_plans[row["physicalIdentity"]][0]) for row in rows
             if row.get("resource") == "worktree" and row.get("eligibleAt")]
    for row, _ in plans:
        target = Path(row["target"])
        yield observe(FILES, str(target), row["eligibleAt"], local_files, budget, target)
    heads = {}
    for row, resource in plans:
        target = Path(row["target"])
        yield observe(COMMITS, str(target), row["eligibleAt"], unpublished_commits,
                      budget, target, resource["primary"], heads)


def branch_risks(root, task, now, ledger, view, budget):
    key = str(task.relative_to(root))
    if task not in view.claims.by_task:
        raise ValueError("task repository inventory is unavailable")
    if not view.claims.by_task[task]:
        return
    incomplete = False
    for row in origin.iter_inspect(root, now, ledger, view, budget):
        if time.monotonic() >= budget.deadline:
            raise ValueError("origin inventory timed out")
        if row.get("task") == key:
            label = f"{row['repository']} {row['ref']}"
            eligible_at = row.get("eligibleAt")
            if eligible_at:
                yield observe(PRS, label, eligible_at, open_prs, budget, row)
            else:
                yield PRS, label, None, None
        elif row["state"] == "skipped" and not row.get("ref"):
            incomplete = True
    if incomplete:
        yield PRS, None, None, None


def cancellation_risks(root, task):
    with admission(root):
        now = datetime.now(timezone.utc)
        policy = load()
        ledger = retention.read_ledger(root)
        claims = PlanningClaims(root, retention.canonical_tasks(root), reader=retention.read_task)
        view = SimpleNamespace(policy=policy, claims=claims, cancelled=retention.cancelled)
        budget = origin.Budget(view, deadline=time.monotonic() + PROBE_SECONDS)
        for kind, probe in (("Worktree inventory", worktree_risks), (PRS, branch_risks)):
            try:
                yield from probe(root, task, now, ledger, view, budget)
            except origin.ERRORS:
                yield kind, None, None, None
