"""Physical targets, not mutable branch names, lead scheduled discovery (T1445)."""
from datetime import timedelta
import json
from pathlib import Path

import pytest

from test_task_retention import workspace, retention, NOW, git  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_terminal_worktree_retention import close
import task_worktree_owner as ownership
import task_retention_scheduled as scheduled


CASES = [
    ("W1", "E0005", "T1286", "follow-up"),
    ("W12", "E0005", "T1348", "checkout-drift"),
    ("W13", "E0010", "T0002", "credits-follow-up"),
    ("W17", "E0005", "T1368", "paint-containment"),
    ("W18", "E0001", "T0191", "repository-alias"),
    ("W21", "E0009", "T0006", "retained-content-follow-up"),
]


@pytest.mark.parametrize("audit,epic,number,drift", CASES, ids=[case[0] for case in CASES])
def test_six_reported_receipt_owned_patterns(resources, audit, epic, number, drift):
    root, original_task, scratch, primary, original_target, metadata = resources
    task = root / f"epics/{epic}-fixture/{number}-historical"
    task.mkdir(parents=True)
    target = original_target.parent / f"{number.lower()}-original-review-handoff"
    git(primary, "worktree", "move", str(original_target), str(target))
    # Fixture creates a new, honest exclusive receipt for this exact task/inode.
    (ownership.registration(target) / ownership.NAME).unlink()
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    ownership.bind(target, root, task, created=True)
    metadata["repositories"][0]["featureBranch"] = f"{number.lower()}-{drift}"
    if drift == "checkout-drift":
        git(target, "switch", "-c", "different-checked-out-branch")
    if drift == "repository-alias":
        # The selected workspace is an independently verified primary; its logical
        # repository name need not equal its physical namespace or clone catalog.
        git(root, "worktree", "add", "-b", "workspace-original", str(target.parent / "workspace-temp"))
        workspace_target = target.parent / "workspace-temp"
        new_target = target.parents[1] / "pivan-workspace" / target.name
        new_target.parent.mkdir()
        git(root, "worktree", "move", str(workspace_target), str(new_target))
        ownership.bind(new_target, root, task, created=True)
        # Keep the source-repo target independently owned by the original task.
        (ownership.registration(target) / ownership.NAME).unlink()
        ownership.bind(target, root, original_task, created=True)
        target = new_target
        metadata["repositories"][0]["name"] = "workspace"
    # Remove stale original-task aliases, which are deliberately competing claims.
    for alias in (scratch / "source-worktree", scratch / "source-worktrees/demo"):
        alias.unlink()
    close(root, task, metadata, NOW - timedelta(hours=7))
    before_refs = {str(repo): git(repo, "show-ref") for repo in (root, primary)}
    task_bytes = (task / "kanban.json").read_bytes()
    result = retention.sweep(root, apply=True, now=NOW)
    assert any(row.get("target") == str(target) and row["state"] == "deleted"
               for row in result["items"]), (audit, result)
    assert not target.exists()
    assert (task / "kanban.json").read_bytes() == task_bytes
    assert {str(repo): git(repo, "show-ref") for repo in (root, primary)} == before_refs


def test_drifted_absent_registration_is_discovered(resources):
    import shutil
    root, task, _, _, target, metadata = resources
    admin = ownership.registration(target)
    shutil.rmtree(target)  # disposable crash fixture, not a production cleanup path
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert admin.exists(), result
    assert any(row.get("target") == str(target) and "current target/HEAD association" in row.get("reason", "")
               for row in result["items"]), result


def test_multiple_historical_targets_survive_same_task_metadata_drift(resources):
    root, task, _, primary, target, metadata = resources
    second = target.parent / "t0001-earlier"
    git(primary, "worktree", "add", "-b", "earlier", str(second), "main")
    ownership.bind(second, root, task, created=True)
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists() and not second.exists(), result


def test_effect_rediscovery_ignores_branch_spelling(resources, monkeypatch):
    root, task, _, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    original = scheduled.apply
    def apply(*args, **kwargs):
        metadata["repositories"][0]["featureBranch"] = "late-metadata-follow-up"
        (task / "kanban.json").write_text(json.dumps(metadata))
        return original(*args, **kwargs)
    monkeypatch.setattr(scheduled, "apply", apply)
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists(), result


@pytest.mark.parametrize("change", ["missing", "malformed", "copied", "nonexclusive", "foreign",
                                   "task-inode", "target-inode", "registration-inode", "receipt-symlink",
                                   "target-symlink", "parent-symlink", "wrong-primary"])
def test_unsafe_drifted_targets_are_read_only_and_never_adopted(resources, change):
    import shutil
    root, task, _, primary, target, metadata = resources
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    admin = ownership.registration(target)
    receipt_path = admin / ownership.NAME
    receipt = json.loads(receipt_path.read_text())
    if change == "missing":
        receipt_path.unlink()
    elif change == "malformed":
        receipt_path.write_text("[]")
    elif change in ("copied", "nonexclusive", "foreign"):
        key, value = {"copied": ("identity", [0, 0, 0, None]),
                      "nonexclusive": ("exclusive", False), "foreign": ("workspace", "/foreign")}[change]
        receipt[key] = value
        receipt_path.write_text(json.dumps(receipt))
    elif change == "task-inode":
        saved = task.with_name("saved-task")
        task.rename(saved)
        shutil.copytree(saved, task)
    elif change == "target-inode":
        saved = target.with_name("saved-target")
        target.rename(saved)
        shutil.copytree(saved, target)
    elif change == "registration-inode":
        saved = admin.with_name("saved-admin")
        admin.rename(saved)
        shutil.copytree(saved, admin)
    elif change == "receipt-symlink":
        saved = admin / "saved-receipt"
        receipt_path.rename(saved)
        receipt_path.symlink_to(saved)
    elif change == "target-symlink":
        target.rename(target.with_name("saved-target"))
        target.symlink_to(primary)
    elif change == "parent-symlink":
        parent = target.parent
        saved = parent.with_name("saved-parent")
        parent.rename(saved)
        parent.symlink_to(saved)
    else:
        # Redirecting .git to a different verified repository is not ownership.
        (target / ".git").write_text("gitdir: " + str(root / ".git") + "\n")
    before = {str(path): path.read_bytes() for parent in (root / "epics", primary / ".git")
              for path in parent.rglob("*") if path.is_file() and not path.is_symlink()}
    inspected = retention.sweep(root, now=NOW)
    assert any(row["state"] == "skipped" for row in inspected["items"]), inspected
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert all(Path(path).read_bytes() == content for path, content in before.items())
    result = retention.sweep(root, apply=True, now=NOW)
    assert target.exists(), result
    assert not any(row.get("target") == str(target) and row["state"] == "deleted" for row in result["items"])


@pytest.mark.parametrize("receipt_present", [False, True])
def test_cross_epic_id_collision_requires_exact_receipt(resources, receipt_present):
    root, task, _, _, target, metadata = resources
    other = root / "epics/E0010-other/T0001-colliding"
    other.mkdir(parents=True)
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    if not receipt_present:
        (ownership.registration(target) / ownership.NAME).unlink()
    result = retention.sweep(root, apply=True, now=NOW)
    if receipt_present:
        assert not target.exists(), result
    else:
        assert target.exists()
        assert any("colliding epic task IDs" in row.get("reason", "") for row in result["items"]), result


def test_unknown_task_hint_is_diagnostic_not_ownership(resources):
    root, _, _, _, target, _ = resources
    unknown = target.parent / "t9999-unowned"
    unknown.mkdir()
    (unknown / "sentinel").write_text("preserve")
    result = retention.sweep(root, now=NOW)
    assert any(row.get("target") == str(unknown) and "unknown task ID" in row.get("reason", "")
               for row in result["items"]), result
    assert (unknown / "sentinel").read_text() == "preserve"


@pytest.mark.parametrize("claim", ["current", "dirty", "deleted", "late"])
def test_alias_namespace_does_not_hide_competing_claims(resources, monkeypatch, claim):
    root, task, _, primary, target, metadata = resources
    aliased = target.parents[1] / "physical-alias" / target.name
    aliased.parent.mkdir()
    git(primary, "worktree", "move", str(target), str(aliased))
    # Worktree moves preserve the exact receipt identity; no adoption/receipt rewrite.
    metadata["repositories"][0]["name"] = "logical-alias"
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    other = task.parent / "T0002-claimant"
    def add_claim():
        other.mkdir()
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        claimed = json.loads(json.dumps(metadata))
        claimed["repositories"][0]["featureBranch"] = target.name
        (other / "kanban.json").write_text(json.dumps(claimed))
    if claim == "late":
        import task_retention_worktrees as worktrees
        original = worktrees.remove
        def remove(*args, **kwargs):
            add_claim()
            return original(*args, **kwargs)
        monkeypatch.setattr(worktrees, "remove", remove)
    else:
        add_claim()
        git(root, "add", "epics")
        git(root, "commit", "-m", "exact logical-alias claim")
        if claim == "dirty":
            (other / "kanban.json").write_text(json.dumps({**metadata, "repositories": []}))
        elif claim == "deleted":
            (other / "kanban.json").unlink()
    result = retention.sweep(root, apply=True, now=NOW)
    if claim == "current":
        assert aliased.exists(), result
        assert any("another task" in row.get("reason", "") for row in result["items"]), result
    else:
        assert not aliased.exists(), result  # No historical/final claimant rescan.


@pytest.mark.parametrize("change", ["receipt", "inode", "registration"])
def test_fresh_effect_rejects_replaced_drifted_identity(resources, monkeypatch, change):
    import shutil
    root, task, _, _, target, metadata = resources
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    original = scheduled.apply
    def apply(*args, **kwargs):
        admin = ownership.registration(target)
        if change == "receipt":
            receipt = ownership.owner(target)
            receipt["exclusive"] = False
            (admin / ownership.NAME).write_text(json.dumps(receipt))
        else:
            path = target if change == "inode" else admin
            saved = path.with_name("saved-identity")
            path.rename(saved)
            shutil.copytree(saved, path)
        return original(*args, **kwargs)
    monkeypatch.setattr(scheduled, "apply", apply)
    result = retention.sweep(root, apply=True, now=NOW)
    assert target.exists(), result
    assert not any(row.get("target") == str(target) and row["state"] == "deleted" for row in result["items"])


@pytest.mark.parametrize("residual", ["git-link", "registration", "orphan-registration", "target"])
def test_started_journal_is_discovered_after_metadata_drift(resources, monkeypatch, residual):
    import shutil
    import subprocess
    import task_retention_worktrees as worktrees
    import task_retention_orphans as orphans
    root, task, _, primary, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    admin = ownership.registration(target)
    if residual == "orphan-registration":
        shutil.rmtree(target)
        original = orphans.remove
        def fail(*args, **kwargs):
            (admin / "HEAD").unlink()
            raise OSError("fixture partial orphan registration")
        monkeypatch.setattr(orphans, "remove", fail)
    else:
        original = worktrees.subprocess.run
        def run(args, **kwargs):
            if args[:5] == ["git", "-C", str(primary), "worktree", "remove"]:
                (target / ".git").unlink()
                if residual == "registration":
                    shutil.rmtree(admin)
                elif residual == "target":
                    shutil.rmtree(target)
                return subprocess.CompletedProcess(args, 1, "", "fixture partial physical effect")
            return original(args, **kwargs)
        monkeypatch.setattr(worktrees.subprocess, "run", run)
    failed = retention.sweep(root, apply=True, now=NOW)
    assert any(row["state"] == "failed" for row in failed["items"]), failed
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    (task / "kanban.json").write_text(json.dumps(metadata))
    if residual == "orphan-registration":
        monkeypatch.setattr(orphans, "remove", original)
    else:
        monkeypatch.setattr(worktrees.subprocess, "run", original)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1))
    assert not target.exists() and not admin.exists(), result
    assert any(row["state"] == "deleted" for row in result["items"]), result


@pytest.mark.parametrize("bound", ["PARENT_LIMIT", "ENTRY_LIMIT", "TOTAL_LIMIT"])
def test_incomplete_inventory_preserves_all_targets(resources, monkeypatch, bound):
    import task_retention_discovery as discovery
    root, task, _, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    monkeypatch.setattr(discovery, bound, 0)
    result = retention.sweep(root, apply=True, now=NOW)
    assert target.exists(), result
    assert any("inventory bounds exhausted" in row.get("reason", "") for row in result["items"]), result


def test_cancelled_inventory_is_bounded_and_never_authorizes(resources):
    import task_retention_discovery as discovery
    root, task, _, _, target, _ = resources
    inventory = discovery.Inventory(root, retention.canonical_tasks(root), {}, cancelled=lambda: True)
    assert inventory.incomplete and not inventory.associated(task)
    assert len(inventory.failures) <= 129
    assert any("cancelled" in row["reason"] for row in inventory.failures)
    assert target.exists()


def test_receipt_not_missing_mutable_repository_metadata_owns_discovery(resources):
    root, task, _, _, target, metadata = resources
    metadata["repositories"] = []
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists(), result
