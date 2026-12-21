import os
from pathlib import Path
from unittest.mock import Mock

import pytest


@pytest.fixture
def probe_scope(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[2] / "runtime"))
    import dev_process_audit as app
    from audit_probes import CommandResult
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    return app, workspace, (tmp_path / "app-worktrees", workspace / "repos/_worktrees"), CommandResult


def process(app, cwd, command="npm run dev", pid=100, ppid=1):
    return app.ProcessInfo(pid, ppid, 100, "S", "00:00", "0.0", 2048, command,
                           cwd=str(cwd), listeners=["127.0.0.1:5173"])


def test_foreign_process_rejected_before_filesystem_or_git(probe_scope, monkeypatch):
    app, workspace, worktree_roots, _ = probe_scope
    proc = process(app, "/fixture/foreign-app/Data", "unrelated-app")
    monkeypatch.setattr(Path, "lstat", Mock(side_effect=AssertionError("foreign filesystem probe")))
    monkeypatch.setattr(app.probes, "run", Mock(side_effect=AssertionError("foreign Git probe")))
    assert app.audit_groups([proc], workspace, worktree_roots, []) == []


def test_workspace_command_does_not_authorize_probing_foreign_cwd(probe_scope, monkeypatch):
    app, workspace, worktree_roots, _ = probe_scope
    proc = process(app, "/fixture/foreign-app/Data", f"npm run dev {workspace}")
    monkeypatch.setattr(Path, "lstat", Mock(side_effect=AssertionError("foreign filesystem probe")))
    monkeypatch.setattr(app.probes, "run", Mock(side_effect=AssertionError("foreign Git probe")))
    [group] = app.audit_groups([proc], workspace, worktree_roots, [])
    assert group.bucket == "keep-production-user-owned"
    assert group.commands == []


def test_foreign_descendant_is_kept_without_probing_its_cwd(probe_scope, monkeypatch):
    app, workspace, worktree_roots, CommandResult = probe_scope
    cwd = workspace / "repo"
    cwd.mkdir()
    parent = process(app, cwd)
    child = process(app, "/fixture/foreign-app/Data", "node child.js", pid=101, ppid=100)
    run = Mock(return_value=CommandResult(1))
    monkeypatch.setattr(app.probes, "run", run)
    lstat = Path.lstat

    def owned_lstat(path):
        assert path.is_relative_to(workspace)
        return lstat(path)

    monkeypatch.setattr(Path, "lstat", owned_lstat)
    [group] = app.audit_groups([parent, child], workspace, worktree_roots, [])
    assert group.pids == [100, 101]
    assert group.bucket == "keep-production-user-owned"
    assert all(child.cwd not in entry.args[0] for entry in run.call_args_list)


def test_missing_denied_and_symlink_cwds_skip_git(probe_scope, monkeypatch):
    app, workspace, worktree_roots, _ = probe_scope
    outside = workspace.parent / "foreign"
    outside.mkdir()
    link = workspace / "escape"
    link.symlink_to(outside, target_is_directory=True)
    roots = (workspace, *worktree_roots)
    monkeypatch.setattr(app.probes, "run", Mock(side_effect=AssertionError("unexpected Git probe")))
    for cwd in (None, str(workspace / "missing"), str(link)):
        assert app.probes.git_root_for(cwd, roots) is None
    monkeypatch.setattr(Path, "lstat", Mock(side_effect=PermissionError("denied")))
    assert app.probes.git_root_for(str(workspace), roots) is None


def test_owned_cwd_bounds_git_discovery_and_rejects_foreign_result(probe_scope, monkeypatch):
    app, workspace, worktree_roots, CommandResult = probe_scope
    cwd = workspace / "repo"
    cwd.mkdir()
    roots = (workspace, *worktree_roots)
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"):
        monkeypatch.setenv(key, "/foreign")
    run = Mock(side_effect=[CommandResult(0, str(cwd)), CommandResult(1, "", "denied"), CommandResult(0, "/foreign")])
    monkeypatch.setattr(app.probes, "run", run)
    assert app.probes.git_root_for(str(cwd), roots) == cwd
    assert run.call_args.args == (["git", "-C", str(cwd), "rev-parse", "--show-toplevel"],)
    env = run.call_args.kwargs["env"]
    assert not {"GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR"} & env.keys()
    assert env["GIT_CEILING_DIRECTORIES"] == os.pathsep + str(workspace.parent)
    assert app.probes.git_root_for(str(cwd), roots) is None
    assert app.probes.git_root_for(str(cwd), roots) is None


def test_repo_pattern_reads_skip_symlinks_and_preserve_config_order(probe_scope, monkeypatch):
    app, workspace, _, _ = probe_scope
    outside = workspace.parent / "private-config.json"
    outside.write_text('{"keep_command_patterns": ["private"]}')
    current = workspace / ".pivan-dev-process-audit.json"
    current.symlink_to(outside)
    with monkeypatch.context() as patches:
        patches.setattr(Path, "read_text", Mock(side_effect=AssertionError("symlink config read")))
        _, keep, _ = app.probes.load_repo_patterns(workspace)
    assert keep == []
    current.unlink()
    current.write_text('{"keep_command_patterns": ["keep1"], "always_review_command_patterns": ["review"]}')
    (workspace / ".rh-dev-process-audit.json").write_text('{"keep_command_patterns": ["keep2"]}')
    _, keep, review = app.probes.load_repo_patterns(workspace)
    assert keep == ["keep1", "keep2"] and review == ["review"]


def test_worktree_root_environment_is_resolved_on_each_call_without_following_symlinks(probe_scope, monkeypatch):
    app, workspace, (app_root, _), _ = probe_scope
    alias = workspace / "alias"
    alias.symlink_to(app_root, target_is_directory=True)
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(alias))
    assert app.probes.worktree_root() == alias
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(app_root))
    assert app.probes.worktree_root() == app_root
