"""Historical evidence is typed and associated but confers no present authority."""
import copy
import os
import shutil
import subprocess
import sys

import pytest

from test_historical_kanban_integrity import historical, historical_task, tree_hashes
from test_rh_kanban_json_validate import HARNESS_ROOT, mod


def exception_record():
    return {
        "version": 1, "id": "old-exception", "kind": "operator-approved-final-validation-exception",
        "repository": "pivan", "requirementId": "final", "revision": "b" * 40,
        "reason": "deterministic-validation-environment-failure", "failedObservation": "a" * 64,
        "operatorApproval": {"source": "trace", "summary": "Historical decision", "recordedAt": "2026-07-10T09:00:00Z"},
        "supportingEvidence": [
            {"kind": kind, "path": "/archived/evidence", "summary": "Historical evidence"}
            for kind in ("focused-repeat", "tool-selection-proof")
        ],
        "allowedScopes": ["publication", "merge-close"],
    }


def override_record():
    return {
        "schemaVersion": 1, "id": "d" * 64, "gate": "local-validation.final", "state": "accepted",
        "effects": ["allow-publication", "allow-terminal-close"],
        "target": {"taskPath": "/archived/task", "repository": "pivan", "revision": "b" * 40},
        "operator": {"provenance": "task-trace-explicit", "messageId": None, "summary": "Historical decision", "recordedAt": "2026-07-10T09:00:00.123456+00:00"},
        "evidence": [{"kind": kind, "ref": "/archived/evidence", "summary": "Historical evidence"}
                     for kind in ("failed-check", "diagnosis", "focused-proof", "operator-approval")],
        "expires": {"mode": "on-target-change"}, "consumedBy": [],
    }


@pytest.mark.parametrize("version", [2, 3])
def test_archived_exceptions_and_overrides_are_not_current_approval(tmp_path, version):
    value = historical(version)
    value["localValidation"]["exceptions"] = [exception_record()]
    value["operatorOverrides"] = [override_record()]
    task = historical_task(tmp_path, value)
    before = tree_hashes(tmp_path)
    result = mod.run(task / "kanban.json")
    assert "not current execution or delivery evidence" in result.warnings[0]
    assert tree_hashes(tmp_path) == before
    # The normal execution validator cannot take this archived override as approval.
    with pytest.raises(mod.ValidationError):
        mod.validate(value)


@pytest.mark.parametrize("case", [
    "foreign-exception", "exception-extra", "exception-approval", "exception-support", "exception-version",
    "override-extra", "override-target", "override-effect", "override-gate", "override-proof", "override-version", "override-duplicate",
])
def test_corrupt_archived_authority_records_fail_closed(tmp_path, case):
    value = historical()
    exc, override = exception_record(), override_record()
    value["localValidation"]["exceptions"] = [exc]
    value["operatorOverrides"] = [override]
    if case == "foreign-exception": exc["failedObservation"] = "f" * 64
    elif case == "exception-extra": exc["unknown"] = True
    elif case == "exception-approval": exc["operatorApproval"]["source"] = "invented"
    elif case == "exception-support": exc["supportingEvidence"] = []
    elif case == "exception-version": exc["version"] = True
    elif case == "override-extra": override["unknown"] = True
    elif case == "override-target": override["target"]["revision"] = "bad"
    elif case == "override-effect": override["effects"] = ["bypass-protection"]
    elif case == "override-gate": override["gate"] = "manual-deploy-release"
    elif case == "override-proof": override["evidence"] = []
    elif case == "override-version": override["schemaVersion"] = True
    elif case == "override-duplicate": value["operatorOverrides"].append(copy.deepcopy(override))
    task = historical_task(tmp_path, value)
    before = tree_hashes(tmp_path)
    with pytest.raises(mod.ValidationError):
        mod.run(task / "kanban.json", local_check_noise_policy=True)
    assert tree_hashes(tmp_path) == before


@pytest.mark.parametrize("corrupt", [False, True])
def test_retained_legacy_journal_and_helper_completion_are_associated(tmp_path, corrupt):
    value = historical()
    journal = value["localValidation"]
    journal["legacyJournal"] = historical(2)["localValidation"]
    first = journal["observations"][0]
    first.update(outcome="incomplete", provenance="helper-execution")
    terminal = copy.deepcopy(first)
    terminal.update(sequence=2, requestId="e" * 64, outcome="passed")
    if corrupt: terminal["revision"] = "f" * 40
    journal["observations"].append(terminal)
    task = historical_task(tmp_path, value)
    before = tree_hashes(tmp_path)
    if corrupt:
        with pytest.raises(mod.ValidationError, match="contradictory execution completion"):
            mod.run(task / "kanban.json")
    else:
        mod.run(task / "kanban.json")
    assert tree_hashes(tmp_path) == before


@pytest.mark.parametrize("malformed", [False, True])
def test_copied_shipped_cli_has_archive_dependency_and_negative_refusal(tmp_path, malformed):
    package = tmp_path / "payload"
    shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__", "*.pyc"))
    workspace = tmp_path / "workspace"
    task = historical_task(workspace, historical())
    (workspace / "AGENTS.md").write_text("# Fixture rules\n")
    (workspace / "README.md").write_text("# Fixture workspace\n")
    if malformed: (task / "kanban.json").write_bytes(b'{"schemaVersion":3, broken')
    before = tree_hashes(workspace)
    env = {"PATH": os.environ["PATH"], "PIVAN_WORKSPACE_ROOT": str(workspace), "PYTHONDONTWRITEBYTECODE": "1"}
    result = subprocess.run([sys.executable, str(package / "cli.py"), "kanban-json-validate", str(workspace)],
                            cwd=workspace, env=env, text=True, capture_output=True)
    assert (result.returncode == 0) == (not malformed), result.stdout + result.stderr
    assert "failures: " + ("1" if malformed else "0") in result.stdout
    assert tree_hashes(workspace) == before
