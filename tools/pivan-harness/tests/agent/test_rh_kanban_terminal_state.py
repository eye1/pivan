"""Terminal routing delegates facts; historical artifacts cannot execute policy."""
import importlib.util
import json
from pathlib import Path
import sys

import pytest

from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer, merged_source
from test_task_evidence import run

ROOT = Path(__file__).resolve().parents[4]
spec = importlib.util.spec_from_file_location("rh_kanban_terminal_state", ROOT / "tools/pivan-harness/runtime/agent/rh-kanban-terminal-state.py")
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def test_terminal_transports_complete_proof_without_loss(fixture):
    folder, _, _ = fixture
    _, proof = merged_source(fixture)
    parsed = mod.parse_pr_item(proof)
    assert mod.local_validation_pr_metadata(parsed) == proof
    assert mod.verify(folder / "kanban.json", folder / "checklist.md", [parsed]).outcome == "close-eligible"
    missing = mod.verify(folder / "kanban.json", folder / "checklist.md")
    # Advanced squash base cannot be treated as synchronized without exact PR proof.
    assert missing.outcome == "failed"
    assert any("Exact recorded repository/PR proof required" in finding.message for finding in missing.findings)


@pytest.mark.parametrize("narrative", ["smoke failed", "operator approval required", "no failed checks", "PR open", "all delivered"])
def test_terminal_verdict_is_not_narrative_or_worker_outcome(fixture, narrative):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    value["handoffEvidence"] = narrative
    value["scheduler"].update(runState="failed", lastOutcome=narrative)
    (folder / "kanban.json").write_text(json.dumps(value))
    assert mod.verify(folder / "kanban.json", folder / "checklist.md", [mod.parse_pr_item(proof)]).outcome == "close-eligible"


@pytest.mark.parametrize("gate,outcome", [("failure", "failed"), ("stop", "needs-operator"), ("review", "needs-operator"), ("open", "needs-operator")])
def test_terminal_preserves_real_delivery_gates(fixture, gate, outcome):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    if gate == "failure":
        assert run(fixture, "smoke", "raise SystemExit(1)").returncode == 1
    elif gate == "stop":
        value["scheduler"]["stopRequested"] = True
        (folder / "kanban.json").write_text(json.dumps(value))
    elif gate == "review":
        proof["reviewDecision"] = "CHANGES_REQUESTED"
    else:
        proof["state"] = "OPEN"
    assert mod.verify(folder / "kanban.json", folder / "checklist.md", [mod.parse_pr_item(proof)]).outcome == outcome


@pytest.mark.parametrize("version,status,outcome", [(1, "✅ Done", "historical-read-only"), (2, "✅ Done", "historical-read-only"), (1, "❌ Cancelled", "historical-read-only"), (2, "🟡 In progress", "needs-operator")])
def test_historical_artifacts_are_inspectable_not_close_authority(task, version, status, outcome):
    path = task / "kanban.json"
    value = json.loads(path.read_text())
    value["schemaVersion"] = version
    if version == 2:
        value["localValidation"] = {"version": 1, "legacyFailure": None, "requirements": [], "observations": []}
    value["historicalExecutionEvidence"] = [{"deliveredSourceRecovery": {"schemaVersion": 1, "id": "retained-old-receipt", "evidence": "original failure and settlement"}}]
    path.write_text(json.dumps(value))
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("🟡 In progress", status))
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    assert mod.verify(path, checklist).outcome == outcome
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == before


def test_scope_scan_cannot_escape_workspace(task):
    root = task.parents[2]
    scoped = mod.resolve_scan_scope(root, [str(task)])
    assert scoped[0].task_ids == frozenset({"T0999"})
    assert mod.resolve_scan_scope(root, []) == []
    with pytest.raises(ValueError, match="under epics"):
        mod.resolve_scan_scope(root, [str(root)])


def test_lossy_display_projection_cannot_reconstruct_provider_proof():
    displayed = mod.PrState(number="7", state="MERGED", url="https://github.com/fixture/fixture/pull/7", checks_failed=[])
    assert mod.local_validation_pr_metadata(displayed) == {}
    assert mod.exit_code("historical-read-only") == 0


def test_obsolete_policy_functions_are_actually_gone():
    for name in ("contains_validation_failure", "contains_ci_failure", "contains_smoke_pass",
                 "contains_hosted_ci_override_approval", "local_ci_sufficient_close_evidence",
                 "delivered_source_recovery_records", "validate_delivered_source_recovery",
                 "registered_async_remote_ci_covers_pending_checks"):
        assert not hasattr(mod, name), name
