"""Permission preparation must not broaden descriptor/identity authority."""
import os
import stat
from types import SimpleNamespace

import pytest

from test_task_retention import workspace, retention  # noqa: F401
from test_scratch_readonly import readonly_bundle  # noqa: F401


@pytest.mark.parametrize("damage", ["foreign", "flags", "sticky", "acl", "unknown-acl"])
def test_preparation_refuses_independent_protection(workspace, readonly_bundle, monkeypatch, damage):
    _, _, scratch = workspace
    package, license = readonly_bundle(scratch)
    safety = retention.legacy_safety()
    fd = os.open(package, retention.DIRECTORY_FLAGS)
    info = os.fstat(fd)
    observed = SimpleNamespace(st_uid=info.st_uid, st_mode=info.st_mode, st_flags=0)
    if damage == "foreign":
        observed.st_uid += 1
    elif damage == "flags":
        observed.st_flags = 2
    elif damage == "sticky":
        observed.st_mode |= stat.S_ISVTX
    elif damage == "acl":
        monkeypatch.setattr(safety, "directory_has_acl", lambda _: True)
    else:
        def unavailable(_):
            raise OSError("ACL probe unavailable")
        monkeypatch.setattr(safety, "directory_has_acl", unavailable)
    try:
        with pytest.raises((ValueError, OSError)):
            safety.prepare_scheduled_directory(fd, observed)
    finally:
        os.close(fd)
    assert stat.S_IMODE(package.stat().st_mode) == 0o555
    assert stat.S_IMODE(license.stat().st_mode) == 0o444


@pytest.mark.parametrize("damage", ["replacement", "mount"])
def test_no_permission_change_on_open_identity_mismatch(workspace, readonly_bundle, monkeypatch, damage):
    _, _, scratch = workspace
    package, license = readonly_bundle(scratch)
    safety = retention.legacy_safety()
    original_open = os.open
    saved = package.with_name("original")

    def raced_open(name, *args, **kwargs):
        fd = original_open(name, *args, **kwargs)
        if name == "jws":
            if damage == "replacement":
                # Test-owned writable container for fixture substitution only.
                package.parent.chmod(0o755)
                package.rename(saved)
                package.mkdir(mode=0o555)
            else:
                original_fstat = os.fstat
                def changed_device(descriptor):
                    info = original_fstat(descriptor)
                    return (SimpleNamespace(st_dev=info.st_dev + 1, st_ino=info.st_ino)
                            if descriptor == fd else info)
                monkeypatch.setattr(os, "fstat", changed_device)
        return fd

    parent = original_open(package.parent, retention.DIRECTORY_FLAGS)
    monkeypatch.setattr(os, "open", raced_open)
    try:
        with pytest.raises(ValueError):
            safety.remove_tree_at(parent, "jws", package.stat().st_dev,
                                  prepare_readonly_directories=True)
    finally:
        os.close(parent)
        if saved.exists():
            assert stat.S_IMODE(saved.stat().st_mode) == 0o555
            assert (saved / "LICENSE").read_text() == "owned copied package fixture\n"
            saved.chmod(0o755)
    assert stat.S_IMODE(package.stat().st_mode) == 0o555
