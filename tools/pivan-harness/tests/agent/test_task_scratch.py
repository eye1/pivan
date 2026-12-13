import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[4]
AGENT = ROOT / "tools/pivan-harness/runtime/agent"
sys.path.insert(0, str(AGENT))
import task_scratch as policy


def task(ws, identity="E0005-epic/T0001-task", status="✅ Done"):
    path = ws / "epics" / identity
    path.mkdir(parents=True)
    (path / "checklist.md").write_text(f"## Status: {status}\n")
    (path / "tmp").mkdir()
    (path / "tmp/evidence.txt").write_text("intentional disposable evidence")
    return path


@pytest.fixture
def probes():
    pass

def test_resolution_is_id_only_and_isolated(tmp_path):
    one = task(tmp_path, "E0005-first/T0001-task with spaces")
    two = task(tmp_path, "E0006-second/T0001-other slug")
    assert policy.task_scratch_path(one) == tmp_path / "scratch.noindex/E0005/T0001"
    assert policy.task_scratch_path(two) == tmp_path / "scratch.noindex/E0006/T0001"
    assert not (tmp_path / "scratch.noindex").exists()
    with pytest.raises(ValueError):
        policy.task_scratch_path(one, tmp_path / "other")
    with pytest.raises(ValueError):
        policy.task_scratch_path(tmp_path / "task")


@pytest.mark.parametrize("mask", [0o000, 0o022, 0o077])
def test_new_leaf_is_private_without_changing_umask(tmp_path, mask):
    path = task(tmp_path)
    scratch = tmp_path / "scratch.noindex/E0005/T0001"
    script = """
import os, stat, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
from task_scratch import task_scratch_path
mask = int(sys.argv[3])
os.umask(mask)
scratch = task_scratch_path(sys.argv[2], create=True)
assert stat.S_IMODE(scratch.stat().st_mode) == 0o700
assert os.umask(mask) == mask
print(scratch)
"""
    result = subprocess.run([sys.executable, "-c", script, str(AGENT), str(path), str(mask)],
                            text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == str(scratch)


def test_public_cli_creates_private_scratch(tmp_path):
    ws = tmp_path / "workspace with spaces"
    path = task(ws)
    (ws / "AGENTS.md").write_text("# Fixture rules\n")
    (ws / "README.md").write_text("# Fixture workspace\n")
    scratch = ws / "scratch.noindex/E0005/T0001"
    cli = ROOT / "tools/pivan-harness/cli.py"
    result = subprocess.run(
        [sys.executable, "-c", "import os,sys; os.umask(0); os.execv(sys.executable, [sys.executable, *sys.argv[1:]])",
         str(cli), "--workspace", str(ws), "task-scratch", "path", str(path), "--create"],
        text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert result.stdout.strip() == str(scratch)
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o700
    assert not (ws / "tmp").exists()


@pytest.mark.parametrize("mode", [0o755, 0o700])
def test_existing_leaf_parents_contents_and_alias_are_unchanged(tmp_path, mode):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    scratch.mkdir(parents=True)
    scratch.chmod(mode)
    for parent in (tmp_path, scratch.parent.parent, scratch.parent):
        parent.chmod(0o751)
    sentinel = scratch / "sentinel"
    sentinel.write_bytes(b"preserve\x00contents")
    sentinel.chmod(0o640)
    alias = scratch / "source-worktree"
    alias.symlink_to(path, target_is_directory=True)
    observed = (tmp_path, scratch.parent.parent, scratch.parent, scratch, sentinel, alias)
    before = {p: (p.lstat().st_ino, p.lstat().st_mode) for p in observed}
    for create in (False, True, True):
        assert policy.task_scratch_path(path, create=create) == scratch
        assert f"export PIVAN_TASK_SCRATCH='{scratch}'" in embedded_context(path, tmp_path)
        assert {p: (p.lstat().st_ino, p.lstat().st_mode) for p in observed} == before
        assert sentinel.read_bytes() == b"preserve\x00contents"
        assert alias.readlink() == path


def test_read_only_resolver_and_embedded_context_do_not_create_scratch(tmp_path):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    out = embedded_context(path, tmp_path)
    assert f"export PIVAN_TASK_SCRATCH='{scratch}'" in out
    assert not scratch.parent.parent.exists()


@pytest.mark.parametrize("component", ["tmp", "epic", "leaf"])
def test_redirected_scratch_preserves_external_mode_and_contents(tmp_path, component):
    ws = tmp_path / "workspace"
    path = task(ws)
    outside = tmp_path / "outside"
    outside.mkdir(mode=0o755)
    sentinel = outside / "sentinel"
    sentinel.write_bytes(b"unchanged")
    before = outside.stat(), sentinel.stat()
    link = {"tmp": ws / "scratch.noindex", "epic": ws / "scratch.noindex/E0005", "leaf": ws / "scratch.noindex/E0005/T0001"}[component]
    link.parent.mkdir(parents=True, exist_ok=True)
    link.symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path, create=True)
    assert (outside.stat(), sentinel.stat()) == before
    assert sentinel.read_bytes() == b"unchanged"
    assert list(outside.iterdir()) == [sentinel]


def test_new_leaf_preserves_existing_parent_modes(tmp_path):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    scratch.parent.mkdir(parents=True)
    parents = (tmp_path, scratch.parent.parent, scratch.parent)
    for parent in parents:
        parent.chmod(0o751)
    before = {p: (p.stat().st_ino, p.stat().st_mode) for p in parents}
    policy.task_scratch_path(path, create=True)
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o700
    assert {p: (p.stat().st_ino, p.stat().st_mode) for p in parents} == before


def test_post_creation_check_rejects_race_winning_symlink(tmp_path, monkeypatch):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    scratch.parent.mkdir(parents=True)
    outside = tmp_path / "outside"
    outside.mkdir(mode=0o755)
    before = outside.stat()
    original = Path.mkdir
    def redirect_leaf(self, *args, **kwargs):
        if self == scratch:
            self.symlink_to(outside, target_is_directory=True)
        return original(self, *args, **kwargs)
    monkeypatch.setattr(Path, "mkdir", redirect_leaf)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path, create=True)
    assert outside.stat() == before
    assert list(outside.iterdir()) == []


def test_creation_collision_and_permission_error_remain_failures(tmp_path, monkeypatch):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    scratch.parent.mkdir(parents=True)
    scratch.write_bytes(b"not a directory")
    with pytest.raises(FileExistsError):
        policy.task_scratch_path(path, create=True)
    assert scratch.read_bytes() == b"not a directory"
    scratch.unlink()
    original = Path.mkdir
    def deny_leaf(self, *args, **kwargs):
        if self == scratch:
            raise PermissionError("fixture creation denied")
        return original(self, *args, **kwargs)
    monkeypatch.setattr(Path, "mkdir", deny_leaf)
    with pytest.raises(PermissionError, match="fixture creation denied"):
        policy.task_scratch_path(path, create=True)
    assert not scratch.exists()


def test_race_winning_directory_is_not_chmodded(tmp_path, monkeypatch):
    path = task(tmp_path)
    scratch = policy.task_scratch_path(path)
    scratch.parent.mkdir(parents=True)
    original = Path.mkdir
    def concurrent_create(self, *args, **kwargs):
        if self == scratch and not self.exists():
            original(self)
            self.chmod(0o755)
        return original(self, *args, **kwargs)
    monkeypatch.setattr(Path, "mkdir", concurrent_create)
    assert policy.task_scratch_path(path, create=True) == scratch
    assert stat.S_IMODE(scratch.stat().st_mode) == 0o755


def test_missing_or_symlinked_checklist_refuses_creation(tmp_path):
    path = task(tmp_path)
    checklist = path / "checklist.md"
    checklist.unlink()
    with pytest.raises(ValueError, match="missing task checklist"):
        policy.task_scratch_path(path, create=True)
    outside = tmp_path / "outside-checklist"
    outside.write_text("## Status: ✅ Done\n")
    checklist.symlink_to(outside)
    with pytest.raises(ValueError, match="symlinked task checklist"):
        policy.task_scratch_path(path, create=True)
    assert not (tmp_path / "scratch.noindex").exists()


def test_root_and_task_symlink_escapes_rejected(tmp_path):
    ws = tmp_path / "workspace"
    path = task(ws)
    outside = tmp_path / "outside"
    outside.mkdir()
    (ws / "scratch.noindex").symlink_to(outside, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path, create=True)
    assert list(outside.iterdir()) == []
    (ws / "scratch.noindex").unlink()
    original = path.with_name("T0001-original")
    path.rename(original)
    path.symlink_to(original, target_is_directory=True)
    with pytest.raises(ValueError, match="symlink"):
        policy.task_scratch_path(path)


def embedded_context(path, ws):
    rust = ROOT / "src-tauri/src/pi_rpc_ops/shell_context.rs"
    section = rust.read_text().split("const SOURCE_CONTEXT_PYTHON:", 1)[1].split("\n);", 1)[0]
    prefix, inline = section.split('r#"', 1)
    includes = re.findall(r'include_str!\("([^\"]+)"\)', prefix)
    script = "".join((rust.parent / relative).read_text() for relative in includes) + inline.rsplit('"#', 1)[0]
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws)}
    result = subprocess.run([sys.executable, "-I", "-B", "-", str(path)], input=script, env=env,
                            text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    return result.stdout


def test_recorded_legacy_alias_is_read_only_until_replaced_or_unprotected(tmp_path):
    path = task(tmp_path, status="🟡 In progress")
    legacy = path / "tmp"
    alias = legacy / "source-worktree"
    alias.mkdir()
    (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": [
        {"name": "pivan", "baseBranch": "main", "featureBranch": "task/one"},
    ]}))
    registry = tmp_path / "scratch.noindex/task-scratch-legacy.json"
    registry.parent.mkdir()
    identity = policy.path_identity(legacy)
    identity[0] += 1
    registry.write_text(json.dumps({"schemaVersion": 1, "workspace": str(tmp_path), "entries": {
        str(path.relative_to(tmp_path)): {"identity": identity},
    }}))
    original = registry.read_bytes()
    assert policy.legacy_scratch_diagnostics(path) == []
    assert f"export PIVAN_SOURCE_WORKTREE='{alias}'" in embedded_context(path, tmp_path)
    (path / "checklist.md").write_text("## Status: ✅ Done\n")
    assert policy.legacy_scratch_diagnostics(path)
    assert "export PIVAN_SOURCE_WORKTREE=" not in embedded_context(path, tmp_path)
    (path / "checklist.md").write_text("## Status: 🟡 In progress\n")
    legacy.rename(path / "original-tmp")
    alias.mkdir(parents=True)
    assert policy.legacy_scratch_diagnostics(path)
    assert "export PIVAN_SOURCE_WORKTREE=" not in embedded_context(path, tmp_path)
    assert registry.read_bytes() == original
    assert not policy.task_scratch_path(path).exists()


def test_embedded_shell_root_precedence_legacy_fallback_and_multi_repo_reset(tmp_path, probes):
    path = task(tmp_path, status="🟡 In progress")
    (path / "tmp/source-worktree").mkdir()
    repos = [{"name": "pivan", "baseBranch": "main", "featureBranch": "task/one"}]
    (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": repos}))
    assert "export PIVAN_SOURCE_WORKTREE=" not in embedded_context(path, tmp_path)
    scratch = policy.task_scratch_path(path, create=True)
    (scratch / "source-worktree").mkdir()
    out = embedded_context(path, tmp_path)
    assert f"export PIVAN_SOURCE_WORKTREE='{scratch}/source-worktree'" in out
    assert f"export PIVAN_TASK_SCRATCH='{scratch}'" in out
    repos.append({"name": "workspace", "featureBranch": "task/two"})
    (path / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": repos}))
    (scratch / "source-worktrees/pivan").mkdir(parents=True)
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_WORKTREE=" not in out
    (scratch / "source-worktrees/workspace").mkdir()
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_REPO_COUNT='2'" in out
    assert "export PIVAN_SOURCE_REPO_2_NAME='workspace'" in out
    (path / "kanban.json").write_text("malformed")
    out = embedded_context(path, tmp_path)
    assert "export PIVAN_SOURCE_REPO_COUNT='0'" in out
    assert "export PIVAN_SOURCE_WORKTREE=" not in out
