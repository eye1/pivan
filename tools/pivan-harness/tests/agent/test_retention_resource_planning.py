"""Resource-first scaling/progress contracts on disposable real-Git catalogs."""
from datetime import timedelta
import json
import time

import pytest

from test_task_retention import workspace, retention, proven_close, NOW, git  # noqa: F401
import task_retention_provenance as provenance
import task_retention_scheduled as scheduled
from test_task_retention_worktrees import resources  # noqa: F401
from test_terminal_worktree_retention import close
import task_retention_worktrees as worktrees
import task_retention_progress as progress
from types import SimpleNamespace


@pytest.mark.parametrize("size", [20, 1971])
def test_resource_free_tasks_receive_no_lifecycle_probes(workspace, monkeypatch, size):
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    for number in range(2, size + 1):
        other = task.parent / f"T{number:04d}-irrelevant"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
    git(root, "add", "epics")
    git(root, "commit", "-m", "large resource-free catalog")
    calls, identities = [], []
    original_git, original_read = provenance.git, retention.read_task

    def probe(root, *args, **kwargs):
        calls.append(args[0])
        return original_git(root, *args, **kwargs)

    def read(root, candidate, *args, **kwargs):
        identities.append(candidate.name)
        return original_read(root, candidate, *args, **kwargs)

    monkeypatch.setattr(provenance, "git", probe)
    monkeypatch.setattr(retention, "read_task", read)
    provenance.committed_file.cache_clear()
    started = time.monotonic()
    result = retention.sweep(root, apply=True, now=NOW)
    measurement = {"catalog": size, "seconds": round(time.monotonic() - started, 3),
                   "lifecycleGit": len(calls), "committedObjectProbes": calls.count("show"),
                   "readTask": len(identities), "relevantIdentities": len(set(identities)),
                   "counts": result["counts"]}
    print("MEASUREMENT " + json.dumps(measurement, sort_keys=True))
    assert result["counts"]["deleted"] == 1
    assert set(identities) == {task.name}, measurement
    assert len(calls) == 0, measurement  # No scheduled lifecycle-history Git.


def test_scratch_effect_precedes_unrelated_worktree_planning(workspace, monkeypatch):
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    original = scheduled.inspect

    def inspect(*args, **kwargs):
        assert not scratch.exists(), "all-resource planning barrier stranded eligible scratch"
        return original(*args, **kwargs)

    monkeypatch.setattr(scheduled, "inspect", inspect)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1


def test_unknown_and_redirected_scratch_never_become_candidates(workspace):
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    unknown = scratch.parent / "T9999"
    unknown.mkdir()
    (unknown / "sentinel").write_text("preserve")
    redirect = scratch.parent / "T0002"
    redirect.symlink_to(unknown, target_is_directory=True)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["counts"]["deleted"] == 1
    assert (unknown / "sentinel").read_text() == "preserve"
    assert redirect.is_symlink()
    assert any("unknown" in row.get("reason", "") for row in result["items"])
    assert any("physical directory" in row.get("reason", "") for row in result["items"])


def test_physical_discovery_avoids_resource_free_lifecycle_and_repeated_inventory(resources, monkeypatch):
    root, task, scratch, primary, target, metadata = resources
    import task_worktree_owner as receipts
    second = target.parent / "t0001-historical"
    git(primary, "worktree", "add", "-b", "historical", str(second), "main")
    receipts.bind(second, root, task, created=True)
    metadata["repositories"][0]["featureBranch"] = "t0001-follow-up"
    close(root, task, metadata, NOW - timedelta(hours=7))
    for number in range(2, 1972):
        other = task.parent / f"T{number:04d}-irrelevant"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
        other_metadata = {**metadata, "repositories": [{**metadata["repositories"][0], "featureBranch": f"absent-{number}"}]}
        (other / "kanban.json").write_text(json.dumps(other_metadata))
    git(root, "add", "epics")
    git(root, "commit", "-m", "1971 repository associations, two drifted physical worktrees")
    identities, ownership = [], []
    original_read, original_run = retention.read_task, worktrees.subprocess.run
    def read(root, candidate, *args, **kwargs):
        identities.append(candidate)
        return original_read(root, candidate, *args, **kwargs)
    def run(args, **kwargs):
        if args[:3] == ["git", "-C", str(primary)]:
            ownership.append(args[3:])
        return original_run(args, **kwargs)
    monkeypatch.setattr(retention, "read_task", read)
    monkeypatch.setattr(worktrees.subprocess, "run", run)
    started = time.monotonic()
    rows, _ = scheduled.inspect(root, NOW, retention.read_ledger(root), SimpleNamespace(**vars(retention)))
    print("PHYSICAL MEASUREMENT " + json.dumps({"catalog": 1971, "physicalResources": 2, "lifecycleIdentities": len(set(identities)),
        "primaryGitCalls": len(ownership), "registrationInventories": ownership.count(["worktree", "list", "--porcelain", "-z"]),
        "seconds": round(time.monotonic() - started, 3)}))
    assert identities == [task]
    assert len(ownership) < 45  # Physical resources, not catalog size, govern Git amplification.
    assert {row.get("target") for row in rows if row["state"] == "eligible"} == {str(target), str(second)}, rows


@pytest.mark.parametrize("change", ["edit", "delete"])
def test_dirty_committed_competing_physical_claim_is_not_hidden(resources, change):
    root, task, scratch, primary, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    other = task.parent / "T0002-claimant"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", "epics")
    git(root, "commit", "-m", "committed exact competing claim")
    if change == "edit":
        (other / "kanban.json").write_text(json.dumps({**metadata, "repositories": []}))
    else:
        (other / "kanban.json").unlink()
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists()
    assert any(row.get("target") == str(target) and row["state"] == "deleted" for row in result["items"]), result


def test_final_physical_claim_fence_rediscovers_new_task_after_slow_boundary(resources):
    root, task, scratch, primary, target, metadata = resources
    resource = worktrees.associated(root, task, metadata, scratch, scheduled=True)[0]
    claims = worktrees.PlanningClaims(root, retention.canonical_tasks(root))
    proof = worktrees.inspect(root, task, resource, claims, scheduled=True)
    def late_claim():
        other = task.parent / "T0002-late-claim"
        other.mkdir(exist_ok=True)
        (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
        (other / "kanban.json").write_text(json.dumps(metadata))
    worktrees.remove(root, task, resource, proof, claims, scheduled=True, before_remove=late_claim)
    assert not target.exists()  # Accepted current-observation race, not a rescan.


@pytest.mark.parametrize("size", [20, 1971])
def test_zero_resources_launch_no_lifecycle_git(workspace, monkeypatch, size):
    root, task, scratch = workspace
    (scratch / "evidence.log").unlink()
    scratch.rmdir()
    for number in range(2, size + 1):
        other = task.parent / f"T{number:04d}-resource-free"
        other.mkdir()
        (other / "checklist.md").write_text("## Status: ✅ Done\n")
    def unexpected(*args, **kwargs):
        raise AssertionError("resource-free catalog received lifecycle snapshot")
    monkeypatch.setattr(retention, "snapshot", unexpected)
    result = retention.sweep(root, now=NOW)
    assert sum(result["counts"].values()) == 0
    assert not (root / "tmp/.pivan-maintenance").exists()


def test_budget_refusal_does_not_strand_scratch_sibling(workspace, monkeypatch):
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    other = task.parent / "T0002-independent"
    other.mkdir()
    proven_close(root, other, NOW - timedelta(days=8))
    sibling = scratch.parent / "T0002"
    sibling.mkdir()
    (sibling / "sentinel").write_text("disposable")
    original = retention.read_task
    def read(root, candidate, *args, **kwargs):
        if candidate == task:
            with progress.planning(deadline=time.monotonic() - 1):
                progress.probe_timeout("lifecycle")
        return original(root, candidate, *args, **kwargs)
    monkeypatch.setattr(retention, "read_task", read)
    result = retention.sweep(root, apply=True, now=NOW)
    assert scratch.exists() and not sibling.exists()
    assert result["counts"]["deleted"] == 1
    assert any("planning budget exhausted" in row.get("reason", "") for row in result["items"])


def test_progress_is_bounded_nonmutating_on_inspect_and_contender(workspace):
    from task_resource_fence import maintenance
    root, task, scratch = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    retention.sweep(root, now=NOW)
    state = root / "tmp/.pivan-maintenance"
    assert not state.exists()
    with maintenance(root) as fd:
        ledger = retention.read_ledger(root)
        observer = progress.Progress(root, fd, ledger, retention)
        with observer:
            for index in range(50):
                observer.stage("bounded-stage", str(index))
                observer.effect({"task": str(task.relative_to(root)), "state": "deleted"})
            before = (state / "retention-v1.json").read_bytes()
            result = retention.sweep(root, apply=True, now=NOW)
            assert "already active" in result["items"][0]["reason"]
            assert (state / "retention-v1.json").read_bytes() == before
        saved = retention.read_ledger(root)["sweepProgress"]
    assert len(json.dumps(saved)) < 32768
    assert len(saved["stages"]) == 32 and len(saved["effects"]) == 16
    assert saved["omittedStages"] > 0 and saved["omittedEffects"] > 0
    assert saved["state"] == "complete"
    before = (state / "retention-v1.json").read_bytes()
    retention.sweep(root, now=NOW)
    assert (state / "retention-v1.json").read_bytes() == before


def test_corrupt_progress_preserves_ledger_and_resources(workspace):
    root, task, scratch = workspace
    proven_close(root, task)
    retention.sweep(root, apply=True, now=NOW)
    state = root / "tmp/.pivan-maintenance/retention-v1.json"
    value = json.loads(state.read_text())
    value["sweepProgress"]["effects"] = [{}] * 17
    state.write_text(json.dumps(value))
    before = state.read_bytes()
    with pytest.raises(ValueError, match="corrupt/oversized retention progress"):
        retention.sweep(root, apply=True, now=NOW + timedelta(days=8))
    assert state.read_bytes() == before and scratch.exists()


def test_intermediate_probe_checkpoints_are_rate_limited(workspace, monkeypatch):
    from task_resource_fence import maintenance
    root, _, _ = workspace
    now = [100.0]
    monkeypatch.setattr(progress.time, "monotonic", lambda: now[0])
    with maintenance(root) as fd:
        with progress.Progress(root, fd, retention.read_ledger(root), retention) as observer:
            for _ in range(1000):
                progress.probe_timeout("lifecycle")
                observer.tick()
            assert observer.data["writes"] == 1
            now[0] += 1
            progress.probe_timeout("lifecycle")
            assert observer.data["writes"] == 2
            assert observer.data["probes"]["lifecycle"] == 1001
