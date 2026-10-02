"""Scoped-idle receipts do not waive admission or unknown/orphan protection."""
import json
import os
import subprocess
import sys
import select
from datetime import timedelta

import pytest

from test_task_retention import retention, workspace, NOW, git
from test_task_retention_worktrees import resources
import task_retention_scheduled_worktrees as worktrees

REAL_LIVE_USE = retention.live_use
REAL_PARTICIPANT = retention.participant_conflict
REAL_COMMAND = retention.command
import task_retention_processes as processes
from task_resource_fence import admission, state_directory
from task_scratch import path_identity

GROUP = os.getpgrp() + 1000000
BIRTH = "Tue Sep 29 12:00:00 2026"


def scoped(root, task, *, idle=True):
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    with state_directory(root, create=True):
        path = root / "tmp/.pivan-maintenance/participant-scoped.json"
        path.write_text(json.dumps({"schemaVersion": 2,
            "workspaceIdentity": path_identity(root)[:2], "processGroup": GROUP,
            "leaderStart": BIRTH, "idle": idle,
            "tasks": [{"path": str(task.relative_to(root)), "identity": path_identity(task)[:2]}]}))
    return path


def probe(*, leader=True, birth=BIRTH, helper=False):
    def run(args):
        if args[:2] == ["ps", "-p"]:
            return birth + "\n" if leader else ""
        return (f"{os.getpid()} 1 {os.getpgrp()} python\n"
                + (f"{GROUP} 1 {GROUP} node /pi-coding-agent/dist/cli.js --mode rpc\n" if leader else "")
                + (f"{GROUP+1} 1 {GROUP} /bin/sleep 100\n" if helper or not leader else ""))
    return run


def test_only_proven_unrelated_scoped_idle_group_is_excluded(workspace):
    root, task, _ = workspace
    other = task.parent / "T0002-other"
    other.mkdir()
    scoped(root, other)
    assert processes.conflict(root, probe(), None, task=task) is None
    assert processes.conflict(root, probe(), None, task=other)
    # No target means no authority to exclude a live participant globally.
    assert processes.conflict(root, probe(), None)


@pytest.mark.parametrize("case", ["active", "orphan", "recycled", "replacement", "legacy", "helper"])
def test_unknown_or_relevant_group_is_preserved(workspace, case):
    root, task, _ = workspace
    other = task.parent / "T0002-other"
    other.mkdir()
    path = scoped(root, other, idle=case != "active")
    if case == "replacement":
        other.rename(other.with_name("old"))
        other.mkdir()
    if case == "legacy":
        data = json.loads(path.read_text())
        data["schemaVersion"] = 1
        path.write_text(json.dumps(data))
    assert processes.conflict(root, probe(leader=case != "orphan",
        birth="different process" if case == "recycled" else BIRTH, helper=case == "helper"), None, task=task)


def test_late_native_acquisition_is_excluded_through_effect(workspace):
    root, _, scratch = workspace
    code = ("import os,fcntl,sys; fd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECTORY); "
            "fcntl.flock(fd,fcntl.LOCK_SH|fcntl.LOCK_NB); "
            "open(sys.argv[2],'w').write('acquired')")
    sentinel = scratch / "late-acquisition"
    with admission(root, exclusive=True):
        child = subprocess.run([sys.executable, "-c", code, str(root), str(sentinel)],
                               capture_output=True, timeout=10)
        assert child.returncode != 0
        assert not sentinel.exists()
    child = subprocess.run([sys.executable, "-c", code, str(root), str(sentinel)],
                           capture_output=True, timeout=10)
    assert child.returncode == 0
    assert sentinel.read_text() == "acquired"


def test_live_unrelated_holder_and_late_acquisition_during_real_git_removal(resources, monkeypatch):
    """Controlled process-table fixture; real kernel identity, leases and Git effects.

    Project only the fixture's processes (not host apps) into the OS probe port.
    Do not replace participant classification, target file-use, or admission.
    """
    root, task, scratch, primary, path, _ = resources
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "independent holder binding")
    script = """import fcntl,os,sys
fd=os.open(sys.argv[1],os.O_RDONLY|os.O_DIRECTORY)
print('ready',flush=True)
for line in sys.stdin:
    try:
        fcntl.flock(fd,fcntl.LOCK_SH|fcntl.LOCK_NB)
        print('admitted',flush=True)
        fcntl.flock(fd,fcntl.LOCK_UN)
    except BlockingIOError:
        print('busy',flush=True)
"""
    child = subprocess.Popen([sys.executable, "-u", "-c", script, str(root)],
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, start_new_session=True)
    def line():
        assert select.select([child.stdout], [], [], 10)[0], "fixture child did not respond"
        return child.stdout.readline().strip()
    try:
        assert line() == "ready"
        birth = retention.command(["ps", "-p", str(child.pid), "-o", "lstart="]).strip()
        receipt = scoped(root, other)
        data = json.loads(receipt.read_text())
        data.update(processGroup=child.pid, leaderStart=birth)
        receipt.write_text(json.dumps(data))
        def fixture_probe(args):
            if args[:2] == ["ps", "-axo"]:
                return REAL_COMMAND(["ps", "-p", f"{os.getpid()},{child.pid}",
                                     "-o", "pid=,ppid=,pgid=,command="])
            if args[0] == "lsof":
                # Fixture actor pins only workspace admission, never a target.
                # Model the isolated file table without requiring host lsof on CI.
                return f"p{os.getpid()}\np{child.pid}\nf3\nn{root}\n"
            return REAL_COMMAND(args)
        monkeypatch.setattr(retention, "command", fixture_probe)
        monkeypatch.setattr(retention, "participant_conflict", REAL_PARTICIPANT)
        monkeypatch.setattr(retention, "live_use", REAL_LIVE_USE)
        local_refs = git(primary, "show-ref")
        remote_refs = git(primary, "ls-remote", "--refs", "origin")
        retention.sweep(root, apply=True, now=NOW)
        original = worktrees.remove
        effects = []
        def remove(*args, **kwargs):
            child.stdin.write("acquire\n")
            child.stdin.flush()
            assert line() == "busy"  # Exclusion across final proof AND real effect.
            assert child.poll() is None
            effects.append(str(path))
            return original(*args, **kwargs)
        monkeypatch.setattr(worktrees, "remove", remove)
        result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
        assert result["counts"]["deleted"] == 1, result
        assert effects == [str(path)]
        assert not path.exists() and not scratch.exists()
        assert (task / "checklist.md").exists() and primary.exists()
        assert git(primary, "show-ref") == local_refs
        assert git(primary, "ls-remote", "--refs", "origin") == remote_refs
        child.stdin.write("acquire\n")
        child.stdin.flush()
        assert line() == "admitted"
        assert child.poll() is None
    finally:
        child.stdin.close()
        child.wait(timeout=10)
        child.stdout.close()
