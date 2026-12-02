import json
import shutil

import pytest

import task_worktree_owner as ownership
from retention_workspace import NOW, git, retention


@pytest.fixture
def resources(workspace, tmp_path, monkeypatch, repository_seed):
    from test_rh_kanban_remote_ci import canonical

    root, task, scratch = workspace
    repositories = tmp_path / "repositories"
    repositories.mkdir()
    primary = repositories / "demo"
    remote = tmp_path / "remote.git"
    seed_primary, seed_remote = repository_seed
    shutil.copytree(seed_remote, remote)
    shutil.copytree(seed_primary, primary)
    git(primary, "remote", "set-url", "origin", str(remote))
    worktree_root = tmp_path / "worktrees"
    path = worktree_root / "demo/t0001-feature"
    path.parent.mkdir(parents=True)
    git(primary, "worktree", "add", str(path), "t0001-feature")
    monkeypatch.setenv("PIVAN_REPOSITORIES_ROOT", str(repositories))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(worktree_root))
    ownership.claim_new(path, task, created=True)
    metadata = canonical()
    metadata["currentLane"] = "Done"
    metadata["repositories"] = [{"name": "demo", "baseBranch": "main", "featureBranch": "t0001-feature",
                                 "deployTarget": None, "pullRequests": []}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW)}\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "repository association and current owner close")
    (scratch / "source-worktrees").mkdir()
    (scratch / "source-worktrees/demo").symlink_to(path, target_is_directory=True)
    (scratch / "source-worktree").symlink_to(path, target_is_directory=True)
    return root, task, scratch, primary, path, metadata
