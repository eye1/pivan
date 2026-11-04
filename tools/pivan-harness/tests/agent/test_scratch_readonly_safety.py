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
    original_info = package.stat()
    original_content = license.read_bytes()

    def unexpected_mutation(*_args, **_kwargs):
        pytest.fail("permission preparation/deletion must not run on a mismatched directory")

    monkeypatch.setattr(safety, "prepare_scheduled_directory", unexpected_mutation)
    monkeypatch.setattr(os, "unlink", unexpected_mutation)
    monkeypatch.setattr(os, "rmdir", unexpected_mutation)

    def raced_open(name, *args, **kwargs):
        fd = original_open(name, *args, **kwargs)
        try:
            if name == "jws":
                if damage == "replacement":
                    # Darwin may require the moved directory itself to be writable.
                    # Stage only our fixture, then restore it before the guard runs.
                    package.parent.chmod(0o755)
                    try:
                        os.fchmod(fd, 0o755)
                        package.rename(saved)
                        package.mkdir(mode=0o555)
                        package.chmod(0o555)  # Independent of the test user's umask.
                    finally:
                        os.fchmod(fd, 0o555)
                        package.parent.chmod(0o555)
                    opened = os.fstat(fd)
                    assert (opened.st_dev, opened.st_ino) == (original_info.st_dev, original_info.st_ino)
                    assert package.stat().st_ino != opened.st_ino
                    assert stat.S_IMODE(opened.st_mode) == 0o555
                    assert stat.S_IMODE(package.stat().st_mode) == 0o555
                else:
                    original_fstat = os.fstat
                    def changed_device(descriptor):
                        info = original_fstat(descriptor)
                        return (SimpleNamespace(st_dev=info.st_dev + 1, st_ino=info.st_ino)
                                if descriptor == fd else info)
                    monkeypatch.setattr(os, "fstat", changed_device)
        except BaseException:
            os.close(fd)  # Production has not received the descriptor yet.
            raise
        return fd

    parent = original_open(package.parent, retention.DIRECTORY_FLAGS)
    monkeypatch.setattr(os, "open", raced_open)
    refusal = ("directory replaced before scheduled preparation" if damage == "replacement"
               else "directory changed while opening")
    try:
        with pytest.raises(ValueError, match=f"^{refusal}$"):
            safety.remove_tree_at(parent, "jws", original_info.st_dev,
                                  prepare_readonly_directories=True)
        assert stat.S_IMODE(package.stat().st_mode) == 0o555
        assert stat.S_IMODE(package.parent.stat().st_mode) == 0o555
        retained = saved if damage == "replacement" else package
        assert retained.stat().st_ino == original_info.st_ino
        assert stat.S_IMODE(retained.stat().st_mode) == 0o555
        assert stat.S_IMODE((retained / "LICENSE").stat().st_mode) == 0o444
        assert (retained / "LICENSE").read_bytes() == original_content
        if damage == "replacement":
            assert package.stat().st_ino != original_info.st_ino
            assert list(package.iterdir()) == []
    finally:
        os.close(parent)
        # The shared fixture tracks the original pathname, not the renamed one.
        if saved.exists():
            saved.chmod(0o755)
