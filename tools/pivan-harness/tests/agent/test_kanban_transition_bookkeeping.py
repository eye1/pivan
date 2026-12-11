from contextlib import redirect_stderr, redirect_stdout
import fcntl
import io
import json
import os
import shlex
import sys

import pytest

import kanban_transition as transition
from kanban_schema_runtime import validate
from kanban_transition_rules import normalize_metadata
from harness_kit import HARNESS_ROOT, cli, minimal_workspace

EXTENDED = (HARNESS_ROOT / "tests/fixtures/kanban-v1-extensions.json").read_text()
HANDOFF_FIELDS = {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
GENERATION = "scratch.noindex/.pivan-maintenance/E9999-T0999-generation.json"
WRITTEN = {"epics/E9999-fixture/T0999-fixture/kanban.json", GENERATION}


def adverse_record():
    record = json.loads(EXTENDED)
    record["scheduler"]["pauseRequested"] = True
    record.update(ownerSession="independent-owner", planningSessionCostUsd=0.2, warnings=["Retain failed evidence."],
                  successor="epics/E9999-fixture/T0998-successor", implementationStartedAt="2026-09-20T09:00:00Z")
    return record


class Fixture:
    def __init__(self, root, monkeypatch):
        self.monkeypatch = monkeypatch
        self.ws = minimal_workspace(root / "selected workspace", "epics/E9999-fixture/INDEX.md", GENERATION)
        self.task = self.ws / "epics/E9999-fixture/T0999-fixture"
        self.task.mkdir()
        for name in ("checklist.md", "plan.md", "trace.md"):
            (self.task / name).write_text("## Status: 🟡 In progress\n")
        self.path = self.task / "kanban.json"
        self.record = adverse_record()
        self.write(self.record)

    def write(self, record, status=None):
        self.path.write_text(json.dumps(record))
        if status is not None:
            (self.task / "checklist.md").write_text(f"## Status: {status}\n")

    def saved(self):
        return json.loads(self.path.read_text())

    def snapshot(self):
        return {str(p.relative_to(self.ws)): (p.read_bytes(), p.stat().st_ino, p.stat().st_mtime_ns)
                for p in self.ws.rglob("*") if p.is_file()}

    def argv(self, *args):
        return ["kanban-transition", str(self.task), "--next-action", "Packet ready.", "--evidence",
                "Packet inspected.", "--timestamp", "2026-10-06T10:05:00+02:00", *args]

    def invoke(self, *args, selected=None):
        with self.monkeypatch.context() as patch, redirect_stdout(io.StringIO()), redirect_stderr(io.StringIO()):
            patch.setattr(sys, "argv", self.argv(*args))
            try:
                return transition.main(str(selected or self.ws)) or 0
            except SystemExit as error:
                return error.code if isinstance(error.code, int) else 1

    def changed(self, before):
        after = self.snapshot()
        return {key for key in after if after[key] != before.get(key)}


@pytest.fixture
def bookkeeping(tmp_path, monkeypatch):
    return Fixture(tmp_path, monkeypatch)


@pytest.mark.parametrize("scheduled", [False, True])
def test_bookkeeping_changes_only_handoff_fields(bookkeeping, scheduled):
    record = bookkeeping.record
    if not scheduled:
        record = {**record, "scheduler": None, "currentLane": "Intake", "substate": "Ready"}
    bookkeeping.write(record, "🟡 In progress" if scheduled else "🟡 Not started")
    before = bookkeeping.snapshot()
    lane = (record["currentLane"], record["substate"])
    assert bookkeeping.invoke("--bookkeeping", "--lane", lane[0], "--substate", lane[1]) == 0
    saved = bookkeeping.saved()
    assert {key for key in saved if saved[key] != record[key]} == HANDOFF_FIELDS
    assert saved["transitions"][:-1] == record["transitions"]
    assert (saved["transitions"][-1]["fromLane"], saved["transitions"][-1]["toLane"]) == (lane[0], lane[0])
    assert bookkeeping.changed(before) == WRITTEN


REFUSED = ["--lane Intake --substate Ready --run-state pending", "--lane Intake --substate Ready",
           "--lane invalid --substate Ready --run-state idle", "--lane Intake --substate '' --run-state idle",
           *["--bookkeeping " + flags for flags in (
               "--phase qa", "--run-state running", "--lane Coding", "--substate Running", "--resume-prompt x",
               "--repo x", "--last-outcome x", "--substate ''", "--base-branch main", "--feature-branch feature",
               "--deploy-target test", "--pr-number 0", "--pr-url https://github.com/e/p/pull/1", "--pr-state open",
               "--pr-ci pending", "--pr-task-link checklist.md", "--repository-json {}", "--pull-request-json {}")],
           "--phase qa --repo fixture --pr-number 0", "--phase qa --pull-request-json {malformed",
           "--phase qa --repository-json " + shlex.quote(json.dumps({
               "name": "fixture", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None,
               "pullRequests": [{"number": True, "url": None, "state": "open", "ci": "pending", "taskLink": None}]}))]


@pytest.mark.parametrize("flags", REFUSED)
def test_refused_arguments_write_nothing(bookkeeping, flags):
    before = bookkeeping.snapshot()
    assert bookkeeping.invoke(*shlex.split(flags)) != 0
    assert bookkeeping.snapshot() == before


RECORD_FAULTS = {
    "unsupported-shape": lambda r: {"schemaVersion": 1},
    "allowed-actions": lambda r: {**r, "allowedActions": 42},
    "run-state": lambda r: {**r, "scheduler": {**r["scheduler"], "runState": "pending"}},
    "hitl-gate": lambda r: {**r, "hitlGates": {"qaManualSmoke": "yes", "reviewPr": False}},
    "lane-type": lambda r: {**r, "currentLane": ["Intake"]},
    "empty-substate": lambda r: {**r, "substate": ""},
    "stop-requested": lambda r: {**r, "scheduler": {**r["scheduler"], "stopRequested": "yes"}},
    "remote-ci": lambda r: {**r, "remoteCi": {"activeRequests": [{}], "runHistory": []}},
    "schema-2": lambda r: {**r, "schemaVersion": 2},
    "schema-3": lambda r: {**r, "schemaVersion": 3},
    "malformed": None, "missing": None, "other-workspace": None,
}


@pytest.mark.parametrize("fault", [name for name, mutate in RECORD_FAULTS.items() if mutate])
def test_normalization_refuses_unsafe_records(fault):
    data = RECORD_FAULTS[fault](adverse_record())
    before = json.dumps(data)
    with pytest.raises(SystemExit, match="schema"):
        normalize_metadata(data, validate=validate, profile="active", bookkeeping=True)
    assert json.dumps(data) == before


@pytest.mark.parametrize("fault", ["unsupported-shape", "malformed", "missing", "other-workspace", "schema-3"])
def test_invalid_missing_or_foreign_records_write_nothing(bookkeeping, tmp_path, fault):
    selected = None
    if fault == "malformed":
        bookkeeping.path.write_text("{malformed")
    elif fault == "missing":
        bookkeeping.path.unlink()
    elif fault == "other-workspace":
        selected = minimal_workspace(tmp_path / "other workspace")
    else:
        bookkeeping.write(RECORD_FAULTS[fault](bookkeeping.record))
    before = bookkeeping.snapshot()
    assert bookkeeping.invoke("--bookkeeping", selected=selected) != 0
    assert bookkeeping.snapshot() == before


@pytest.mark.parametrize("status, lane, substate", [
    ("🟡 In progress", "Done", "Complete"), ("❌ Cancelled", "Done", "Complete"), ("✅ Done", "Done", "Running"),
    ("✅ Done", "Cancelled", "Cancelled"), ("✅ Done", "Review/PR", "Done evidence pending"),
    ("✅ Done", "QA", "Complete"), ("🟡 Not started", "Done", "Complete"), ("", "Done", "Complete"),
    ("✅ Done\n## Status: ✅ Done", "Done", "Complete"),
])
def test_lifecycle_status_and_lane_must_agree(bookkeeping, status, lane, substate):
    bookkeeping.write({**bookkeeping.record, "currentLane": lane, "substate": substate}, status)
    before = bookkeeping.snapshot()
    assert bookkeeping.invoke("--bookkeeping") != 0
    assert bookkeeping.snapshot() == before


@pytest.mark.parametrize("worker", [None, "running", "failed"])
def test_done_bookkeeping_appends_evidence_and_keeps_lifecycle(bookkeeping, worker):
    record = bookkeeping.record
    completed = {**record, "currentLane": "Done", "substate": "Complete",
                 "handoffEvidence": "Task completion accepted by tester; original failures retained.",
                 "transitions": [{"at": "2026-10-06T10:00:00Z", "fromLane": "Review/PR", "toLane": "Done",
                                  "reason": "finalize helper — task closed", "evidence": "tester accepted"}],
                 "scheduler": None if worker is None else {**record["scheduler"], "runState": worker}}
    bookkeeping.write(completed, "✅ Done")
    before = bookkeeping.snapshot()
    assert bookkeeping.invoke("--bookkeeping", "--lane", "Done", "--substate", "Complete") == 0
    saved = bookkeeping.saved()
    assert {key for key in saved if saved[key] != completed[key]} == HANDOFF_FIELDS
    assert saved["handoffEvidence"] == completed["handoffEvidence"] + "\nPacket inspected."
    assert saved["transitions"][:-1] == completed["transitions"]
    assert saved["transitions"][-1]["reason"] == "bookkeeping — Packet inspected."
    assert bookkeeping.changed(before) == WRITTEN


def test_timestamp_phase_and_custom_run_state(bookkeeping):
    record = bookkeeping.record
    before = bookkeeping.snapshot()
    assert bookkeeping.invoke("--bookkeeping", "--timestamp", "2026-10-06 10:05") == 0
    saved = bookkeeping.saved()
    assert (saved["lastUpdated"], saved["scheduler"]) == ("2026-10-06T10:05:00Z", record["scheduler"])
    assert bookkeeping.changed(before) == WRITTEN
    assert bookkeeping.invoke("--phase", "qa") == 0
    saved = bookkeeping.saved()
    assert (saved["currentLane"], saved["substate"], saved["scheduler"]["runState"]) == ("QA", "Running", "running")
    assert "deadline" not in saved["scheduler"]
    bookkeeping.write({**record, "scheduler": None, "currentLane": "Intake", "substate": "Ready"})
    assert bookkeeping.invoke("--lane", "Intake", "--substate", "Ready", "--run-state", "idle") == 0
    assert bookkeeping.saved()["scheduler"]["runState"] == "idle"


def test_busy_writer_refuses_public_dispatch(bookkeeping):
    fd = os.open(bookkeeping.task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        before = bookkeeping.snapshot()
        busy = cli(HARNESS_ROOT / "cli.py", "--workspace", bookkeeping.ws, *bookkeeping.argv("--bookkeeping"))
        assert busy.returncode != 0 and "writer is busy" in busy.stderr
        assert bookkeeping.snapshot() == before
    finally:
        os.close(fd)
