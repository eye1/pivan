from datetime import timedelta
import os
import time
from types import SimpleNamespace

import pytest
from retention_workspace import NOW, retention
from test_disposable_retention import closed
import system_temp_cleanup as cleanup

CUTOFF = time.time_ns() - 86400 * 1_000_000_000


@pytest.fixture
def temp_root(tmp_path, monkeypatch):
    root = tmp_path / "private-tmp"
    root.mkdir(mode=0o700)
    monkeypatch.setenv("TMPDIR", str(root) + "/")
    return root


def set_age(path, mtime_ns=CUTOFF - 1_000_000_000):
    os.utime(path, ns=(mtime_ns, mtime_ns), follow_symlinks=False)
    return path


def file(root, name, mtime_ns=CUTOFF - 1_000_000_000):
    path = root / name
    path.write_text("fixture")
    return set_age(path, mtime_ns)


def clean(**options):
    return cleanup.clean(CUTOFF, options.pop("cancelled", lambda: False), **options)


def test_only_old_allowlisted_entries_and_never_link_targets(temp_root, tmp_path):
    old = temp_root / "pivan-tree"
    old.mkdir()
    nested = old / "nested"
    nested.mkdir()
    file(nested, "recent", CUTOFF + 1_000_000_000)
    target = tmp_path / "outside"
    target.mkdir()
    outside = file(target, "untouched")
    (nested / "alias").symlink_to(target, target_is_directory=True)
    set_age(old)
    alias = temp_root / "pivan-old-link"
    alias.symlink_to(target, target_is_directory=True)
    set_age(alias)
    other = file(temp_root, "pi-claude-code-old")
    excluded = file(temp_root, "pivan-pi-rpc-image-attachments")
    foreign = file(temp_root, "other-pivan-old")
    young = file(temp_root, "pivan-young", CUTOFF + 1_000_000_000)
    boundary = file(temp_root, "pivan-boundary", CUTOFF)

    report = clean()
    assert report == {"removed": 6, "keptYoung": 2, "skipped": 1, "errors": 0,
                      "capped": False, "cancelled": False, "reason": None}
    assert not old.exists() and not alias.is_symlink() and not other.exists()
    assert all(path.exists() for path in (outside, excluded, foreign, young, boundary))


@pytest.mark.parametrize("kind", ["unset", "relative", "symlink", "not-private", "foreign-owner"])
def test_unsafe_root_retains_entries(temp_root, monkeypatch, kind):
    old = file(temp_root, "pivan-old")
    if kind == "unset":
        monkeypatch.delenv("TMPDIR")
    elif kind == "relative":
        monkeypatch.setenv("TMPDIR", "private-tmp")
    elif kind == "symlink":
        alias = temp_root.with_name("alias")
        alias.symlink_to(temp_root, target_is_directory=True)
        monkeypatch.setenv("TMPDIR", str(alias) + "/")
    elif kind == "not-private":
        temp_root.chmod(0o750)
    elif kind == "foreign-owner":
        monkeypatch.setattr(cleanup.os, "getuid", lambda: temp_root.stat().st_uid + 1)
    report = clean()
    assert report["skipped"] == 1 and "TMPDIR" in report["reason"]
    assert old.exists()


def test_foreign_entry_does_not_stop_siblings(temp_root, monkeypatch):
    foreign = file(temp_root, "pivan-foreign")
    other = file(temp_root, "pivan-old")
    real_stat = os.stat

    def pretend_foreign(path, *args, **kwargs):
        info = real_stat(path, *args, **kwargs)
        if path == foreign.name and kwargs.get("dir_fd") is not None:
            return SimpleNamespace(st_uid=info.st_uid + 1)
        return info

    monkeypatch.setattr(cleanup.os, "stat", pretend_foreign)
    report = clean()
    assert report["errors"] == 1 and report["removed"] == 1
    assert foreign.exists() and not other.exists()


@pytest.mark.parametrize("change", ["replacement", "modified"])
def test_changed_candidate_is_skipped_before_unlink(temp_root, monkeypatch, change):
    victim = file(temp_root, "pivan-old")
    actual = cleanup.TempPass.remove

    def remove(pass_, directory, name, *args, **kwargs):
        if name == victim.name:
            if change == "replacement":
                victim.rename(temp_root / "original")
                file(temp_root, victim.name)
            else:
                set_age(victim, CUTOFF + 1_000_000_000)
        return actual(pass_, directory, name, *args, **kwargs)

    monkeypatch.setattr(cleanup.TempPass, "remove", remove)
    report = clean()
    assert report["skipped"] == 1 and report["removed"] == 0
    assert victim.exists()


def test_removal_cap_and_next_run(temp_root):
    paths = [file(temp_root, f"pivan-old-{index}") for index in range(5)]
    first = clean(max_removals=2)
    assert first["capped"] and first["removed"] == 2
    assert sum(path.exists() for path in paths) == 3
    assert clean(max_removals=4)["removed"] == 3
    assert not any(path.exists() for path in paths)


def test_compile_cache_is_one_level_and_prunes_empty_versions(temp_root, tmp_path):
    cache = temp_root / "node-compile-cache"
    old_version = cache / "old-version"
    old_version.mkdir(parents=True)
    old = file(old_version, "chunk")
    version = cache / "version"
    version.mkdir()
    directory = version / "not-a-regular-file"
    directory.mkdir()
    nested = file(directory, "old")
    young = file(version, "hot", CUTOFF + 1_000_000_000)
    expired = file(version, "old")
    root_file = file(cache, "outside-version")
    external = file(tmp_path, "external")
    alias = version / "alias"
    alias.symlink_to(external)
    (cache / "version-alias").symlink_to(tmp_path, target_is_directory=True)

    report = clean()
    assert report["removed"] == 3 and report["keptYoung"] == 1 and report["skipped"] == 4
    assert not old.exists() and not old_version.exists() and not expired.exists()
    assert all(path.exists() for path in (young, root_file, external, alias, nested))


def test_compile_cache_root_symlink_is_preserved(temp_root, tmp_path):
    version = tmp_path / "external-cache/version"
    version.mkdir(parents=True)
    old = file(version, "old")
    (temp_root / "node-compile-cache").symlink_to(version.parent, target_is_directory=True)
    assert clean()["removed"] == 0
    assert old.exists()


def test_time_budget_and_cancellation_during_effects(temp_root, monkeypatch):
    paths = [file(temp_root, f"pivan-old-{index}") for index in range(3)]
    assert clean(max_seconds=0)["capped"]
    assert all(path.exists() for path in paths)
    stopped = False
    original = cleanup.os.unlink

    def unlink(*args, **kwargs):
        nonlocal stopped
        original(*args, **kwargs)
        stopped = True

    monkeypatch.setattr(cleanup.os, "unlink", unlink)
    result = clean(cancelled=lambda: stopped)
    assert result["cancelled"] and not result["capped"] and result["removed"] == 1
    assert sum(path.exists() for path in paths) == 2


def test_scheduled_apply_only_and_temp_failure_does_not_fail_task_cleanup(workspace, temp_root, monkeypatch):
    root, task, scratch = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(days=8)))
    old = file(temp_root, "pivan-old")
    observed = retention.sweep(root, now=NOW)
    assert "systemTemp" not in observed and scratch.exists() and old.exists()

    def fail(*args):
        assert not scratch.exists()
        raise OSError("temp pass failure")

    monkeypatch.setattr(cleanup, "clean", fail)
    result = retention.sweep(root, apply=True, now=NOW, app_pid=os.getppid())
    assert result["systemTemp"]["errors"] == 1
    assert result["counts"]["failed"] == 0 and result["counts"]["deleted"] == 1
    assert not scratch.exists() and old.exists()
