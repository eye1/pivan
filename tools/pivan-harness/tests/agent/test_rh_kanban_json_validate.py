#!/usr/bin/env python3
import copy
import importlib.util
import json
import os
import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
VALIDATOR = HARNESS_ROOT / "runtime/agent/rh-kanban-json-validate.py"
SPEC = importlib.util.spec_from_file_location("kanban_validate", VALIDATOR)
mod = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = mod
assert SPEC.loader
SPEC.loader.exec_module(mod)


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
    assert "configuration only" in mod.validate_creation_configuration(creation_task)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


def test_stored_warnings_are_advisory_and_do_not_change_creation_readiness(creation_task):
    path = creation_task / "kanban.json"
    baseline = mod.validate_creation_configuration(creation_task)
    data = json.loads(path.read_text())
    data["warnings"] = ["Historical note"]
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    result = subprocess.run([sys.executable, str(VALIDATOR), str(path)], capture_output=True, text=True)
    assert result.returncode == 0, result.stdout
    assert "warnings: 1" in result.stdout
    assert "WARN: " in result.stdout and "free-text notes belong in trace.md" in result.stdout
    assert "failures: 0" in result.stdout
    assert mod.validate_creation_configuration(creation_task) == baseline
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
    mod.validate(data, profile="not-started")
    path.write_text(json.dumps(data))
    before = {p.name: p.read_bytes() for p in creation_task.iterdir()}
    with pytest.raises(mod.ValidationError, match=field) as error:
        mod.validate_creation_configuration(creation_task)
    assert "Dispatcher-managed" in str(error.value) and "A3" in str(error.value)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


@pytest.mark.parametrize("field", ["modeType", "autonomyLevel", "classification"])
def test_creation_check_validates_full_schema_first(creation_task, field):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    del data[field]
    path.write_text(json.dumps(data))
    with pytest.raises(mod.ValidationError, match=field):
        mod.validate_creation_configuration(creation_task)


def test_creation_check_rejects_blank_classification_with_repair_hint(creation_task):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data["classification"]["area"] = "\u00a0\n"
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    with pytest.raises(mod.ValidationError, match=r"classification\.area.*#classify-existing-tasks"):
        mod.validate_creation_configuration(creation_task)
    assert path.read_bytes() == before


@pytest.mark.parametrize("autonomy", ["A1", "A2", "A3", "A4", "legacy a10"])
def test_creation_check_retains_existing_autonomy_policy(creation_task, autonomy):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data["autonomyLevel"] = autonomy
    path.write_text(json.dumps(data))
    assert "valid" in mod.validate_creation_configuration(creation_task)


@pytest.mark.parametrize("status,state", [
    ("🟡 Not started", "creating"), ("🟡 Not started", ""),
    ("🔵 Proposed", "finalized"), ("✅ Done", "finalized"),
    ("❌ Cancelled", "finalized"), ("🟡 In progress", "finalized"),
])
def test_creation_check_refuses_inapplicable_targets_without_conversion(creation_task, status, state):
    (creation_task / "checklist.md").write_text(f"## Status: {status}\n**Task creation state:** {state}\n")
    before = {p.name: p.read_bytes() for p in creation_task.iterdir()}
    with pytest.raises(mod.ValidationError, match="not applicable"):
        mod.validate_creation_configuration(creation_task)
    assert {p.name: p.read_bytes() for p in creation_task.iterdir()} == before


def test_creation_check_preserves_dependency_blockers_and_missing_record(creation_task):
    checklist = creation_task / "checklist.md"
    checklist.write_text("## Status: 🔴 Blocked\nBlocked by: E0001/T0002 — prerequisite\n**Task creation state:** finalized\n")
    before = checklist.read_bytes()
    assert "dependency-blocked task retained" in mod.validate_creation_configuration(creation_task)
    (creation_task / "kanban.json").unlink()
    assert "no Kanban record" in mod.validate_creation_configuration(creation_task)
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
        mod.validate_creation_configuration(creation_task)


def test_creation_configuration_does_not_adjudicate_or_clear_execution_exclusions(creation_task):
    path = creation_task / "kanban.json"
    data = json.loads(path.read_text())
    data["scheduler"] = canonical()["scheduler"]
    data["scheduler"].update(stopRequested=True, pauseRequested=True)
    data["guardrails"][0].update(status="failed", checked=False)
    path.write_text(json.dumps(data))
    before = path.read_bytes()
    assert "configuration only" in mod.validate_creation_configuration(creation_task)
    assert path.read_bytes() == before


def test_creation_check_refuses_noncanonical_and_symlinked_targets(creation_task):
    for target in (creation_task.parent, creation_task / "kanban.json"):
        with pytest.raises(mod.ValidationError, match="exact canonical"):
            mod.validate_creation_configuration(target)
    alias = creation_task.parent / "T0002-alias"
    alias.symlink_to(creation_task, target_is_directory=True)
    with pytest.raises(mod.ValidationError, match="without symlinks"):
        mod.validate_creation_configuration(alias)
    checklist = creation_task / "checklist.md"
    checklist.unlink()
    checklist.symlink_to(creation_task / "kanban.json")
    with pytest.raises(OSError):
        mod.validate_creation_configuration(creation_task)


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
        assert "creation configuration" in result.stdout
        assert {p.relative_to(workspace): p.read_bytes() for p in workspace.rglob("*") if p.is_file()} == before


class ValidationTests(unittest.TestCase):
    def test_writer_choices_share_canonical_schema_enums(self):
        for profile in mod.VALIDATION_PROFILES:
            for lane in mod.CURRENT_LANES:
                mod.validate(canonical(currentLane=lane), profile=profile)
            for state in mod.SCHEDULER_STATES:
                data = canonical()
                data["scheduler"]["runState"] = state
                mod.validate(data, profile=profile)
            data = canonical()
            data["scheduler"]["runState"] = "pending"
            with self.assertRaisesRegex(mod.ValidationError, "scheduler.runState"):
                mod.validate(data, profile=profile)
            mod.validate(canonical(currentLane="Intake", substate="Ready", scheduler=None, ownerSession=None), profile=profile)

    def test_optional_implementation_start_is_validated_without_mutation(self):
        for start in (None, "2026-07-10T08:00:00Z", "2026-07-10T10:00:00+02:00"):
            data = canonical(implementationStartedAt=start)
            before = copy.deepcopy(data)
            for profile in ("active", "terminal", "strict"):
                mod.validate(data, profile=profile)
            self.assertEqual(data, before)
        for start in ("2026-02-30T10:00:00Z", "2026-07-10", "2026-07-10T10:00:00", 42):
            with self.subTest(start=start), self.assertRaisesRegex(mod.ValidationError, "implementationStartedAt"):
                mod.validate(canonical(implementationStartedAt=start))

    def test_canonical_schema_v1_is_valid(self):
        mod.validate(canonical(), profile="active")

    def test_legacy_deadline_is_optional_inert_input_in_all_profiles(self):
        fixture = json.loads((ROOT / "src/__tests__/fixtures/task-run-legacy.json").read_text())
        for value in (None, "2000-01-01T00:00:00Z", "2099-01-01T00:00:00Z", "bad", 42, {"invalid": True}):
            with self.subTest(value=value):
                data = copy.deepcopy(fixture)
                data["scheduler"]["deadline"] = value
                before = copy.deepcopy(data)
                for profile in ("active", "terminal"):
                    mod.validate(data, profile=profile)
                self.assertEqual(data, before)
                del data["scheduler"]["deadline"]
                mod.validate(data, profile="terminal")
                data["scheduler"]["lastHeartbeat"] = "bad"
                with self.assertRaises(mod.ValidationError):
                    mod.validate(data, profile="terminal")

    def test_optional_planning_session_cost_is_valid_and_backward_compatible(self):
        mod.validate(canonical(), profile="active")
        mod.validate(canonical(planningSessionCostUsd=0.012345), profile="terminal")
        mod.validate(canonical(planningSessionCostUsd=None), profile="active")
        invalid = canonical(planningSessionCostUsd=-0.01)
        with self.assertRaisesRegex(mod.ValidationError, "planningSessionCostUsd"):
            mod.validate(invalid, profile="active")

    def test_optional_remote_ci_domain_is_valid_and_backward_compatible(self):
        mod.validate(canonical(), profile="active")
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
        mod.validate(value, profile="terminal")
        value["remoteCi"]["activeRequests"][0]["state"] = "merge-pending"
        mod.validate(value, profile="active")

    def test_run_is_read_only_and_reports_active_forward_compatibility(self):
        with tempfile.TemporaryDirectory() as tmp:
            version = Path(tmp)
            path = version / "kanban.json"
            value = canonical()
            value["hitlGates"]["customApproval"] = True
            path.write_text(json.dumps(value, indent=2) + "\n")
            (version / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            before = path.read_bytes()

            result = mod.run(path)

            self.assertEqual(path.read_bytes(), before)
            self.assertEqual(result.warnings, ())

    def test_non_v1_refuses_and_unknown_top_level_fields_are_opaque(self):
        non_v1 = canonical(schemaVersion=0)
        with self.assertRaisesRegex(mod.ValidationError, "schemaVersion must be 1"):
            mod.validate(non_v1)

        unknown = canonical()
        unknown["unexpected"] = True
        mod.validate(unknown)

    def test_invalid_types_and_enums_fail_closed(self):
        cases = []
        value = canonical(returnCount=True)
        cases.append(("return count", value, "returnCount"))
        value = canonical(currentLane="Waiting")
        cases.append(("lane", value, "unsupported currentLane"))
        value = canonical(allowedActions=[1])
        cases.append(("string array", value, "allowedActions"))
        value = canonical(lastUpdated="2026-07-10")
        cases.append(("timestamp", value, "ISO-8601"))
        value = canonical(ownerSession=3)
        cases.append(("nullable string", value, "ownerSession"))
        for label, value, message in cases:
            with self.subTest(label=label):
                with self.assertRaisesRegex(mod.ValidationError, message):
                    mod.validate(value)

    def test_malformed_nested_repository_and_pull_request_fail_closed(self):
        cases = []
        value = canonical()
        del value["repositories"][0]["name"]
        cases.append(("missing repository field", value, "repositories\\[0\\] schema drift"))
        value = canonical()
        value["repositories"][0]["name"] = ""
        cases.append(("empty repository name", value, "name must be a non-empty string"))
        value = canonical()
        value["repositories"][0]["pullRequests"][0]["number"] = True
        cases.append(("boolean PR number", value, "positive integer"))
        value = canonical()
        value["repositories"][0]["pullRequests"][0]["url"] = "not-a-pr"
        cases.append(("invalid PR URL", value, "invalid pull-request URL"))
        value = canonical()
        del value["repositories"][0]["pullRequests"][0]["taskLink"]
        cases.append(("missing PR field", value, "pullRequests\\[0\\] schema drift"))
        for label, value, message in cases:
            with self.subTest(label=label):
                with self.assertRaisesRegex(mod.ValidationError, message):
                    mod.validate(value)

    def test_unknown_gates_are_opaque_but_known_gates_remain_boolean(self):
        value = canonical()
        value["hitlGates"]["customApproval"] = {"granted": "opaque"}
        for profile in mod.VALIDATION_PROFILES:
            diagnostics = []
            mod.validate(value, profile=profile, diagnostics=diagnostics)
            self.assertEqual(diagnostics, [])
        value["hitlGates"]["reviewPr"] = "yes"
        with self.assertRaisesRegex(mod.ValidationError, "values must be booleans"):
            mod.validate(value, profile="active", diagnostics=[])

    def test_transition_known_metadata_with_canonical_fields_is_valid(self):
        value = canonical()
        value["transitions"][0].update({"phase": None, "evidence": None, "nextAction": None})
        mod.validate(value)

        value = canonical()
        value["transitions"][0].update({
            "phase": "review-pr",
            "evidence": "Opened PR #42.",
            "nextAction": "Watch PR checks.",
        })
        mod.validate(value)

    def test_transition_metadata_only_record_preserves_known_fields(self):
        value = canonical()
        value["transitions"] = [
            {
                "at": "2026-07-20T11:19:12Z",
                "phase": "review-pr",
                "evidence": "Opened PR #42.",
                "nextAction": "Watch PR checks.",
            }
        ]

        mod.validate(value)
        self.assertEqual(value["transitions"][0]["phase"], "review-pr")
        self.assertEqual(value["transitions"][0]["evidence"], "Opened PR #42.")
        self.assertEqual(value["transitions"][0]["nextAction"], "Watch PR checks.")

    def test_transition_unknown_is_opaque_but_empty_known_metadata_refuses(self):
        value = canonical()
        value["transitions"][0]["arbitraryFutureField"] = True
        mod.validate(value)

        value = canonical()
        value["transitions"] = [{"at": "2026-07-20T11:19:12Z", "phase": None}]
        with self.assertRaisesRegex(mod.ValidationError, "transition metadata"):
            mod.validate(value)

    def test_checklist_lifecycle_profile_fails_safe(self):
        with tempfile.TemporaryDirectory() as tmp:
            version = Path(tmp)
            checklist = version / "checklist.md"
            for status, expected in [
                ("🟡 In progress", "active"),
                ("🟡 Not started", "not-started"),
                ("✅ Done", "terminal"),
                ("❌ Cancelled", "terminal"),
                ("🔴 Blocked", "strict"),
            ]:
                checklist.write_text(f"# Task\n\n## Status: {status}\n")
                self.assertEqual(mod.lifecycle_profile(version / "kanban.json"), expected)
            checklist.unlink()
            self.assertEqual(mod.lifecycle_profile(version / "kanban.json"), "strict")

    def test_guardrail_transition_scheduler_and_evidence_shapes_fail_closed(self):
        cases = []
        value = canonical()
        value["guardrails"][0]["status"] = "green"
        cases.append(("guardrail enum", value, "guardrails\\[0\\].status"))
        value = canonical()
        value["transitions"][0]["at"] = "yesterday"
        cases.append(("transition timestamp", value, "transitions\\[0\\].at"))
        value = canonical()
        value["scheduler"]["runState"] = "working"
        cases.append(("scheduler enum", value, "scheduler.runState"))
        value = canonical()
        value["scheduler"]["pauseRequested"] = "no"
        cases.append(("scheduler boolean", value, "pauseRequested"))
        value = canonical()
        value["historicalExecutionEvidence"][0]["reason"] = None
        cases.append(("evidence reason", value, "field and reason must be strings"))
        for label, value, message in cases:
            with self.subTest(label=label):
                with self.assertRaisesRegex(mod.ValidationError, message):
                    mod.validate(value)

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
            self.assertIn("files: 1", success.stdout)
            self.assertIn("valid: 1", success.stdout)
            before = path.read_bytes()

            path.write_text("{not json}\n")
            failure = subprocess.run(
                [sys.executable, str(VALIDATOR), str(path)],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
            self.assertNotEqual(failure.returncode, 0)
            self.assertIn("valid: 0", failure.stdout)
            self.assertIn("failures: 1", failure.stdout)
            self.assertEqual(path.read_text(), "{not json}\n")
            self.assertNotEqual(path.read_bytes(), before)

    def test_paths_for_workspace_and_task_subtree_are_bounded(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            first = root / "epics/E0001-fixture/T0001-one/kanban.json"
            second = root / "epics/E0001-fixture/T0002-two/kanban.json"
            ignored = root / "scratch.noindex/E0001/T0001/fixture/epics/E0001-example/T0001-task/kanban.json"
            for path in (first, second, ignored):
                path.parent.mkdir(parents=True, exist_ok=True)
                path.write_text("{}\n")
            self.assertEqual(mod.paths_for(root), [first, second])
            self.assertEqual(mod.paths_for(first.parent), [first])
            self.assertEqual(mod.paths_for(ignored), [])

    def test_task_local_scratch_kanban_files_are_excluded_from_canonical_scan(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            canonical_path = root / "epics/E0007-gui/T0001-task/kanban.json"
            scratch_path = root / "epics/E0007-gui/T0001-task/tmp/smoke-workspace/epics/E0007-gui/T0999-smoke/kanban.json"
            canonical_path.parent.mkdir(parents=True, exist_ok=True)
            scratch_path.parent.mkdir(parents=True, exist_ok=True)
            canonical_path.write_text(json.dumps(canonical()) + "\n")
            scratch_path.write_text("{invalid scratch state}\n")

            self.assertEqual(mod.paths_for(root), [canonical_path])
            self.assertEqual(mod.ignored_scratch_paths_for(root), [scratch_path])

            success = subprocess.run(
                [sys.executable, str(VALIDATOR), str(root)],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )
            self.assertEqual(success.returncode, 0, success.stdout + success.stderr)
            self.assertIn("ignored scratch: 1", success.stdout)

    def test_done_task_lock_is_warning_not_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0001-done"
            v1.mkdir(parents=True)
            value = canonical(currentLane="Done", substate="Complete", repositories=[])
            value["scheduler"]["runState"] = "succeeded"
            (v1 / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: ✅ Done\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = mod.run(v1 / "kanban.json")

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
            (v1 / "checklist.md").write_text("# Task T0002 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E0001-fixture\n\n## Goal\n\nInspect structural state.\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = mod.run(v1 / "kanban.json")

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
            )
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            before = task_bytes(v1)
            result = mod.run(v1 / "kanban.json")
            self.assertIn("close-eligible task lock", result.warnings[0])
            self.assertEqual(task_bytes(v1), before)

    def test_active_task_lock_is_quiet_without_local_check_policy(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0003-active"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = mod.run(v1 / "kanban.json")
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

            result = subprocess.run(
                [sys.executable, str(VALIDATOR), str(root), "--scope", "epics/E0001-fixture/T0001-selected",
                 "--show-out-of-scope-warnings"],
                text=True,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                check=False,
            )

            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("warnings: 2", result.stdout)
            self.assertEqual(result.stdout.count("incomplete completion tail: E0001/T0002"), 1)
            self.assertIn("out-of-scope observation", result.stdout)
            self.assertIn("out-of-scope task lock ignored: E0001/T0002", result.stdout)
            self.assertIn("scoped validation is not blocked", result.stdout)
            self.assertIn("unscoped validation remains strict", result.stdout)
            self.assertIn("failures: 0", result.stdout)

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
            self.assertIn("failures: 0", result.stdout)
            self.assertIn("warnings: 0", result.stdout)
            self.assertEqual(result.stderr, "")
            self.assertEqual(task_bytes(task), before)

    def test_local_check_policy_is_quiet_for_normal_active_task_lock(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = Path(tmp) / "epics/E0001-fixture/T0003-active"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(json.dumps(canonical(), indent=2) + "\n")
            (v1 / "checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n")
            (v1 / ".lock").write_text(json.dumps({"owner": "tester", "started": "2026-07-15T10:00:00Z"}) + "\n")

            result = mod.run(v1 / "kanban.json", local_check_noise_policy=True)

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

            result = mod.run(v1 / "kanban.json", local_check_noise_policy=True)
            self.assertEqual(result.warnings, ())

    def test_repository_extensions_are_opaque_without_local_check_warnings(self):
        value = canonical()
        value["repositories"][0]["worktreePath"] = "/worktrees/repohub-gui/feature"
        value["repositories"][0]["baseSha"] = "abc123"
        diagnostics: list[str] = []

        mod.validate(
            value,
            profile="active",
            diagnostics=diagnostics,
            local_check_noise_policy=True,
        )

        self.assertEqual(diagnostics, [])
        mod.validate(value, profile="active", diagnostics=[])
        mod.validate(value, profile="terminal", diagnostics=[], local_check_noise_policy=True)

    def test_repository_structured_extensions_are_opaque_in_local_check(self):
        value = canonical()
        value["repositories"][0]["arbitraryStateBlob"] = {"unsafe": True}

        mod.validate(value, profile="active", diagnostics=[], local_check_noise_policy=True)

    def test_local_check_policy_warns_for_bounded_active_pull_request_metadata_only(self):
        value = canonical()
        value["repositories"][0]["pullRequests"][0]["headSha"] = "abc123"
        value["repositories"][0]["pullRequests"][0]["statusCheckRollup"] = [
            {"name": "CI", "status": "QUEUED"}
        ]
        value["repositories"][0]["pullRequests"][0]["ci"] = {
            "state": "pending",
            "summary": "queued",
        }
        diagnostics: list[str] = []

        mod.validate(
            value,
            profile="active",
            diagnostics=diagnostics,
            local_check_noise_policy=True,
        )

        self.assertTrue(any("structured CI metadata" in item for item in diagnostics))
        strict_value = canonical()
        strict_value["repositories"][0]["pullRequests"][0]["ci"] = {
            "state": "pending",
            "summary": "queued",
        }
        with self.assertRaisesRegex(mod.ValidationError, "ci must be a string or null"):
            mod.validate(strict_value, profile="active", diagnostics=[])
        with self.assertRaisesRegex(mod.ValidationError, "ci must be a string or null"):
            mod.validate(value, profile="terminal", diagnostics=[], local_check_noise_policy=True)

    def test_old_warning_only_extra_fields_are_now_opaque_json(self):
        value = canonical()
        value["repositories"][0]["worktreePath"] = {"path": "/tmp/worktree"}
        value["repositories"][0]["pullRequests"][0]["statusCheckRollup"] = "pending"
        mod.validate(value, profile="active", diagnostics=[], local_check_noise_policy=True)


def locked_task(root, value, status="🟡 In progress", lock='{"owner":"tester","started":"2026-07-15T10:00:00Z"}\n'):
    task = root / "epics/E0001-fixture/T0003-active"
    task.mkdir(parents=True)
    (task / "kanban.json").write_text(json.dumps(value, indent=2) + "\n")
    (task / "checklist.md").write_text(f"# Task T0003 — Fixture\n\n## Status: {status}\n**Epic:** E0001-fixture\n\n## Goal\n\nInspect retained ownership.\n")
    (task / ".lock").write_text(lock)
    return task


def task_bytes(task):
    return {name: (task / name).read_bytes() for name in (".lock", "checklist.md", "kanban.json")}


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
@pytest.mark.parametrize("run_state", sorted(mod.SCHEDULER_STATES, key=lambda state: state or ""))
def test_normal_retained_lock_matrix_is_read_only(tmp_path, noise_policy, lane, status, run_state):
    value = canonical(currentLane=lane, substate="Blocked")
    value["scheduler"]["runState"] = run_state
    task = locked_task(tmp_path, value, status=status)
    before = task_bytes(task)

    result = mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)

    assert result.warnings == ()
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("substate", ["Needs operator", "PR open"])
def test_blocked_operator_wait_lock_is_read_only(tmp_path, noise_policy, lane, substate):
    value = canonical(currentLane=lane, substate=substate)
    value["scheduler"]["runState"] = "needs-operator"
    task = locked_task(tmp_path, value, status="🔴 Blocked")
    before = task_bytes(task)

    assert mod.lifecycle_profile(task / "kanban.json") == "strict"
    result = mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)

    assert result.warnings == ()
    assert task_bytes(task) == before


@pytest.mark.parametrize("noise_policy", [False, True])
@pytest.mark.parametrize("lane", ["Intake", "Coding", "QA", "Review/PR", "Integrate"])
@pytest.mark.parametrize("status", ["🟡 In progress", "🔴 Blocked"])
def test_null_scheduler_retains_ownership_read_only(tmp_path, noise_policy, lane, status):
    value = canonical(currentLane=lane, substate="Blocked", scheduler=None)
    task = locked_task(tmp_path, value, status=status)
    before = task_bytes(task)
    result = mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)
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
    with pytest.raises(mod.ValidationError, match="unsafe active task lock"):
        mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)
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
    with pytest.raises(mod.ValidationError, match="malformed task lock"):
        mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)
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
    with pytest.raises(mod.ValidationError) as error:
        if case == "strict-schema" and status == "🟡 In progress":
            mod.validate(value, profile="strict", local_check_noise_policy=noise_policy)
        else:
            mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert {p.name: p.read_bytes() for p in task.iterdir()} == before


@pytest.mark.parametrize("noise_policy", [False, True])
def test_scope_exclusion_does_not_hide_schema_errors(tmp_path, noise_policy):
    value = canonical()
    value["scheduler"]["runState"] = "unknown"
    task = locked_task(tmp_path, value)
    before = task_bytes(task)
    with pytest.raises(mod.ValidationError, match="scheduler.runState"):
        mod.run(task / "kanban.json", local_check_noise_policy=noise_policy,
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
    result = mod.run(task / "kanban.json", local_check_noise_policy=noise_policy)
    assert len(result.warnings) == 1
    assert ("stale task lock" if done else "close-eligible task lock") in result.warnings[0]
    assert "active-task-lock-warning" not in result.warnings[0]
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
    assert result.stdout == "files: 5\nignored scratch: 0\nvalid: 5\nwarnings: 0\nfailures: 0\n"
    assert result.stderr == ""
    assert {p: p.read_bytes() for task in tasks for p in task.iterdir()} == before
    if with_locks:
        assert mod.lock_details(tasks[1] / ".lock") == ("owner-4", "2020-01-01T00:00:00Z")


@pytest.mark.parametrize("case", ["malformed", "unsafe", "terminal-pending"])
def test_scope_preserves_nonhealthy_lock_warning_read_only(tmp_path, case):
    value = canonical(substate="Done evidence pending" if case == "terminal-pending" else "Running")
    task = locked_task(tmp_path, value, status="🟡 Not started" if case == "unsafe" else "🟡 In progress",
                       lock="{bad json}" if case == "malformed" else '{"owner":"tester","started":"time"}')
    before = task_bytes(task)
    result = mod.run(task / "kanban.json", scope_roots=[tmp_path / "epics/E0002-selected"])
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
        result = mod.run(task / "kanban.json", scope_roots=[tmp_path / "epics/E0002-selected"])
        assert len(result.warnings) == 1
        assert "malformed lock" in result.warnings[0]
        assert "fixture unreadable lock" in result.warnings[0]
    else:
        with pytest.raises(mod.ValidationError, match="fixture unreadable lock"):
            mod.run(task / "kanban.json")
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
def test_cli_scoped_warning_presentation_is_read_only(tmp_path, noise_policy, scope_kind, expand):
    unrelated = warning_task(tmp_path, "epics/E0001-unrelated/T0001-history")
    selected = warning_task(tmp_path, "epics/E0002-selected/T0002-history")
    (unrelated / ".lock").write_text('{"owner":"tester","started":"time"}\n')
    before = {p: p.read_bytes() for p in tmp_path.rglob("*") if p.is_file()}
    args = [sys.executable, str(VALIDATOR), str(tmp_path)]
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
    result = subprocess.run(args, text=True, capture_output=True)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "files: 2\nignored scratch: 0\nvalid: 2\nwarnings: 3\n" in result.stdout
    assert "failures: 0" in result.stdout
    if scope_kind != "unscoped" and not expand:
        omitted = 3 if scope_kind == "empty" else 2
        assert f"out-of-scope warnings omitted: {omitted}" in result.stdout
        assert str(unrelated) not in result.stdout
        assert (str(selected) in result.stdout) == (scope_kind != "empty")
    else:
        assert str(unrelated) in result.stdout and str(selected) in result.stdout
        assert "out-of-scope warnings omitted" not in result.stdout
    assert result.stderr == ""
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
    assert f"ERROR: {path}:" in result.stdout and "failures: 1" in result.stdout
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
    assert "structured CI metadata" in result.stdout and "WARN:" in result.stdout
    assert "out-of-scope warnings omitted" not in result.stdout


if __name__ == "__main__":
    unittest.main()
