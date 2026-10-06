"""Manual-only retained history compatibility, with real Git and preserved resources."""
import copy
import hashlib
import json

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_manual_worktree_replay import isolate, check, commit, other_task  # noqa: F401
from test_historical_kanban_integrity import historical
from test_rh_kanban_json_validate import canonical
from test_historical_kanban_records import override_record
import source_worktree_lifecycle as lifecycle
from task_resource_fence import invalidate

CLOSE = {"at": "2026-06-19T09:37:00Z", "fromLane": "Coding", "toLane": "Done", "reason": "Closed"}
START = "2026-06-19T06:55:23Z"


def recovered(resources):
    root = resources[0]
    other, data = other_task(resources, [{"name": "demo", "featureBranch": None,
        "baseBranch": None, "deployTarget": None, "pullRequests": []}], terminal=True)
    text = f"# Task\n\n## Status: ✅ Done\n**Created at:** {START}\n"
    (other / "checklist.md").write_text(text)
    data.update(substate="Closed", transitions=[copy.deepcopy(CLOSE)])
    (other / "kanban.json").write_text(json.dumps(data))
    commit(root)
    recovery = {"at": START, "phase": "implementation", "fromLane": None, "toLane": "Coding",
        "reason": "T0969 reviewed historical start recovery (checklist-created)",
        "evidence": json.dumps([{"at": START, "identity": "Created at line:4",
            "sha256": hashlib.sha256(text.encode()).hexdigest(), "source": "checklist.md"}], sort_keys=True),
        "nextAction": None}
    data["transitions"].append(recovery)
    data["implementationStartedAt"] = START
    (other / "kanban.json").write_text(json.dumps(data))
    commit(root)
    return other, data


def archived(resources, version=3):
    root, task, _, _, _, metadata = resources
    data = historical(version)
    data.update(repositories=metadata["repositories"], transitions=[copy.deepcopy(CLOSE)])
    data["operatorOverrides"] = [override_record()]
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    return task, data


def settled_v1(resources):
    root, task, _, _, _, metadata = resources
    data = canonical(currentLane="Done", substate="Complete", repositories=metadata["repositories"],
                     transitions=[copy.deepcopy(CLOSE)])
    data["scheduler"]["runState"] = "succeeded"
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    return task, data


def preserved(resources, task):
    root, _, scratch, primary, path, _ = resources
    return ((task / "checklist.md").read_bytes(), (task / "kanban.json").read_bytes(),
            (scratch / "evidence.log").read_bytes(), git(primary, "show-ref"),
            git(primary, "ls-remote", "--refs", "origin"))


@pytest.mark.parametrize("shape", ["recovery", "supported-v1"])
def test_supported_history_manual_remove_preserves_bytes_refs(resources, shape):
    task, data = recovered(resources) if shape == "recovery" else settled_v1(resources)
    before = preserved(resources, task)
    if shape == "recovery":
        with pytest.raises(ValueError):
            retention.read_task(resources[0], task)
    else:
        retention.kanban_validator().validate(data)
    result = check(resources)
    assert result["state"] == "eligible", result
    assert result["branch"] == "t0001-feature"
    assert check(resources, result["token"])["state"] == "removed"
    assert not resources[4].exists() and resources[2].exists()
    assert preserved(resources, task) == before


@pytest.mark.parametrize("case", ["reason-only", "bad-hash", "bad-identity", "bad-time", "missing-proof",
    "reopen", "contradiction", "uncommitted", "admission", "owner", "lock", "ci", "stop", "pause", "use", "shallow"])
def test_recovery_uncertainty_never_removes(resources, monkeypatch, case):
    root = resources[0]
    task, data = recovered(resources)
    suffix = data["transitions"][-1]
    evidence = json.loads(suffix["evidence"])
    if case == "reason-only": suffix["evidence"] = None
    elif case == "bad-hash": evidence[0]["sha256"] = "f" * 64
    elif case == "bad-identity": evidence[0]["identity"] = "Created at line:99"
    elif case == "bad-time": suffix["at"] = "2026-06-19T07:55:23Z"
    elif case == "missing-proof": data["transitions"] = [suffix]
    elif case == "reopen": data["transitions"].append({"at": "2026-06-20T09:00:00Z", "toLane": "Coding", "fromLane": "Done", "reason": "Reopened"})
    elif case == "contradiction": data["currentLane"] = "Coding"
    elif case == "owner": data["ownerSession"] = "live"
    elif case == "lock": (task / ".lock").write_text("{}")
    elif case == "ci": data["remoteCi"] = {"activeRequests": [{}]}
    elif case == "stop": data["stopConditions"] = ["stop"]
    elif case == "pause": data["scheduler"] = {"pauseRequested": True}
    elif case == "admission": invalidate(root, task)
    elif case == "uncommitted": data["handoffEvidence"] = "pending change"
    elif case == "use":
        import task_manual_settlement as settlement
        monkeypatch.setattr(settlement, "current_use", lambda *_: "live process file/cwd use")
    if case in {"bad-hash", "bad-identity"}: suffix["evidence"] = json.dumps(evidence)
    (task / "kanban.json").write_text(json.dumps(data))
    if case != "uncommitted": commit(root)
    if case == "shallow":
        import task_manual_settlement as settlement
        original = settlement.snapshot
        monkeypatch.setattr(settlement, "snapshot", lambda *args: {**original(*args), "shallow": True})
    before = preserved(resources, task)
    result = check(resources)
    assert result["state"] == "refused" and resources[4].exists(), result
    assert preserved(resources, task) == before


@pytest.mark.parametrize("case", ["unchanged", "schema2", "unknown", "extra", "journal", "override", "owner", "lock", "stop", "pause", "lane", "active-ci", "dirty", "use"])
def test_archive_is_integrity_not_current_deletion_authority(resources, monkeypatch, case):
    root = resources[0]
    task, data = archived(resources)
    if case == "schema2": data["schemaVersion"] = 2
    elif case == "unknown": data["schemaVersion"] = 4
    elif case == "extra": data["unknown"] = True
    elif case == "journal": data["localValidation"]["observations"][0]["requirementId"] = "foreign"
    elif case == "override": data["operatorOverrides"][0]["effects"] = ["bypass-protection"]
    elif case == "owner": data["ownerSession"] = "live"
    elif case == "lock": (task / ".lock").write_text("{}")
    elif case == "stop": data["scheduler"]["stopRequested"] = True
    elif case == "pause": data["scheduler"]["pauseRequested"] = True
    elif case == "lane": data["currentLane"] = "Coding"
    elif case == "active-ci": data["remoteCi"] = {"activeRequests": [{}]}
    elif case == "dirty": (resources[4] / "untracked").write_text("preserve")
    elif case == "use": monkeypatch.setattr(lifecycle, "target_use", lambda *_: "live process file/cwd use")
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    before = preserved(resources, task)
    result = check(resources)
    assert result["state"] == "refused" and resources[4].exists(), result
    assert preserved(resources, task) == before


@pytest.mark.parametrize("shape", ["recovery", "supported-v1"])
@pytest.mark.parametrize("mutation", ["raw", "owner", "scheduler", "claim", "alias", "head", "receipt"])
def test_compatible_history_is_rechecked_after_slow_proof(resources, monkeypatch, shape, mutation):
    task, data = recovered(resources) if shape == "recovery" else settled_v1(resources)
    token = check(resources)["token"]
    assert token
    calls = 0
    def use(*_):
        nonlocal calls
        calls += 1
        if calls == 3:
            if mutation == "raw": data["handoffEvidence"] = "changed retained fact"
            elif mutation == "owner": data["ownerSession"] = "new owner"
            elif mutation == "scheduler": data["scheduler"] = {"runState": "running", "stopRequested": True}
            elif mutation == "claim": other_task(resources, [{"name": "DEMO.git", "featureBranch": resources[4].name.upper()}])
            elif mutation == "alias":
                from task_scratch import task_scratch_path
                scratch = task_scratch_path(task, resources[0])
                scratch.mkdir(parents=True, exist_ok=True)
                (scratch / "another").write_text("not authority")
                # A competing alias lives in another task's scratch.
                other, _ = other_task(resources, [])
                other_scratch = task_scratch_path(other, resources[0])
                other_scratch.mkdir(parents=True, exist_ok=True)
                (other_scratch / "source-worktree").symlink_to(resources[4])
            elif mutation == "head":
                (resources[4] / "source.txt").write_text("new clean head")
                git(resources[4], "commit", "-am", "new head")
            else:
                import task_worktree_owner as ownership
                path = ownership.registration(resources[4]) / ownership.NAME
                receipt = json.loads(path.read_text())
                receipt["exclusive"] = False
                path.write_text(json.dumps(receipt))
            if mutation in {"raw", "owner", "scheduler"}:
                (task / "kanban.json").write_text(json.dumps(data))
                commit(resources[0])
        return None
    monkeypatch.setattr(lifecycle, "target_use", use)
    result = check(resources, token)
    assert result["state"] != "removed" and resources[4].exists(), result


def test_supported_v1_null_claims_require_exclusive_receipt(resources):
    root, _, _, _, path, _ = resources
    other, data = other_task(resources, [], terminal=True)
    data = canonical(currentLane="Done", substate="Complete")
    data["scheduler"]["runState"] = "succeeded"
    data.update(transitions=[copy.deepcopy(CLOSE)], repositories=[{"name": "demo", "featureBranch": None,
        "baseBranch": None, "deployTarget": None, "pullRequests": []}])
    (other / "kanban.json").write_text(json.dumps(data))
    commit(root)
    before = preserved(resources, other)
    result = check(resources)
    assert result["state"] == "eligible", result
    import task_worktree_owner as ownership
    (ownership.registration(path) / ownership.NAME).unlink()
    refused = check(resources, result["token"])
    assert refused["state"] == "refused" and path.exists(), refused
    assert preserved(resources, other) == before


def test_backdated_recovery_without_committed_terminal_predecessor_refuses(resources):
    root = resources[0]
    task, data = recovered(resources)
    # Rewrite only disposable fixture history to model a fabricated initial envelope.
    git(root, "checkout", "--orphan", "fabricated")
    git(root, "add", ".")
    git(root, "commit", "-m", "unproven recovery")
    result = check(resources)
    assert result["state"] == "refused" and resources[4].exists(), result


def test_supported_v1_cancelled_confirmation_preserves_every_resource(resources, monkeypatch):
    task, _ = settled_v1(resources)
    token = check(resources)["token"]
    assert token
    before = preserved(resources, task)
    monkeypatch.setattr(retention, "_CANCELLED", True)
    result = check(resources, token)
    assert result["state"] == "refused" and resources[4].exists(), result
    assert preserved(resources, task) == before
