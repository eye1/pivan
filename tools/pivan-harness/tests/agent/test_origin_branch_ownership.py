"""Historical authority, fresh claims, bounds and reconciliation preservation."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_origin_branch_discovery import inspect, provider_for_live_heads, save


def replaced(fixture, monkeypatch):
    _, root, task, primary, _, metadata, _ = fixture
    metadata["repositories"][0]["featureBranch"] = "t0001-followup"
    save(root, task, metadata, "replace current feature; old branch remains live")
    provider_for_live_heads(fixture, monkeypatch)
    return metadata


@pytest.mark.parametrize("unsafe", ["reopened", "uncommitted", "wrong-repository", "missing-task", "shallow", "history-bound", "record-bound", "byte-bound"])
def test_historical_candidate_never_bypasses_uncertainty(branch_fixture, monkeypatch, unsafe):
    import task_retention_branch_ownership as ownership
    _, root, task, primary, *_ = branch_fixture
    metadata = replaced(branch_fixture, monkeypatch)
    if unsafe == "reopened":
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        metadata["currentLane"] = "Coding"
        save(root, task, metadata, "reopened historical owner")
    elif unsafe == "uncommitted":
        metadata["repositories"][0]["baseBranch"] = "origin/other"
        (task / "kanban.json").write_text(json.dumps(metadata))
    elif unsafe == "wrong-repository":
        # A name hint in this repository is not ownership in another binding.
        git(primary, "branch", "t0001-unproven")
        git(primary, "push", "origin", "t0001-unproven")
        metadata["repositories"][0]["featureBranch"] = "t0001-unproven"
        metadata["repositories"][0]["name"] = "unavailable-repository"
        save(root, task, metadata, "association belongs to another repository")
    elif unsafe == "missing-task":
        (task / "checklist.md").unlink()
        git(root, "add", ".")
        git(root, "commit", "-m", "canonical owner gone")
    elif unsafe == "shallow":
        (root / ".git/shallow").write_text(git(root, "rev-parse", "HEAD") + "\n")
    elif unsafe == "history-bound":
        monkeypatch.setattr(ownership, "HISTORY_COMMITS", 1)
    elif unsafe == "record-bound":
        monkeypatch.setattr(ownership, "HISTORY_RECORDS", 1)
    else:
        monkeypatch.setattr(ownership, "HISTORY_BYTES", 1)
    before = git(primary, "ls-remote", "origin")
    local = git(primary, "show-ref")
    # Whole-resource orchestration rejects a missing canonical checklist before
    # branch admission; inspect the branch owner directly to assert its refusal.
    result = inspect(branch_fixture) if unsafe == "missing-task" else rows(branch_fixture, apply=True)
    assert result and not any(row["state"] == "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin") == before
    assert git(primary, "show-ref") == local


@pytest.mark.parametrize("encoding", ["unicode", "slash"])
def test_equivalent_json_spelling_keeps_historical_conflict(branch_fixture, monkeypatch, encoding):
    _, root, task, primary, _, metadata, _ = branch_fixture
    branch = "t0001-feature" if encoding == "unicode" else "t0001/feature"
    if encoding == "slash":
        # Replace the original to avoid two independent eligible candidates.
        git(primary, "push", "origin", ":t0001-feature")
        git(primary, "branch", branch)
        git(primary, "push", "origin", branch)
        metadata["repositories"][0]["featureBranch"] = branch
        save(root, task, metadata, "literal slash ref")
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    raw = json.dumps(metadata)
    raw = raw.replace(branch, "\\u0074" + branch[1:]) if encoding == "unicode" else raw.replace("/", "\\/")
    (other / "kanban.json").write_text(raw)
    git(root, "add", ".")
    git(root, "commit", "-m", "equivalently escaped exact historical owner")
    saved = deepcopy(metadata)
    saved["repositories"][0]["featureBranch"] = "t0002-followup"
    save(root, other, saved, "replace conflicting owner")
    provider_for_live_heads(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True)
    assert not any(row["state"] == "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin", "refs/heads/" + branch)


@pytest.mark.parametrize("moment", ["provider", "claim-scan"])
def test_historical_absence_cache_cannot_hide_new_committed_owner(branch_fixture, monkeypatch, moment):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    replaced(branch_fixture, monkeypatch)
    original = branches.provider_proof
    calls = []

    def hide_claim():
        other = task.parent / "T0002-late-owner"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        late = deepcopy(metadata)
        late["repositories"][0]["featureBranch"] = "t0001-feature"
        save(root, other, late, "new committed exact claimant during final proof")
        late["repositories"][0]["featureBranch"] = "t0002-followup"
        save(root, other, late, "claim hidden again before final current scan")

    def provider(*args):
        result = original(*args)
        calls.append(True)
        if moment == "provider" and len(calls) == 3:
            hide_claim()
        return result

    original_catalog, scans = branches.catalog, []
    def catalog(*args):
        scans.append(True)
        if moment == "claim-scan" and len(scans) == 4:
            hide_claim()
        return original_catalog(*args)

    monkeypatch.setattr(branches, "catalog", catalog)
    monkeypatch.setattr(branches, "provider_proof", provider)
    result = rows(branch_fixture, apply=True)
    assert len(calls) == 3, result
    assert not any(row["state"] == "deleted" for row in result), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_uncertain_historical_effect_reconciles_after_metadata_replacement(branch_fixture, monkeypatch):
    branches, root, task, primary, _, metadata, _ = branch_fixture
    from test_origin_branch_retention_races import subprocess
    original = branches.run

    def uncertain(budget, repo, *args, **kwargs):
        result = original(budget, repo, *args, **kwargs)
        if "push" in args:
            raise subprocess.TimeoutExpired("disposable push returned but observation interrupted", 1)
        return result

    with monkeypatch.context() as first:
        first.setattr(branches, "run", uncertain)
        result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "failed" and "uncertain" in result[0]["reason"], result
    replaced(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True)
    assert any("reconciled: authoritative absence" in row.get("reason", "") for row in result), result
    ledger = json.loads((root / "tmp/.pivan-maintenance/retention-v1.json").read_text())
    assert ledger["originBranchEffects"] == {}
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_historical_repository_label_never_falls_back_to_available_clone(branch_fixture, monkeypatch):
    _, root, task, primary, _, metadata, _ = branch_fixture
    replaced(branch_fixture, monkeypatch)
    other = task.parent / "T0002-configured"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: ✅ Done\n")
    configured = deepcopy(metadata)
    configured["repositories"][0]["featureBranch"] = None
    save(root, other, configured, "demo remains configured by another task")
    metadata["repositories"][0]["name"] = "unproven-transfer"
    save(root, task, metadata, "old owner no longer binds demo")
    result = rows(branch_fixture, apply=True)
    candidate = next(row for row in result if row.get("ref") == "refs/heads/t0001-feature")
    assert candidate["state"] == "skipped" and "binding no longer current" in candidate["reason"], result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


@pytest.mark.parametrize("unrelated", [0, 3000])
def test_inventory_domination_does_not_probe_non_task_history(branch_fixture, monkeypatch, unrelated):
    branches, root, task, primary, *_ = branch_fixture
    import task_retention_objects as objects
    import task_retention_provenance as provenance
    provenance.committed_file.cache_clear()
    batches = []
    read = objects.read
    def batch(root, specs, *args, **kwargs):
        batches.append(list(specs))
        return read(root, specs, *args, **kwargs)
    monkeypatch.setattr(objects, "read", batch)
    original = branches.remote_heads

    def inventory(*args):
        heads = original(*args)
        # Inventory is a hint only; do not allocate thousands of physical refs.
        heads.update({f"refs/heads/shared-unrelated-{i}": "a" * 40 for i in range(unrelated)})
        return heads

    monkeypatch.setattr(branches, "remote_heads", inventory)
    from test_origin_branch_discovery import Probes
    probes = Probes(branch_fixture, monkeypatch)
    result = inspect(branch_fixture)
    assert len(result) == 1 and result[0]["state"] == "eligible", result
    assert probes.counts["proof"] == 1 and probes.counts["git:inventory"] == 1
    # Two bounded batches (ownership and lifecycle), each with size preflight
    # and exact-body read. The historical object requirement remains exactly
    # one; 3000 unrelated hints may add neither history objects nor children.
    assert probes.counts["git:cat-file"] == 4
    historical = [spec for batch in batches for spec in batch if ":" not in spec]
    lifecycle = [spec for batch in batches for spec in batch if ":" in spec]
    assert len(historical) == 1
    assert lifecycle and all(":" + str(task.relative_to(root)) + "/" in spec for spec in lifecycle)
    assert not (root / "tmp/.pivan-maintenance").exists()
