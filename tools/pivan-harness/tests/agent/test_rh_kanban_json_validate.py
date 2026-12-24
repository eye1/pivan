#!/usr/bin/env python3
import copy
from functools import partial
import json
import os
import runpy
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import pytest
from kanban_classification import classification_issue
from merge_delegation import validate as validate_merge_delegation
import kanban_schema as schema
import kanban_validation as validation
import kanban_validation_files as files
import kanban_validation_rules as rules
from kanban_schema_runtime import lifecycle_profile, validate as validate_runtime

validate = partial(schema.validate, classify=classification_issue, validate_merge_delegation=validate_merge_delegation)

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
VALIDATOR = HARNESS_ROOT / "runtime/agent/rh-kanban-json-validate.py"
COMPLETED_PHASES = "\n## Phases\n\n### Phase 1 — Work\n\n- [x] Finish fixture work\n"


def canonical(**overrides):
    value = {
        "schemaVersion": 1,
        "classification": {"workType": "test", "area": "kanban"},
        "modeType": "Dispatcher-managed",
        "autonomyLevel": "A3",
        "ownerSession": None,
        "lastUpdated": "2026-07-10T09:00:00Z",
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": {
            "qaManualSmoke": False,
            "reviewPr": False,
            "deployRelease": False,
        },
        "currentLane": "Coding",
        "substate": "Running",
        "returnCount": 0,
        "targetReturnLane": None,
        "repositories": [
            {
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [
                    {
                        "number": 42,
                        "url": "https://github.com/example-org/repohub-gui/pull/42",
                        "state": "open",
                        "ci": "pending",
                        "taskLink": "checklist.md",
                    }
                ],
            }
        ],
        "guardrails": [
            {
                "label": "Tests",
                "checked": True,
                "status": "passed",
                "group": "validation",
                "evidence": "pytest passed",
                "reason": None,
                "command": "python3 -m pytest",
            }
        ],
        "handoffNextAction": "continue",
        "handoffResumePrompt": None,
        "handoffEvidence": "baseline",
        "transitions": [
            {
                "at": "2026-07-10T09:00:00+00:00",
                "fromLane": "Intake",
                "toLane": "Coding",
                "reason": "Implementation started.",
            }
        ],
        "pushback": None,
        "scheduler": {
            "runState": "running",
            "runId": "run-1",
            "attempt": 1,
            "controller": "test",
            "taskPath": "/workspace/task",
            "version": None,
            "piSession": None,
            "piSessionName": None,
            "piSessionPath": None,
            "continuationOf": None,
            "executionModel": None,
            "sessionCostUsd": 0.1,
            "started": "2026-07-10T09:00:00Z",
            "deadline": None,
            "lastHeartbeat": "2026-07-10T09:00:00Z",
            "pauseRequested": False,
            "stopRequested": None,
            "stopReason": None,
            "lastOutcome": "running",
        },
        "warnings": [],
        "historicalExecutionEvidence": [
            {"field": "pr", "value": "legacy text", "reason": "retained evidence"}
        ],
    }
    value.update(overrides)
    return value


def test_documented_smoke_fixture_passes_current_schema():
    example = ROOT / "docs/dev-bridge/kanban-fixture.example.json"
    validate(json.loads(example.read_text(encoding="utf-8")))


@pytest.fixture
def creation_task(tmp_path):
    task = tmp_path / "epics/E0001-fixture/T0001-customized"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 Not started\n**Task creation state:** finalized\n")
    data = canonical(currentLane="Intake", substate="Ready", scheduler=None,
                     ownerSession=None, handoffNextAction="Implement after Start",
                     planningSessionCostUsd=0.125, opaque={"retained": [None, True]})
    data["hitlGates"]["reviewPr"] = True
    (task / "kanban.json").write_text(json.dumps(data))
    return task


def test_creation_check_accepts_defaults_and_preserves_all_bytes(creation_task):
    before = {p.name: p.read_bytes() for p in creation_task.iterdir()}
    assert "configuration only" in validation.validate_creation_configuration(creation_task)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


def test_stored_warnings_are_advisory_and_do_not_change_creation_readiness(creation_task):
    path = creation_task / "kanban.json"
    baseline = validation.validate_creation_configuration(creation_task)
    data = json.loads(path.read_text())
    data["warnings"] = ["Historical note"]
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    result = subprocess.run([sys.executable, str(VALIDATOR), str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout
    scan = validation.scan(path, None, local_check_noise_policy=False, show_out_of_scope_warnings=False)
    assert (scan.valid, scan.warning_count, scan.failures) == (1, 1, [])
    assert validation.validate_creation_configuration(creation_task) == baseline
    assert path.read_bytes() == before


@pytest.mark.parametrize("field,invalid", [
    ("modeType", None), ("modeType", ""), ("modeType", "  "), ("modeType", "Monitor"),
    ("autonomyLevel", None), ("autonomyLevel", ""), ("autonomyLevel", "  "),
    ("autonomyLevel", "A0"), ("autonomyLevel", "unsupported"),
])
def test_creation_check_refuses_customized_invalid_configuration(creation_task, field, invalid):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data[field] = invalid
    validate_runtime(data, profile="not-started")
    path.write_text(json.dumps(data))
    before = {p.name: p.read_bytes() for p in creation_task.iterdir()}
    with pytest.raises(schema.ValidationError):
        validation.validate_creation_configuration(creation_task)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


@pytest.mark.parametrize("field", ["modeType", "autonomyLevel", "classification"])
def test_creation_check_validates_full_schema_first(creation_task, field):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    del data[field]
    path.write_text(json.dumps(data))
    with pytest.raises(schema.ValidationError):
        validation.validate_creation_configuration(creation_task)


@pytest.mark.parametrize("field,invalid,action", [
    ("classification", {"area": "\u00a0\n", "workType": "test"}, "#classify-existing-tasks"),
    ("modeType", "Monitor", "Dispatcher-managed"),
    ("autonomyLevel", "A0", "A3"),
])
def test_operator_wording(creation_task, field, invalid, action):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data[field] = invalid
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    with pytest.raises(schema.ValidationError) as refused:
        validation.validate_creation_configuration(creation_task)
    assert action in str(refused.value)
    assert path.read_bytes() == before


@pytest.mark.parametrize("autonomy", ["A1", "A2", "A3", "A4", "legacy a10"])
def test_creation_check_retains_existing_autonomy_policy(creation_task, autonomy):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data["autonomyLevel"] = autonomy
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    validation.validate_creation_configuration(creation_task)
    assert path.read_bytes() == before


@pytest.mark.parametrize("status,state", [
    ("🟡 Not started", "creating"), ("🟡 Not started", ""),
    ("🔵 Proposed", "finalized"), ("✅ Done", "finalized"),
    ("❌ Cancelled", "finalized"), ("🟡 In progress", "finalized"),
])
def test_creation_check_refuses_inapplicable_targets_without_conversion(creation_task, status, state):
    (creation_task / "checklist.md").write_text(f"## Status: {status}\n**Task creation state:** {state}\n")
    before = {p.name: p.read_bytes() for p in creation_task.iterdir()}
    with pytest.raises(schema.ValidationError):
        validation.validate_creation_configuration(creation_task)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


def test_creation_check_preserves_dependency_blockers_and_missing_record(creation_task):
    checklist = creation_task / "checklist.md"
    checklist.write_text("## Status: 🔴 Blocked\nBlocked by: E0001/T0002 — prerequisite\n**Task creation state:** finalized\n")
    before = checklist.read_bytes()
    assert "dependency-blocked task retained" in validation.validate_creation_configuration(creation_task)
    (creation_task / "kanban.json").unlink()
    assert "no Kanban record" in validation.validate_creation_configuration(creation_task)
    assert checklist.read_bytes() == before
    assert not (creation_task / "kanban.json").exists()


@pytest.mark.parametrize("kind", ["malformed", "version", "directory", "symlink", "dangling", "fifo", "utf8", "unreadable"])
def test_creation_check_never_treats_unsafe_present_metadata_as_missing(creation_task, kind):
    path = creation_task / "kanban.json"
    if kind == "malformed":
        path.write_text("{")
    elif kind == "version":
        path.write_text(json.dumps(canonical(schemaVersion=2)))
    elif kind == "utf8":
        path.write_bytes(b"\xff")
    elif kind == "unreadable":
        if os.geteuid() == 0:
            pytest.skip("root can read files without permission bits")
        path.chmod(0)
    else:
        path.unlink()
        if kind == "directory":
            path.mkdir()
        elif kind == "fifo":
            os.mkfifo(path)
        else:
            path.symlink_to(creation_task / ("checklist.md" if kind == "symlink" else "missing"))
    with pytest.raises((OSError, ValueError)):
        validation.validate_creation_configuration(creation_task)


def test_creation_configuration_does_not_adjudicate_or_clear_execution_exclusions(creation_task):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data["scheduler"] = canonical()["scheduler"]
    data["scheduler"].update(stopRequested=True, pauseRequested=True)
    data["guardrails"][0].update(status="failed", checked=False)
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    assert "configuration only" in validation.validate_creation_configuration(creation_task)
    assert path.read_bytes() == before


def test_creation_check_refuses_noncanonical_and_symlinked_targets(creation_task):
    for target in (creation_task.parent, creation_task / "kanban.json"):
        with pytest.raises(schema.ValidationError):
            validation.validate_creation_configuration(target)
    alias = creation_task.parent / "T0002-alias"
    alias.symlink_to(creation_task, target_is_directory=True)
    with pytest.raises(schema.ValidationError):
        validation.validate_creation_configuration(alias)
    checklist = creation_task / "checklist.md"
    checklist.unlink()
    checklist.symlink_to(creation_task / "kanban.json")
    with pytest.raises(OSError):
        validation.validate_creation_configuration(creation_task)


@pytest.mark.parametrize("copied_package", [False, True])
def test_creation_check_public_cli_source_and_package_are_read_only(creation_task, copied_package):
    package = HARNESS_ROOT
    if copied_package:
        package = creation_task.parents[2] / "copied package"
        shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    workspace = creation_task.parents[2]
    (workspace / "README.md").write_text("# Fixture\n")
    (workspace / "AGENTS.md").write_text("# Fixture guidance\n")
    (workspace / ".agents/skills").mkdir(parents=True)
    path = creation_task / "kanban.json"
    for valid in (False, True):
        data = json.loads(path.read_text())
        data.update(modeType="Dispatcher-managed" if valid else None, autonomyLevel="A3" if valid else None)
        path.write_text(json.dumps(data))
        before = {p.relative_to(workspace): p.read_bytes() for p in workspace.rglob("*") if p.is_file()}
        result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(workspace),
                                 "kanban-json-validate", str(creation_task), "--creation-ready"],
                                capture_output=True, text=True, timeout=20,
                                env={**os.environ, "PYTHONDONTWRITEBYTECODE": "1"})
        assert result.returncode == (0 if valid else 1), result.stdout + result.stderr
        assert {p.relative_to(workspace): p.read_bytes() for p in workspace.rglob("*") if p.is_file()} == before


@pytest.mark.parametrize("profile", sorted(schema.VALIDATION_PROFILES))
def test_writer_enums_and_null_scheduler(profile):
    for lane in schema.CURRENT_LANES:
        validate(canonical(currentLane=lane), profile=profile)
    for state in schema.SCHEDULER_STATES:
        record = canonical()
        record["scheduler"]["runState"] = state
        validate(record, profile=profile)
    record["scheduler"]["runState"] = "pending"
    with pytest.raises(schema.ValidationError):
        validate(record, profile=profile)
    validate(canonical(currentLane="Intake", substate="Ready", scheduler=None, ownerSession=None), profile=profile)


@pytest.mark.parametrize("start", [None, "2026-07-10T08:00:00Z", "2026-07-10T10:00:00+02:00"])
def test_implementation_start_preserved(start):
    data = canonical(implementationStartedAt=start)
    before = copy.deepcopy(data)
    for profile in ("active", "terminal", "strict"):
        validate(data, profile=profile)
    assert data == before


@pytest.mark.parametrize("deadline", [None, "2000-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "bad", 42, {"invalid": True}])
def test_legacy_deadline_is_opaque(deadline):
    data = json.loads((ROOT / "src/__tests__/fixtures/task-run-legacy.json").read_text())
    data["scheduler"]["deadline"] = deadline
    before = copy.deepcopy(data)
    for profile in ("active", "terminal"):
        validate(data, profile=profile)
    assert data == before
    del data["scheduler"]["deadline"]
    validate(data, profile="terminal")
    data["scheduler"]["lastHeartbeat"] = "bad"
    with pytest.raises(schema.ValidationError):
        validate(data, profile="terminal")


@pytest.mark.parametrize("overrides,profile", [({}, "active"), ({"unexpected": True}, "strict"),
    ({"planningSessionCostUsd": 0.012345}, "terminal"), ({"planningSessionCostUsd": None}, "active")])
def test_valid_v1_and_optional_cost(overrides, profile):
    validate(canonical(**overrides), profile=profile)


MISSING = object()


@pytest.mark.parametrize("path,value", [
    ("schemaVersion", 0), ("returnCount", True), ("currentLane", "Waiting"),
    ("allowedActions", [1]), ("lastUpdated", "2026-07-10"), ("ownerSession", 3),
    ("planningSessionCostUsd", -0.01),
    *(("implementationStartedAt", value) for value in ("2026-02-30T10:00:00Z", "2026-07-10", "2026-07-10T10:00:00", 42)),
    ("repositories/0/name", MISSING), ("repositories/0/name", ""),
    ("repositories/0/pullRequests/0/number", True), ("repositories/0/pullRequests/0/url", "not-a-pr"),
    ("repositories/0/pullRequests/0/taskLink", MISSING), ("guardrails/0/status", "green"),
    ("transitions/0/at", "yesterday"), ("scheduler/runState", "working"),
    ("scheduler/pauseRequested", "no"), ("historicalExecutionEvidence/0/reason", None),
])
def test_refuses_bad_wire_fields(path, value):
    data = canonical()
    validate(data)
    *parents, field = path.split("/")
    item = data
    for part in parents:
        item = item[int(part) if isinstance(item, list) else part]
    if value is MISSING:
        del item[field]
    else:
        item[field] = value
    before = copy.deepcopy(data)
    with pytest.raises(schema.ValidationError):
        validate(data)
    assert data == before


def test_unknown_gate_is_opaque_but_known_gate_remains_boolean():
    data = canonical()
    data["hitlGates"]["customApproval"] = {"granted": "opaque"}
    for profile in schema.VALIDATION_PROFILES:
        diagnostics = []
        validate(data, profile=profile, diagnostics=diagnostics)
        assert diagnostics == []
    data["hitlGates"]["reviewPr"] = "yes"
    with pytest.raises(schema.ValidationError):
        validate(data, profile="active", diagnostics=[])


META = {"phase": "review-pr", "evidence": "Opened PR #42.", "nextAction": "Watch PR checks."}


@pytest.mark.parametrize("fields,metadata_only", [
    (dict.fromkeys(META), False), (META, False), (META, True), ({"arbitraryFutureField": True}, False),
])
def test_transition_fields_are_preserved(fields, metadata_only):
    data = canonical()
    if metadata_only:
        data["transitions"] = [{"at": "2026-07-20T11:19:12Z", **fields}]
    else:
        data["transitions"][0].update(fields)
    before = copy.deepcopy(data)
    validate(data)
    assert data == before


def test_empty_transition_metadata_refuses():
    with pytest.raises(schema.ValidationError):
        validate(canonical(transitions=[{"at": "2026-07-20T11:19:12Z", "phase": None}]))


@pytest.mark.parametrize("status,profile", [
    ("🟡 In progress", "active"), ("🟡 Not started", "not-started"), ("🔵 Proposed", "not-started"),
    ("✅ Done", "terminal"), ("❌ Cancelled", "terminal"), ("🔴 Blocked", "strict"), ("", "strict"),
])
def test_lifecycle_profile_by_status(status, profile):
    assert schema.profile_for_status(status) == profile


def test_checklist_reader_keeps_missing_and_multiple_statuses_fail_safe(tmp_path):
    path = tmp_path / "kanban.json"
    assert lifecycle_profile(path) == "strict"
    checklist = path.with_name("checklist.md")
    checklist.write_text("# Task\n\n## Status: 🟡 In progress\n")
    assert lifecycle_profile(path) == "active"
    checklist.write_text("## Status: 🟡 In progress\n## Status: ✅ Done\n")
    assert lifecycle_profile(path) == "strict"


@pytest.mark.parametrize("repo_extension,pr_extension", [
    ({"worktreePath": "/worktrees/repohub-gui/feature", "baseSha": "abc123"}, {}),
    ({"arbitraryStateBlob": {"unsafe": True}}, {}),
    ({"worktreePath": {"path": "/tmp/worktree"}}, {"statusCheckRollup": "pending"}),
])
def test_extensions_are_opaque_even_with_noise_policy(repo_extension, pr_extension):
    data = canonical()
    data["repositories"][0].update(repo_extension)
    data["repositories"][0]["pullRequests"][0].update(pr_extension)
    before = copy.deepcopy(data)
    for profile, local in (("active", True), ("active", False), ("terminal", True)):
        diagnostics = []
        validate(data, profile=profile, diagnostics=diagnostics, local_check_noise_policy=local)
        assert diagnostics == [] and data == before


@pytest.mark.parametrize("profile,noise,warns", [("active", True, True), ("active", False, False), ("terminal", True, False)])
def test_only_active_local_check_allows_structured_ci(profile, noise, warns):
    data = canonical()
    data["repositories"][0]["pullRequests"][0].update(
        headSha="abc123", statusCheckRollup=[{"name": "CI", "status": "QUEUED"}],
        ci={"state": "pending", "summary": "queued"},
    )
    diagnostics = []
    if warns:
        validate(data, profile=profile, local_check_noise_policy=noise, diagnostics=diagnostics)
        assert len(diagnostics) == 1
    else:
        with pytest.raises(schema.ValidationError):
            validate(data, profile=profile, local_check_noise_policy=noise, diagnostics=diagnostics)


def test_optional_remote_ci_domain_is_valid_and_backward_compatible():
    validate(canonical(), profile="active")
    value = canonical(
        remoteCi={
            "activeRequests": [
                {
                    "requestId": "E0007-T0679-repohub-gui-feature-abc123",
                    "epicId": "E0007",
                    "epicPath": "epics/E0007-repohub-gui",
                    "taskId": "T0679",
                    "taskPath": "epics/E0007-repohub-gui/T0679-async-task-linked-remote-ci-hygiene",
                    "repository": {"label": "repohub-gui", "owner": "example-org", "name": "repohub-gui"},
                    "kind": "feature",
                    "workflow": {"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                    "requiredChecks": ["Lint / Format / TS Build"],
                    "targetBranch": "feature",
                    "targetRef": "refs/heads/feature",
                    "requiredSha": "abc123",
                    "pullRequest": {"number": 42, "url": "https://github.com/example-org/repohub-gui/pull/42"},
                    "registeredAt": "2026-07-22T11:00:00Z",
                    "state": "pending",
                    "lastObservation": None,
                }
            ],
            "runHistory": [],
        }
    )
    validate(value, profile="terminal")
    value["remoteCi"]["activeRequests"][0]["state"] = "merge-pending"
    validate(value, profile="active")



class ValidationTests(unittest.TestCase):
    def test_run_is_read_only_and_reports_active_forward_compatibility(self):
        with tempfile.TemporaryDirectory() as tmp:
            version = Path(tmp)
            path = version / "kanban.json"
            value = canonical()
            value["hitlGates"]["customApproval"] = True
            path.write_text(json.dumps(value, indent=2) + "\n")
            (version / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            before = path.read_bytes()

            result = validation.run(path)

            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(result.warnings, ())

    def test_cli_accepts_individual_file_and_rejects_malformed_json(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "kanban.json"
            path.write_text(json.dumps(canonical()) + "\n")
            success = subprocess.run(
                [sys.executable, str(VALIDATOR), str(path)],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
            self.assertEqual(success.returncode, 0, success.stderr)
            result = validation.scan(path, None, local_check_noise_policy=False, show_out_of_scope_warnings=False)
            self.assertEqual((result.files, result.valid, result.failures), (1, 1, []))
            before = path.read_bytes()

            path.write_text("{not json}\n")
            failure = subprocess.run(
                [sys.executable, str(VALIDATOR), str(path)],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
            self.assertEqual(failure.returncode, 1)
            result = validation.scan(path, None, local_check_noise_policy=False, show_out_of_scope_warnings=False)
            self.assertEqual((result.files, result.valid, len(result.failures)), (1, 0, 1))
            self.assertEqual(path.read_text(), "{not json}\n")
            self.assertNotEqual(path.read_bytes(), before)

    def test_exact_scratch_file_reports_a_missing_required_key(self):
        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / "scratch.noindex/E0001/T0001/fixture/epics/E0001-example/T0001-task/kanban.json"
            path.parent.mkdir(parents=True)
            record = canonical()
            record.pop("guardrails")
            path.write_text(json.dumps(record))

            result = validation.scan(
                path, None, local_check_noise_policy=False, show_out_of_scope_warnings=False,
            )

            self.assertEqual((result.files, result.valid, result.ignored_scratch), (1, 0, 0))
            self.assertEqual(len(result.failures), 1)
            self.assertIn("missing=['guardrails']", result.failures[0])

    def test_paths_for_workspace_and_task_subtree_are_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = root / "epics/E0001-fixture/T0001-one/kanban.json"
            second = root / "epics/E0001-fixture/T0002-two/kanban.json"
            ignored = root / "scratch.noindex/E0001/T0001/fixture/epics/E0001-example/T0001-task/kanban.json"
            for path in (first, second, ignored):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("{}\n")
            self.assertEqual(files.paths_for(root), [first, second])
            self.assertEqual(files.paths_for(first.parent), [first])
            self.assertEqual(files.paths_for(ignored), [ignored])

    def test_task_local_scratch_kanban_files_are_excluded_from_canonical_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            canonical_path = root / "epics/E0007-gui/T0001-task/kanban.json"
            scratch_path = root / "epics/E0007-gui/T0001-task/tmp/smoke-workspace/epics/E0007-gui/T0999-smoke/kanban.json"
            canonical_path.parent.mkdir(parents=True, exist_ok=True)
            scratch_path.parent.mkdir(parents=True, exist_ok=True)
            canonical_path.write_text(json.dumps(canonical()) + "\n")
            scratch_path.write_text("{invalid scratch state}\n")

            self.assertEqual(files.paths_for(root), [canonical_path])
            self.assertEqual(files.ignored_scratch_paths_for(root), [scratch_path])

            success = subprocess.run(
                [sys.executable, str(VALIDATOR), str(root)],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
            self.assertEqual(success.returncode, 0, success.stdout + success.stderr)

    def test_fixture_workspace_under_task_scratch_is_validated(self):
        with tempfile.TemporaryDirectory() as tmp:
            fixture = Path(tmp) / "scratch.noindex/E0005/T2233/fixture"
            record = fixture / "epics/E0001-fixture/T0001-task/kanban.json"
            record.parent.mkdir(parents=True)
            record.write_text(json.dumps(canonical()) + "\n")

            self.assertEqual(files.paths_for(fixture), [record])
            self.assertEqual(files.ignored_scratch_paths_for(fixture), [])
            self.assertEqual(files.paths_for(record.parent), [record])

            result = subprocess.run(
                [sys.executable, str(VALIDATOR), str(fixture)],
                text=True, stdout=subprocess.PIPE, stderr=subprocess.PIPE, check=False,
            )
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)

    def test_workspace_scan_keeps_ignoring_its_own_scratch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            scratch_path = root / "scratch.noindex/E0005/T2233/fixture/epics/E0001-x/T0001-task/kanban.json"
            other = root / "other/kanban.json"
            for path in (scratch_path, other):
                path.parent.mkdir(parents=True)
                path.write_text(json.dumps(canonical()) + "\n")

            self.assertEqual(files.paths_for(root), [other])
            self.assertEqual(files.ignored_scratch_paths_for(root), [scratch_path])

    def test_task_folder_scan_still_ignores_its_own_tmp_smoke_workspace(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "scratch.noindex/E0005/T2233/fixture"
            task = root / "epics/E0007-gui/T0001-task"
            smoke = task / "tmp/smoke-workspace/epics/E0007-gui/T0999-smoke/kanban.json"
            for path in (task / "kanban.json", smoke):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text(json.dumps(canonical()) + "\n")

            self.assertEqual(files.paths_for(task), [task / "kanban.json"])
            self.assertEqual(files.ignored_scratch_paths_for(task), [smoke])

    def test_zero_validated_files_with_ignored_scratch_warns(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            (root / "epics").mkdir()
            ignored = root / "epics/E0007-gui/T0001-task/tmp/smoke-workspace/epics/E0007-gui/T0999-s/kanban.json"
            ignored.parent.mkdir(parents=True)
            ignored.write_text("{}\n")

            result = validation.scan(root, None, local_check_noise_policy=False, show_out_of_scope_warnings=False)
            self.assertEqual((result.files, result.valid, result.ignored_scratch, result.warning_count), (0, 0, 1, 1))
            self.assertEqual(result.failures, [])

    def test_done_task_lock_is_warning_not_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0001-done"
            v1.mkdir(parents=True)
            value = canonical(currentLane="Done", substate="Complete", repositories=[])
            value["scheduler"]["runState"] = "succeeded"
            (v1 / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: ✅ Done\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = validation.run(v1 / "kanban.json")

            self.assertEqual(len(result.warnings), 1)
            self.assertIn("stale task lock", result.warnings[0])
            self.assertIn("E0001/T0001", result.warnings[0])
            self.assertIn("T0001-done/.lock", result.warnings[0])

    def test_done_evidence_pending_close_eligible_lock_is_warning_not_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0002-close-ready"
            v1.mkdir(parents=True)
            value = canonical(currentLane="Review/PR", substate="Done evidence pending", repositories=[])
            value["scheduler"]["runState"] = "succeeded"
            value["scheduler"]["lastOutcome"] = "PR merged and checks passed."
            (v1 / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (v1 / "checklist.md").write_text(
                "# Task T0002 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E0001-fixture\n\n## Goal\n\nInspect structural state.\n"
                + COMPLETED_PHASES
            )
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = validation.run(v1 / "kanban.json")

            self.assertEqual(len(result.warnings), 1)
            self.assertIn("close-eligible task lock", result.warnings[0])
            self.assertIn("task-finalize --close-authorized", result.warnings[0])

    def test_partial_lifecycle_keeps_lock_for_reconciliation(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0002-done-lane-open-checklist"
            v1.mkdir(parents=True)
            value = canonical(currentLane="Done", substate="Done evidence pending", repositories=[])
            value["scheduler"]["runState"] = "succeeded"
            value["scheduler"]["lastOutcome"] = "PR merged and checks passed."
            (v1 / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (v1 / "checklist.md").write_text(
                "# Task T0002 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E0001-fixture\n\n## Goal\n\nInspect partial lifecycle.\n"
                + COMPLETED_PHASES
            )
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            before = task_bytes(v1)
            result = validation.run(v1 / "kanban.json")
            self.assertIn("close-eligible task lock", result.warnings[0])
            self.assertEqual(task_bytes(v1), before)

    def test_active_task_lock_is_quiet_without_local_check_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0003-active"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = validation.run(v1 / "kanban.json")
            self.assertEqual(result.warnings, ())

    def test_scoped_run_preserves_out_of_scope_terminal_lock_warning(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            selected = root / "epics/E0001-fixture/T0001-selected"
            stale = root / "epics/E0001-fixture/T0002-stale"
            for task in (selected, stale):
                task.mkdir(parents=True)
                (task / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
                (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (stale / "checklist.md").write_text("# Task\n\n## Status: ✅ Done\n")
            (stale / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            scoped = validation.scan(root, [str(selected)], local_check_noise_policy=False, show_out_of_scope_warnings=True)
            self.assertEqual((scoped.valid, scoped.warning_count, scoped.omitted_count, scoped.failures), (2, 2, 0, []))
            self.assertEqual({line.partition(": ")[0] for line in scoped.warnings}, {str(stale.resolve() / "kanban.json")})

    def test_scoped_run_accepts_in_scope_failed_task_lock_read_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            task = root / "epics/E0001-fixture/T0003-active"
            task.mkdir(parents=True)
            value = canonical(currentLane="Review/PR", substate="Blocked")
            value["scheduler"]["runState"] = "failed"
            (task / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (task / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")
            before = task_bytes(task)

            result = subprocess.run(
                [sys.executable, str(VALIDATOR), str(root), "--scope", "epics/E0001-fixture/T0003-active"],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )

            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            scan = validation.scan(root, [str(task)], local_check_noise_policy=False, show_out_of_scope_warnings=False)
            self.assertEqual((scan.valid, scan.warning_count, scan.failures), (1, 0, []))
            self.assertEqual(result.stderr, "")
            self.assertEqual(task_bytes(task), before)

    def test_local_check_policy_is_quiet_for_normal_active_task_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0003-active"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = validation.run(v1 / "kanban.json", local_check_noise_policy=True)

            self.assertEqual(result.warnings, ())

    def test_local_check_policy_accepts_operator_wait_with_pr_open_substate(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0003-active"
            v1.mkdir(parents=True)
            value = canonical(currentLane="Review/PR", substate="PR open")
            value["scheduler"]["runState"] = "needs-operator"
            (v1 / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = validation.run(v1 / "kanban.json", local_check_noise_policy=True)
            self.assertEqual(result.warnings, ())


def locked_task(root, value, status="🟡 In progress", lock='{"owner":"tester","started":"2026-07-15T10:00:00Z"}\n'):
    task = root / "epics/E0001-fixture/T0003-active"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
    (task / "checklist.md").write_text(
        f"# Task T0003 — Fixture\n\n## Status: {status}\n**Epic:** E0001-fixture\n\n## Goal\n\nInspect retained ownership.\n"
        + COMPLETED_PHASES
    )
    (task / ".lock").write_text(lock)
    return task


def task_bytes(task):
    return {name: (task / name).read_bytes() for name in (".lock", "checklist.md", "kanban.json")}


@pytest.mark.parametrize("filename, diagnostic", [
    (None, "R7: Missing '## Goal' section"),
    ("checklist.md", "Redirected lifecycle input: checklist.md"),
    ("kanban.json", "Redirected lifecycle input: kanban.json"),
], ids=["invalid-checklist", "redirected-checklist", "redirected-kanban"])
def test_pending_lock_refuses_invalid_lifecycle_files_read_only(tmp_path, filename, diagnostic):
    task = locked_task(tmp_path, canonical(currentLane="Review/PR", substate="Done evidence pending"))
    if filename is None:
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("## Goal\n", "## Wrong heading\n"))
    else:
        path = task / filename
        target = tmp_path / filename
        path.rename(target)
        path.symlink_to(target)
    before = task_bytes(task)

    with pytest.raises(schema.ValidationError, match="unsafe Done evidence pending task lock") as error:
        validation.run(task / "kanban.json")

    assert diagnostic in str(error.value)
    assert task_bytes(task) == before
    if filename is not None:
        assert path.readlink() == target
        assert target.read_bytes() == before[filename]


def test_pending_lock_checks_the_selected_runtime_verifier(tmp_path, monkeypatch):
    task = locked_task(tmp_path, canonical(substate="Done evidence pending"))
    before = task_bytes(task)
    runtime = tmp_path / "other runtime"
    agent = runtime / "agent"
    agent.mkdir(parents=True)
    (agent / "kanban_terminal_verification.py").write_text(
        "def verify(kanban, checklist):\n    raise ValueError('selected runtime verified the lock')\n"
    )
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(runtime))
    with pytest.raises(ValueError, match="selected runtime verified the lock"):
        validation.run(task / "kanban.json")
    assert task_bytes(task) == before


@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate", "Done"])
@pytest.mark.parametrize("status,profile", [("🟡 In progress", "active"), ("🔴 Blocked", "strict")])
@pytest.mark.parametrize("run_state", sorted(schema.SCHEDULER_STATES, key=lambda state: state or ""))
def test_retained_lock_policy_uses_lane_and_status_not_scheduler(lane, status, profile, run_state):
    value = {"currentLane": lane, "substate": "Blocked", "scheduler": {"runState": run_state}}
    assert rules.lock_state(value) == (lane, "Blocked", run_state or "")
    assert rules.retains_lock(lane, "Blocked", status, profile) == (lane != "Done")
    assert not rules.retains_lock(lane, "Done evidence pending", status, profile)


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
def test_normal_retained_lock_is_read_only(tmp_path, noise_policy, status):
    task = locked_task(tmp_path, canonical(substate="Blocked"), status=status)
    before = task_bytes(task)
    assert validation.run(task / "kanban.json", local_check_noise_policy=noise_policy).warnings == ()
    assert task_bytes(task) == before

@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("substate", ["Needs operator", "PR open"])
def test_blocked_operator_wait_lock_is_read_only(tmp_path, noise_policy, lane, substate):
    value = canonical(currentLane=lane, substate=substate)
    value["scheduler"]["runState"] = "needs-operator"
    task = locked_task(tmp_path, value, status="🔴 Blocked")
    before = task_bytes(task)

    assert lifecycle_profile(task / "kanban.json") == "strict"
    result = validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)

    assert result.warnings == ()
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
def test_null_scheduler_retains_ownership_read_only(tmp_path, noise_policy, lane, status):
    value = canonical(currentLane=lane, substate="Blocked", scheduler=None)
    task = locked_task(tmp_path, value, status=status)
    before = task_bytes(task)
    result = validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert result.warnings == ()
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("status", ["🟡 Not started", "❌ Cancelled", "unknown", "", "🟡 In progress extra", "🔴 Blocked extra"])
@pytest.mark.parametrize("run_state", ["running", "needs-operator"])
def test_non_active_checklists_still_reject_locks(tmp_path, noise_policy, status, run_state):
    value = canonical()
    value["scheduler"]["runState"] = run_state
    task = locked_task(tmp_path, value, status=status)
    before = task_bytes(task)
    with pytest.raises(schema.ValidationError, match="unsafe active task lock"):
        validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lock", [
    "{bad json}", "[]", "{}", '{"owner":"","started":"time"}',
    '{"owner":42,"started":"time"}', '{"owner":"tester"}',
    '{"owner":"tester","started":" "}', '{"owner":"tester","started":42}',
])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
def test_malformed_active_locks_still_fail_read_only(tmp_path, noise_policy, lock, status):
    value = canonical(currentLane="Review/PR", substate="Needs operator")
    value["scheduler"]["runState"] = "needs-operator"
    task = locked_task(tmp_path, value, status=status, lock=lock)
    before = task_bytes(task)
    with pytest.raises(schema.ValidationError, match="malformed task lock"):
        validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("case", ["missing-checklist", "missing-scheduler", "missing-run-state", "unknown-run-state", "schema", "invalid-lane", "done-lane", "strict-schema", "blocked-schema"])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
def test_active_lock_does_not_bypass_other_guards(tmp_path, noise_policy, case, status):
    value = canonical(currentLane="Review/PR", substate="Needs operator")
    value["scheduler"]["runState"] = "needs-operator"
    if case == "missing-scheduler":
        del value["scheduler"]
    elif case == "missing-run-state":
        del value["scheduler"]["runState"]
    elif case == "unknown-run-state":
        value["scheduler"]["runState"] = "unknown"
    elif case == "schema":
        value["unexpected"] = True
        value["schemaVersion"] = 2
    elif case == "invalid-lane":
        value["currentLane"] = "Unknown"
    elif case == "done-lane":
        value["currentLane"] = "Done"
    elif case in {"strict-schema", "blocked-schema"}:
        value["repositories"][0]["worktreePath"] = "/worktree"
        del value["repositories"][0]["name"]
        if case == "blocked-schema":
            status = "🔴 Blocked"
    task = locked_task(tmp_path, value, status=status)
    if case == "missing-checklist":
        (task / "checklist.md").unlink()
    before = {p.name: p.read_bytes() for p in task.iterdir()}
    with pytest.raises(schema.ValidationError):
        if case == "strict-schema" and status == "🟡 In progress":
            validate_runtime(value, profile="strict", local_check_noise_policy=noise_policy)
        else:
            validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("noise_policy", [False, True])
def test_scope_exclusion_does_not_hide_schema_errors(tmp_path, noise_policy):
    value = canonical()
    value["scheduler"]["runState"] = "unknown"
    task = locked_task(tmp_path, value)
    before = task_bytes(task)
    with pytest.raises(schema.ValidationError, match="scheduler.runState"):
        validation.run(task / "kanban.json", local_check_noise_policy=noise_policy,
                scope_roots=[tmp_path / "epics/E0001-fixture/T0001-selected"])
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("done", [False, True])
@pytest.mark.parametrize("failed_observations", [False, True])
def test_terminal_lock_warnings_are_preserved_read_only(tmp_path, noise_policy, done, failed_observations):
    value = canonical(
        currentLane="Done" if done else "Review/PR",
        substate="Complete" if done else "Done evidence pending",
        repositories=[],
    )
    value["scheduler"]["runState"] = "succeeded"
    value["scheduler"]["lastOutcome"] = "PR merged and checks passed."
    if failed_observations:
        value["scheduler"]["runState"] = "failed"
        value["guardrails"][0]["status"] = "failed"
        value["guardrails"][0]["evidence"] = "Local validation failed"
    task = locked_task(tmp_path, value, status="✅ Done" if done else "🟡 In progress")
    before = task_bytes(task)
    result = validation.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert len(result.warnings) == 1
    assert ("stale task lock" if done else "close-eligible task lock") in result.warnings[0]
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("scoped", [False, True])
@pytest.mark.parametrize("with_locks", [False, True])
def test_cli_quiet_concurrent_ownership_is_read_only(tmp_path, noise_policy, scoped, with_locks):
    selected = locked_task(tmp_path, canonical())
    (selected / ".lock").unlink()
    tasks = [selected]
    for index, (lane, substate, run_state) in enumerate([
        ("QA", "Testing", "idle"),
        ("QA", "Testing", "running"),
        ("Coding", "Running", "running"),
        ("Integrate", "Merged", "running"),
    ], start=4):
        task = tmp_path / f"epics/E0002-unrelated/T{index:04d}-active"
        task.mkdir(parents=True)
        value = canonical(currentLane=lane, substate=substate)
        value["scheduler"]["runState"] = run_state
        (task / "kanban.json").write_text(json.dumps(value) + "\n")
        (task / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
        if with_locks:
            (task / ".lock").write_text(json.dumps({"owner": f"owner-{index}", "started": "2020-01-01T00:00:00Z"}) + "\n")
        tasks.append(task)
    before = {p: p.read_bytes() for task in tasks for p in task.iterdir()}
    args = [sys.executable, str(VALIDATOR), str(tmp_path)]
    if noise_policy:
        args.append("--local-check-noise-policy")
    if scoped:
        args.extend(["--scope", str(selected)])
    result = subprocess.run(args, text=True, capture_output=True, check=False)
    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stderr == ""
    scan = validation.scan(tmp_path, [str(selected)] if scoped else None,
                           local_check_noise_policy=noise_policy, show_out_of_scope_warnings=False)
    assert (scan.files, scan.valid, scan.warning_count, scan.failures) == (5, 5, 0, [])
    assert {p: p.read_bytes() for task in tasks for p in task.iterdir()} == before
    if with_locks:
        assert files.lock_details(tasks[1] / ".lock") == ("owner-4", "2020-01-01T00:00:00Z")


@pytest.mark.parametrize("case", ["malformed", "unsafe", "terminal-pending"])
def test_scope_preserves_nonhealthy_lock_warning_read_only(tmp_path, case):
    value = canonical(substate="Done evidence pending" if case == "terminal-pending" else "Running")
    task = locked_task(tmp_path, value, status="🟡 Not started" if case == "unsafe" else "🟡 In progress",
                       lock="{bad json}" if case == "malformed" else '{"owner":"tester","started":"time"}')
    before = task_bytes(task)
    result = validation.run(task / "kanban.json", scope_roots=[tmp_path / "epics/E0002-selected"])
    assert len(result.warnings) == 1
    assert "out-of-scope task lock ignored" in result.warnings[0]
    assert task_bytes(task) == before


@pytest.mark.parametrize("scoped", [False, True])
def test_unreadable_healthy_lock_is_not_suppressed(tmp_path, monkeypatch, scoped):
    task = locked_task(tmp_path, canonical())
    before = task_bytes(task)
    read_text = Path.read_text

    def unreadable_lock(path, *args, **kwargs):
        if path == task / ".lock":
            raise PermissionError("fixture unreadable lock")
        return read_text(path, *args, **kwargs)

    monkeypatch.setattr(Path, "read_text", unreadable_lock)
    if scoped:
        result = validation.run(task / "kanban.json", scope_roots=[tmp_path / "epics/E0002-selected"])
        assert len(result.warnings) == 1
        assert "malformed lock" in result.warnings[0]
        assert "fixture unreadable lock" in result.warnings[0]
    else:
        with pytest.raises(schema.ValidationError, match="fixture unreadable lock"):
            validation.run(task / "kanban.json")
    assert task_bytes(task) == before


def warning_task(root, relative):
    task = root / relative
    task.mkdir(parents=True)
    (task / "kanban.json").write_text(json.dumps(canonical(repositories=[])) + "\n")
    (task / "checklist.md").write_text("# Task\n\n## Status: ✅ Done\n")
    return task


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("scope_kind", ["task", "epic", "multiple", "empty", "unscoped"])
@pytest.mark.parametrize("expand", [False, True])
def test_cli_scopes_warning_scan_without_writing(tmp_path, noise_policy, scope_kind, expand, monkeypatch, capsys):
    unrelated = warning_task(tmp_path, "epics/E0001-unrelated/T0001-history")
    selected = warning_task(tmp_path, "epics/E0002-selected/T0002-history")
    (unrelated / ".lock").write_text('{"owner":"tester","started":"time"}\n')
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    args = [str(VALIDATOR), str(tmp_path)]
    if scope_kind == "task":
        args += ["--scope", str(selected / "checklist.md")]
    elif scope_kind == "epic":
        args += ["--scope", "E0002-selected"]
    elif scope_kind == "multiple":
        args += ["--scope", str(selected), "--scope", str(selected.parent), str(selected)]
    elif scope_kind == "empty":
        args += ["--scope"]
    if noise_policy:
        args += ["--local-check-noise-policy"]
    if expand:
        args += ["--show-out-of-scope-warnings"]
    results = []
    scan = validation.scan

    def record(*args, **kwargs):
        result = scan(*args, **kwargs)
        results.append((kwargs, result))
        return result

    monkeypatch.setattr(validation, "scan", record)
    monkeypatch.setattr(sys, "argv", args)
    main = runpy.run_path(str(VALIDATOR))["main"]
    assert main() == 0
    (flags, result), = results
    assert flags == {"local_check_noise_policy": noise_policy, "show_out_of_scope_warnings": expand}
    assert (result.files, result.ignored_scratch, result.valid, result.warning_count) == (2, 0, 2, 3)
    assert not result.failures
    reported = {warning.partition(": ")[0] for warning in result.warnings}
    if scope_kind != "unscoped" and not expand:
        assert result.omitted_count == (3 if scope_kind == "empty" else 2)
        assert reported == (set() if scope_kind == "empty" else {str(selected / "kanban.json")})
    else:
        assert result.omitted_count == 0
        assert reported == {str(selected / "kanban.json"), str(unrelated / "kanban.json")}
    assert capsys.readouterr().err == ""
    assert {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()} == before


def test_scoped_warning_cap_is_not_consumed_by_unrelated_details(tmp_path):
    for index in range(1, 102):
        warning_task(tmp_path, f"epics/E0001-unrelated/T{index:04d}-history")
    selected = warning_task(tmp_path, "epics/E0002-selected/T0001-history")
    result = subprocess.run([sys.executable, str(VALIDATOR), str(tmp_path), "--scope", str(selected)],
                            text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "warnings: 102\n" in result.stdout
    assert "out-of-scope warnings omitted: 101" in result.stdout
    assert result.stdout.count("WARN:") == 1
    assert str(selected) in result.stdout


@pytest.mark.parametrize("malformed", [False, True])
def test_cli_out_of_scope_failures_remain_visible(tmp_path, malformed):
    unrelated = warning_task(tmp_path, "epics/E0001-unrelated/T0001-history")
    path = unrelated / "kanban.json"
    path.write_text("{bad json}" if malformed else json.dumps(canonical(schemaVersion=99)))
    before = {p: p.read_bytes() for p in unrelated.iterdir()}
    result = subprocess.run([sys.executable, str(VALIDATOR), str(tmp_path), "--scope"],
                            text=True, capture_output=True)
    assert result.returncode == 1
    scan = validation.scan(tmp_path, [], local_check_noise_policy=False, show_out_of_scope_warnings=False)
    assert (scan.files, scan.valid, len(scan.failures)) == (1, 0, 1)
    assert {p: p.read_bytes() for p in unrelated.iterdir()} == before


def test_unclassifiable_warning_path_is_not_hidden(tmp_path):
    task = warning_task(tmp_path, "noncanonical")
    value = canonical()
    value["repositories"][0]["pullRequests"][0]["ci"] = {"state": "pending"}
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (task / "kanban.json").write_text(json.dumps(value))
    result = subprocess.run([sys.executable, str(VALIDATOR), str(tmp_path),
                             "--local-check-noise-policy", "--scope"], text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    scan = validation.scan(tmp_path, [], local_check_noise_policy=True, show_out_of_scope_warnings=False)
    assert (scan.valid, scan.warning_count, scan.omitted_count, scan.failures) == (1, 1, 0, [])


if __name__ == "__main__":
    unittest.main()
