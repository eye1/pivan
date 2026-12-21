import importlib.util
from pathlib import Path
import sys

import pytest
from harness_kit import build_task, build_workspace, run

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
            assert run(command, workspace=tmp_path).returncode == 23
    assert run(command, workspace=tmp_path).returncode == 0
    assert tmp_path.stat().st_ino == identity
    assert list(tmp_path.iterdir()) == []
    with fence.admission(tmp_path, exclusive=True):
        with pytest.raises(fence.AdmissionBusy):
            with fence.admission(tmp_path):
                pass


def test_symlinked_state_cannot_redirect_generation_writes(tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    (tmp_path / "scratch.noindex").symlink_to(outside, target_is_directory=True)
    with fence.admission(tmp_path):
        pass
    with pytest.raises(OSError):
        fence.invalidate(tmp_path)
    assert list(outside.iterdir()) == []


def test_replaced_workspace_identity_and_alias_root_are_rejected(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    with fence.admission(root) as fd:
        fence.verify_admission(root, fd)
        moved = tmp_path / "moved"
        root.rename(moved)
        root.mkdir()
        with pytest.raises(ValueError):
            fence.verify_admission(root, fd)
        assert root.stat().st_ino != moved.stat().st_ino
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
    epic = build_workspace(tmp_path, "E0005-demo")
    task = build_task(epic / "T0001-example", status="✅ Done", items=(("x", "Fixture work complete."),))
    fence.invalidate(tmp_path, task)
    first = fence.revisions(tmp_path, task)
    fence.invalidate(tmp_path, task)
    second = fence.revisions(tmp_path, task)
    assert first[0]["token"] != second[0]["token"]
    assert not (tmp_path / "scratch.noindex/E0005/T0001").exists()


def test_maintenance_holder_crash_releases_admission_and_sweep(tmp_path):
    import subprocess
    code = """
import os, sys
sys.path.insert(0, sys.argv[1])
from task_resource_fence import maintenance
with maintenance(sys.argv[2]):
    print('held', flush=True)
    sys.stdin.readline()
    os._exit(9)
"""
    with subprocess.Popen([sys.executable, "-I", "-c", code, str(MODULE.parent), str(tmp_path)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE) as child:
        assert child.stdout.readline() == b"held\n"
        with pytest.raises(fence.AdmissionBusy):
            with fence.maintenance(tmp_path):
                pass
        with fence.admission(tmp_path):
            pass
        child.communicate(b"exit\n", timeout=60)
        assert child.returncode == 9
    with fence.maintenance(tmp_path) as directory:
        fence.verify_maintenance(tmp_path, directory)


def test_inherited_admission_must_be_the_shared_workspace_lease(tmp_path, monkeypatch):
    import os
    fd = os.open(tmp_path, os.O_RDONLY | os.O_DIRECTORY)
    try:
        monkeypatch.setenv("PIVAN_RESOURCE_FENCE_FD", str(fd))
        with fence.admission(tmp_path, exclusive=True):
            assert not fence.inherited_admission(tmp_path)
        assert fence.inherited_admission(tmp_path)
        with pytest.raises(fence.AdmissionBusy):
            with fence.admission(tmp_path, exclusive=True):
                pytest.fail("cleanup admitted over an inherited pin")
        other = tmp_path / "other"
        other.mkdir()
        assert not fence.inherited_admission(other)
    finally:
        os.close(fd)
