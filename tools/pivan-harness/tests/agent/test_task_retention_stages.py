"""Two-stage effects in disposable real-Git roots; no production clock override."""
import json
from datetime import timedelta

import pytest

from test_task_retention import NOW, git, retention, workspace as retained_workspace


@pytest.fixture
def workspace(retained_workspace):
    root, task, scratch = retained_workspace
    (scratch / "evidence.pkg").unlink()
    (scratch / "evidence.log").write_text("ordinary scratch")
    return root, task, scratch


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
def test_terminal_cleanup_keeps_only_distributions_and_parents(workspace, status):
    root, task, scratch = workspace
    (task / "checklist.md").write_text(f"## Status: {status}\n")
    git(root, "add", ".")
    git(root, "commit", "--allow-empty", "-m", "terminal")
    output = scratch / "nested/output"
    output.mkdir(parents=True)
    (output / "Pivan.pkg").write_bytes(b"installer")
    bundle = output / "Pivan.app/Contents"
    bundle.mkdir(parents=True)
    (bundle / "Info.plist").write_text("bundle")
    (output / "build.log").write_text("junk")
    (scratch / "download.zip").write_bytes(b"ordinary archive")
    (scratch / "release.zip").write_bytes(b"producer output")
    (scratch / "distributions-v1.json").write_text(json.dumps({
        "schemaVersion": 1, "paths": ["release.zip"]}))
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["items"][0]["stage"] == "immediate-scratch"
    assert not (scratch / "evidence.log").exists()
    assert not (scratch / "download.zip").exists()
    assert not (output / "build.log").exists()
    for path in (output / "Pivan.pkg", bundle / "Info.plist", scratch / "release.zip"):
        assert path.exists()
    assert (task / "checklist.md").exists()
    retention.sweep(root, apply=True, now=NOW + timedelta(days=7, microseconds=-1))
    assert (scratch / "release.zip").exists()
    expired = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert expired["counts"]["deleted"] == 1
    assert not scratch.exists()


def test_ordinary_only_immediate_idempotent(workspace):
    root, _, scratch = workspace
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["counts"]["deleted"] == 1
    assert not scratch.exists()
    again = retention.sweep(root, apply=True, now=NOW)
    assert again["counts"]["retained"] == 1


@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked", "🟡 Not started"])
def test_nonterminal_never_gets_immediate_authority(workspace, status):
    root, task, scratch = workspace
    (task / "checklist.md").write_text(f"## Status: {status}\n")
    git(root, "add", ".")
    git(root, "commit", "-m", "not terminal")
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["nonterminal"] == 1
    assert (scratch / "evidence.log").exists()


@pytest.mark.parametrize("paths", [["../outside"], ["/outside"], ["missing.zip"], ["link.zip"], ["a", "a"]])
def test_ambiguous_distribution_receipt_preserves_candidate(workspace, paths):
    root, _, scratch = workspace
    (scratch / "link.zip").symlink_to(root / "outside")
    (scratch / "distributions-v1.json").write_text(json.dumps({"schemaVersion": 1, "paths": paths}))
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["skipped"] == 1
    assert (scratch / "evidence.log").exists()


def test_distribution_shaped_symlink_never_preserves_or_follows_target(workspace):
    root, _, scratch = workspace
    outside = root / "outside"
    outside.mkdir()
    (outside / "keep").write_text("protected")
    (scratch / "Pivan.app").symlink_to(outside, target_is_directory=True)
    retention.sweep(root, apply=True, now=NOW)
    assert not scratch.exists()
    assert (outside / "keep").read_text() == "protected"


@pytest.mark.parametrize("change", ["reopen", "lock", "live", "cancel"])
def test_fresh_guard_stops_immediate_deletion(workspace, monkeypatch, change):
    root, task, scratch = workspace
    calls = 0

    def live(*_):
        nonlocal calls
        calls += 1
        if calls == 2:
            if change == "reopen":
                (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            elif change == "lock":
                (task / ".lock").write_text("closing tail")
            elif change == "cancel":
                retention.cancel()
            else:
                return "new active process"
        return None

    monkeypatch.setattr(retention, "live_use", live)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["failed"] == 1
    assert (scratch / "evidence.log").exists()


@pytest.mark.parametrize("change", ["receipt", "directory", "file", "repository"])
def test_selective_snapshot_races_stop_before_unlink(workspace, change):
    import os
    from task_retention_scratch import remove_at
    root, _, scratch = workspace
    nested = scratch / "nested"
    nested.mkdir()
    (nested / "log").write_text("keep on race")
    # Remove the root log so the first guard is inside the nested directory.
    (scratch / "evidence.log").unlink()
    changed = False

    def guard(_pins):
        nonlocal changed
        if changed:
            return
        changed = True
        if change == "receipt":
            (scratch / "distributions-v1.json").write_text('{}')
        elif change == "directory":
            nested.rename(scratch / "moved")
            nested.mkdir()
        elif change == "file":
            (nested / "log").rename(nested / "saved")
            (nested / "log").write_text("replacement")
        else:
            (nested / ".git").write_text("new repository")

    fd = os.open(scratch.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        with pytest.raises((ValueError, OSError)):
            remove_at(fd, scratch.name, scratch.stat().st_dev, guard)
    finally:
        os.close(fd)
    expected = scratch / "moved/log" if change == "directory" else nested / "log"
    assert expected.exists()


def test_selective_traversal_excludes_only_its_exact_own_directory_pins(workspace, monkeypatch):
    import os
    from task_retention_processes import file_use
    root, _, scratch = workspace
    (scratch / "nested").mkdir()
    (scratch / "nested/log").write_text("temporary")
    observed = []

    def live(_root, task, resources, _app=None, own_pins=()):
        observed.append(tuple(own_pins))
        output = f"p{os.getpid()}\n" + "".join(f"f{10+i}\nn{path}\n" for i, path in enumerate(own_pins))
        return file_use(lambda _: output, [task, *resources], own_pins=own_pins)

    monkeypatch.setattr(retention, "live_use", live)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1
    assert (scratch, scratch / "nested") in observed
    assert not scratch.exists()


def test_retained_worktree_keeps_support_evidence_without_git_removal(workspace, monkeypatch):
    import task_retention_worktrees as worktrees
    root, _, scratch = workspace
    monkeypatch.setattr(worktrees, "associated", lambda *_: [{"path": root / "worktree"}])
    monkeypatch.setattr(worktrees, "inspect", lambda *_: pytest.fail("must not age-advance worktree"))
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["retained"] == 1
    assert "worktree" in result["items"][0]["reason"]
    assert (scratch / "evidence.log").exists()
