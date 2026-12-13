import importlib
from datetime import timedelta

import pytest

from harness_kit import executable, init_repository, repository_record, write_raw
from retention_workspace import NOW, git, retention, terminal_task


def make_branch_fixture(workspace, tmp_path, monkeypatch, name="demo"):
    branches = importlib.import_module("task_retention_branches")
    root, task, scratch = workspace
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / name
    remote = tmp_path / "origin.git"
    init_repository(remote, bare=True, synchronous=True)
    init_repository(primary, name="Retention test", email="retention@example.invalid", synchronous=True)
    git(primary, "remote", "add", "origin", str(remote))
    write_raw(primary / "source.txt", "delivered\n")
    date = (NOW - timedelta(days=7)).isoformat()
    monkeypatch.setenv("GIT_COMMITTER_DATE", date)
    monkeypatch.setenv("GIT_AUTHOR_DATE", date)
    git(primary, "add", ".")
    git(primary, "commit", "-m", "old delivered tip")
    git(primary, "branch", "t0001-feature")
    git(primary, "push", "origin", "main", "t0001-feature")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(tmp_path / "worktrees"))
    metadata = terminal_task(task, NOW - timedelta(days=7), metadata={
        "repositories": [repository_record(name, feature="t0001-feature")],
    })
    git(root, "add", ".")
    git(root, "commit", "-m", "terminal branch association")
    executable(remote / "hooks/update",
               'if test "$3" = "0000000000000000000000000000000000000000" && test -f "hooks/deny-delete"; then exit 1; fi\n')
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
