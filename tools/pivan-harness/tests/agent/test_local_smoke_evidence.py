"""Local evidence acceptance is intentional, task-confined and survives expiration."""
import json
from pathlib import Path
import runpy

import pytest

existing = runpy.run_path(str(Path(__file__).with_name("test_rh_kanban_terminal_state.py")))
mod = existing["mod"]
make_task = existing["make_task"]


def record():
    return {"task": "epics/E9999-fixture/T0999-fixture", "scenario": "Live arrival/navigation",
            "screenshot": "tmp/E9999/T0999/screenshots/proof.png", "capture": "passed", "inspection": "passed",
            "analysis": "Empty tab discovers a completed capture; navigation boundaries and filename match.",
            "sourceRevision": "a" * 40, "sha256": "b" * 64, "bytes": 120,
            "inspectedAt": "2026-10-06T08:00:00Z", "temporary": True}


def verify(tmp_path, proof, extra=""):
    task = make_task(tmp_path / "epics/E9999-fixture", lane="Review/PR", substate="Done evidence pending",
                     run_state="succeeded", evidence="Local validation passed. Final dev-app smoke passed. Release notes: not required — test-only fixture.",
                     last_outcome="Local validation and final smoke passed.", next_action="Finalize task.")
    body = "Images are local-only, temporary and not remotely viewable.\nLocal smoke evidence: " + json.dumps(proof) + "\n" + extra
    pr = mod.PrState(number="12", state="CLOSED", merged=True, body=body)
    return mod.verify(task / "kanban.json", task / "checklist.md", [pr])


def test_accepts_inspected_local_evidence_after_expiration(tmp_path):
    result = verify(tmp_path, record())
    assert result.outcome == "close-eligible", result.findings
    assert not (tmp_path / "tmp/E9999/T0999/screenshots/proof.png").exists()


@pytest.mark.parametrize("field,value", [
    ("task", "epics/E0005-foreign/T0999-fixture"),
    ("screenshot", "tmp/E0005/T0999/screenshots/proof.png"),
    ("screenshot", "tmp/E9999/T0999/screenshots/../proof.png"),
    ("screenshot", "tmp/E9999/T0999/screenshots/proof.svg"),
    ("capture", "failed"), ("inspection", "failed"), ("analysis", ""),
    ("scenario", ""), ("sourceRevision", "unknown"), ("sha256", ""),
    ("bytes", 0), ("bytes", True), ("bytes", 17 * 1024 * 1024),
    ("inspectedAt", "invalid"), ("temporary", False),
])
def test_rejects_incomplete_foreign_or_unsuccessful_records(tmp_path, field, value):
    proof = record()
    proof[field] = value
    result = verify(tmp_path, proof)
    assert result.outcome == "failed", result.findings
    assert any("local smoke evidence" in item.message for item in result.findings)


def test_successful_record_does_not_mask_failed_smoke(tmp_path):
    result = verify(tmp_path, record(), "Final dev-app smoke failed; deletion still shows stale bytes.")
    assert result.outcome == "failed", result.findings


def test_malformed_record_is_not_accepted():
    assert not mod.local_smoke.accepted("Local smoke evidence: {bad}", record()["task"])
    assert not mod.local_smoke.accepted("local-only screenshot inspected", record()["task"])
