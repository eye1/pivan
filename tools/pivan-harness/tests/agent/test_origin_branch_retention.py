"""Origin-only retention: disposable real Git and deterministic provider evidence."""
import hashlib
import importlib
import json
import os
import subprocess
from datetime import timedelta

import pytest

from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_rh_kanban_remote_ci import canonical


def make_branch_fixture(workspace, tmp_path, monkeypatch, name="demo"):
    branches = importlib.import_module("task_retention_branches")
    root, task, scratch = workspace
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / name
    remote = tmp_path / "origin.git"
    git(tmp_path, "init", "--bare", str(remote))
    git(tmp_path, "clone", str(remote), str(primary))
    git(primary, "config", "user.name", "Retention test")
    git(primary, "config", "user.email", "retention@example.invalid")
    git(primary, "switch", "-c", "main")
    (primary / "source.txt").write_text("delivered\n")
    date = (NOW - timedelta(days=7)).isoformat()
    monkeypatch.setenv("GIT_COMMITTER_DATE", date)
    monkeypatch.setenv("GIT_AUTHOR_DATE", date)
    git(primary, "add", ".")
    git(primary, "commit", "-m", "old delivered tip")
    git(primary, "branch", "t0001-feature")
    git(primary, "push", "origin", "main", "t0001-feature")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "worktrees"))
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["repositories"] = [{"name": name, "baseBranch": "main", "featureBranch": "t0001-feature",
                                 "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {date}\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal branch association")
    hook = remote / "hooks/update"
    hook.write_text('#!/bin/sh\nif test "$3" = "0000000000000000000000000000000000000000" && test -f "hooks/deny-delete"; then exit 1; fi\n')
    hook.chmod(0o755)
    provider = {"default_branch": "main", "protected": False, "rules": [], "prs": []}
    # Only provider transport/origin parser is faked; Git effects remain real.
    monkeypatch.setattr(branches, "provider_repository", lambda _url: "example/demo")
    def api(_budget, _primary, endpoint):
        if "/pulls?" in endpoint:
            return provider["prs"]
        if "/rules/branches/" in endpoint:
            return provider["rules"]
        if "/branches/" in endpoint:
            return {"name": "t0001-feature", "protected": provider["protected"],
                    "commit": {"sha": git(primary, "ls-remote", "origin", "refs/heads/t0001-feature").split()[0]}}
        marker = remote / "hooks/deny-delete"
        if provider["protected"] or provider["rules"]:
            marker.touch()
        return {"id": provider.get("id", 1), "full_name": "example/demo", "default_branch": provider["default_branch"]}
    monkeypatch.setattr(branches, "api", api)
    return branches, root, task, primary, remote, metadata, provider


@pytest.fixture
def branch_fixture(workspace, tmp_path, monkeypatch):
    return make_branch_fixture(workspace, tmp_path, monkeypatch)


def rows(fixture, *, apply=False, now=NOW):
    _, root, *_ = fixture
    return [row for row in retention.sweep(root, apply=apply, now=now)["items"]
            if row.get("resource") == "origin-branch"]


def test_exact_seven_days_without_worktree_or_scratch_preserves_local_heads(branch_fixture):
    _, root, task, primary, _, _, _ = branch_fixture
    # Discovery survives absent physical worktree AND absent scratch.
    scratch = root / "tmp/E0005/T0001"
    (scratch / "evidence.log").unlink()
    scratch.rmdir()
    local = git(primary, "show-ref")
    task_bytes = (task / "kanban.json").read_bytes()
    assert rows(branch_fixture, now=NOW - timedelta(microseconds=1))[0]["state"] == "retained"
    assert rows(branch_fixture)[0]["state"] == "eligible"
    assert not (root / "tmp/.pivan-maintenance").exists()
    row = rows(branch_fixture, apply=True)[0]
    assert row["state"] == "deleted", row
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert git(primary, "show-ref") == local
    assert (task / "kanban.json").read_bytes() == task_bytes
    assert git(primary, "ls-remote", "origin", "refs/heads/main")


def test_push_uses_command_only_remote_without_tracking_map(branch_fixture, monkeypatch):
    branches, _, _, primary, remote, _, _ = branch_fixture
    local = git(primary, "show-ref")
    config = (primary / ".git/config").read_bytes()
    pushes = []
    original = branches.run
    def run(budget, repo, *args, **kwargs):
        if "push" in args:
            pushes.append(args)
            transport = args[args.index("push") + 3]
            assert transport.startswith("pivan-retention-")
            assert args[args.index("-c") + 1] == f"remote.{transport}.url={remote}"
            # Only the command defines this remote, and it has no fetch map.
            assert git(primary, "remote") == "origin"
        return original(budget, repo, *args, **kwargs)
    monkeypatch.setattr(branches, "run", run)
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert len(pushes) == 1
    assert git(primary, "show-ref") == local
    assert (primary / ".git/config").read_bytes() == config
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("setting", ["url", "pushurl", "fetch", "mirror"])
def test_isolated_push_namespace_collision_preserves_all_refs(branch_fixture, setting):
    _, _, _, primary, remote, _, _ = branch_fixture
    key = hashlib.sha256(json.dumps([str(primary), str(remote), "refs/heads/t0001-feature"], sort_keys=True).encode()).hexdigest()
    git(primary, "config", f"remote.pivan-retention-{key}.{setting}", "true" if setting == "mirror" else "sentinel")
    local = git(primary, "show-ref")
    origin = git(remote, "show-ref")
    config = (primary / ".git/config").read_bytes()
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "skipped", result
    assert "namespace already configured" in result[0]["reason"]
    assert git(primary, "show-ref") == local
    assert git(remote, "show-ref") == origin
    assert (primary / ".git/config").read_bytes() == config


def test_remote_tracked_base_alias_keeps_full_proofs_and_saved_bytes(branch_fixture):
    _, root, task, primary, _, metadata, _ = branch_fixture
    metadata["repositories"][0]["baseBranch"] = "origin/main"
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "source-setup remote-tracked base")
    saved = (task / "kanban.json").read_bytes()
    local = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert git(primary, "show-ref") == local
    assert (task / "kanban.json").read_bytes() == saved


def test_remote_tracked_competing_base_still_protects_exact_feature(branch_fixture):
    _, root, task, primary, _, metadata, _ = branch_fixture
    other = task.parent / "T0002-base-claim"
    other.mkdir()
    other_metadata = json.loads(json.dumps(metadata))
    other_metadata["repositories"][0].update(baseBranch="origin/t0001-feature", featureBranch=None)
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (other / "kanban.json").write_text(json.dumps(other_metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "remote-tracked exact competing base")
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "skipped" and "shared base" in result[0]["reason"], result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("case", ["open", "protected", "rules", "default", "shared", "reopened", "disagree",
                                   "local-ahead", "checked-out", "young", "future", "unknown-provider"])
def test_unsafe_or_unknown_preserves_origin(branch_fixture, monkeypatch, tmp_path, case):
    branches, root, task, primary, _, metadata, provider = branch_fixture
    if case == "open":
        provider["prs"] = [{"state": "open"}]
    elif case == "protected":
        provider["protected"] = True
    elif case == "rules":
        provider["rules"] = [{"type": "deletion"}]
    elif case == "default":
        provider["default_branch"] = "t0001-feature"
    elif case == "shared":
        other = task.parent / "T0002-other"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "shared association")
    elif case in ("reopened", "disagree"):
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        if case == "reopened":
            metadata["currentLane"] = "Implementation"
            (task / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "reopen")
    elif case == "local-ahead":
        git(primary, "switch", "t0001-feature")
        (primary / "source.txt").write_text("unpublished\n")
        git(primary, "commit", "-am", "unpushed")
        git(primary, "switch", "main")
    elif case == "checked-out":
        git(primary, "worktree", "add", str(tmp_path / "checkout"), "t0001-feature")
    elif case in ("young", "future"):
        date = (NOW + timedelta(days=1) if case == "future" else NOW).isoformat()
        monkeypatch.setenv("GIT_COMMITTER_DATE", date)
        git(primary, "commit", "--allow-empty", "-m", "new tip")
        git(primary, "push", "origin", "main:t0001-feature")
    else:
        def unavailable(*_args):
            raise ValueError("provider unavailable")
        monkeypatch.setattr(branches, "api", unavailable)
    before = git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    result = rows(branch_fixture, apply=True)
    if case in ("open", "local-ahead", "checked-out", "young", "future"):
        # Delivery/activity and tip age are intentionally no longer vetoes.
        assert result[0]["state"] == "deleted", result
        assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    else:
        assert result and all(row["state"] != "deleted" for row in result), result
        assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature") == before
