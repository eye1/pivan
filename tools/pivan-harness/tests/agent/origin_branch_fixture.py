import importlib
import json
from datetime import timedelta

import pytest

from retention_workspace import NOW, git, retention


def make_branch_fixture(workspace, tmp_path, monkeypatch, name="demo"):
    from test_rh_kanban_remote_ci import canonical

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
