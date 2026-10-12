"""Activity-independent scheduled effects; independent scratch/manual fences survive."""
from datetime import timedelta
import json

import pytest

from test_task_retention import workspace, NOW, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_terminal_worktree_retention import close
from test_scheduled_worktrees import save_task
import task_resource_fence as fence
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership
import task_retention_policy as policy


@pytest.mark.parametrize("activity", ["receipt", "probe", "shared-lease", "task-lock", "git-lock", "head", "admission", "bookkeeping", "dirty-bookkeeping", "unrelated-catalog", "unrelated-alias"])
def test_overdue_cleanup_ignores_activity_preserving_scratch(resources, monkeypatch, activity):
    root, task, scratch, primary, path, metadata = resources
    close(root, task, metadata, NOW)
    retention.sweep(root, apply=True, now=NOW)
    if activity == "receipt":
        monkeypatch.setattr(retention, "participant_conflict", lambda *_: "recycled participant PGID")
        monkeypatch.setattr(retention, "worktree_participant_conflict", lambda *_: "recycled participant PGID")
    elif activity == "probe":
        def unavailable(*_):
            raise OSError("process probe unavailable")
        monkeypatch.setattr(retention, "participant_conflict", unavailable)
        monkeypatch.setattr(retention, "worktree_live_use", unavailable)
    elif activity == "task-lock":
        (task / ".lock").write_text("retained lock")
    elif activity == "git-lock":
        (ownership.registration(path) / "locked").write_text("retained activity lock")
        (primary / ".git/index.lock").write_text("activity")
    elif activity == "head":
        (path / "source.txt").write_text("new unpushed HEAD")
        git(path, "commit", "-am", "activity")
    elif activity == "admission":
        for name in ("workspace-generation.json", "E0005-T0001-generation.json"):
            (root / "tmp/.pivan-maintenance" / name).write_text(json.dumps({"at": policy.iso(NOW + timedelta(hours=5)), "token": "activity"}))
    elif activity in ("bookkeeping", "dirty-bookkeeping"):
        with (task / "checklist.md").open("a") as stream:
            stream.write("\nNotes: incidental bookkeeping\n")
        metadata["ownerSession"] = "retained-worker-label"
        metadata["transitions"].append({"fromLane": "Done", "toLane": "Done", "at": policy.iso(NOW + timedelta(hours=5)), "reason": "bookkeeping"})
        (task / "kanban.json").write_text(json.dumps(metadata))
        if activity == "bookkeeping":
            save_task(root, task, metadata)
    elif activity in ("unrelated-catalog", "unrelated-alias"):
        other = task.parent / "T0002-unrelated"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text("broken unrelated catalog")
        if activity == "unrelated-alias":
            outside = root.parent / "outside-scratch-sentinel"
            outside.mkdir()
            (outside / "preserve.txt").write_text("outside must survive")
            (scratch.parent / "T0002").symlink_to(outside)
        git(root, "add", ".")
        git(root, "commit", "-m", "unrelated task")
    original_task = (task / "kanban.json").read_bytes()
    refs = git(primary, "show-ref")
    with fence.admission(root):  # Genuine retained participant shared lease.
        result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not path.exists(), json.dumps(result, indent=2)
    row = next(row for row in result["items"] if row.get("resource") == "worktree")
    assert row["state"] == "deleted" and row["reason"] == "terminal timestamp", result
    assert scratch.exists() and (scratch / "source-worktree").is_symlink()
    assert (task / "kanban.json").read_bytes() == original_task
    assert git(primary, "show-ref") == refs
    assert result["nextSweepSeconds"] == 3600
    if activity == "unrelated-alias":
        assert (outside / "preserve.txt").read_text() == "outside must survive"


def test_unknown_closure_grace_survives_bookkeeping_and_restart(resources):
    root, task, _, _, path, metadata = resources
    first = retention.sweep(root, apply=True, now=NOW)
    assert first["counts"]["deleted"] == 0
    with (task / "checklist.md").open("a") as stream:
        stream.write("\nNotes: bookkeeping after observation\n")
    save_task(root, task, metadata)
    # Read a fresh ledger on the next sweep, as on restart; physical creation
    # remains irrelevant and no timestamp was invented for this legacy task.
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not path.exists() and result["counts"]["deleted"] == 1, result


def test_one_effect_failure_does_not_block_other_target_and_retries_next_sweep(resources, monkeypatch):
    root, task, scratch, primary, path, metadata = resources
    second = path.parent / "t0001-second"
    git(primary, "worktree", "add", "-b", second.name, str(second), "main")
    ownership.claim_new(second, task, created=True)
    metadata["repositories"].append({**metadata["repositories"][0], "featureBranch": second.name})
    close(root, task, metadata, NOW - timedelta(hours=6))
    real = worktrees.subprocess.run
    def fail_one(args, **kwargs):
        if "remove" in args and args[-1] == str(path):
            import subprocess
            return subprocess.CompletedProcess(args, 1, "", "fixture filesystem refusal")
        return real(args, **kwargs)
    monkeypatch.setattr(worktrees.subprocess, "run", fail_one)
    result = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and not second.exists(), result
    assert result["counts"]["failed"] == result["counts"]["deleted"] == 1
    monkeypatch.setattr(worktrees.subprocess, "run", real)
    again = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert not path.exists() and again["counts"]["deleted"] == 1, again
    assert scratch.exists()


@pytest.mark.parametrize("residual", ["missing-git", "missing-target", "replaced-target", "replaced-owner", "reclose",
                                      "missing-admin", "missing-admin-replaced-target", "missing-admin-reclose",
                                      "missing-admin-shared", "missing-admin-symlink", "missing-admin-markers"])
def test_partial_effect_retry_is_exact_target_bound(resources, monkeypatch, residual):
    root, task, scratch, primary, path, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=6))
    real = worktrees.subprocess.run
    admin = ownership.registration(path)
    def partial(args, **kwargs):
        if "remove" in args and args[-1] == str(path):
            import subprocess
            if residual != "missing-admin-markers":
                (path / ".git").unlink()
            if residual.startswith("missing-admin"):
                import shutil
                shutil.rmtree(admin)  # Simulate Git's actual disposable registration effect.
            if residual == "missing-target":
                for child in path.iterdir():
                    child.unlink()
                path.rmdir()
            return subprocess.CompletedProcess(args, 1, "", "fixture interrupted filesystem deletion")
        return real(args, **kwargs)
    monkeypatch.setattr(worktrees.subprocess, "run", partial)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["failed"] == 1, result
    assert admin.exists() == (not residual.startswith("missing-admin"))
    monkeypatch.setattr(worktrees.subprocess, "run", real)
    if residual in ("replaced-target", "missing-admin-replaced-target"):
        path.rename(path.with_name("outside-replacement-sentinel"))
        path.mkdir()
        (path / "outside.txt").write_text("replacement must survive")
    elif residual == "replaced-owner":
        receipt = json.loads((admin / ownership.NAME).read_text())
        receipt["exclusive"] = False
        (admin / ownership.NAME).write_text(json.dumps(receipt))
    elif residual in ("reclose", "missing-admin-reclose"):
        close(root, task, metadata, NOW)
    elif residual == "missing-admin-shared":
        other = task.parent / "T0002-shared"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
        git(root, "add", ".")
        git(root, "commit", "-m", "new exact sharing")
    elif residual == "missing-admin-symlink":
        outside = root.parent / "outside-git-sentinel"
        outside.write_text("outside must survive")
        (path / ".git").symlink_to(outside)
    elif residual == "missing-admin-markers":
        (path / "nested/.git").mkdir(parents=True)
        (path / "nested/.git/local-only").write_text("disposable nested repository")
        outside = root.parent / "outside-link-sentinel"
        outside.write_text("outside must survive")
        (path / "outside-link").symlink_to(outside)
    again = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    if residual in ("replaced-target", "replaced-owner", "reclose", "missing-admin-replaced-target",
                    "missing-admin-reclose", "missing-admin-shared", "missing-admin-symlink"):
        assert path.exists() and again["counts"]["deleted"] == 0, again
        if residual in ("reclose", "missing-admin-reclose"):
            final = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
            assert not path.exists() and not admin.exists(), json.dumps(final, indent=2)
    else:
        assert not path.exists() and not admin.exists() and again["counts"]["deleted"] == 1, json.dumps(again, indent=2)
    if residual == "missing-admin-markers":
        assert outside.read_text() == "outside must survive"
    assert scratch.exists() and git(primary, "branch", "--list", "t0001-feature")


def test_unsafe_sibling_does_not_reset_other_unknown_grace(resources):
    root, task, scratch, primary, path, metadata = resources
    second = path.parent / "t0001-second"
    git(primary, "worktree", "add", "-b", second.name, str(second), "main")
    ownership.claim_new(second, task, created=True)
    metadata["repositories"].append({**metadata["repositories"][0], "featureBranch": second.name})
    save_task(root, task, metadata)
    retention.sweep(root, apply=True, now=NOW)
    receipt_path = ownership.registration(second) / ownership.NAME
    receipt = json.loads(receipt_path.read_text())
    receipt["exclusive"] = False
    receipt_path.write_text(json.dumps(receipt))
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not path.exists() and second.exists(), result
    assert result["counts"]["deleted"] == 1 and scratch.exists(), result


def test_true_shared_target_still_refuses(resources):
    root, task, scratch, _, path, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=6))
    other = task.parent / "T0002-shared"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "true shared association")
    result = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and result["counts"]["deleted"] == 0, result
    assert any("referenced by another task" in row["reason"] for row in result["items"])
