import contextlib
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
spec = importlib.util.spec_from_file_location(
    "rh_kanban_terminal_state", HARNESS_ROOT / "runtime" / "agent" / "rh-kanban-terminal-state.py"
)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


RECORDED_T1197 = json.loads((HARNESS_ROOT / "tests/fixtures/t1197-recorded-evidence.json").read_text())


RECORDED_SCENARIO_SMOKE = (
    "Final smoke passed: isolated Tauri normal/narrow/wrapped/error and adjacent About; "
    "five screenshots inspected and committed."
)


RECORDED_COMPOUND_NEGATIONS = [
    "no manual release/install/restart, direct protected pushes or failed-guardrail bypass",
    "No manual release/deploy, protected-branch or failed-check bypasses.",
    "no manual release/install, protected push or guardrail bypass.",
    "smoke passed; hosted checks pending without known failure",
    "Final smoke passed; no observed failure.",
    "Final smoke passed; No known failed hosted checks.",
]


KANBAN_TEMPLATE = """{{
  "modeType": "Dispatcher-managed",
  "lastUpdated": "2026-06-08 12:00",
  "currentLane": "{lane}",
  "substate": "{substate}",
  "handoffNextAction": "{next_action}",
  "handoffEvidence": "{evidence}",
  "scheduler": {{
    "runState": "{run_state}",
    "lastOutcome": "{last_outcome}",
    "stopReason": "{stop_reason}"
  }},
  "warnings": []
}}
"""

CHECKLIST_TEMPLATE = """# Task T0999 — Fixture

## Status: {status}

**Epic:** E9999-fixture
**Progress:** {progress}

## 👉 What's left

{whats_left}

## Goal

Fixture task.
"""


def make_task(
    root: Path,
    *,
    checklist_status="🟡 In progress",
    progress="███████░░░  70%",
    lane="Coding",
    substate="Running",
    run_state="running",
    evidence="Working.",
    last_outcome="Working.",
    next_action="Continue.",
    stop_reason="none",
    whats_left="- Continue.",
    repositories=None,
    remote_ci=None,
    transitions=None,
) -> Path:
    v1 = root / "T0999-fixture"
    v1.mkdir(parents=True)
    (v1 / "kanban.json").write_text(
        json.dumps(
            {
                "modeType": "Dispatcher-managed",
                "lastUpdated": "2026-06-08 12:00",
                "currentLane": lane,
                "substate": substate,
                "handoffNextAction": next_action,
                "handoffEvidence": evidence,
                "repositories": repositories or [],
                **({"remoteCi": remote_ci} if remote_ci is not None else {}),
                "scheduler": {
                    "runState": run_state,
                    "lastOutcome": last_outcome,
                    "stopReason": stop_reason,
                },
                "warnings": [],
                "transitions": transitions or [],
            },
            indent=2,
        )
        + "\n"
    )
    (v1 / "checklist.md").write_text(
        CHECKLIST_TEMPLATE.format(
            status=checklist_status,
            progress=progress,
            whats_left=whats_left,
        )
    )
    return v1


def stale_t727_pr(*, state="MERGED", run_id=31367651782, branch="feature", head_oid=None):
    item = {
        "number": 12,
        "state": state,
        "url": "https://github.com/example-org/repohub-gui/pull/12",
        "headRefName": branch,
        "mergedAt": "2026-08-10T07:53:51Z" if state == "MERGED" else None,
        "mergeCommit": {"oid": "merge-sha"} if state == "MERGED" else None,
        "isDraft": False,
        "statusCheckRollup": [
            {
                "name": "Lint / Format / TS Build",
                "status": "COMPLETED",
                "conclusion": "SUCCESS",
                "detailsUrl": f"https://github.com/example-org/repohub-gui/actions/runs/{run_id}/job/100",
            },
            {
                "name": "Frontend Tests (Vitest 1/2)",
                "status": "IN_PROGRESS",
                "conclusion": "",
                "detailsUrl": f"https://github.com/example-org/repohub-gui/actions/runs/{run_id}/job/101",
            },
            {
                "name": "Frontend Tests (Vitest 2/2)",
                "status": "IN_PROGRESS",
                "conclusion": "",
                "detailsUrl": f"https://github.com/example-org/repohub-gui/actions/runs/{run_id}/job/102",
            },
        ],
    }
    if head_oid is not None:
        item["headRefOid"] = head_oid
    return mod.parse_pr_item(item)


def run_history(
    *,
    run_id=31367651782,
    task_id="T0999",
    epic_id="E0007",
    owner="example-org",
    repo="repohub-gui",
    branch="feature",
    head_sha=None,
    status="completed",
    conclusion="success",
):
    item = {
        "runId": run_id,
        "repository": {"owner": owner, "name": repo},
        "branch": branch,
        "status": status,
        "conclusion": conclusion,
        "requestIds": [f"{epic_id}-{task_id}-example-org-repohub-gui-feature-abc123"],
        "epicId": epic_id,
        "taskId": task_id,
    }
    if head_sha is not None:
        item["headSha"] = head_sha
    return item


def t0727_remote_ci(history):
    return {"activeRequests": [], "runHistory": history}


class TestKanbanTerminalState(unittest.TestCase):
    def verify_task(self, **kwargs):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(Path(tmp), **kwargs)
            return mod.verify(v1 / "kanban.json", v1 / "checklist.md")

    def run_main(self, argv):
        stdout = io.StringIO()
        stderr = io.StringIO()
        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = mod.main(argv)
        return code, stdout.getvalue(), stderr.getvalue()

    def test_scoped_omission_uses_only_canonical_plan_authority(self):
        plan = (HARNESS_ROOT / "tests/fixtures/t1186-smoke-override-plan.md").read_text()
        skipped = "Smoke: skipped — explicit operator override in plan.md"
        evidence = "Local validation passed; Release notes: fragment added.\n" + skipped
        with tempfile.TemporaryDirectory() as tmp:
            task = make_task(Path(tmp), evidence=evidence)
            path = task / "kanban.json"
            checklist = (task / "checklist.md").read_text()
            self.assertFalse(mod.contains_smoke_pass(skipped))
            self.assertFalse(mod.local_ci_sufficient_close_evidence({}, evidence, checklist, kanban_path=path))
            (task / "plan.md").write_text(plan)
            self.assertIn("skip smoke", mod.scoped_smoke_omission(path, evidence, checklist))
            self.assertTrue(mod.local_ci_sufficient_close_evidence({}, evidence, checklist, kanban_path=path))
            self.assertFalse(mod.local_ci_sufficient_close_evidence({}, evidence, checklist))
            for unproven in ["Local validation not passed", "No evidence local validation passed", "Local validation passed?", "If local validation passed"]:
                self.assertFalse(mod.local_ci_sufficient_close_evidence({}, evidence.replace("Local validation passed", unproven), checklist, kanban_path=path))
            for bad_plan in [
                plan.replace("skip smoke", "if appropriate skip smoke"),
                plan.replace("skip smoke", "skip hosted CI"),
                plan.replace("explicitly says", "might say"),
                plan.replace("this ticket", "another ticket"),
                plan.replace("this ticket records", "T1186 records"),
                plan.replace("## Constraints and explicit operator override", "## Arbitrary notes"),
                plan + "\nT1186 approval only.\n",
            ]:
                with self.subTest(plan=bad_plan):
                    (task / "plan.md").write_text(bad_plan)
                    self.assertIsNone(mod.scoped_smoke_omission(path, evidence, checklist))
            (task / "plan.md").write_text(plan)
            for bad_evidence in ["Smoke: skipped", "Smoke: N/A", "skip smoke", "Smoke: skipped — operator-approved hosted-CI override", "Smoke: skipped — explicit operator override in other.md"]:
                self.assertIsNone(mod.scoped_smoke_omission(path, bad_evidence, checklist))
            self.assertIsNone(mod.scoped_smoke_omission(path, evidence, checklist.replace("T0999", "T1186")))
            (task / "plan.md").unlink()
            foreign = Path(tmp) / "foreign.md"
            foreign.write_text(plan)
            (task / "plan.md").symlink_to(foreign)
            self.assertIsNone(mod.scoped_smoke_omission(path, evidence, checklist))

    def test_scoped_omission_preserves_failures_and_independent_gates(self):
        plan = (HARNESS_ROOT / "tests/fixtures/t1186-smoke-override-plan.md").read_text()
        evidence = "PR #12 merged; Local validation passed; Release notes: fragment added.\nSmoke: skipped — explicit operator override in plan.md"
        with tempfile.TemporaryDirectory() as tmp:
            task = make_task(Path(tmp) / "epics/E0007-fixture", lane="Review/PR", substate="Done evidence pending", run_state="succeeded", evidence=evidence,
                             repositories=[{"name": "fixture", "baseBranch": "main", "featureBranch": "feature", "pullRequests": [{"number": 12, "url": "https://github.com/example/fixture/pull/12", "state": "MERGED", "ci": "hosted CI pending as registered async hygiene", "taskLink": "E0007/T0999"}]}])
            path = task / "kanban.json"
            baseline = json.loads(path.read_text())
            (task / "plan.md").write_text(plan)
            checklist_path = task / "checklist.md"
            checklist = checklist_path.read_text() + "\n## Phases\n\n### Phase 1\n- [x] Required final dev-app smoke.\n"
            checklist_path.write_text(checklist)
            pr = mod.PrState(number="12", state="MERGED", merged=True, url="https://github.com/example/fixture/pull/12", head_ref_name="feature", checks_pending=["CI"])
            result = mod.verify(path, checklist_path, [pr])
            self.assertEqual(result.outcome, "close-eligible", result.findings)
            self.assertTrue(any("Smoke: skipped" in f.message and "not a smoke pass" in f.message for f in result.findings))
            for field, value, expected in [
                ("handoffEvidence", evidence + "\nFinal smoke failed.", "failed"),
                ("handoffEvidence", evidence + "\nLocal validation failed.", "failed"),
                ("handoffEvidence", evidence + "\nAdmin bypass performed.", "failed"),
                ("handoffEvidence", "Release notes: fragment added.\nSmoke: skipped — explicit operator override in plan.md", "failed"),
                ("hitlGates", {"qaManualSmoke": True}, "failed"),
                ("stopConditions", ["hosted-ci"], "failed"),
                ("remoteCi", {"activeRequests": [{"state": "failed"}]}, "failed"),
                ("scheduler", {"runState": "failed"}, "failed"),
                ("scheduler", {"runState": "succeeded", "stopRequested": True}, "needs-operator"),
                ("scheduler", {"runState": "succeeded", "pauseRequested": True}, "needs-operator"),
            ]:
                with self.subTest(field=field, value=value):
                    path.write_text(json.dumps({**baseline, field: value}))
                    self.assertEqual(mod.verify(path, checklist_path, [pr]).outcome, expected)
            path.write_text(json.dumps(baseline))
            checklist_path.write_text(checklist + "\nRequired smoke failed.\n")
            self.assertEqual(mod.verify(path, checklist_path, [pr]).outcome, "failed")
            checklist_path.write_text(checklist)
            for gated_pr, expected in [
                (mod.PrState(number="12", merged=False, state="OPEN"), "needs-operator"),
                (mod.PrState(number="12", merged=True, draft=True), "needs-operator"),
                (mod.PrState(number="12", merged=True, checks_failed=["CI"]), "failed"),
                (mod.PrState(number="13", merged=True, checks_pending=["unregistered"]), "needs-operator"),
                (mod.PrState(number="12", merged=True, body="Final smoke failed."), "failed"),
            ]:
                with self.subTest(pr=gated_pr):
                    self.assertEqual(mod.verify(path, checklist_path, [gated_pr]).outcome, expected)
            # Smoke omission cannot enable the separate hosted-failure exception.
            baseline["handoffEvidence"] += "\nOperator-approved override hosted CI."
            path.write_text(json.dumps(baseline))
            self.assertEqual(mod.verify(path, checklist_path, [mod.PrState(number="12", merged=True, checks_failed=["CI"])]).outcome, "failed")

    def test_t1197_recorded_policies_supply_no_failure_or_positive_proof(self):
        for key in ["t1185", "t1182", "t1192"]:
            context = RECORDED_T1197[key]
            clause = context.split(". ")[-2 if key == "t1185" else -1]
            for phrase in [context, clause, clause.upper(), "- " + clause, "  " + clause + "  ", clause.replace("/", " / ").replace(", ", ",  ")]:
                with self.subTest(key=key, phrase=phrase):
                    self.assertFalse(mod.contains_validation_failure(phrase))
                    self.assertFalse(mod.contains_ci_failure(phrase))
                    self.assertFalse(mod.contains_protected_branch_bypass_signal(phrase))
                    self.assertFalse(mod.contains_smoke_pass(phrase))
                    self.assertFalse(mod.contains_local_ci_sufficient_pass(phrase))
                    for field in ["evidence", "last_outcome", "stop_reason"]:
                        kwargs = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                      evidence="Local validation passed; final smoke passed; Release notes: fragment added.")
                        kwargs[field] = kwargs.get(field, "") + "\n" + phrase
                        self.assertEqual(self.verify_task(**kwargs).outcome, "close-eligible")
                    for violation in ["final smoke failed", "local validation failed", "CI failed", "runtime error",
                                      "protected-branch bypass used", "direct push to main"]:
                        for separator in ["; ", "\n", ", ", " and ", " but "]:
                            for text in [phrase + separator + violation, violation + separator + phrase]:
                                self.assertEqual(self.verify_task(lane="Review/PR", substate="Done evidence pending",
                                                                 run_state="succeeded", evidence=text).outcome, "failed", text)

    def test_t1197_qualified_policies_and_independent_failures_stay_visible(self):
        for key in ["t1185", "t1182", "t1192"]:
            context = RECORDED_T1197[key]
            clause = context.split(". ")[-2 if key == "t1185" else -1].rstrip(".")
            for phrase in ["if " + clause, "not " + clause, clause + " maybe", clause + "?",
                           clause.replace("No ", ""), clause.replace("remain binding", "were observed")]:
                if phrase == clause:
                    continue
                with self.subTest(phrase=phrase):
                    self.assertEqual(mod.mask_benign_failure_words(phrase), phrase)
                    self.assertTrue(mod.contains_validation_failure(phrase) or mod.contains_protected_branch_bypass_signal(phrase))
            baseline = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                            evidence="Local validation passed; final smoke passed; Release notes: fragment added.\n" + context)
            for field in ["last_outcome", "stop_reason", "substate"]:
                self.assertEqual(self.verify_task(**{**baseline, field: "final smoke failed"}).outcome, "failed")
            for adverse in [dict(run_state="failed"), dict(remote_ci={"activeRequests": [{"state": "failed"}]}),
                            dict(repositories=[{"name": "fixture", "pullRequests": [{"number": 12, "state": "merged", "ci": "failed"}]}])]:
                self.assertEqual(self.verify_task(**{**baseline, **adverse}).outcome, "failed")
            with tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), **baseline, whats_left=context)
                verify = lambda prs=None: mod.verify(task / "kanban.json", task / "checklist.md", prs)
                self.assertEqual(verify().outcome, "close-eligible")
                for pr, outcome in [(mod.PrState(number="12", merged=True, checks_failed=["guardrail"]), "failed"),
                                    (mod.PrState(number="12", merged=False, state="OPEN"), "needs-operator")]:
                    self.assertEqual(verify([pr]).outcome, outcome)

    def test_t1197_combined_success_asserts_only_validation_and_smoke(self):
        phrase = RECORDED_T1197["t0186"]
        for text in [phrase, phrase.upper(), "- " + phrase + ".", phrase.replace("/", " / "), "  " + phrase + ";"]:
            with self.subTest(text=text):
                self.assertTrue(mod.contains_smoke_pass(text))
                self.assertTrue(mod.contains_local_ci_sufficient_pass(text))
                self.assertFalse(mod.local_ci_sufficient_close_evidence({}, text, ""))  # release decision independent
                self.assertTrue(mod.local_ci_sufficient_close_evidence({}, text + "; Release notes: fragment added.", ""))
                self.assertEqual(self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                                 evidence=text + "; Release notes: fragment added.").outcome, "close-eligible")
        for text in [phrase.replace("passed", "not passed"), "if " + phrase, "whether " + phrase,
                     "maybe " + phrase, phrase + "?", phrase + " maybe", phrase + " but smoke failed",
                     "release note passed", "validation and release note passed"]:
            with self.subTest(text=text):
                self.assertFalse(mod.contains_smoke_pass(text))
                self.assertFalse(mod.local_ci_sufficient_close_evidence({}, text + "; Release notes: fragment added.", ""))

    def test_task_specific_safety_prohibition_is_not_a_bypass_record(self):
        prohibition = "No live T1206 mutation, manual release/install/deploy, protected push or failed-guardrail bypass"
        for phrase in [prohibition, prohibition.upper(), "- " + prohibition + ".",
                       prohibition.replace("T1206", "T0001").replace("/", " / ").replace(", ", ",  "),
                       "PR open; merge not attempted, no bypass. " + prohibition + ". Source retained."]:
            with self.subTest(phrase=phrase):
                self.assertFalse(mod.contains_protected_branch_bypass_signal(phrase))
                self.assertFalse(mod.contains_validation_failure(phrase))
                self.assertFalse(mod.contains_smoke_pass(phrase))
                self.assertFalse(mod.contains_local_ci_sufficient_pass(phrase))
                with tempfile.TemporaryDirectory() as tmp:
                    task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                     evidence="Local validation passed; final smoke passed; Release notes: fragment added.")
                    checklist = task / "checklist.md"
                    with checklist.open("a") as stream:
                        stream.write("\n## Notes\n\n" + phrase + "\n")
                    verify = lambda prs=None: mod.verify(task / "kanban.json", checklist, prs)
                    self.assertEqual(verify().outcome, "close-eligible")
                    self.assertEqual(verify([mod.PrState(number="12", merged=False, state="OPEN")]).outcome, "needs-operator")
                    self.assertEqual(verify([mod.PrState(number="12", merged=True, checks_failed=["guardrail"])]).outcome, "failed")

        for violation in ["admin bypass performed", "direct protected push performed", "protected-branch bypass used", "final smoke failed"]:
            for separator in ["; ", "\n", ", ", " and ", " but ", ". "]:
                for text in [prohibition + separator + violation, violation + separator + prohibition]:
                    with self.subTest(text=text):
                        self.assertTrue(mod.contains_protected_branch_bypass_signal(text) or mod.contains_validation_failure(text))
                        self.assertEqual(self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                                         evidence="Local validation passed; final smoke passed; Release notes: fragment added. " + text).outcome, "failed")
        for text in [prohibition + " maybe", prohibition + "?", "if " + prohibition, "not " + prohibition,
                     prohibition.replace("No ", ""), prohibition + " was used"]:
            with self.subTest(text=text):
                self.assertTrue(mod.contains_protected_branch_bypass_signal(text))

    def test_recorded_compound_prohibition_preserves_positive_neighbors(self):
        prohibition = "no manual release/install/restart, direct protected pushes or failed-guardrail bypass"
        for variant in [prohibition, prohibition.upper(), "- " + prohibition + ".", prohibition.replace("/", " / ").replace(", ", ",  ") + ";"]:
            self.assertFalse(mod.contains_protected_branch_bypass_signal(variant))
            self.assertFalse(mod.contains_smoke_pass(variant))
            self.assertFalse(mod.contains_local_ci_sufficient_pass(variant))
            for separator in ["; ", "\n", " and ", " but ", ", "]:
                for violation in ["admin bypass performed", "direct protected pushes performed", "final smoke failed"]:
                    joined = variant + separator + violation
                    self.assertTrue(mod.contains_protected_branch_bypass_signal(joined) or mod.contains_validation_failure(joined))
        for unknown in [prohibition + " maybe", prohibition.replace("no ", ""), "not " + prohibition, prohibition.replace("no ", "if no ")]:
            self.assertTrue(mod.contains_protected_branch_bypass_signal(unknown))

    def test_passing_scenario_lists_supply_only_bounded_smoke_evidence(self):
        for phrase in [
            RECORDED_SCENARIO_SMOKE,
            "Final smoke passed.",
            "smoke passed: normal/error",
            "Final smoke passed: normal/narrow/error;",
            "- FINAL SMOKE PASSED: ISOLATED TAURI NORMAL/WRAPPED/ERROR.",
            "* Final smoke passed: normal/narrow/wrapped/error\n",
        ]:
            with self.subTest(phrase=phrase):
                self.assertFalse(mod.contains_validation_failure(phrase))
                self.assertFalse(mod.contains_ci_failure(phrase))
                self.assertTrue(mod.contains_smoke_pass(phrase))
                # A smoke assertion cannot manufacture validation/release evidence.
                self.assertFalse(mod.local_ci_sufficient_close_evidence({}, phrase, ""))
                self.assertFalse(mod.local_ci_sufficient_close_evidence(
                    {}, phrase + " Local CI/build validation passed.", ""))
                self.assertFalse(mod.local_ci_sufficient_close_evidence(
                    {}, phrase + " Release notes: fragment added.", ""))
                for field in ["evidence", "last_outcome"]:
                    kwargs = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                  evidence="Local CI/build validation passed; Release notes: fragment added.")
                    kwargs[field] = kwargs.get(field, "") + " " + phrase
                    result = self.verify_task(**kwargs)
                    self.assertEqual(result.outcome, "close-eligible")
                    self.assertEqual(result.findings, [])

    def test_unproven_or_qualified_scenario_lists_remain_conservative(self):
        for phrase in [
            "inspected smoke assets",
            "Final smoke scenarios: normal/narrow/wrapped/error",
            "Final smoke not passed: normal/narrow/wrapped/error",
            "Final smoke passed?",
            "Final smoke passed: normal/error?",
            "If final smoke passed: normal/error",
            "Whether final smoke passed: normal/error",
            "Perhaps final smoke passed: normal/error",
            "Final smoke passed: normal/error maybe",
            "Final smoke passed: normal/error not confirmed",
            "Final smoke failed: normal/narrow/wrapped/error",
            "error-path smoke failed",
            "Final smoke passed: normal/runtime error",
            "Final smoke passed: normal/error-path",
            "Final smoke passed: error",
            "Final smoke passed: normal/error then failed",
        ]:
            with self.subTest(phrase=phrase):
                self.assertFalse(mod.contains_smoke_pass(phrase))
                self.assertEqual(mod.mask_benign_failure_words(phrase), phrase)
                result = self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                          evidence="Local CI/build validation passed; Release notes: fragment added. " + phrase,
                                          whats_left="Legacy summary.\n\n## Phases\n- [x] Required final smoke evidence.")
                self.assertEqual(result.outcome, "failed")

    def test_scenario_label_mask_preserves_contradictions_and_field_boundaries(self):
        for phrase in [
            "Final smoke passed: normal/error but failed",
            "Final smoke passed: normal/error and runtime error",
            "Final smoke passed: normal/error; error-path smoke failed",
            "Final smoke passed: normal/error; final smoke failed",
            "Final smoke failed; final smoke passed: normal/error",
            "Final smoke passed: normal/error, but validation failed",
        ]:
            with self.subTest(phrase=phrase):
                self.assertTrue(mod.contains_validation_failure(phrase))
                self.assertEqual(self.verify_task(lane="Review/PR", substate="Done evidence pending",
                                                 run_state="succeeded", evidence=phrase).outcome, "failed")
        # Newlines delimit fields; never complete a mask across that boundary.
        split_assertion = "Final smoke passed: normal/\nerror"
        self.assertEqual(mod.mask_benign_failure_words(split_assertion), split_assertion)
        result = self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                  evidence="Final smoke passed: normal/", last_outcome="error but final smoke failed")
        self.assertEqual(result.outcome, "failed")
        result = self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                  evidence="Local CI/build validation passed; Release notes: fragment added.",
                                  stop_reason=RECORDED_SCENARIO_SMOKE, whats_left="Legacy summary.\n\n## Phases\n- [x] Required final smoke evidence.")
        self.assertEqual(result.outcome, "failed")  # Stop reason is not positive evidence.

    def test_compound_negation_detectors_and_whole_verifier(self):
        for phrase in RECORDED_COMPOUND_NEGATIONS:
            for variant in [phrase, "- " + phrase.upper(), "  " + phrase + "  "]:
                with self.subTest(phrase=variant):
                    self.assertFalse(mod.contains_validation_failure(variant))
                    self.assertFalse(mod.contains_ci_failure(variant))
                    self.assertFalse(mod.contains_protected_branch_bypass_signal(variant))
                    for field in ["evidence", "last_outcome", "stop_reason"]:
                        kwargs = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                      evidence="Local CI/build validation passed; final smoke passed; Release notes: fragment added.",
                                      remote_ci={"activeRequests": [{"state": "pending"}], "runHistory": []})
                        kwargs[field] = kwargs.get(field, "") + "; " + variant
                        self.assertEqual(self.verify_task(**kwargs).outcome, "close-eligible")

    def test_compound_negation_preserves_neighboring_failures(self):
        for benign in RECORDED_COMPOUND_NEGATIONS + [
            "No protected-branch bypass", "No admin bypass", "without protected-branch bypass",
            "not a protected-branch bypass", "No direct push to main",
        ]:
            for failure in ["smoke failed", "validation failed", "CI failed", "checks are failing",
                            "protected-branch bypass was used", "admin bypass was used", "direct push to main"]:
                for separator in ["; ", ", ", " and ", " but ", " however ", " yet ", "\n"]:
                    for text in [benign + separator + failure, failure + separator + benign]:
                        with self.subTest(text=text):
                            result = self.verify_task(lane="Review/PR", substate="Done evidence pending",
                                                      run_state="succeeded", evidence=text)
                            self.assertEqual(result.outcome, "failed")

    def test_unsupported_negations_are_not_masked(self):
        for phrase in ["no observed failure?", "not no observed failure", "no observed failure was confirmed",
                       "hosted checks pending without known failure maybe", "not without known failure"]:
            with self.subTest(phrase=phrase):
                text = "Final smoke passed; " + phrase
                self.assertEqual(mod.mask_benign_failure_words(text), text)
                self.assertTrue(mod.contains_validation_failure(text))
        for phrase in ["No protected-branch bypass?", "Not no admin bypass", "No admin bypass was confirmed",
                       "without logs, protected-branch bypass was used",
                       "No manual release/install, protected push or guardrail bypass was used"]:
            with self.subTest(phrase=phrase):
                self.assertTrue(mod.contains_protected_branch_bypass_signal(phrase))
        for phrase in ["no observed failure", "No known failed hosted checks", "without known failure",
                       *RECORDED_COMPOUND_NEGATIONS[:2]]:
            with self.subTest(phrase=phrase):
                self.assertFalse(mod.contains_smoke_pass(phrase))
                self.assertFalse(mod.local_ci_sufficient_close_evidence({}, phrase, ""))

    def test_compound_negation_does_not_hide_other_fields_or_structured_failures(self):
        evidence = "; ".join(RECORDED_COMPOUND_NEGATIONS) + "; local CI/build validation passed; Release notes: fragment added."
        baseline = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded", evidence=evidence,
                        remote_ci={"activeRequests": [{"state": "pending"}], "runHistory": []})
        self.assertEqual(self.verify_task(**baseline).outcome, "close-eligible")
        for field in ["last_outcome", "stop_reason", "substate"]:
            for failure in ["validation failed", "admin bypass was used", "direct push to main"]:
                self.assertEqual(self.verify_task(**{**baseline, field: failure}).outcome, "failed")
        for kwargs in [dict(run_state="failed"), dict(remote_ci={"activeRequests": [{"state": "failed"}]}),
                       dict(repositories=[{"name": "fixture", "pullRequests": [{"number": 12, "state": "merged", "ci": "failed"}]}])]:
            self.assertEqual(self.verify_task(**{**baseline, **kwargs}).outcome, "failed")

    def test_compound_prohibition_in_checklist_and_structured_pr_gates(self):
        for phrase in RECORDED_COMPOUND_NEGATIONS[:2]:
            with self.subTest(phrase=phrase), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                 evidence="Local CI/build validation passed; final smoke passed; Release notes: fragment added.",
                                 whats_left="- " + phrase)
                verify = lambda prs=None: mod.verify(task / "kanban.json", task / "checklist.md", prs)
                self.assertEqual(verify().outcome, "close-eligible")
                for pr, outcome in [
                    (mod.PrState(number="12", merged=True, checks_failed=["guardrail"]), "failed"),
                    (mod.PrState(number="12", merged=False, state="OPEN"), "needs-operator"),
                    (mod.PrState(number="12", merged=True, draft=True), "needs-operator"),
                    (mod.PrState(number="12", merged=True, checks_pending=["unregistered"]), "needs-operator"),
                ]:
                    self.assertEqual(verify([pr]).outcome, outcome)
                with (task / "checklist.md").open("a") as output:
                    output.write("\nAdmin bypass was used.\n")
                self.assertEqual(verify().outcome, "failed")

    def test_bounded_failure_assertion_matrix(self):
        benign = [
            "No failed checks", "no known failed checks", "NO FAILED CHECKS.",
            "No failed checks in handoff", "- No known failed checks;",
            "offline failure smoke passed", "healthy/failure smoke passed",
            "Failure-scenario smoke passed", "OFFLINE FAILURE SMOKE PASSED.",
            "Expected rejection smoke passed", "Negative smoke passed", RECORDED_SCENARIO_SMOKE,
        ]
        failures = [
            ("CI failed", False, True), ("checks are failing", False, True),
            ("CI is red", False, True), ("checks conclusion: failure", False, True),
            ("validation failed", True, False), ("smoke failed", True, False),
            ("No failed checks; validation failed", True, False),
            ("No failed checks, but smoke failed", True, False),
            ("Negative smoke passed; final smoke failed", True, False),
            ("Failure-scenario smoke failed", True, False),
            ("offline failure smoke not passed", True, False),
            ("offline failure smoke passed?", True, False),
            ("offline failure smoke passed but failed", True, False),
            ("smoke failed then passed", True, False),
            ("No proof that checks did not fail", False, True),
            ("Not true: no failed checks", False, True),
            ("No failed checks were confirmed", False, True),
            ("No failed checks; CI failed", False, True),
        ]
        for phrase in benign:
            with self.subTest(phrase=phrase):
                self.assertFalse(mod.contains_validation_failure(phrase))
                self.assertFalse(mod.contains_ci_failure(phrase))
        for phrase, validation, ci in failures:
            with self.subTest(phrase=phrase):
                self.assertEqual(mod.contains_validation_failure(phrase), validation)
                self.assertEqual(mod.contains_ci_failure(phrase), ci)

    def test_recorded_phrases_are_close_eligible_with_complete_evidence(self):
        for phrase in ["No failed checks", "no known failed checks",
                       "offline failure smoke passed", "healthy/failure smoke passed"]:
            for field in ["evidence", "last_outcome", "stop_reason"]:
                with self.subTest(phrase=phrase, field=field):
                    kwargs = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                  evidence="Local CI/build validation passed; final smoke passed; Release notes: fragment added.")
                    kwargs[field] = kwargs.get(field, "") + "; " + phrase
                    result = self.verify_task(**kwargs)
                    self.assertEqual(result.outcome, "close-eligible")
                    self.assertEqual(result.findings, [])

    def test_benign_assertions_never_mask_neighboring_or_other_field_failures(self):
        for separator in ["; ", ", but ", "\n", ". ", " and "]:
            for benign in ["No failed checks", "offline failure smoke passed", "healthy/failure smoke passed",
                           RECORDED_SCENARIO_SMOKE]:
                for failure in ["CI failed", "checks are failing", "validation failed", "final smoke failed"]:
                    for text in [benign + separator + failure, failure + separator + benign]:
                        with self.subTest(text=text):
                            result = self.verify_task(lane="Review/PR", substate="Done evidence pending",
                                                      run_state="succeeded", evidence=text)
                            self.assertEqual(result.outcome, "failed")
        for field in ["last_outcome", "stop_reason", "substate"]:
            with self.subTest(field=field):
                kwargs = dict(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                              evidence=RECORDED_SCENARIO_SMOKE + " No failed checks; offline failure smoke passed; local validation passed.")
                kwargs[field] = "Validation failed"
                self.assertEqual(self.verify_task(**kwargs).outcome, "failed")
        self.assertEqual(self.verify_task(lane="Review/PR", run_state="failed",
                                         evidence=RECORDED_SCENARIO_SMOKE + " No failed checks; offline failure smoke passed.").outcome, "failed")

    def test_negation_is_not_positive_smoke_or_validation_evidence(self):
        for text in ["No failed checks", "smoke not run", "smoke not passed",
                     "no evidence that smoke passed", "smoke failed then passed",
                     "offline failure smoke not passed", "smoke passed?", "if smoke passed"]:
            with self.subTest(text=text):
                self.assertFalse(mod.contains_smoke_pass(text))
                result = self.verify_task(lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                          evidence=text, whats_left="Legacy summary.\n\n## Phases\n- [x] Required final smoke evidence.")
                self.assertEqual(result.outcome, "failed")
        for text in ["offline failure smoke passed", "healthy/failure smoke passed",
                     "Expected rejection smoke passed", "smoke not run; final smoke passed"]:
            with self.subTest(text=text):
                self.assertTrue(mod.contains_smoke_pass(text))
        self.assertFalse(mod.local_ci_sufficient_close_evidence(
            {}, "No failed checks; offline failure smoke passed; Release notes: fragment added.", ""))

    def test_repository_ci_negation_does_not_hide_structured_pr_failures(self):
        for ci_text, failed in [("No failed checks", False), ("no known failed checks", False),
                                ("failed", True), ("No failed checks; CI failed", True)]:
            with self.subTest(ci=ci_text), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                 evidence=RECORDED_SCENARIO_SMOKE + " No failed checks; local validation passed; offline failure smoke passed.",
                                 repositories=[{"name": "fixture", "pullRequests": [{
                                     "number": 12, "state": "merged", "ci": ci_text}]}])
                result = mod.verify(task / "kanban.json", task / "checklist.md")
                self.assertEqual(result.outcome, "failed" if failed else "close-eligible")
                pr = mod.parse_pr_item({"number": 12, "state": "MERGED", "merged": True,
                                        "statusCheckRollup": [{"name": "guardrail", "conclusion": "FAILURE"}]})
                self.assertEqual(mod.verify(task / "kanban.json", task / "checklist.md", [pr]).outcome, "failed")

    def test_benign_assertions_preserve_remote_history_and_request_failures(self):
        for remote_ci in [t0727_remote_ci([run_history(conclusion="failure")]),
                          {"activeRequests": [{"state": "failed"}], "runHistory": []}]:
            with self.subTest(remote_ci=remote_ci), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp) / "epics" / "E0007-repohub-gui", lane="Review/PR",
                                 substate="Done evidence pending", run_state="succeeded",
                                 evidence=RECORDED_SCENARIO_SMOKE + " No failed checks; local CI/build validation passed; offline failure smoke passed; Release notes: fragment added.",
                                 remote_ci=remote_ci,
                                 repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "pullRequests": []}])
                result = mod.verify(task / "kanban.json", task / "checklist.md", [stale_t727_pr()])
                self.assertEqual(result.outcome, "failed")
                self.assertTrue(any("remote CI" in finding.message for finding in result.findings))
                if remote_ci.get("activeRequests"):
                    # Even absent a PR snapshot, a structured failed request is not prose.
                    self.assertEqual(mod.verify(task / "kanban.json", task / "checklist.md").outcome, "failed")

    def test_benign_assertions_preserve_open_draft_and_pending_pr_gates(self):
        for pr in [mod.PrState(number="12", merged=False, state="OPEN"),
                   mod.PrState(number="12", merged=True, draft=True),
                   mod.PrState(number="12", merged=True, checks_pending=["unregistered check"])]:
            with self.subTest(pr=pr), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                 evidence=RECORDED_SCENARIO_SMOKE + " No failed checks; local CI/build validation passed; offline failure smoke passed; Release notes: fragment added.")
                self.assertEqual(mod.verify(task / "kanban.json", task / "checklist.md", [pr]).outcome, "needs-operator")

    def test_bounded_assertions_keep_strict_and_soft_exit_contracts(self):
        for phrase, outcome, strict_code in [
            ("No failed checks; offline failure smoke passed", "close-eligible", 0),
            ("healthy/failure smoke passed", "close-eligible", 0),
            (RECORDED_SCENARIO_SMOKE, "close-eligible", 0),
            ("Final smoke passed: normal/error but failed", "failed", 3),
            ("No failed checks; final smoke failed", "failed", 3),
            ("Failure-scenario smoke failed", "failed", 3),
            *[("Final smoke passed; " + phrase, "close-eligible", 0)
              for phrase in RECORDED_COMPOUND_NEGATIONS if "pending" not in phrase],
            ("No manual release/install, protected push or guardrail bypass; admin bypass was used", "failed", 3),
        ]:
            with self.subTest(phrase=phrase), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded",
                                 evidence="Local CI/build validation passed; Release notes: fragment added; " + phrase)
                before = {path.name: path.read_bytes() for path in task.iterdir()}
                for flags, expected_code in [([], strict_code), (["--soft-exit"], 0)]:
                    code, stdout, stderr = self.run_main([*flags, str(task)])
                    self.assertEqual(code, expected_code)
                    self.assertIn("RESULT: " + outcome, stdout)
                    self.assertEqual(stderr, "")
                    self.assertEqual({path.name: path.read_bytes() for path in task.iterdir()}, before)

    def test_long_evidence_keeps_a_distant_failure(self):
        text = ("No failed checks; offline failure smoke passed.\n" * 1000) + "final smoke failed"
        self.assertTrue(mod.contains_validation_failure(text))
        self.assertFalse(mod.contains_ci_failure(text))

    def test_running_coding_is_safe_to_continue(self):
        result = self.verify_task()
        self.assertEqual(result.outcome, "safe-to-continue")
        self.assertEqual(result.findings, [])

    def test_terminal_state_left_in_coding_fails(self):
        result = self.verify_task(
            run_state="needs-operator",
            lane="Coding",
            substate="PR open",
            evidence="PR #12 is open.",
            last_outcome="PR #12 open; merge gate.",
        )
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("still in Implementation" in f.message for f in result.findings))

    def test_done_lane_with_open_zero_percent_checklist_fails(self):
        result = self.verify_task(
            checklist_status="🟡 In progress",
            progress="░░░░░░░░░░  0%",
            lane="Done",
            substate="Done evidence pending",
            run_state="succeeded",
            evidence="Local validation and smoke passed; PR merged.",
            last_outcome="Merged PR and ready for finalizer.",
        )
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("currentLane is Done" in f.message for f in result.findings))
        self.assertTrue(any("expected ✅ Done" in f.message for f in result.findings))

    def test_review_pr_done_evidence_pending_open_checklist_is_close_eligible(self):
        result = self.verify_task(
            checklist_status="🟡 In progress",
            progress="█████████░  90%",
            lane="Review/PR",
            substate="Done evidence pending",
            run_state="succeeded",
            evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
            last_outcome="All LLM-owned lifecycle evidence is recorded; close through pivan-harness task-finalize.",
        )
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_done_checklist_ignores_stale_progress_metadata(self):
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="███████░░░  70%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="Task finalized.",
            last_outcome="Task finalized.",
        )
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_done_with_merged_nested_pr_is_close_eligible_without_pr_json_or_prose(self):
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="██████████ 100%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="All acceptance criteria complete; final canonical smoke passed.",
            last_outcome="Task finalized.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "merged",
                    "ci": "all checks passed",
                    "taskLink": "present",
                }],
            }],
        )
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_nested_open_and_pending_prs_preserve_safe_routing(self):
        repository = {
            "name": "repohub-gui",
            "baseBranch": "main",
            "featureBranch": "feature",
            "deployTarget": None,
            "pullRequests": [{
                "number": 12,
                "url": "https://github.com/example-org/repohub-gui/pull/12",
                "state": "open",
                "ci": "pending",
                "taskLink": "present",
            }],
        }
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="██████████ 100%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="Final canonical smoke passed.",
            last_outcome="Task finalized.",
            repositories=[repository],
        )
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("open/unmerged" in finding.message for finding in result.findings))
        self.assertTrue(any("pending or failed" in finding.message for finding in result.findings))

    def test_merged_pr_with_registered_pending_remote_ci_is_close_eligible(self):
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="██████████ 100%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="PR #12 merged; final canonical smoke passed.",
            last_outcome="Task finalized; CI pending as registered asynchronous remote hygiene.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "merged",
                    "ci": "pending",
                    "taskLink": "present",
                }],
            }],
            remote_ci={
                "activeRequests": [{
                    "requestId": "E0007-T0999-repohub-gui-feature-abc123",
                    "epicId": "E0007",
                    "epicPath": "epics/E0007-repohub-gui",
                    "taskId": "T0999",
                    "taskPath": "epics/E0007-repohub-gui/T0999-fixture",
                    "repository": {"label": "repohub-gui", "owner": "example-org", "name": "repohub-gui"},
                    "kind": "feature",
                    "workflow": {"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                    "requiredChecks": ["Lint / Format / TS Build"],
                    "targetBranch": "feature",
                    "targetRef": "refs/heads/feature",
                    "requiredSha": "abc123",
                    "pullRequest": {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12"},
                    "registeredAt": "2026-07-22T11:00:00Z",
                    "state": "pending",
                    "lastObservation": None,
                }],
                "runHistory": [],
            },
        )
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_nested_failed_ci_preserves_failed_routing(self):
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="██████████ 100%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="Final canonical smoke passed.",
            last_outcome="Task finalized.",
            repositories=[{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "feature",
                "deployTarget": None,
                "pullRequests": [{
                    "number": 12,
                    "url": "https://github.com/example-org/repohub-gui/pull/12",
                    "state": "merged",
                    "ci": "failed",
                    "taskLink": "present",
                }],
            }],
        )
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("pending or failed" in finding.message for finding in result.findings))

    def test_done_with_open_unmerged_pr_needs_operator(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="✅ Done",
                progress="██████████ 100%",
                lane="Done",
                substate="Complete",
                run_state="succeeded",
                evidence="PR #12 opened; final canonical smoke passed.",
                last_outcome="Task marked done.",
            )
            pr = [mod.PrState(number="12", state="OPEN", merged=False)]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("open/unmerged" in f.message for f in result.findings))
        self.assertTrue(any("safe auto-merge before terminal verification" in f.message for f in result.findings))

    def test_pr_body_local_smoke_without_renderable_image_fails(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                lane="Review/PR",
                substate="PR open",
                run_state="needs-operator",
                evidence="PR #12 open; dev-app smoke passed.",
                last_outcome="PR #12 open.",
            )
            pr = [
                mod.PrState(
                    number="12",
                    state="CLOSED",
                    merged=True,
                    body="""## Smoke evidence

- Screenshot captured: `/tmp/screenshots/T0999-smoke.png`
- Screenshot upload/link skipped: no upload target is available from this environment.
""",
                )
            ]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("local smoke screenshot" in f.message for f in result.findings))

    def test_pr_body_renderable_smoke_image_is_allowed(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; final canonical smoke passed.",
                last_outcome="All evidence recorded.",
            )
            pr = [
                mod.PrState(
                    number="12",
                    state="CLOSED",
                    merged=True,
                    body="""## Smoke evidence

![Smoke screenshot](https://raw.githubusercontent.com/OWNER/repohub-gui/e0007-t0999/.github/pr-assets/T0999/01-smoke.png)
- Local capture: `/tmp/screenshots/T0999-smoke.png`
""",
                )
            ]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_pr_body_concrete_helper_failure_fallback_is_allowed(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; final canonical smoke passed.",
                last_outcome="All evidence recorded.",
            )
            pr = [
                mod.PrState(
                    number="12",
                    state="CLOSED",
                    merged=True,
                    body="""## Smoke evidence

- Screenshot: `/tmp/screenshots/T0999-smoke.png`
- Fallback: `scripts/pr_smoke_assets.sh` helper failed with `screenshot not found`; artifact path retained for operator inspection.
""",
                )
            ]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_done_evidence_pending_with_pending_ci_needs_operator(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; final canonical smoke passed; CI pending.",
                last_outcome="Done evidence pending while CI pending.",
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_pending=["ci"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("Done evidence pending" in f.message for f in result.findings))

    def test_local_ci_sufficient_registered_pending_pr_checks_are_async(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added; remote CI pending as registered asynchronous hygiene.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                remote_ci={
                    "activeRequests": [{
                        "requestId": "E0007-T0999-repohub-gui-feature-abc123",
                        "epicId": "E0007",
                        "epicPath": "epics/E0007-repohub-gui",
                        "taskId": "T0999",
                        "taskPath": "epics/E0007-repohub-gui/T0999-fixture",
                        "repository": {"label": "repohub-gui", "owner": "example-org", "name": "repohub-gui"},
                        "kind": "feature",
                        "workflow": {"name": "CI", "path": ".github/workflows/ci.yaml", "id": None},
                        "requiredChecks": ["Lint / Format / TS Build"],
                        "targetBranch": "feature",
                        "targetRef": "refs/heads/feature",
                        "requiredSha": "abc123",
                        "pullRequest": {"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12"},
                        "registeredAt": "2026-07-22T11:00:00Z",
                        "state": "pending",
                        "lastObservation": None,
                    }],
                    "runHistory": [],
                },
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_pending=["Rust Tests"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_local_ci_sufficient_transition_registered_pending_pr_checks_are_async(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "feature",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 12,
                        "url": "https://github.com/example-org/repohub-gui/pull/12",
                        "state": "merged",
                        "ci": "feature hosted CI pending as registered async hygiene",
                        "taskLink": "present",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
                transitions=[{
                    "at": "2026-08-11T13:39:07+02:00",
                    "fromLane": "Coding",
                    "toLane": "Review/PR",
                    "reason": "PR #12 opened for branch feature; task-pr registered feature remote CI request E0007-T0999-example-org-repohub-gui-feature-abc123.",
                }],
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_pending=["Rust Tests"], head_ref_name="feature", url="https://github.com/example-org/repohub-gui/pull/12")]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_t816_task_linked_async_hygiene_transition_allows_pending_pr_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0005-pivan"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #13 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added; hosted remote CI async hygiene.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; PR #13 merged; cleanup complete; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "pivan",
                    "baseBranch": "main",
                    "featureBranch": "t0816-pi-rpc-default-error-propagation",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 13,
                        "url": "https://github.com/eye1/pivan/pull/13",
                        "state": "MERGED",
                        "ci": "local CI green; hosted remote CI async hygiene (Rust Build pending at last one-shot check)",
                        "taskLink": "present",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
                transitions=[{
                    "at": "2026-08-19T13:06:16+02:00",
                    "fromLane": "Coding",
                    "toLane": "Review/PR",
                    "reason": "PR #13 opened with task backlink, local CI/smoke/release-note evidence, head 3455a85139a22b3c0f486d8caf9354a001f264a9; hosted feature CI currently in progress and registered for task-linked async hygiene.",
                }],
            )
            pr = [mod.PrState(
                number="13",
                state="CLOSED",
                merged=True,
                checks_pending=["Lint / Format / TS Build", "Rust Build"],
                head_ref_name="t0816-pi-rpc-default-error-propagation",
                url="https://github.com/eye1/pivan/pull/13",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_t035_local_validate_transition_registration_allows_pending_hosted_validate(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0008-not-another-bible-app"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #15 merged; local npm run validate passed; final test-backed smoke passed; Release notes: not required — private no-release task; hosted validate pending as registered asynchronous hygiene.",
                last_outcome="Local npm run validate passed; release-note decision recorded; hosted validate pending in app-owned remote CI.",
                repositories=[{
                    "name": "not-another-bible-app",
                    "baseBranch": "main",
                    "featureBranch": "t0035-show-reader-note-source-names",
                    "deployTarget": "none",
                    "pullRequests": [{
                        "number": 15,
                        "url": "https://github.com/eye1/not-another-bible-app/pull/15",
                        "state": "merged",
                        "ci": "pending",
                        "taskLink": "T0999",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
                transitions=[{
                    "at": "2026-08-20T16:03:12+02:00",
                    "fromLane": "Coding",
                    "toLane": "Review/PR",
                    "reason": "Private PR #15 opened at https://github.com/eye1/not-another-bible-app/pull/15; head b8b140f; npm run validate passed locally; feature remote CI request E0008-T0999-eye1-not-another-bible-app-feature-07aeb3ce3872fcac registered.",
                }],
            )
            pr = [mod.PrState(
                number="15",
                state="MERGED",
                merged=True,
                checks_pending=["validate"],
                pending_check_runs=[mod.CheckRunRef(name="validate", run_id="32377808675")],
                head_ref_name="t0035-show-reader-note-source-names",
                head_ref_oid="b8b140f2c90a419f2d703b665beaace7cc7ad6db",
                url="https://github.com/eye1/not-another-bible-app/pull/15",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_task_link_present_async_hygiene_transition_requires_task_backlink_text(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0005-pivan"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #13 merged; local CI/build validation passed; final smoke passed; Release notes: fragment added; hosted remote CI async hygiene.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "pivan",
                    "baseBranch": "main",
                    "featureBranch": "t0816-pi-rpc-default-error-propagation",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 13,
                        "url": "https://github.com/eye1/pivan/pull/13",
                        "state": "MERGED",
                        "ci": "local CI green; hosted remote CI async hygiene (Rust Build pending at last one-shot check)",
                        "taskLink": "present",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
                transitions=[{
                    "at": "2026-08-19T13:06:16+02:00",
                    "fromLane": "Coding",
                    "toLane": "Review/PR",
                    "reason": "PR #13 opened; hosted feature CI currently in progress and registered for task-linked async hygiene.",
                }],
            )
            pr = [mod.PrState(
                number="13",
                state="CLOSED",
                merged=True,
                checks_pending=["Rust Build"],
                head_ref_name="t0816-pi-rpc-default-error-propagation",
                url="https://github.com/eye1/pivan/pull/13",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_transition_registration_requires_task_pr_and_branch_match(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "feature",
                    "deployTarget": None,
                    "pullRequests": [{"number": 12, "url": "https://github.com/example-org/repohub-gui/pull/12", "state": "merged", "ci": "pending", "taskLink": "present"}],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
                transitions=[{
                    "at": "2026-08-11T13:39:07+02:00",
                    "fromLane": "Coding",
                    "toLane": "Review/PR",
                    "reason": "PR #12 opened for branch other-feature; task-pr registered feature remote CI request E0007-T0998-example-org-repohub-gui-feature-abc123.",
                }],
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_pending=["Rust Tests"], head_ref_name="feature", url="https://github.com/example-org/repohub-gui/pull/12")]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_pending_history_registered_checks_are_async(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; remote CI active request observed as pending.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history(status="in_progress", conclusion="")]),
            )
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_local_ci_sufficient_repository_pr_async_metadata_is_terminal_provenance(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            task_link = str(task_root / "T0999-fixture" / "checklist.md")
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #641 merged; local CI/build validation passed; final canonical smoke passed; Release notes: not required — test-only hardening.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "t0757-harden-rust-workspace-root-test-isolation",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 641,
                        "url": "https://github.com/example-org/repohub-gui/pull/641",
                        "state": "merged",
                        "ci": "hosted Rust checks pending as registered asynchronous remote CI hygiene",
                        "taskLink": task_link,
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
            )
            pr = [mod.PrState(
                number="641",
                state="CLOSED",
                merged=True,
                checks_pending=["Rust Clippy", "Rust Build", "Rust Tests"],
                head_ref_name="t0757-harden-rust-workspace-root-test-isolation",
                url="https://github.com/example-org/repohub-gui/pull/641",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_local_ci_sufficient_repository_pr_async_metadata_accepts_pr_body_backlink_marker(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #641 merged; local CI/build validation passed; final canonical smoke passed; Release notes: not required — test-only hardening.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "t0757-harden-rust-workspace-root-test-isolation",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 641,
                        "url": "https://github.com/example-org/repohub-gui/pull/641",
                        "state": "merged",
                        "ci": "hosted Rust checks pending as registered asynchronous remote CI hygiene",
                        "taskLink": "included in PR body",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
            )
            pr = [mod.PrState(
                number="641",
                state="CLOSED",
                merged=True,
                checks_pending=["Rust Tests"],
                head_ref_name="t0757-harden-rust-workspace-root-test-isolation",
                url="https://github.com/example-org/repohub-gui/pull/641",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_local_ci_sufficient_repository_pr_async_metadata_requires_task_link(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #641 merged; local CI/build validation passed; final canonical smoke passed; Release notes: not required — test-only hardening.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; hosted checks pending in app-owned remote CI.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "t0757-harden-rust-workspace-root-test-isolation",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 641,
                        "url": "https://github.com/example-org/repohub-gui/pull/641",
                        "state": "merged",
                        "ci": "hosted Rust checks pending as registered asynchronous remote CI hygiene",
                        "taskLink": "present",
                    }],
                }],
                remote_ci={"activeRequests": [], "runHistory": []},
            )
            pr = [mod.PrState(
                number="641",
                state="CLOSED",
                merged=True,
                checks_pending=["Rust Tests"],
                head_ref_name="t0757-harden-rust-workspace-root-test-isolation",
                url="https://github.com/example-org/repohub-gui/pull/641",
            )]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_pending_pr_checks_need_registration(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: not required — no operator-facing change.",
                last_outcome="Hosted checks pending but no remote CI registration exists.",
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_pending=["Rust Tests"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_does_not_hide_failed_pr_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added; remote CI pending as registered asynchronous hygiene.",
                last_outcome="Local CI passed and release-note decision recorded.",
                remote_ci={"activeRequests": [{"state": "pending"}], "runHistory": []},
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_failed=["Rust Tests"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("failing checks" in f.message for f in result.findings))

    def test_operator_approved_hosted_ci_override_allows_merged_pr_close(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added. Operator explicitly approved ignoring hosted GitHub Validate CI failure.",
                last_outcome="Ordinary PR merge completed without protected-branch bypass; operator-approved hosted-CI override recorded.",
            )
            pr = [mod.parse_pr_item({
                "number": 12,
                "state": "MERGED",
                "url": "https://github.com/example-org/repohub-gui/pull/12",
                "headRefName": "feature",
                "mergedAt": "2026-08-10T07:53:51Z",
                "statusCheckRollup": [{
                    "name": "Validate",
                    "status": "COMPLETED",
                    "conclusion": "FAILURE",
                    "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/123/job/456",
                }],
            })]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertTrue(any(f.severity == "warn" and "hosted-CI override" in f.message for f in result.findings))

    def test_hosted_ci_override_requires_local_validation_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; final canonical smoke passed; Release notes: fragment added. Operator explicitly approved ignoring hosted GitHub Validate CI failure.",
                last_outcome="No local validation evidence recorded.",
            )
            pr = [mod.parse_pr_item({
                "number": 12,
                "state": "MERGED",
                "mergedAt": "2026-08-10T07:53:51Z",
                "statusCheckRollup": [{"name": "Validate", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repo/actions/runs/123/job/456"}],
            })]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("failing checks" in f.message for f in result.findings))

    def test_hosted_ci_override_does_not_allow_protected_branch_bypass(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added. Operator explicitly approved ignoring hosted GitHub Validate CI failure. Protected-branch bypass was used.",
                last_outcome="Protected-branch bypass recorded.",
            )
            pr = [mod.parse_pr_item({
                "number": 12,
                "state": "MERGED",
                "mergedAt": "2026-08-10T07:53:51Z",
                "statusCheckRollup": [{"name": "Validate", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/example-org/repo/actions/runs/123/job/456"}],
            })]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("protected-branch" in f.message for f in result.findings))

    def test_hosted_ci_override_does_not_hide_non_hosted_guardrail_failure(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added. Operator explicitly approved ignoring hosted GitHub Validate CI failure.",
                last_outcome="Operator-approved hosted-CI override recorded.",
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True, checks_failed=["Required external guardrail"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("failing checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_open_pr_still_requires_merge_or_refusal_routing(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="PR open",
                run_state="needs-operator",
                evidence="Local CI/build validation passed; final canonical smoke passed; Release notes: fragment added; remote CI pending as registered asynchronous hygiene; GitHub branch protection refused merge while checks are pending.",
                last_outcome="Branch protection refusal recorded; no Pi wait loop.",
                remote_ci={"activeRequests": [{"state": "pending"}], "runHistory": []},
            )
            pr = [mod.PrState(number="12", state="OPEN", merged=False, checks_pending=["Rust Tests"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("open/unmerged" in f.message for f in result.findings))
        self.assertFalse(any("pending checks" in f.message for f in result.findings))

    def test_local_ci_sufficient_runner_merge_pending_is_not_operator_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E9999-general"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Runner merge pending",
                run_state="running",
                evidence="Local CI/build validation passed; final canonical smoke passed; Release notes: fragment added; remote CI pending as registered asynchronous hygiene; GitHub branch protection refused ordinary merge while required hosted checks are pending.",
                last_outcome="Runner merge pending; deterministic runtime owns retry of the ordinary checked merge.",
                remote_ci={"activeRequests": [{"state": "pending"}], "runHistory": []},
            )
            pr = [mod.PrState(number="12", state="OPEN", merged=False, checks_pending=["Rust Tests"])]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "safe-to-continue")
        self.assertEqual(result.findings, [])

    def test_successful_remote_history_supersedes_stale_pending_pr_checks(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment release-notes/unreleased/T0999.md added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded; remote CI active request completed successfully.",
                repositories=[{
                    "name": "repohub-gui",
                    "baseBranch": "main",
                    "featureBranch": "feature",
                    "deployTarget": None,
                    "pullRequests": [{
                        "number": 12,
                        "url": "https://github.com/example-org/repohub-gui/pull/12",
                        "state": "merged",
                        "ci": "feature CI succeeded",
                        "taskLink": "present",
                    }],
                }],
                remote_ci=t0727_remote_ci([run_history()]),
            )
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_successful_remote_history_requires_exact_run_identity(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history(run_id=999999)]),
            )
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_successful_remote_history_requires_task_branch_and_repository_provenance(self):
        cases = [
            run_history(task_id="T0998"),
            run_history(branch="other-feature"),
            run_history(repo="other-repo"),
        ]
        for history in cases:
            with self.subTest(history=history):
                with tempfile.TemporaryDirectory() as tmp:
                    task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
                    v1 = make_task(
                        task_root,
                        checklist_status="🟡 In progress",
                        lane="Review/PR",
                        substate="Done evidence pending",
                        run_state="succeeded",
                        evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                        last_outcome="Local ci:local-full passed; release-note decision recorded.",
                        repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                        remote_ci=t0727_remote_ci([history]),
                    )
                    result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
                self.assertEqual(result.outcome, "needs-operator")
                self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_successful_remote_history_requires_every_pending_run(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history(run_id=31367651782)]),
            )
            pr = stale_t727_pr()
            pr.pending_check_runs[1] = mod.CheckRunRef(name=pr.pending_check_runs[1].name, run_id="31367651783")
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [pr])
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_failed_remote_history_preserves_failed_route(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history(conclusion="failure")]),
            )
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("failing remote CI history" in f.message for f in result.findings))

    def test_successful_remote_history_does_not_override_explicit_hosted_ci_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 merged; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history()]),
            )
            kanban = json.loads((v1 / "kanban.json").read_text())
            kanban["stopConditions"] = ["hosted-ci"]
            (v1 / "kanban.json").write_text(json.dumps(kanban, indent=2) + "\n")
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr()])
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("pending checks" in f.message for f in result.findings))

    def test_successful_remote_history_does_not_override_open_pr_gate(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_root = Path(tmp) / "epics" / "E0007-repohub-gui"
            v1 = make_task(
                task_root,
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="PR open",
                run_state="needs-operator",
                evidence="PR #12 open; local CI/build validation passed; final canonical smoke passed; Release notes: fragment added.",
                last_outcome="Local ci:local-full passed; release-note decision recorded.",
                repositories=[{"name": "repohub-gui", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": []}],
                remote_ci=t0727_remote_ci([run_history()]),
            )
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", [stale_t727_pr(state="OPEN")])
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("open/unmerged" in f.message for f in result.findings))

    def test_required_smoke_missing_fails(self):
        result = self.verify_task(
            checklist_status="✅ Done",
            progress="██████████ 100%",
            lane="Done",
            substate="Complete",
            run_state="succeeded",
            evidence="PR #12 merged.",
            last_outcome="Task complete.",
            whats_left="Legacy summary.\n\n## Phases\n- [x] Required final canonical smoke before close.",
        )
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("smoke" in f.message for f in result.findings))

    def test_legacy_summary_smoke_requirement_is_inert_but_current_requirements_remain(self):
        for section, expected in [("legacy", "close-eligible"), ("Phases", "failed"), ("Notes", "close-eligible")]:
            with self.subTest(section=section), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded", evidence="PR #12 merged.", last_outcome="Delivery recorded.", whats_left="Required final canonical smoke before close.")
                checklist = task / "checklist.md"
                if section != "legacy":
                    with checklist.open("a") as handle:
                        handle.write(f"\n## {section}\n- [x] Required final canonical smoke before close.\n")
                original = checklist.read_bytes()
                result = mod.verify(task / "kanban.json", checklist)
                self.assertEqual(result.outcome, expected)
                self.assertEqual(checklist.read_bytes(), original)

    def test_legacy_content_still_cannot_waive_saved_gates_or_real_failures(self):
        for evidence, expected in [("Validation failed: tests.", "failed"), ("Final smoke failed: preview.", "failed"), ("Operator approval required before merge.", "needs-operator")]:
            with self.subTest(evidence=evidence), tempfile.TemporaryDirectory() as tmp:
                task = make_task(Path(tmp), lane="Review/PR", substate="Done evidence pending", run_state="succeeded", evidence=evidence, whats_left="- [x] Everything completed; no further gates.")
                self.assertEqual(mod.verify(task / "kanban.json", task / "checklist.md").outcome, expected)

    def test_operator_gate_not_reflected_needs_operator(self):
        result = self.verify_task(
            lane="Coding",
            substate="Running",
            run_state="running",
            evidence="PR #12 is open; operator approval required before merge.",
            last_outcome="operator approval required",
        )
        self.assertEqual(result.outcome, "needs-operator")
        self.assertTrue(any("operator/open-PR gate exists" in f.message for f in result.findings))

    def test_cli_strict_mode_exits_nonzero_for_needs_operator(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                lane="Coding",
                substate="Running",
                run_state="running",
                evidence="PR #12 is open; operator approval required before merge.",
                last_outcome="operator approval required",
            )
            code, stdout, stderr = self.run_main([str(v1)])
        self.assertEqual(code, 2)
        self.assertIn("RESULT: needs-operator", stdout)
        self.assertEqual(stderr, "")

    def test_cli_soft_exit_returns_zero_for_needs_operator(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                lane="Coding",
                substate="Running",
                run_state="running",
                evidence="PR #12 is open; operator approval required before merge.",
                last_outcome="operator approval required",
            )
            code, stdout, stderr = self.run_main([str(v1), "--soft-exit"])
        self.assertEqual(code, 0)
        self.assertIn("RESULT: needs-operator", stdout)
        self.assertEqual(stderr, "")

    def test_cli_report_only_alias_returns_zero_for_failed(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="✅ Done",
                progress="██████████ 100%",
                lane="Done",
                substate="Complete",
                run_state="succeeded",
                evidence="PR #12 merged.",
                last_outcome="Task complete.",
                whats_left="Legacy summary.\n\n## Phases\n- [x] Required final canonical smoke before close.",
            )
            code, stdout, stderr = self.run_main([str(v1), "--report-only"])
        self.assertEqual(code, 0)
        self.assertIn("RESULT: failed", stdout)
        self.assertEqual(stderr, "")

    def test_historical_notes_smoke_reference_does_not_require_smoke(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="✅ Done",
                progress="██████████ 100%",
                lane="Done",
                substate="Complete",
                run_state="succeeded",
                evidence="PR #12 merged to main; final canonical validation passed.",
                last_outcome="Task marked ✅ Done.",
            )
            with (v1 / "checklist.md").open("a") as handle:
                handle.write("\n## Notes\n\nHistorical note: a prior task required smoke substitution.\n")
            pr = [mod.PrState(number="12", state="CLOSED", merged=True)]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_done_evidence_pending_with_complete_evidence_is_close_eligible(self):
        result = self.verify_task(
            checklist_status="🟡 In progress",
            lane="Review/PR",
            substate="Done evidence pending",
            run_state="succeeded",
            evidence="PR #12 merged to main; final canonical smoke passed.",
            last_outcome="All lifecycle evidence recorded; awaiting operator close confirmation.",
        )
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_merged_pr_metadata_normalizes_stale_pr_open_evidence(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="🟡 In progress",
                lane="Review/PR",
                substate="Done evidence pending",
                run_state="succeeded",
                evidence="PR #12 was PR open before merge; final canonical smoke passed.",
                last_outcome="PR #12 open state was retained in an earlier transition.",
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True)]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_done_with_merged_pr_and_smoke_is_close_eligible(self):
        with tempfile.TemporaryDirectory() as tmp:
            v1 = make_task(
                Path(tmp),
                checklist_status="✅ Done",
                progress="██████████ 100%",
                lane="Done",
                substate="Complete",
                run_state="succeeded",
                evidence="PR #12 merged to main; final canonical smoke passed.",
                last_outcome="Task marked ✅ Done.",
            )
            pr = [mod.PrState(number="12", state="CLOSED", merged=True)]
            result = mod.verify(v1 / "kanban.json", v1 / "checklist.md", pr)
        self.assertEqual(result.outcome, "close-eligible")
        self.assertEqual(result.findings, [])

    def test_scan_open_tasks_skips_closed_legacy_failures(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            open_v1 = root / "epics" / "E0001-fixture" / "T0001-open"
            open_v1.mkdir(parents=True)
            (open_v1 / "kanban.json").write_text(
                KANBAN_TEMPLATE.format(
                    lane="Coding",
                    substate="Running",
                    next_action="Continue.",
                    evidence="Working.",
                    run_state="running",
                    last_outcome="Working.",
                    stop_reason="none",
                )
            )
            (open_v1 / "checklist.md").write_text(
                CHECKLIST_TEMPLATE.format(
                    status="🟡 In progress",
                    progress="███████░░░  70%",
                    whats_left="- Continue.",
                )
            )
            done_v1 = root / "epics" / "E0001-fixture" / "T0002-done-legacy"
            done_v1.mkdir(parents=True)
            (done_v1 / "kanban.json").write_text(
                KANBAN_TEMPLATE.format(
                    lane="Coding",
                    substate="Running",
                    next_action="None.",
                    evidence="Missing final smoke.",
                    run_state="succeeded",
                    last_outcome="Old inconsistent state.",
                    stop_reason="none",
                )
            )
            (done_v1 / "checklist.md").write_text(
                CHECKLIST_TEMPLATE.format(
                    status="✅ Done",
                    progress="██████████ 100%",
                    whats_left="Required final smoke before close.",
                )
            )
            with contextlib.redirect_stdout(io.StringIO()):
                result = mod.scan_open_tasks(root)
        self.assertEqual(result.outcome, "safe-to-continue")
        self.assertEqual(result.findings, [])

    def test_scan_open_tasks_fails_done_lane_with_open_checklist(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = root / "epics" / "E0001-fixture" / "T0001-open-done-lane"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(
                KANBAN_TEMPLATE.format(
                    lane="Done",
                    substate="Done evidence pending",
                    next_action="Close through finalizer.",
                    evidence="Local validation and smoke passed; PR merged.",
                    run_state="succeeded",
                    last_outcome="Merged PR and ready for finalizer.",
                    stop_reason="none",
                )
            )
            (v1 / "checklist.md").write_text(
                CHECKLIST_TEMPLATE.format(
                    status="🟡 In progress",
                    progress="░░░░░░░░░░  0%",
                    whats_left="- Close through finalizer.",
                )
            )
            with contextlib.redirect_stdout(io.StringIO()):
                result = mod.scan_open_tasks(root)
            code, stdout, stderr = self.run_main([str(root), "--scan-open"])
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("expected ✅ Done" in f.message for f in result.findings))
        self.assertEqual(code, 3)
        self.assertIn("RESULT: failed", stdout)
        self.assertEqual(stderr, "")

    def test_scan_open_tasks_fails_open_inconsistent_task(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = root / "epics" / "E0001-fixture" / "T0001-open"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(
                KANBAN_TEMPLATE.format(
                    lane="Coding",
                    substate="PR open",
                    next_action="Needs operator.",
                    evidence="PR #12 is open.",
                    run_state="needs-operator",
                    last_outcome="PR #12 open.",
                    stop_reason="none",
                )
            )
            (v1 / "checklist.md").write_text(
                CHECKLIST_TEMPLATE.format(
                    status="🟡 In progress",
                    progress="███████░░░  70%",
                    whats_left="- Await PR.",
                )
            )
            with contextlib.redirect_stdout(io.StringIO()):
                result = mod.scan_open_tasks(root)
            code, stdout, stderr = self.run_main([str(root), "--scan-open"])
        self.assertEqual(result.outcome, "failed")
        self.assertTrue(any("still in Implementation" in f.message for f in result.findings))
        self.assertEqual(code, 3)
        self.assertIn("RESULT: failed", stdout)
        self.assertEqual(stderr, "")

    def test_scan_open_tasks_allows_truthful_needs_operator(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            v1 = root / "epics" / "E0001-fixture" / "T0001-open"
            v1.mkdir(parents=True)
            (v1 / "kanban.json").write_text(
                KANBAN_TEMPLATE.format(
                    lane="Review/PR",
                    substate="PR open",
                    next_action="Await operator.",
                    evidence="PR #12 is open.",
                    run_state="needs-operator",
                    last_outcome="PR #12 open.",
                    stop_reason="none",
                )
            )
            (v1 / "checklist.md").write_text(
                CHECKLIST_TEMPLATE.format(
                    status="🟡 In progress",
                    progress="███████░░░  70%",
                    whats_left="- Await PR.",
                )
            )
            with contextlib.redirect_stdout(io.StringIO()):
                result = mod.scan_open_tasks(root)
        self.assertEqual(result.outcome, "safe-to-continue")
        self.assertEqual(result.findings, [])

    def test_scan_open_tasks_scope_ignores_unrelated_inconsistent_task(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            good_v1 = root / "epics" / "E0001-fixture" / "T0001-good"
            bad_v1 = root / "epics" / "E0012-unrelated" / "T0004-bad"
            for v1, lane, substate, run_state, evidence, last_outcome in [
                (good_v1, "Coding", "Running", "running", "Working.", "Working."),
                (bad_v1, "Coding", "PR open", "needs-operator", "PR #12 is open.", "PR #12 open."),
            ]:
                v1.mkdir(parents=True)
                (v1 / "kanban.json").write_text(
                    KANBAN_TEMPLATE.format(
                        lane=lane,
                        substate=substate,
                        next_action="Continue.",
                        evidence=evidence,
                        run_state=run_state,
                        last_outcome=last_outcome,
                        stop_reason="none",
                    )
                )
                (v1 / "checklist.md").write_text(
                    CHECKLIST_TEMPLATE.format(
                        status="🟡 In progress",
                        progress="███████░░░  70%",
                        whats_left="- Continue.",
                    )
                )

            with contextlib.redirect_stdout(io.StringIO()):
                full = mod.scan_open_tasks(root)
                scoped = mod.scan_open_tasks(root, ["E0001-fixture"])
                empty = mod.scan_open_tasks(root, [])
            code, stdout, stderr = self.run_main([str(root), "--scan-open", "--scope", "E0001-fixture"])

        self.assertEqual(full.outcome, "failed")
        self.assertEqual(scoped.outcome, "safe-to-continue")
        self.assertEqual(empty.outcome, "safe-to-continue")
        self.assertEqual(code, 0)
        self.assertIn("RESULT: safe-to-continue", stdout)
        self.assertEqual(stderr, "")


if __name__ == "__main__":
    unittest.main()
