"""Execution/checkpoint permission never substitutes for delivery evidence."""
import copy
import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest

RUNTIME = Path(__file__).resolve().parents[2] / "runtime/agent"
sys.path.insert(0, str(RUNTIME))
from local_validation import accepted_exceptions, delivery_reasons, validate
from test_checklist_checkpoint import task, checkpoint, bytes_pair


def observed(check, *, outcome="passed", generation=0, revision="a" * 40, request="b" * 64):
    return {"requestId": request, "requirementId": check, "taskPath": "/fixture/task", "runId": "run-1",
            "rpcSessionId": "rpc-1", "sessionPath": "/fixture/session", "worktree": "/fixture/repo",
            "revision": revision, "logPath": "/fixture/log", "observedAt": "2026-09-29T10:00:00Z",
            "failureGeneration": generation, "outcome": outcome, "provenance": "native-execution",
            "supersedesLegacy": None}


def metadata():
    return {"schemaVersion": 2, "scheduler": {"runId": "run-1", "piSession": "rpc-1 cockpit:1", "piSessionPath": "/fixture/session"},
            "repositories": [{"name": "fixture", "baseBranch": "main"}],
            "localValidation": {"version": 1, "legacyFailure": None,
                "requirements": [{"id": "final", "kind": "final-validation", "repository": "fixture", "argv": ["sh", "check.sh"]},
                                 {"id": "smoke", "kind": "smoke", "repository": "fixture", "argv": ["sh", "smoke.sh"]}],
                "observations": [observed("final"), observed("smoke")]}}


def reasons(value, *, scope="publication"):
    return delivery_reasons(value, Path("/fixture/task"), inspect_source=False, scope=scope)


def validation_exception(**updates):
    value = {"version": 1, "id": "exception-1", "kind": "operator-approved-final-validation-exception",
             "repository": "fixture", "requirementId": "final", "revision": "a" * 40,
             "reason": "deterministic-validation-environment-failure", "failedObservation": "f" * 64,
             "operatorApproval": {"source": "operator-message", "summary": "operator explicitly approved no further full local CI rerun", "recordedAt": "2026-09-29T10:05:00Z"},
             "supportingEvidence": [
                 {"kind": "focused-repeat", "path": "tmp/E0005/T1088/repeat.log", "summary": "exact failed checks repeated under bad tool selection and passed with managed tools"},
                 {"kind": "tool-selection-proof", "path": "tmp/E0005/T1088/tools.log", "summary": "native PATH selected unsupported Python/Git; managed Python/Git path passed"},
             ],
             "allowedScopes": ["publication", "merge-close"]}
    value.update(updates)
    return value


def git(path, *args):
    result = subprocess.run(["git", "-C", str(path), *args], text=True, capture_output=True, check=True)
    return result.stdout.strip()


def squash_delivery_fixture(tmp_path, *, dirty=False, advanced=False, pr_state="MERGED", head_matches=True, pr_base="main", stored_pr=True):
    task_path = tmp_path / "epics/E0005-pivan/T1092-local-validation-squash-merge-close"
    task_path.mkdir(parents=True)
    repo = tmp_path / "repo"
    repo.mkdir()
    git(repo, "init")
    git(repo, "config", "user.email", "fixture@example.com")
    git(repo, "config", "user.name", "Fixture")
    (repo / "file.txt").write_text("base\n", encoding="utf-8")
    git(repo, "add", "file.txt")
    git(repo, "commit", "-m", "base")
    git(repo, "branch", "-M", "main")
    git(repo, "checkout", "-b", "feature")
    (repo / "file.txt").write_text("feature\n", encoding="utf-8")
    git(repo, "commit", "-am", "feature")
    feature_head = git(repo, "rev-parse", "HEAD")
    git(repo, "checkout", "main")
    (repo / "file.txt").write_text("feature\n", encoding="utf-8")
    git(repo, "commit", "-am", "squash merge")
    merge_commit = git(repo, "rev-parse", "HEAD")
    git(repo, "update-ref", "refs/remotes/origin/main", merge_commit)
    git(repo, "checkout", "feature")
    if advanced:
        (repo / "advanced.txt").write_text("advanced\n", encoding="utf-8")
        git(repo, "add", "advanced.txt")
        git(repo, "commit", "-m", "advanced feature")
    if dirty:
        (repo / "dirty.txt").write_text("dirty\n", encoding="utf-8")
    alias = tmp_path / "tmp/E0005/T1092/source-worktrees/fixture"
    alias.parent.mkdir(parents=True)
    alias.symlink_to(repo, target_is_directory=True)
    data = metadata()
    for observation in data["localValidation"]["observations"]:
        observation.update(taskPath=str(task_path), worktree=str(repo), revision=feature_head)
    pr = {
        "number": 1,
        "url": "https://github.com/example/fixture/pull/1",
        "state": pr_state,
        "ci": "pending",
        "taskLink": "T1092",
        "headRefName": "feature",
        "headSha": feature_head if head_matches else "c" * 40,
        "baseRefName": pr_base,
        "mergeCommitSha": merge_commit,
    }
    data["repositories"] = [{
        "name": "fixture",
        "baseBranch": "main",
        "featureBranch": "feature",
        "deployTarget": None,
        "pullRequests": [pr] if stored_pr else [],
    }]
    data["scheduler"].update(runId="run-1", piSession="rpc-1 cockpit:1", piSessionPath="/fixture/session")
    return task_path, data, pr


def test_squash_merged_feature_head_is_accepted_with_exact_pr_proof(tmp_path):
    task_path, data, _ = squash_delivery_fixture(tmp_path)
    assert delivery_reasons(data, task_path) == []


@pytest.mark.parametrize("mutation, expected", [
    ({"dirty": True}, "source is not clean"),
    ({"advanced": True}, "source revision advanced"),
    ({"stored_pr": False}, "merged PR proof missing"),
    ({"head_matches": False}, "merged PR proof missing"),
    ({"pr_state": "OPEN"}, "merged PR proof missing"),
    ({"pr_base": "release"}, "merged PR proof missing"),
])
def test_squash_delivery_source_inspection_still_fails_closed(tmp_path, mutation, expected):
    task_path, data, _ = squash_delivery_fixture(tmp_path, **mutation)
    assert any(expected in reason for reason in delivery_reasons(data, task_path))


def test_terminal_verifier_passes_supplied_merged_pr_metadata_to_local_delivery(tmp_path):
    spec = importlib.util.spec_from_file_location("terminal_local", RUNTIME / "rh-kanban-terminal-state.py")
    terminal = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = terminal
    spec.loader.exec_module(terminal)
    task_path, data, pr = squash_delivery_fixture(tmp_path, stored_pr=False)
    data.update(currentLane="Review/PR", substate="Done evidence pending")
    data["scheduler"].update(runState="succeeded", lastOutcome="PR #1 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added.", stopReason=None)
    data["handoffEvidence"] = "PR #1 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added."
    data["handoffNextAction"] = "Close through finalizer."
    (task_path / "kanban.json").write_text(json.dumps(data), encoding="utf-8")
    (task_path / "checklist.md").write_text("""# Task T1092 — Fixture

## Status: 🟡 In progress

## 👉 What's left

- PR #1 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added.

## Goal

Fixture.
""", encoding="utf-8")
    pr_item = {
        "number": pr["number"],
        "state": "MERGED",
        "url": pr["url"],
        "headRefName": "feature",
        "headRefOid": pr["headSha"],
        "baseRefName": "main",
        "mergeCommit": {"oid": pr["mergeCommitSha"]},
        "mergedAt": "2026-09-30T09:45:00Z",
        "statusCheckRollup": [],
    }
    result = terminal.verify(task_path / "kanban.json", task_path / "checklist.md", [terminal.parse_pr_item(pr_item)])
    assert result.outcome == "close-eligible"
    assert not [finding.message for finding in result.findings if "Local delivery gate" in finding.message]


def test_missing_smoke_and_failed_or_incomplete_checks_block_delivery_not_execution():
    value = metadata()
    assert reasons(value) == []
    value["localValidation"]["observations"].pop()
    assert "smoke" in reasons(value)[0]
    for outcome in ("failed", "incomplete"):
        value["localValidation"]["observations"].append(observed("final", outcome=outcome))
        assert any(outcome in reason for reason in reasons(value))
    value["localValidation"]["observations"].extend([observed("final"), observed("smoke")])
    assert reasons(value) == []
    assert any(o["outcome"] == "failed" for o in value["localValidation"]["observations"])


def test_new_failure_generation_invalidates_older_final_even_after_smoke_pass():
    value = metadata()
    value["localValidation"]["observations"].extend([observed("smoke", outcome="failed", generation=1), observed("smoke", generation=1)])
    assert any("predates" in reason for reason in reasons(value))
    value["localValidation"]["observations"].append(observed("final", generation=1))
    assert reasons(value) == []


def test_legacy_failure_requires_explicit_final_supersession():
    value = metadata()
    value["localValidation"]["legacyFailure"] = "c" * 64
    assert any("Legacy" in reason for reason in reasons(value))
    value["localValidation"]["observations"][1]["supersedesLegacy"] = "c" * 64
    assert reasons(value)  # Smoke cannot resolve a generic final-validation failure.
    value["localValidation"]["observations"][0]["supersedesLegacy"] = "c" * 64
    assert reasons(value) == []


@pytest.mark.parametrize("field,value", [("taskPath", "/foreign"), ("runId", "foreign"), ("rpcSessionId", "foreign"), ("sessionPath", "/foreign")])
def test_foreign_observations_never_authorize_delivery(field, value):
    data = metadata()
    data["localValidation"]["observations"][0][field] = value
    assert any("another" in reason for reason in reasons(data))


def test_source_absence_is_not_a_pass():
    assert delivery_reasons(metadata(), Path("/fixture/task"))


def validation_exception_record(revision="a" * 40):
    return {
        "schemaVersion": 1,
        "id": "d" * 64,
        "gate": "local-validation.final",
        "state": "accepted",
        "effects": ["allow-publication", "allow-terminal-close"],
        "target": {"taskPath": "/fixture/task", "repository": "fixture", "revision": revision},
        "operator": {
            "provenance": "task-trace-explicit",
            "messageId": None,
            "summary": "Operator approved a scoped validation-environment exception.",
            "recordedAt": "2026-09-30T09:00:00Z",
        },
        "evidence": [
            {"kind": "failed-check", "ref": "/fixture/final.log", "summary": "Final validation failed under the diagnosed environment."},
            {"kind": "diagnosis", "ref": "trace", "summary": "Failure was deterministic tooling selection, not source behavior."},
            {"kind": "focused-proof", "ref": "/fixture/focused.log", "summary": "Focused proof covered the failing checks."},
            {"kind": "operator-approval", "ref": "trace", "summary": "Operator approved no further full rerun for this exact revision."},
        ],
        "expires": {"mode": "on-target-change"},
        "consumedBy": [],
    }


def test_local_validation_exception_allows_failed_final_without_calling_it_passed():
    value = metadata()
    value["localValidation"]["observations"][0]["outcome"] = "failed"
    assert any("failed local evidence" in reason for reason in reasons(value))
    value["operatorOverrides"] = [validation_exception_record()]
    assert reasons(value) == []
    assert value["localValidation"]["observations"][0]["outcome"] == "failed"
    value["operatorOverrides"][0]["target"]["revision"] = "f" * 40
    assert any("failed local evidence" in reason for reason in reasons(value))


def test_strict_versioned_journal_validation():
    base = metadata()["localValidation"]
    validate(base)
    for mutation in (lambda j: j.update(unknown=True), lambda j: j.update(version=2),
                     lambda j: j["requirements"].append(copy.deepcopy(j["requirements"][0])),
                     lambda j: j["observations"][0].update(outcome="cancelled"),
                     lambda j: j["observations"][0].update(provenance="native-forged")):
        changed = copy.deepcopy(base)
        mutation(changed)
        with pytest.raises(ValueError):
            validate(changed)


def test_operator_exception_allows_failed_final_without_marking_it_passed():
    value = metadata()
    value["localValidation"]["observations"] = [
        observed("final", outcome="failed", request="f" * 64),
        observed("smoke"),
    ]
    value["localValidation"]["exceptions"] = [validation_exception()]

    assert reasons(value) == []
    assert reasons(value, scope="merge-close") == []
    assert accepted_exceptions(value, scope="publication")[0]["exception"]["id"] == "exception-1"
    assert value["localValidation"]["observations"][0]["outcome"] == "failed"


def test_operator_exception_rejects_missing_approval_stale_revision_source_failure_and_unsupported_scope():
    base = metadata()["localValidation"]
    base["observations"] = [observed("final", outcome="failed", request="f" * 64), observed("smoke")]
    cases = [
        validation_exception(operatorApproval={"source": "trace", "summary": "diagnosed tooling mismatch", "recordedAt": "2026-09-29T10:05:00Z"}),
        validation_exception(revision="d" * 40),
        validation_exception(reason="source-test-failure"),
        validation_exception(allowedScopes=["publication", "deploy"]),
        validation_exception(supportingEvidence=[{"kind": "diagnostic-log", "path": "tmp/log", "summary": "not enough"}]),
    ]
    for exception in cases:
        changed = copy.deepcopy(base)
        changed["exceptions"] = [exception]
        with pytest.raises(ValueError):
            validate(changed)


def test_operator_exception_must_cite_related_failed_final_observation():
    value = metadata()["localValidation"]
    value["observations"] = [
        observed("focused", outcome="failed", request="f" * 64),
        observed("smoke"),
    ]
    value["requirements"].append({"id": "focused", "kind": "focused", "repository": "fixture", "argv": ["sh", "focused.sh"]})
    value["exceptions"] = [validation_exception(requirementId="focused")]
    with pytest.raises(ValueError):
        validate(value)


def test_failed_local_observation_survives_real_checkpoint_and_stale_write_refusal(task):
    path = task / "kanban.json"
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()["localValidation"])
    data["localValidation"]["observations"][0]["outcome"] = "failed"
    path.write_text(json.dumps(data))
    checkpoint(task)
    actual = json.loads(path.read_text())
    assert actual["scheduler"]["runState"] == "running"
    assert actual["localValidation"] == data["localValidation"]
    before = bytes_pair(task)
    with pytest.raises(ValueError, match="expected-kanban"):
        checkpoint(task, expected_kanban_sha256="stale")
    assert bytes_pair(task) == before


def test_terminal_verifier_reports_safe_repair_but_refuses_close(task):
    spec = importlib.util.spec_from_file_location("terminal_local", RUNTIME / "rh-kanban-terminal-state.py")
    terminal = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = terminal
    spec.loader.exec_module(terminal)
    path = task / "kanban.json"
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()["localValidation"])
    data["localValidation"]["observations"][0]["outcome"] = "failed"
    path.write_text(json.dumps(data))
    assert terminal.verify(path, task / "checklist.md").outcome == "safe-to-continue"
    data.update(currentLane="Review/PR", substate="Done evidence pending")
    data["scheduler"]["runState"] = "succeeded"
    path.write_text(json.dumps(data))
    assert terminal.verify(path, task / "checklist.md").outcome == "failed"
