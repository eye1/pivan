from datetime import timedelta
import errno
import os
import stat
import subprocess
import sys

import pytest

import scratch_filesystem as safety
from retention_workspace import NOW, retention
from test_scratch_expiry import closed
from test_terminal_worktree_retention import close
from remote_ci_fixture import canonical
from task_scratch_categories import resolve


@pytest.mark.parametrize("category", [False, True])
def test_scheduled_readonly_parent_disposal(workspace, readonly_bundle, category):
    assert os.geteuid() != 0, "permission semantics require an unprivileged test user"
    root, task, scratch, _ = closed(workspace, NOW - timedelta(hours=7) if category else None)
    scratch.chmod(0o700)
    target = resolve(task, "disposable", create=True) if category else scratch
    evidence = resolve(task, "evidence", create=True)
    (evidence / "recovery.log").write_text("recovery")
    package, license = readonly_bundle(target)
    outside = root / "outside"
    outside.mkdir(mode=0o555)
    (target / "outside-alias").symlink_to(outside)
    (target / "dangling").symlink_to(root / "absent")
    assert license.stat().st_uid == package.stat().st_uid == os.geteuid()
    fd = os.open(package, retention.DIRECTORY_FLAGS)
    try:
        with pytest.raises(PermissionError) as error:
            os.unlink("LICENSE", dir_fd=fd)
        assert error.value.errno == errno.EACCES
    finally:
        os.close(fd)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1, result
    assert not target.exists()
    assert stat.S_IMODE(outside.stat().st_mode) == 0o555
    assert task.exists()
    if category:
        assert (evidence / "recovery.log").read_text() == "recovery"


def test_manual_default_keeps_readonly_parent_protection(workspace, readonly_bundle):
    _, _, scratch = workspace
    package, license = readonly_bundle(scratch)
    fd = os.open(scratch.parent, retention.DIRECTORY_FLAGS)
    try:
        with pytest.raises(PermissionError):
            safety.remove_tree_at(fd, scratch.name, scratch.stat().st_dev)
    finally:
        os.close(fd)
    assert license.exists()
    assert stat.S_IMODE(package.stat().st_mode) == 0o555


@pytest.mark.skipif(sys.platform != "darwin", reason="real macOS immutable refusal")
def test_real_partial_failure_preserves_report_and_sibling_hourly_progress(workspace, monkeypatch):
    root, task, scratch, _ = closed(workspace)
    first = scratch / "removed-first"
    first.write_text("partial removal")
    protected = scratch / "protected"
    protected.write_text("preserved")
    os.chflags(protected, stat.UF_IMMUTABLE)
    sibling = task.parent / "T0002-sibling"
    sibling.mkdir()
    close(root, sibling, canonical(), NOW - timedelta(days=8))
    other = root / "scratch.noindex/E0005/T0002"
    other.mkdir()
    (other / "temporary").write_text("expired")
    original_listdir = os.listdir
    inode = scratch.stat().st_ino
    def ordered(path):
        names = original_listdir(path)
        if isinstance(path, int) and os.fstat(path).st_ino == inode:
            return sorted(names, key=lambda name: (name != "removed-first", name))
        return names
    monkeypatch.setattr(os, "listdir", ordered)
    try:
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["counts"]["failed"] == result["counts"]["deleted"] == 1, result
        assert not first.exists() and protected.exists() and not other.exists()
        failed = [row for row in retention.read_ledger(root)["reports"] if row.get("state") == "failed"]
        assert failed and failed[-1]["failureCause"] == "permission"
    finally:
        os.chflags(protected, 0)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert result["counts"]["deleted"] == 1 and not scratch.exists(), result
    assert failed[-1] in retention.read_ledger(root)["reports"]
    assert result["nextSweepSeconds"] == 3600


def test_sweep_report_keeps_early_failed_item_within_cap(tmp_path):
    failed = {"state": "failed", "task": "epics/E0001-example/T0001-sample", "failureCause": "permission"}
    rows = [failed] + [{"state": "retained", "index": index} for index in range(250)]
    result = retention.report(tmp_path, rows, NOW, True)
    assert result["items"] == [failed] + rows[-199:]
    assert result["counts"]["failed"] == 1
    assert result["counts"]["retained"] == 250
    assert result["omitted"] == 51


@pytest.mark.skipif(sys.platform != "darwin", reason="real macOS ACL/flags")
@pytest.mark.parametrize("protection", ["acl", "immutable"])
def test_scheduled_does_not_relax_protected_directory(workspace, readonly_bundle, protection):
    root, _, scratch, _ = closed(workspace)
    package, license = readonly_bundle(scratch)
    if protection == "acl":
        subprocess.run(["chmod", "+a", "everyone deny delete_child", str(package)], check=True)
    else:
        os.chflags(package, stat.UF_IMMUTABLE)
    try:
        result = retention.sweep(root, apply=True, now=NOW)
        assert result["counts"]["failed"] == 1, result
        assert result["items"][0]["failureCause"] == "permission"
        assert license.exists()
        assert stat.S_IMODE(package.stat().st_mode) == 0o555
    finally:
        if protection == "acl":
            subprocess.run(["chmod", "-N", str(package)], check=True)
        else:
            os.chflags(package, 0)
