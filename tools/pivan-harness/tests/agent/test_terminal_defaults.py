"""Historical explicit report adoption remains an optional utility, not a default.

New-task/public packaged operation coverage lives in test_certification_retirement.
These fixtures protect retained storage/CAS and adverse-record preservation.
"""
import json
from pathlib import Path
import subprocess
import sys

import pytest

import terminal_evidence as evidence
import terminal_readiness as readiness
from test_terminal_evidence import setup, real_source, record, snapshot, PACKAGE
from test_terminal_gate_facts import operational


@pytest.mark.parametrize("field,value", [("planningSessionCostUsd", 42), ("ownerSession", "new-owner"),
                                       ("hitlGates", {"qaManualSmoke": True, "reviewPr": False, "deployRelease": False})])
def test_adoption_rechecks_concurrent_controls(operational, monkeypatch, field, value):
    workspace, task, _, _, sources, _ = operational
    data, _ = record(operational)
    original = readiness.assess

    def intervening_write(*args):
        result = original(*args)
        metadata = json.loads((task / "kanban.json").read_text())
        metadata[field] = value
        (task / "kanban.json").write_text(json.dumps(metadata))
        return result

    monkeypatch.setattr(readiness, "assess", intervening_write)
    with pytest.raises(evidence.Invalid, match="Saved controls changed"):
        readiness.activate(workspace, task, sources, evidence.digest(data), readiness.CAPABILITY)
    assert not (task / readiness.SELECTOR).exists()
    assert json.loads((task / "kanban.json").read_text())[field] == value


@pytest.mark.usefixtures("real_source")
def test_public_adoption_is_explicit_idempotent_and_not_authority(operational):
    workspace, task, scratch, source, _, _ = operational
    data, _ = record(operational)
    capability = scratch / "capabilities.json"
    capability.write_text(json.dumps(evidence.CAPABILITIES))
    command = [sys.executable, str(PACKAGE / "tests/fixtures/fixture_git_cli.py"), str(PACKAGE),
               "--workspace", str(workspace),
               "terminal-evidence", "adopt", str(task), "--source", "repo=" + str(source),
               "--expect", evidence.digest(data), "--capabilities", str(capability.relative_to(workspace))]
    before = (task / "kanban.json").read_bytes()
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["status"] == "adopted"
    assert json.loads(result.stdout)["authority"] is False
    selected = snapshot(task)
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert json.loads(result.stdout)["status"] == "unchanged"
    assert snapshot(task) == selected
    assert (task / "kanban.json").read_bytes() == before
    capability.write_text('{}')
    result = subprocess.run(command, text=True, capture_output=True)
    assert result.returncode == 1
    assert json.loads(result.stdout)["status"] == "refused"
    assert snapshot(task) == selected
