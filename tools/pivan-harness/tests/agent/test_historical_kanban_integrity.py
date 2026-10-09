"""Unsupported legacy records are refused; independent v1 coverage stays supported."""
import copy
import json
import subprocess
import sys

import pytest

from test_rh_kanban_json_validate import VALIDATOR, canonical, mod


def historical(version=3, run_state="running"):
    value = canonical(schemaVersion=version, currentLane="Done", substate="Complete", repositories=[])
    value["scheduler"]["runState"] = run_state
    value["localValidation"] = {
        "version": 2 if version == 3 else 1, "legacyFailure": None,
        "requirements": [{"id": "final", "kind": "final-validation", "repository": "pivan", "argv": ["never-execute-this"]}],
        "observations": [],
    }
    if version == 3:
        value["phaseDeclaredAt"] = "2026-07-10T09:00:00Z"
    observation = {
        "requestId": "a" * 64, "requirementId": "final", "taskPath": "/archived/task",
        "runId": "old-run", "rpcSessionId": "old-session", "sessionPath": "/archived/session.jsonl",
        "worktree": "/archived/worktree", "revision": "b" * 40, "logPath": "/archived/log",
        "observedAt": "2026-07-10T09:00:00Z", "failureGeneration": 1, "outcome": "failed",
        "provenance": "worker-report", "supersedesLegacy": None,
    }
    if version == 3:
        observation.update(sequence=1, logDigest="c" * 64, executionId="a" * 64, environment={})
    value["localValidation"]["observations"].append(observation)
    return value


def historical_task(root, value, status="✅ Done"):
    task = root / "epics/E9999-history/T0001-history"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
    (task / "checklist.md").write_text(f"# Task\n\n## Status: {status}\n")
    (task / "journal.json").write_bytes(b'{"old":"journal bytes"}\n')
    (task / "receipt.json").write_bytes(b'{"old":"receipt bytes"}\n')
    return task


def tree_hashes(root):
    import hashlib
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in root.rglob("*") if p.is_file()}


@pytest.mark.parametrize("version", [2, 3])
@pytest.mark.parametrize("run_state", ["succeeded", "running", "blocked"])
@pytest.mark.parametrize("noise", [False, True])
def test_historical_integrity_never_adopts_executes_or_writes(tmp_path, version, run_state, noise):
    value = historical(version, run_state)
    value["hitlGates"]["reviewPr"] = True  # Retained selection is not current approval.
    task = historical_task(tmp_path, value)
    before = tree_hashes(tmp_path)
    with pytest.raises(mod.ValidationError):
        mod.run(task / "kanban.json", local_check_noise_policy=noise)
    assert tree_hashes(tmp_path) == before
    for profile in ("active", "terminal", "strict", "not-started"):
        with pytest.raises(mod.ValidationError):
            mod.validate(value, profile=profile, local_check_noise_policy=noise)


@pytest.mark.parametrize("case", [
    "missing-status", "duplicate-status", "nonterminal", "cancelled", "malformed-status", "lock", "malformed-lock",
    "owner", "lane", "condition", "pushback", "return", "stop-condition", "stop", "pause", "queued", "needs-operator",
    "version", "bool-version", "unknown", "unknown-nested", "missing-phase", "bad-phase", "schema2-phase",
    "bad-journal", "unknown-journal", "unknown-observation", "foreign-requirement", "bad-outcome", "bad-digest",
    "bad-sequence", "bad-completion", "bad-environment", "bool-generation", "schema2-journal2", "bad-override",
])
@pytest.mark.parametrize("noise", [False, True])
def test_historical_refusals_are_strict_even_when_scoped(tmp_path, case, noise):
    value = historical()
    status = "✅ Done"
    if case == "nonterminal": status = "🟡 In progress"
    elif case == "cancelled": status = "❌ Cancelled"
    elif case == "malformed-status": status = "✅ Done extra"
    elif case == "owner": value["ownerSession"] = "live-session"
    elif case == "lane": value["currentLane"] = "Coding"
    elif case == "condition": value["substate"] = "Needs operator"
    elif case == "pushback": value["pushback"] = {}
    elif case == "return": value["targetReturnLane"] = "QA"
    elif case == "stop-condition": value["stopConditions"] = ["await approval"]
    elif case in {"stop", "pause"}: value["scheduler"][case + "Requested"] = True
    elif case in {"queued", "needs-operator"}: value["scheduler"]["runState"] = case
    elif case == "version": value["schemaVersion"] = 4
    elif case == "bool-version": value["schemaVersion"] = True
    elif case == "unknown": value["unrecognizedExecutableField"] = True
    elif case == "unknown-nested": value["scheduler"]["authority"] = True
    elif case == "missing-phase": del value["phaseDeclaredAt"]
    elif case == "bad-phase": value["phaseDeclaredAt"] = "2026-02-30T09:00:00Z"
    elif case == "schema2-phase": value["schemaVersion"] = 2
    elif case == "bad-journal": value["localValidation"]["version"] = True
    elif case == "unknown-journal": value["localValidation"]["authority"] = True
    elif case == "unknown-observation": value["localValidation"]["observations"][0]["unknown"] = True
    elif case == "foreign-requirement": value["localValidation"]["observations"][0]["requirementId"] = "foreign"
    elif case == "bad-outcome": value["localValidation"]["observations"][0]["outcome"] = "green"
    elif case == "bad-digest": value["localValidation"]["observations"][0]["logDigest"] = "bad"
    elif case == "bad-sequence": value["localValidation"]["observations"][0]["sequence"] = 2
    elif case == "bad-completion": value["localValidation"]["observations"][0]["executionId"] = "d" * 64
    elif case == "bad-environment": value["localValidation"]["observations"][0]["environment"] = {"unknown": "value"}
    elif case == "bool-generation": value["localValidation"]["observations"][0]["failureGeneration"] = True
    elif case == "schema2-journal2": value["schemaVersion"] = 2; del value["phaseDeclaredAt"]
    elif case == "bad-override": value["operatorOverrides"] = [{"state": "accepted"}]
    task = historical_task(tmp_path, value, status)
    if case == "missing-status": (task / "checklist.md").unlink()
    elif case == "duplicate-status": (task / "checklist.md").write_text("## Status: ✅ Done\n## Status: 🟡 In progress\n")
    elif case in {"lock", "malformed-lock"}: (task / ".lock").write_text("{}" if case == "lock" else "{bad")
    before = tree_hashes(tmp_path)
    with pytest.raises(mod.ValidationError):
        mod.run(task / "kanban.json", local_check_noise_policy=noise, scope_roots=[tmp_path / "unrelated"])
    assert tree_hashes(tmp_path) == before


def coverage_history(merge=False):
    history = {
        "runId": 1, "attempt": 1, "runUrl": None, "repository": {"label": "pivan", "owner": "example", "name": "pivan"},
        "workflow": {"name": "CI", "path": None, "id": None}, "branch": "main", "headSha": "b" * 40,
        "status": "completed", "conclusion": "success", "observedAt": "2026-07-10T09:00:00Z",
        "requestIds": ["request"], "epicId": "E9999", "taskId": "T0001", "checks": [],
        "coverage": {"version": 1, "requiredSha": "b" * 40, "createdAt": "2026-07-10T09:00:00Z", "requiredChecks": ["Tests"]},
    }
    if merge:
        history["coverage"]["merge"] = {"featureRequestId": "request", "featureSha": "a" * 40, "featureBranch": "feature", "mergeSha": "b" * 40, "prUrl": "https://github.com/example/pivan/pull/1"}
    return history


@pytest.mark.parametrize("merge", [False, True])
def test_known_coverage_remains_strict_typed_and_read_only(merge):
    value = canonical(remoteCi={"activeRequests": [], "runHistory": [coverage_history(merge)]})
    run = value["remoteCi"]["runHistory"][0]
    run["unknown"] = [None, True]
    run["coverage"]["anything"] = {}
    if merge:
        run["coverage"]["merge"]["unknown"] = False
    before = copy.deepcopy(value)
    for profile in ("strict", "active", "terminal", "not-started"):
        mod.validate(value, profile=profile)
    assert value == before


@pytest.mark.parametrize("case", ["unknown", "version", "missing", "timestamp", "checks", "merge", "merge-url", "remote-extra", "remote-missing", "task-id"])
def test_malformed_coverage_cannot_bypass_remote_ci_contract(case):
    value = canonical(remoteCi={"activeRequests": [], "runHistory": [coverage_history(True)]})
    run = value["remoteCi"]["runHistory"][0]
    coverage = run["coverage"]
    if case == "unknown":
        coverage["anything"] = {}
        del coverage["requiredSha"]
    elif case == "version": coverage["version"] = True
    elif case == "missing": del coverage["requiredSha"]
    elif case == "timestamp": coverage["createdAt"] = "2026-02-30T09:00:00Z"
    elif case == "checks": coverage["requiredChecks"] = [1]
    elif case == "merge":
        coverage["merge"]["unknown"] = True
        del coverage["merge"]["featureSha"]
    elif case == "merge-url": coverage["merge"]["prUrl"] = "bad"
    elif case == "remote-extra":
        run["unknown"] = True
        del run["requestIds"]
    elif case == "remote-missing": del run["requestIds"]
    elif case == "task-id": run["taskId"] = "T0000"
    with pytest.raises(mod.ValidationError):
        mod.validate(value, local_check_noise_policy=True)


@pytest.mark.parametrize("noise", [False, True])
def test_mixed_record_cli_full_and_scoped_are_read_only(tmp_path, noise):
    for version in (1, 2, 3):
        root = tmp_path / f"family{version}"
        value = historical(version) if version > 1 else canonical(remoteCi={"activeRequests": [], "runHistory": [coverage_history(True)]})
        historical_task(root, value, "✅ Done" if version > 1 else "🟡 In progress")
    before = tree_hashes(tmp_path)
    for scoped in (False, True):
        args = [sys.executable, str(VALIDATOR), str(tmp_path)]
        if noise: args.append("--local-check-noise-policy")
        if scoped: args.extend(["--scope", str(tmp_path / "family2")])
        result = subprocess.run(args, capture_output=True, text=True)
        assert result.returncode == 1, result.stdout + result.stderr
        assert "files: 3" in result.stdout and "failures: 2" in result.stdout
    assert tree_hashes(tmp_path) == before
