import json

import pytest

import local_smoke_evidence as reports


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
def test_rejects_malformed_or_foreign_report(field, value):
    proof = record()
    proof[field] = value
    body = "Local smoke evidence: " + json.dumps(proof)
    assert not reports.accepted(body, record()["task"])


def test_malformed_report_is_not_accepted():
    assert not reports.accepted("Local smoke evidence: {bad}", record()["task"])
    assert not reports.accepted("local-only screenshot inspected", record()["task"])
