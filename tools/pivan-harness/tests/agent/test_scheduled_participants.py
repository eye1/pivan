"""Scheduled-only participant applicability; scratch/manual fences stay separate."""
import os
from datetime import timedelta

import pytest

from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_scheduled_worktrees import positive_ci
from test_terminal_worktree_retention import close
import task_retention_processes as processes
import task_resource_fence as fence

LIVE_USE = retention.worktree_live_use


def snapshot(command, files="", *, include_participant=True):
    def probe(args):
        if args[0] == "ps":
            return f"{os.getpid()} 0 {os.getpgrp()} fixture\n99 1 99 {command}\n"
        assert args in (["lsof", "-nP", "-F", "n"], ["lsof", "-nP", "-F", "ftn"])
        return f"p{os.getpid()}\nn/fixture/python\n" + (f"p99\nfcwd\ntDIR\n{files}" if include_participant else "")
    return probe


@pytest.mark.parametrize("command", ["/old/Pivan --debug", "node /old/pi-coding-agent/cli.js --mode rpc",
                                     "/old/pi --mode rpc", "python /old/rh-kanban-remote-ci.py observe"])
def test_complete_unrelated_participant_is_not_a_scheduled_veto(tmp_path, command):
    probe = snapshot(command, f"n{tmp_path}-other/cwd\nn/old/program\n")
    assert processes.conflict(tmp_path, probe, None, paths=[tmp_path]) is None
    assert "uncoordinated" in processes.conflict(tmp_path, probe, None)  # scratch unchanged


@pytest.mark.parametrize("use", ["cwd", "handle", "argument"])
def test_workspace_association_remains_protected(tmp_path, use):
    command = "/old/Pivan --debug" + (f" --workspace {tmp_path}" if use == "argument" else "")
    files = f"n{tmp_path}{'/epics/task/kanban.json' if use == 'handle' else ''}\n"
    assert "uncoordinated" in processes.conflict(tmp_path, snapshot(command, files), None, paths=[tmp_path])


@pytest.mark.parametrize("files,present", [("", False), ("", True), ("nunknown (permission denied)\n", True)])
def test_missing_or_uninspectable_participant_defers(tmp_path, files, present):
    with pytest.raises(ValueError, match="ownership"):
        processes.conflict(tmp_path, snapshot("/old/Pivan --debug", files, include_participant=present), None,
                           paths=[tmp_path])


@pytest.mark.parametrize("kind", ["PIPE", "unix", "IPv4", "IPv6", "KQUEUE"])
def test_known_nonfilesystem_handles_are_not_missing_path_evidence(tmp_path, kind):
    files = f"n{tmp_path}-other\nf3\nt{kind}\nnnonfilesystem endpoint\n"
    assert processes.conflict(tmp_path, snapshot("/old/Pivan --debug", files), None, paths=[tmp_path]) is None


@pytest.mark.parametrize("entry", ["f3\ntREG\n", "f3\ntREG\nnpermission denied\n", "f3\ntUNKNOWN\n"])
def test_unproven_descriptor_still_defers_with_a_proven_unrelated_cwd(tmp_path, entry):
    with pytest.raises(ValueError, match="unproven participant"):
        processes.conflict(tmp_path, snapshot("/old/Pivan --debug", f"n{tmp_path}-other\n{entry}"), None,
                           paths=[tmp_path])


def test_probe_failure_is_not_permission(tmp_path):
    probe = snapshot("/old/Pivan --debug")
    def failed(args):
        if args[0] == "lsof":
            raise OSError("probe unavailable")
        return probe(args)
    with pytest.raises(OSError, match="unavailable"):
        processes.conflict(tmp_path, failed, None, paths=[tmp_path])


def test_scoping_does_not_discard_owned_orphan_group(tmp_path):
    with fence.state_directory(tmp_path, create=True) as directory:
        from test_task_retention_processes import receipt, GROUP
        receipt(tmp_path, directory)
        output = f"{os.getpid()} 0 {os.getpgrp()} fixture\n99 1 {GROUP} /bin/sleep 100\n"
        assert "orphan helpers" in processes.conflict(tmp_path, lambda _args: output, None, paths=[tmp_path])


@pytest.mark.parametrize("association", ["unrelated", "workspace", "target", "missing"])
def test_scheduler_integrates_scoped_proof_without_relaxing_scratch(resources, monkeypatch, association):
    root, task, scratch, primary, path, metadata = resources
    positive_ci(task, path, metadata)
    close(root, task, metadata, NOW - timedelta(hours=6))
    original = retention.command
    other = str(root) + "-other"
    files = {"unrelated": f"n{other}\n", "workspace": f"n{root}\n",
             "target": f"n{path}/source.txt\n", "missing": ""}[association]
    observed = snapshot("/old/Pivan --debug", files, include_participant=association != "missing")
    def command(args):
        return observed(args) if args[0] in ("ps", "lsof") else original(args)
    monkeypatch.setattr(retention, "command", command)
    monkeypatch.setattr(retention, "participant_conflict",
                        lambda app_pid, root: processes.conflict(root, command, app_pid))
    monkeypatch.setattr(retention, "worktree_live_use", LIVE_USE)
    refs, task_bytes = git(primary, "show-ref"), (task / "kanban.json").read_bytes()
    if association == "missing":
        with pytest.raises(ValueError, match="incomplete participant"):
            retention.sweep(root, apply=True, now=NOW)
    else:
        result = retention.sweep(root, apply=True, now=NOW)
        assert path.exists() == (association != "unrelated"), result
        assert any("uncoordinated" in row["reason"] for row in result["items"]), result
        if association == "unrelated":
            assert result["counts"]["deleted"] == 1
    assert scratch.exists()
    assert (task / "kanban.json").read_bytes() == task_bytes
    assert git(primary, "show-ref") == refs
    ledger = root / "tmp/.pivan-maintenance/retention-v1.json"
    if association == "unrelated":
        import json
        assert json.loads(ledger.read_text())["tasks"] == {}  # no scratch clock advancement
    elif association in ("workspace", "missing"):
        assert path.exists() and not ledger.exists()
