"""Scheduled physical policy is independent of scratch clocks and manual intent."""
from datetime import timedelta
import json

import pytest

from test_task_retention_worktrees import resources  # noqa: F401
from test_task_retention import workspace, NOW, git, retention  # noqa: F401
import task_retention_policy as policy
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership
import task_retention_scheduled as scheduled
from test_rh_kanban_remote_ci import mod as remote


def positive_ci(task, path, metadata):
    pr = {"number": 1, "url": "https://github.com/example/demo/pull/1", "state": "MERGED",
          "ci": "passed", "taskLink": str(task / "checklist.md")}
    metadata["repositories"][0]["pullRequests"] = [pr]
    request = remote.build_request(kanban_path=task / "kanban.json", owner="example", name="demo", repo_label="demo",
        kind="feature", workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
        required_checks=[], target_branch="t0001-feature", target_ref="refs/heads/t0001-feature",
        required_sha=git(path, "rev-parse", "HEAD"), pull_request={"number": 1, "url": pr["url"]}, registered_at=policy.iso(NOW))
    observation = {"runId": 1, "runUrl": "https://github.com/example/demo/actions/runs/1", "branch": "t0001-feature",
        "headSha": request["requiredSha"], "status": "completed", "conclusion": "success", "observedAt": policy.iso(NOW),
        "checks": [{"name": "Build", "status": "completed", "conclusion": "success", "detailsUrl": None}]}
    metadata["remoteCi"] = {"activeRequests": [], "runHistory": [remote.history_from_observation(request, observation)]}
    return request


def save_task(root, task, metadata):
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "fixture CI/lifecycle")


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
def test_positive_ci_waits_six_hours_without_touching_scratch(resources, status):
    root, task, scratch, primary, path, metadata = resources
    request = positive_ci(task, path, metadata)
    (task / "checklist.md").write_text(f"## Status: {status}\n**Closed at:** {policy.iso(NOW)}\n")
    save_task(root, task, metadata)
    original = (task / "kanban.json").read_bytes()
    refs = git(primary, "show-ref")
    before = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and before["counts"]["deleted"] == 0
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    physical = [row for row in result["items"] if row.get("resource") == "worktree"]
    assert physical[0]["state"] == "deleted", result
    assert physical[0]["reason"] == "current canonical Closed at"
    assert not path.exists() and scratch.exists()
    assert git(primary, "show-ref") == refs
    assert (task / "kanban.json").read_bytes() == original
    assert request["requestId"] in metadata["remoteCi"]["runHistory"][0]["requestIds"]
    again = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not any(row.get("resource") == "worktree" for row in again["items"])


@pytest.mark.parametrize("bad", ["pending", "failure", "skipped", "wrong-head", "wrong-id", "empty", "later-red", "active-unknown"])
def test_ambiguous_ci_cannot_take_normal_path(resources, bad):
    root, task, scratch, _, path, metadata = resources
    request = positive_ci(task, path, metadata)
    history = metadata["remoteCi"]["runHistory"]
    if bad in ("pending", "failure"):
        history[0]["conclusion"] = None if bad == "pending" else "failure"
        history[0]["status"] = "in_progress" if bad == "pending" else "completed"
        history[0]["checks"][0]["conclusion"] = history[0]["conclusion"]
        history[0]["checks"][0]["status"] = history[0]["status"]
    elif bad == "skipped":
        history[0]["checks"][0]["conclusion"] = "skipped"
    elif bad == "wrong-head":
        history[0]["headSha"] = "other"
    elif bad == "wrong-id":
        history[0]["requestIds"] = ["other"]
    elif bad == "empty":
        history.clear()
    elif bad == "active-unknown":
        metadata["remoteCi"]["activeRequests"] = [{**request, "requiredSha": "other"}]
    else:
        history.append({**history[0], "runId": 2, "conclusion": "failure", "checks": [{**history[0]["checks"][0], "conclusion": "failure"}]})
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    assert not remote.worktree_ci_satisfied(task / "kanban.json", metadata, resource, git(path, "rev-parse", "HEAD"))


def test_retained_ci_reuses_inherited_and_successful_supersession_proofs(resources, monkeypatch):
    _, task, scratch, _, path, metadata = resources
    request = positive_ci(task, path, metadata)
    request["requiredChecks"] = ["Build", "Rust Build"]
    request["requestId"] = remote.deterministic_request_id(request)
    success = metadata["remoteCi"]["runHistory"][0]
    success["requestIds"] = [request["requestId"]]
    success["runId"] = 2
    prior = {**success, "runId": 1, "headSha": "a" * 40, "conclusion": "failure", "checks": [
        {**success["checks"][0], "conclusion": "failure"},
        {**success["checks"][0], "name": "Rust Build"}]}
    metadata["remoteCi"]["runHistory"] = [prior, success]
    monkeypatch.setattr(remote, "unchanged_check_inputs", lambda *_args: True)
    resource = worktrees.associated(task.parents[2], task, metadata, scratch)[0]
    assert remote.worktree_ci_satisfied(task / "kanban.json", metadata, resource, request["requiredSha"])
    assert success["checks"] == [{"name": "Build", "status": "completed", "conclusion": "success", "detailsUrl": None}]
    monkeypatch.setattr(remote, "unchanged_check_inputs", lambda *_args: False)
    assert not remote.worktree_ci_satisfied(task / "kanban.json", metadata, resource, request["requiredSha"])


def test_retired_subset_contract_uses_existing_provider_coverage_witness(resources):
    root, task, scratch, _, path, metadata = resources
    request = positive_ci(task, path, metadata)
    request["requiredChecks"] = ["Build"]
    request["requestId"] = remote.deterministic_request_id(request)
    observation = {key: metadata["remoteCi"]["runHistory"][0][key] for key in
                   ("runId", "runUrl", "branch", "headSha", "status", "conclusion", "observedAt", "checks")}
    observation["checks"] = observation["checks"] + [{**observation["checks"][0], "name": "Extra provider job"}]
    run = {"databaseId": 1, "createdAt": "2026-09-20T12:00:00Z"}
    entry = remote.history_from_observation(request, observation, run=run)
    assert entry["coverage"]["createdAt"] == run["createdAt"]
    assert entry["coverage"]["requiredChecks"] == ["Build"]
    assert entry["checks"] == observation["checks"]
    assert "coverage" not in remote.history_from_observation(request, observation, run={"databaseId": 2, "createdAt": run["createdAt"]})
    legacy = remote.history_from_observation(request, observation)
    metadata["remoteCi"]["runHistory"] = [legacy]
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    remote.worktree_ci_satisfied(task / "kanban.json", metadata, resource, request["requiredSha"])
    assert "coverage" not in legacy  # Read-only proof never retrofits a historical receipt.
    metadata["remoteCi"]["runHistory"] = [entry]
    assert remote.worktree_ci_satisfied(task / "kanban.json", metadata, resource, request["requiredSha"])
    remote.load_validator().validate(metadata, profile="active")


def test_created_receipt_is_not_reset_on_reuse(resources):
    root, task, _, _, path, _ = resources
    before = ownership.owner(path)
    assert before["createdAt"]
    ownership.bind(path, root, task, created=False)
    ownership.bind(path, root, task, created=True)
    assert ownership.owner(path) == before


def test_scheduled_disposal_loses_contents_but_preserves_refs_scratch_ci(resources):
    root, task, scratch, primary, path, metadata = resources
    metadata["scheduler"] = {"runState": "failed"}  # retained outcome is not live-use proof
    (task / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "retained failed outcome")
    (path / "source.txt").write_text("unpushed change\n")
    git(path, "commit", "-am", "unpushed")
    (path / "source.txt").write_text("dirty\n")
    (path / "leftover").write_text("untracked")
    (path / ".gitignore").write_text("ignored\n")
    (path / "ignored").write_text("discarded")
    refs = git(primary, "show-ref")
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root), scheduled=True)
    admin = ownership.registration(path)
    worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root), scheduled=True)
    assert not path.exists() and not admin.exists()
    assert git(primary, "show-ref") == refs
    assert scratch.exists() and (scratch / "source-worktree").is_symlink()
    assert json.loads((task / "kanban.json").read_text()) == metadata
    assert str(path) not in git(primary, "worktree", "list", "--porcelain")


def test_terminal_age_preserves_recent_scratch_and_red_history(resources):
    root, task, scratch, primary, path, metadata = resources
    positive_ci(task, path, metadata)
    receipt_path = ownership.registration(path) / ownership.NAME
    receipt = ownership.owner(path)
    receipt["createdAt"] = policy.iso(NOW - timedelta(days=7))
    receipt_path.write_text(json.dumps(receipt))
    metadata["remoteCi"]["runHistory"][0]["conclusion"] = "failure"
    metadata["remoteCi"]["runHistory"][0]["checks"][0]["conclusion"] = "failure"
    save_task(root, task, metadata)
    (path / "source.txt").write_text("dirty")
    original = (task / "kanban.json").read_bytes()
    refs = git(primary, "show-ref")
    first = retention.sweep(root, apply=True, now=NOW)
    assert path.exists() and first["counts"]["deleted"] == 0  # old creation cannot expire a new close
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert any(row.get("resource") == "worktree" and row["state"] == "deleted"
               and row["reason"] == "current canonical Closed at" for row in result["items"]), result
    assert not path.exists() and scratch.exists()
    assert (task / "kanban.json").read_bytes() == original
    assert git(primary, "show-ref") == refs


@pytest.mark.parametrize("protection", ["lock", "live", "reopened", "cancelled"])
def test_terminal_age_does_not_override_current_safety(resources, monkeypatch, protection):
    root, task, scratch, _, path, metadata = resources
    receipt_path = ownership.registration(path) / ownership.NAME
    receipt = ownership.owner(path)
    receipt["createdAt"] = policy.iso(NOW - timedelta(days=8))
    receipt_path.write_text(json.dumps(receipt))
    retention.sweep(root, apply=True, now=NOW)
    if protection == "lock":
        (task / ".lock").write_text("{}")
    elif protection == "live":
        monkeypatch.setattr(retention, "worktree_live_use", lambda *_args: "fixture live use")
    elif protection == "cancelled":
        monkeypatch.setattr(retention, "_CANCELLED", True)
    else:
        metadata["currentLane"] = "Coding"
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        save_task(root, task, metadata)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert scratch.exists(), result
    if protection in ("lock", "live"):
        assert not path.exists() and result["counts"]["deleted"] == 1, result
    else:
        assert path.exists() and result["counts"]["deleted"] == 0, result


def test_new_resource_uses_same_owner_closed_at_without_observation_grace(resources):
    root, task, scratch, primary, path, metadata = resources
    retention.sweep(root, apply=True, now=NOW)
    second = path.parent / "t0001-second"
    git(primary, "worktree", "add", "-b", "t0001-second", str(second), "main")
    ownership.claim_new(second, task, created=True)
    metadata["repositories"].append({**metadata["repositories"][0], "featureBranch": "t0001-second"})
    save_task(root, task, metadata)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert not path.exists() and not second.exists(), result
    assert scratch.exists()
    rows = [row for row in result["items"] if row.get("resource") == "worktree"]
    assert {row["state"] for row in rows} == {"deleted"}
    assert next(row for row in rows if row["target"] == str(second))["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))


@pytest.mark.parametrize("race", ["reopen", "owner", "cancel", "late-use", "head"])
def test_apply_revalidates_lifecycle_ownership_and_live_use_at_boundary(resources, monkeypatch, race):
    root, task, scratch, _, path, metadata = resources
    receipt_path = ownership.registration(path) / ownership.NAME
    receipt = ownership.owner(path)
    receipt["createdAt"] = policy.iso(NOW - timedelta(days=8))
    receipt_path.write_text(json.dumps(receipt))
    retention.sweep(root, apply=True, now=NOW)
    original = worktrees.remove
    late = {"claimed": False}
    monkeypatch.setattr(retention, "worktree_live_use", lambda *_args: "late target claim" if late["claimed"] else None)
    def racing_remove(*args, **kwargs):
        if race == "reopen":
            metadata["currentLane"] = "Coding"
            (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
            save_task(root, task, metadata)
        elif race == "owner":
            receipt["exclusive"] = False
            receipt_path.write_text(json.dumps(receipt))
        elif race == "cancel":
            monkeypatch.setattr(retention, "_CANCELLED", True)
        elif race == "head":
            (path / "source.txt").write_text("late commit")
            git(path, "commit", "-am", "late commit")
        else:
            late["claimed"] = True
        return original(*args, **kwargs)
    monkeypatch.setattr(worktrees, "remove", racing_remove)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert scratch.exists(), result
    if race in ("late-use", "head", "reopen"):
        assert not path.exists() and result["counts"]["deleted"] == 1, result
    else:
        assert path.exists() and result["counts"]["deleted"] == 0, result
        assert any(row["state"] == "failed" for row in result["items"]), result


def test_scheduled_effect_rechecks_owner_and_git_lock(resources):
    root, task, scratch, _, path, metadata = resources
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root), scheduled=True)
    (ownership.registration(path) / "locked").write_text("fixture lock")
    worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root), scheduled=True)
    assert not path.exists()


def test_manual_default_still_refuses_dirty(resources):
    root, task, scratch, _, path, metadata = resources
    (path / "source.txt").write_text("dirty")
    resource = worktrees.associated(root, task, metadata, scratch)[0]
    with pytest.raises(ValueError, match="dirty"):
        worktrees.inspect(root, task, resource, retention.canonical_tasks(root))
