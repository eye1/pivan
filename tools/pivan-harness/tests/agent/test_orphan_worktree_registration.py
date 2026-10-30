"""An absent physical worktree must not leave an immortal checkout blocker."""
from datetime import timedelta
import json
import os
import subprocess

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401
import task_retention_scheduled as scheduled
import task_worktree_owner as ownership
import task_retention_orphans as orphans
import task_retention_worktrees as worktrees
from worktree_paths import worktree_path
from task_scratch import path_identity


def orphan(fixture, *, retain_original_inode=False):
    _, root, task, primary, _, metadata, _ = fixture
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW)}\n")
    path = worktree_path("demo", "t0001-feature")
    path.parent.mkdir(parents=True)
    git(primary, "worktree", "add", str(path), "t0001-feature")
    ownership.claim_new(path, task, created=True)
    admin = ownership.registration(path)
    # Simulate external removal without letting Git clean its registration.
    import shutil
    if retain_original_inode:
        # Linux may immediately recycle an unlinked directory inode and has no
        # st_birthtime in path_identity. Keep the original allocated so a test
        # requiring a different physical identity actually creates one.
        path.rename(path.with_name(path.name + "-original-inode"))
    else:
        shutil.rmtree(path)
    return root, task, primary, path, admin, metadata


def test_orphan_discovered_and_reconciled_before_independent_origin_deletion(branch_fixture):
    root, task, primary, path, admin, metadata = orphan(branch_fixture)
    refs = git(primary, "show-ref")
    task_bytes = (task / "kanban.json").read_bytes()
    blocked = rows(branch_fixture)
    assert blocked[0]["state"] == "retained"  # Current young closure, not a checkout veto.
    resources, failures = scheduled.associated(root, task, metadata, {})
    assert not failures
    assert [str(item["path"]) for item in resources] == [str(path)]
    first = retention.sweep(root, apply=True, now=NOW)
    assert admin.exists(), first  # Current owner closure is not six hours old.
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    registration = next(row for row in result["items"] if row.get("resource") == "worktree-registration")
    assert registration["state"] == "deleted", result
    assert registration["removedRegistrationCount"] == 1
    assert "removedWorktreeCount" not in registration
    assert not admin.exists() and not path.exists()
    assert any(row.get("resource") == "origin-branch" and row["state"] == "retained" for row in result["items"]), result
    later = rows(branch_fixture, apply=True, now=NOW + timedelta(days=7))
    assert later[0]["state"] == "deleted", later
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert git(primary, "show-ref") == refs
    assert (task / "kanban.json").read_bytes() == task_bytes
    assert json.loads(task_bytes) == metadata
    again = retention.sweep(root, apply=True, now=NOW + timedelta(hours=7))
    assert not any(row.get("resource") == "worktree-registration" for row in again["items"])
    assert not list((root / "tmp/.pivan-maintenance").glob("orphan-*.guard"))


@pytest.mark.parametrize("change", ["missing-receipt", "shared", "foreign", "wrong-registration", "wrong-task", "head", "gitdir", "commondir", "target-symlink", "parent-symlink", "missing-parent", "admin-symlink", "receipt-symlink", "competitor"])
def test_uncertain_orphan_preserved(branch_fixture, change):
    root, task, primary, path, admin, metadata = orphan(branch_fixture)
    receipt_path = admin / ownership.NAME
    receipt = json.loads(receipt_path.read_text())
    if change == "missing-receipt":
        receipt_path.unlink()
    elif change in ("shared", "foreign", "wrong-registration", "wrong-task"):
        key, value = {"shared": ("exclusive", False), "foreign": ("workspace", "/foreign"),
                      "wrong-registration": ("registration", [0, 0, 0, None]),
                      "wrong-task": ("taskIdentity", [0, 0, 0, None])}[change]
        receipt[key] = value
        receipt_path.write_text(json.dumps(receipt))
    elif change in ("head", "gitdir", "commondir"):
        entry = {"head": "HEAD", "gitdir": "gitdir", "commondir": "commondir"}[change]
        (admin / entry).write_text({"head": "ref: refs/heads/main\n", "gitdir": str(path.parent / "outside/.git"), "commondir": "../../../elsewhere\n"}[change])
    elif change == "target-symlink":
        path.symlink_to(primary, target_is_directory=True)
    elif change == "parent-symlink":
        parent = path.parent
        moved = parent.with_name("moved")
        parent.rename(moved)
        parent.symlink_to(moved, target_is_directory=True)
    elif change == "missing-parent":
        path.parent.rmdir()
    elif change == "admin-symlink":
        moved = admin.with_name("outside")
        admin.rename(moved)
        admin.symlink_to(moved, target_is_directory=True)
    elif change == "receipt-symlink":
        saved = admin.parent / "outside-receipt"
        receipt_path.rename(saved)
        receipt_path.symlink_to(saved)
    else:
        other = task.parent / "T0002-other"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "exact competing claim")
    retention.sweep(root, apply=True, now=NOW)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(days=7))
    assert admin.exists(), result
    assert not any(row.get("resource") == "worktree-registration" and row["state"] == "deleted" for row in result["items"]), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("race", ["directory", "symlink", "receipt", "admin", "head", "reopen", "cancel", "late-link"])
def test_boundary_races_never_remove_replacement(branch_fixture, monkeypatch, race):
    root, task, primary, path, admin, metadata = orphan(branch_fixture)
    retention.sweep(root, apply=True, now=NOW)
    original = orphans.remove
    marker = "replacement must survive"
    def remove(*args, **kwargs):
        if race == "directory":
            path.mkdir()
            (path / "valuable").write_text(marker)
        elif race == "symlink":
            path.symlink_to(primary, target_is_directory=True)
        elif race == "receipt":
            receipt = json.loads((admin / ownership.NAME).read_text())
            receipt["exclusive"] = False
            (admin / ownership.NAME).write_text(json.dumps(receipt))
        elif race == "admin":
            saved = admin.with_name("saved")
            admin.rename(saved)
            import shutil
            shutil.copytree(saved, admin)
        elif race == "head":
            (admin / "HEAD").write_text("ref: refs/heads/main\n")
        elif race == "reopen":
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        elif race == "cancel":
            monkeypatch.setattr(retention, "_CANCELLED", True)
        elif race == "late-link":
            link = os.link
            def recreate(*args, **kwargs):
                path.mkdir()
                (path / "valuable").write_text(marker)
                return link(*args, **kwargs)
            monkeypatch.setattr(os, "link", recreate)
        return original(*args, **kwargs)
    monkeypatch.setattr(orphans, "remove", remove)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    if race == "reopen":
        assert not admin.exists(), result  # Accepted late lifecycle race.
        assert any(row.get("resource") == "worktree-registration" and row["state"] == "deleted" for row in result["items"])
    else:
        assert admin.exists(), result
        assert not any(row.get("resource") == "worktree-registration" and row["state"] == "deleted" for row in result["items"])
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    if race in ("directory", "late-link"):
        assert (path / "valuable").read_text() == marker
    elif race == "symlink":
        assert path.is_symlink()


def test_partial_effect_is_journaled_and_later_reconciled_without_ref_changes(branch_fixture, monkeypatch):
    root, task, primary, path, admin, _ = orphan(branch_fixture)
    refs = git(primary, "show-ref")
    retention.sweep(root, apply=True, now=NOW)
    unlink = os.unlink
    failed = False
    def fail_once(name, *args, **kwargs):
        nonlocal failed
        if name == "gitdir" and kwargs.get("dir_fd") is not None and not failed:
            failed = True
            raise OSError("fixture partial registration refusal")
        return unlink(name, *args, **kwargs)
    monkeypatch.setattr(os, "unlink", fail_once)
    failed_report = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert failed and admin.exists() and path.is_file(), failed_report
    assert any(row.get("resource") == "worktree-registration" and row["state"] == "failed" for row in failed_report["items"])
    assert any(row.get("resource") == "origin-branch" and row["state"] == "skipped" for row in failed_report["items"])
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=7))
    assert not admin.exists() and not path.exists(), result
    assert any(row.get("resource") == "worktree-registration" and row["state"] == "deleted" for row in result["items"]), result
    assert git(primary, "show-ref") == refs


def test_live_checkout_not_an_orphan(branch_fixture):
    root, task, primary, path, admin, metadata = orphan(branch_fixture, retain_original_inode=True)
    # Recreate a clean, different inode with the old link. No orphan proof may
    # remove that replacement, even though ordinary forced Git removal would.
    path.mkdir()
    (path / ".git").write_text(f"gitdir: {admin}\n")
    (path / "source.txt").write_text("delivered\n")
    assert path_identity(path) != json.loads((admin / ownership.NAME).read_text())["identity"]
    resources, failures = scheduled.associated(root, task, metadata, {})
    assert resources and not resources[0].get("registrationOnly")
    with pytest.raises(ValueError, match="identity changed"):
        worktrees.inspect(root, task, resources[0], scheduled=True)
    assert path.exists() and admin.exists()


@pytest.mark.parametrize("boundary", ["after-journal", "after-link", "after-admin", "after-release"])
def test_interrupted_reservation_reconciles_exact_journal(branch_fixture, monkeypatch, boundary):
    root, task, primary, path, admin, _ = orphan(branch_fixture)
    retention.sweep(root, apply=True, now=NOW)
    original_link, original_rmdir, original_unlink = os.link, os.rmdir, os.unlink
    interrupted = False
    def link(*args, **kwargs):
        nonlocal interrupted
        if boundary == "after-journal" and not interrupted:
            interrupted = True
            raise OSError("fixture interrupted before reservation")
        result = original_link(*args, **kwargs)
        if boundary == "after-link" and not interrupted:
            interrupted = True
            raise OSError("fixture interrupted after reservation")
        return result
    def rmdir(name, *args, **kwargs):
        nonlocal interrupted
        result = original_rmdir(name, *args, **kwargs)
        if boundary == "after-admin" and name == admin.name and not interrupted:
            interrupted = True
            raise OSError("fixture interrupted after registration absence")
        return result
    def unlink(name, *args, **kwargs):
        nonlocal interrupted
        result = original_unlink(name, *args, **kwargs)
        if boundary == "after-release" and str(name).endswith(".guard") and not interrupted:
            interrupted = True
            raise OSError("fixture interrupted after guard release")
        return result
    monkeypatch.setattr(os, "link", link)
    monkeypatch.setattr(os, "rmdir", rmdir)
    monkeypatch.setattr(os, "unlink", unlink)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert interrupted and any(row.get("resource") == "worktree-registration" and row["state"] == "failed" for row in result["items"]), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    next_report = retention.sweep(root, apply=True, now=NOW + timedelta(hours=7))
    assert not admin.exists() and not path.exists(), next_report
    assert not any(record.get("removalProof") for record in retention.read_ledger(root)["worktreeTerminals"].values())
    assert not list((root / "tmp/.pivan-maintenance").glob("orphan-*.guard"))
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")  # Still younger than seven days.
    assert rows(branch_fixture, apply=True, now=NOW + timedelta(days=7))[0]["state"] == "deleted"


def test_atomic_reservation_excludes_git_creator_without_touching_replacements(branch_fixture, monkeypatch):
    root, task, primary, path, admin, _ = orphan(branch_fixture)
    retention.sweep(root, apply=True, now=NOW)
    original = os.link
    observations = []
    def link(*args, **kwargs):
        result = original(*args, **kwargs)
        creator = subprocess.run(["git", "-C", str(primary), "worktree", "add", "--force", "--force", str(path), "t0001-feature"], capture_output=True, text=True)
        observations.append(creator)
        assert creator.returncode != 0 and path.is_file()
        return result
    monkeypatch.setattr(os, "link", link)
    report = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert observations and not path.exists() and not admin.exists(), report


def test_lost_reservation_stops_before_any_registration_unlink(branch_fixture, monkeypatch):
    root, task, primary, path, admin, _ = orphan(branch_fixture)
    before = orphans.tree(admin)
    retention.sweep(root, apply=True, now=NOW)
    original = os.link
    def link(*args, **kwargs):
        result = original(*args, **kwargs)
        path.unlink()
        return result
    monkeypatch.setattr(os, "link", link)
    report = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert orphans.tree(admin) == before, report
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert any(row["state"] == "failed" and "reservation lost" in row.get("reason", "") for row in report["items"])


def test_reopen_and_reclose_reset_registration_clock(branch_fixture):
    root, task, primary, path, admin, metadata = orphan(branch_fixture)
    retention.sweep(root, apply=True, now=NOW)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    metadata["currentLane"] = "Coding"
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "reopen")
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert admin.exists() and not path.exists()
    (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW + timedelta(hours=7))}\n")
    metadata["currentLane"] = "Done"
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "reclose")
    retention.sweep(root, apply=True, now=NOW + timedelta(hours=7))
    assert admin.exists()
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=13))
    assert not admin.exists(), result


def test_failed_registration_does_not_poison_sibling(branch_fixture, monkeypatch):
    root, task, primary, path, admin, metadata = orphan(branch_fixture)
    branch = "t0001-second"
    second = worktree_path("demo", branch)
    git(primary, "branch", branch, "main")
    git(primary, "push", "origin", branch)
    git(primary, "worktree", "add", str(second), branch)
    ownership.claim_new(second, task, created=True)
    second_admin = ownership.registration(second)
    import shutil
    shutil.rmtree(second)
    metadata["repositories"].append({**metadata["repositories"][0], "featureBranch": branch})
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "independent sibling")
    retention.sweep(root, apply=True, now=NOW)
    original = orphans.remove
    def remove(root, task, resource, *args, **kwargs):
        if resource["path"] == path:
            raise OSError("fixture target-local failure")
        return original(root, task, resource, *args, **kwargs)
    monkeypatch.setattr(orphans, "remove", remove)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert admin.exists() and not second_admin.exists(), result
    assert any(row.get("resource") == "worktree-registration" and row["state"] == "deleted" and row["target"] == str(second) for row in result["items"])
