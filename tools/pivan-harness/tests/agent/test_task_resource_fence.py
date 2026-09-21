import importlib.util
import os
from pathlib import Path
import subprocess
import sys

import pytest

MODULE = Path(__file__).resolve().parents[2] / "runtime/agent/task_resource_fence.py"
SPEC = importlib.util.spec_from_file_location("task_resource_fence", MODULE)
fence = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(fence)


def test_shared_and_exclusive_admission_are_cross_process_and_read_only(tmp_path):
    code = """
import sys
sys.path.insert(0, sys.argv[1])
from task_resource_fence import admission
try:
    with admission(sys.argv[2], exclusive=True):
        pass
except RuntimeError:
    sys.exit(23)
"""
    command = [sys.executable, "-c", code, str(MODULE.parent), str(tmp_path)]
    identity = tmp_path.stat().st_ino
    with fence.admission(tmp_path):
        with fence.admission(tmp_path):
            assert subprocess.run(command, check=False).returncode == 23
    assert subprocess.run(command, check=False).returncode == 0
    assert tmp_path.stat().st_ino == identity
    assert list(tmp_path.iterdir()) == []
    with fence.admission(tmp_path, exclusive=True):
        with pytest.raises(RuntimeError, match="busy"):
            with fence.admission(tmp_path):
                pass


def test_symlinked_state_cannot_redirect_generation_writes(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (tmp_path / "tmp").symlink_to(outside, target_is_directory=True)
    with fence.admission(tmp_path):
        pass  # Pure admission neither traverses nor creates state.
    with pytest.raises(OSError):
        fence.invalidate(tmp_path)
    assert list(outside.iterdir()) == []


def test_replaced_workspace_identity_and_alias_root_are_rejected(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    with fence.admission(root) as fd:
        root.rename(tmp_path / "moved")
        root.mkdir()
        with pytest.raises(ValueError, match="identity"):
            fence.verify_admission(root, fd)
    root.rmdir()
    root.symlink_to(tmp_path / "moved", target_is_directory=True)
    with pytest.raises(OSError):
        with fence.admission(root):
            pass


def test_direct_shell_wrapper_inherits_the_actual_workspace_inode(tmp_path):
    command = ["/bin/bash", "-c", '"$1" "$2" check "$3"', "fence-test", sys.executable, str(MODULE), str(tmp_path)]
    assert fence.run_admitted(tmp_path, command) == 0
    assert list(tmp_path.iterdir()) == []


def test_generation_token_is_durable_and_changes_without_task_scratch(tmp_path):
    task = tmp_path / "epics/E0005-demo/T0001-example"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: ✅ Done\n")
    fence.invalidate(tmp_path, task)
    first = fence.revisions(tmp_path, task)
    fence.invalidate(tmp_path, task)
    second = fence.revisions(tmp_path, task)
    assert first[0]["token"] != second[0]["token"]
    assert not (tmp_path / "tmp/E0005/T0001").exists()
