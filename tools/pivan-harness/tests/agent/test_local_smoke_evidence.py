import json

import pytest

from test_rh_task_finalize import make_workspace
from kanban_schema import PrState
from kanban_terminal_verification import verify
from terminal_gate_facts import owner

reports = owner("local_smoke_evidence")


def record():
    return {"task": "epics/E9999-fixture/T0999-fixture", "scenario": "Live arrival/navigation",
            "screenshot": "scratch.noindex/E9999/T0999/screenshots/proof.png", "capture": "passed", "inspection": "passed",
            "analysis": "Empty tab discovers a completed capture; navigation boundaries and filename match.",
            "sourceRevision": "a" * 40, "sha256": "b" * 64, "bytes": 120,
            "inspectedAt": "2026-10-06T08:00:00Z", "temporary": True}


@pytest.mark.parametrize("folder", ["screenshots", "evidence/screenshots"])
def test_accepts_inspected_local_report_after_expiration(tmp_path, folder):
    proof = record()
    proof["screenshot"] = f"scratch.noindex/E9999/T0999/{folder}/proof.png"
    assert reports.accepted("Local smoke evidence: " + json.dumps(proof), proof["task"])
    assert not (tmp_path / proof["screenshot"]).exists()


@pytest.mark.parametrize("field,value", [
    ("task", "epics/E0005-foreign/T0999-fixture"),
    ("screenshot", "scratch.noindex/E0005/T0999/screenshots/proof.png"),
    ("screenshot", "scratch.noindex/E9999/T0999/screenshots/../proof.png"),
    ("screenshot", "scratch.noindex/E9999/T0999/screenshots/proof.svg"),
    ("screenshot", "scratch.noindex/E9999/T0999/disposable/screenshots/proof.png"),
    ("screenshot", "scratch.noindex/E9999/T0999/evidence/../screenshots/proof.png"),
    ("capture", "failed"), ("inspection", "failed"), ("analysis", ""),
    ("scenario", ""), ("sourceRevision", "unknown"), ("sha256", ""),
    ("bytes", 0), ("bytes", True), ("bytes", 17 * 1024 * 1024),
    ("inspectedAt", "invalid"), ("temporary", False),
])
def test_report_rejection_cannot_veto_lifecycle_inspection(tmp_path, field, value):
    task = make_workspace(tmp_path)
    proof = record()
    proof[field] = value
    body = "Local smoke evidence: " + json.dumps(proof)
    assert not reports.accepted(body, record()["task"])
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = verify(task / "kanban.json", task / "checklist.md", [PrState(number="12", body=body)])
    assert result.outcome == "close-eligible"
    assert {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()} == before


def test_report_and_failed_smoke_remain_original_observations(tmp_path):
    task = make_workspace(tmp_path)
    body = "Local smoke evidence: " + json.dumps(record()) + "\nFinal dev-app smoke failed."
    pr = PrState(number="12", body=body, checks_failed=["smoke"])
    result = verify(task / "kanban.json", task / "checklist.md", [pr])
    assert result.outcome == "close-eligible"
    assert pr.body == body and pr.checks_failed == ["smoke"]
    assert any("smoke" in item.message for item in result.findings)


def test_malformed_report_is_not_accepted():
    assert not reports.accepted("Local smoke evidence: {bad}", record()["task"])
    assert not reports.accepted("local-only screenshot inspected", record()["task"])
