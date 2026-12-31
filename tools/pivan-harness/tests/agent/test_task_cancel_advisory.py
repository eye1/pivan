from datetime import datetime, timedelta
import json
from types import SimpleNamespace

import pytest

from harness_kit import build_task, write_raw
from origin_branch_fixture import branch_fixture as branch_fixture
from retention_workspace import NOW, git, workspace as workspace
from retention_worktree_fixture import resources as resources
from task_cancel_advisory import PRS, cancellation_risks
from task_cleanup_configuration import configuration_path
from task_closure import fact
from task_retention_policy import Policy
from test_attributed_task_completion import public_finalize


@pytest.mark.parametrize("origin_available", [True, False])
def test_cancel_reports_worktree_risks_without_changing_resources(resources, origin_available):
    root, task, _, primary, worktree, metadata = resources
    build_task(task, status="🟡 In progress", metadata={"repositories": metadata["repositories"]})
    write_raw(worktree / "source.txt", "local commit\n")
    git(worktree, "commit", "-am", "not published")
    commit = git(worktree, "rev-parse", "HEAD")
    write_raw(worktree / "source.txt", "post-commit edit\n")
    write_raw(worktree / "new.txt", "untracked\n")
    if not origin_available:
        git(primary, "remote", "set-url", "origin", str(root / "no-such-origin.git"))
    policy = Policy(worktreeSeconds=10800)
    write_raw(configuration_path(), json.dumps({"schemaVersion": 1, "revision": 0, "policy": policy.as_dict()}))
    refs = git(primary, "show-ref")
    status = git(worktree, "status", "--porcelain")
    result = public_finalize(root, task, "--cancel", "--close-authorized", env={
        "HOME": str(root.parent / "cleanup-home"), "PIVAN_REPOSITORIES_ROOT": str(primary.parent),
        "PIVAN_WORKTREE_ROOT": str(worktree.parents[1]),
    })
    assert result.returncode == 0, result.stdout + result.stderr
    closed_at = fact((task / "checklist.md").read_text())[0]
    due = (datetime.fromisoformat(closed_at) + timedelta(hours=3)).isoformat().replace("+00:00", "Z")
    output = result.stdout.splitlines()
    assert f"- Uncommitted files — {worktree} (eligible from {due}):" in output, result.stdout
    assert "   M source.txt" in output and "  ?? new.txt" in output
    commit_line = f"- Commits not on an origin branch — {worktree} (eligible from {due}):"
    if origin_available:
        assert commit_line in output and f"  {commit}" in output
    else:
        assert commit_line + " unknown" in output and f"  {commit}" not in output
    assert git(primary, "show-ref") == refs
    assert git(worktree, "status", "--porcelain") == status


@pytest.mark.parametrize("provider_matches", [True, False])
def test_branch_advisory_uses_live_head_and_configured_time(branch_fixture, monkeypatch, provider_matches):
    origin, root, task, primary, _, _, _ = branch_fixture
    head = git(primary, "rev-parse", "refs/heads/t0001-feature")
    open_url = "https://github.com/example/downstream/pull/42"
    original = origin.run
    policy = Policy(originBranchSeconds=14400)
    write_raw(configuration_path(), json.dumps({"schemaVersion": 1, "revision": 0, "policy": policy.as_dict()}))

    def run(budget, cwd, *args, **kwargs):
        if args[:3] != ("gh", "api", "graphql"):
            return original(budget, cwd, *args, **kwargs)
        assert cwd == primary and "ref=refs/heads/t0001-feature" in args
        payload = {"data": {"repository": {"ref": {
            "target": {"oid": head if provider_matches else "0" * 40},
            "associatedPullRequests": {"totalCount": 1, "nodes": [{"url": open_url}]},
        }}}}
        return SimpleNamespace(stdout=json.dumps(payload))

    monkeypatch.setattr(origin, "run", run)
    due = (NOW - timedelta(days=7) + timedelta(hours=4)).isoformat().replace("+00:00", "Z")
    before = git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    findings = list(cancellation_risks(root, task))
    assert (PRS, "demo refs/heads/t0001-feature", due, [open_url] if provider_matches else None) in findings
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature") == before
