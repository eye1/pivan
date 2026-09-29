"""Recovery decisions plus disposable real-command failure/repair evidence."""
import copy
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import time
import unittest

from scripts.local_validation_recovery import evaluate

ROOT = Path(__file__).resolve().parents[2]


def ledger():
    return {
        "schemaVersion": 1, "startedAt": time.time(), "gates": [],
        "repairAuthorized": True, "attempts": [],
        "original": {"repo": str(ROOT), "head": "head-a", "profile": "full:final",
                     "command": ["npm", "run", "ci:local-full"], "log": "original.log",
                     "outcome": "incomplete"},
        "next": {"fingerprint": "caller-timeout", "diagnosis": "120s caller killed progressing CI",
                 "classification": "transient", "action": "supported-adjustment",
                 "changedCondition": "3600s outer deadline; unchanged assertion timeouts"},
    }


def attempt(record, outcome="failed"):
    return dict(record["original"], **record["next"], outcome=outcome)


def progress_ledger(completed=0):
    record = ledger()
    record.update(schemaVersion=2)
    record["original"].update(failures=["build:missing-field-0"])
    record["next"].update(command=["python3", "fixture.py"], timeoutSeconds=3600)
    for index in range(completed):
        record["attempts"].append(dict(attempt(record), log=f"attempt-{index + 1}.log",
                                        failures=[f"build:missing-field-{index + 1}"]))
        record["next"]["changedCondition"] = f"repair missing field {index + 1}"
    return record


def cross_profile_ledger(stage="final"):
    """Sanitized incident prefixes, not live T1072/T1073 evidence or authority."""
    record = progress_ledger()
    record["original"].update(outcome="failed", profile="focused regression",
                              command=["check", "regression"], failures=["regression:A"])
    record["next"].update(
        fingerprint="regression:A", diagnosis="required regression fails",
        changedCondition="localized regression repair", classification="deterministic",
        action="localized-repair", necessity="approved regression repair",
        impact="task-owned fixture", regression="unchanged regression assertion",
        command=["check", "focused"],
    )
    record["attempts"].append(dict(attempt(record, "passed"), profile="focused",
                                    log="focused-pass.log", failures=[]))
    record["next"].update(fingerprint=f"{stage}:B", diagnosis="next scope exposes B",
                          changedCondition=f"first {stage} after focused repair",
                          command=["check", stage])
    record["attempts"].append(dict(attempt(record), profile=stage,
                                    log=f"{stage}-failed.log", failures=[f"{stage}:B"]))
    record["next"].update(changedCondition=f"necessary localized {stage} B repair")
    return record


def reassess(record):
    latest = record["attempts"][-1] if record["attempts"] else record["original"]
    record["reassessment"] = {
        "afterAttempt": len(record["attempts"]), "originalLog": record["original"]["log"],
        "latestLog": latest["log"], "nextCommand": list(record["next"]["command"]),
        "progress": "prior missing field resolved in retained build output",
        "necessity": "next required fixture field is now diagnosed",
        "boundedImpact": "one task-owned fixture; same assertions; finite command deadline",
    }
    return record


class TestRecoveryLedger(unittest.TestCase):
    def test_focused_repair_then_new_final_failure_retains_progress(self):
        record = cross_profile_ledger("final")
        before = copy.deepcopy(record)
        result = evaluate(record)
        self.assertEqual(result["decision"], "continue-diagnosis", result)
        self.assertEqual(result["attempt"], 3)
        self.assertIn("not a pass or permission", result["finalValidation"])
        self.assertEqual(record, before)

    def test_focused_repair_then_smoke_failure_and_corrected_pass(self):
        record = cross_profile_ledger("smoke")
        self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
        record["attempts"].append(dict(attempt(record, "passed"), profile="smoke",
                                        log="smoke-corrected.log", failures=[]))
        record["next"].update(fingerprint="final-after-smoke-repair",
                              changedCondition="complete required profile after smoke repair",
                              command=["check", "final"])
        result = evaluate(reassess(record))
        self.assertEqual(result["decision"], "continue-diagnosis", result)
        self.assertEqual(result["checkpoint"], "reviewed")
        self.assertEqual(result["attempt"], 4)

    def test_cross_profile_recurring_and_masked_failures_stop(self):
        for failures in (["regression:A"], ["regression:A", "final:B"]):
            record = cross_profile_ledger()
            self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
            record["attempts"][1].update(failures=failures, head="renamed-head",
                                          fingerprint="renamed", profile="renamed-profile")
            self.assertIn("recur", evaluate(record)["reason"])
        # A narrower passing check cannot hide a subset of broader failures.
        record = cross_profile_ledger()
        record["original"]["failures"].append("broader:unresolved")
        record["attempts"][1]["failures"] = ["broader:unresolved", "final:B"]
        self.assertIn("recur", evaluate(record)["reason"])
        # Partial progress may retain unresolved failures, but cannot bring back
        # even one eliminated identity mixed into a never-before-seen set.
        record = progress_ledger(2)
        record["original"]["failures"] = ["A", "B"]
        record["attempts"][0]["failures"] = ["B", "C"]
        record["attempts"][1]["failures"] = ["A", "C", "D"]
        self.assertIn("recur", evaluate(record)["reason"])
        record["attempts"][0]["failures"] = ["A", "B", "unrelated"]
        self.assertIn("unchanged", evaluate(record)["reason"])

    def test_success_does_not_authorize_same_check_or_proposal_again(self):
        for outcome, failures in (("failed", ["new:B"]), ("passed", [])):
            record = cross_profile_ledger()
            record["attempts"][1].update(
                command=record["attempts"][0]["command"], outcome=outcome,
                failures=failures, head="new-head", profile="renamed-profile")
            self.assertIn("same check repeated", evaluate(record)["reason"])
        record = cross_profile_ledger()
        record["next"] = {key: value for key, value in record["attempts"][0].items()}
        self.assertIn("fingerprint/condition", evaluate(record)["reason"])

    def test_distinct_success_stages_are_not_recurring_empty_failures(self):
        record = cross_profile_ledger()
        record["attempts"][1].update(outcome="passed", failures=[])
        self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
        record["attempts"].append(dict(attempt(record, "passed"),
                                        command=["check", "smoke"], failures=[], log="smoke.log"))
        record["next"].update(changedCondition="distinct next diagnostic condition")
        self.assertEqual(evaluate(reassess(record))["decision"], "continue-diagnosis")
        # Cycling back to a successful command is still no progress.
        record["attempts"][2]["command"] = record["attempts"][0]["command"]
        self.assertIn("same check repeated", evaluate(record)["reason"])

    def test_cross_profile_gates_limits_authority_and_receipts_still_bind(self):
        for stage in ("final", "smoke"):
            baseline = cross_profile_ledger(stage)
            self.assertEqual(evaluate(baseline)["decision"], "continue-diagnosis")
            for patch, reason in (
                ({"gates": ["post-refusal operator review required"]}, "explicit gate"),
                ({"repairAuthorized": False}, "not authorized"),
                ({"maxAttempts": 2}, "hard episode budget"),
                ({"maxSeconds": 1}, "hard episode budget"),
            ):
                record = copy.deepcopy(baseline)
                record.update(patch)
                self.assertIn(reason, evaluate(record, record["startedAt"] + 2)["reason"])
            for patch, reason in (
                ({"classification": "unsafe"}, "unsafe"),
                ({"classification": "ambiguous"}, "ambiguous"),
                ({"action": "supported-adjustment"}, "necessary repair"),
                ({"action": "escalate"}, "escalation"),
            ):
                record = copy.deepcopy(baseline)
                record["next"].update(patch)
                self.assertIn(reason, evaluate(record)["reason"])
            now = baseline["startedAt"] + 3601
            self.assertIn("reassessment", evaluate(baseline, now)["reason"])
            self.assertEqual(evaluate(reassess(baseline), now)["checkpoint"], "reviewed")
            baseline["reassessment"]["latestLog"] = "stale.log"
            self.assertIn("stale", evaluate(baseline, now)["reason"])
            baseline["reassessment"]["progress"] = ""
            with self.assertRaises(ValueError):
                evaluate(baseline, now)

    def test_documented_guard_cli_smoke_is_fail_closed_and_read_only(self):
        workflow = (ROOT / "docs/agent-task-workflow.md").read_text()
        section = workflow.split("<!-- recovery-guard:start -->", 1)[1].split("<!-- recovery-guard:end -->", 1)[0]
        guard = section.split("```bash\n", 1)[1].split("\n```", 1)[0]
        for contract in ("Eliminated identities remain in retained history", "Coverage verification",
                         "no stage transition resets history", "not consent", "Exit 1 (stop) or 2 (invalid)"):
            self.assertIn(contract, workflow)
        with tempfile.TemporaryDirectory(prefix="cross profile guard smoke ") as directory:
            root = Path(directory)
            script = root / "recovery guard.sh"
            script.write_text(guard)
            child = root / "child check.py"
            child.write_text("from pathlib import Path\nimport sys\n"
                             "with Path(sys.argv[1]).open('a') as output: output.write('ran\\n')\n"
                             "raise SystemExit(int(sys.argv[2]))\n")
            sentinel = root / "child sentinel"
            path = root / "recovery ledger.json"
            env = {k: v for k, v in os.environ.items() if not k.startswith("PIVAN_") and k != "BASH_ENV"}
            for stage in ("final", "smoke"):
                for mode, child_status, expected in (
                    ("allowed", 0, 0), ("allowed", 7, 7), ("corrected", 0, 0),
                    ("recurring", 0, 1), ("gated", 0, 1), ("invalid", 0, 2),
                ):
                    with self.subTest(stage=stage, mode=mode, child_status=child_status):
                        record = cross_profile_ledger(stage)
                        allowed = mode in ("allowed", "corrected")
                        if mode == "corrected":
                            record["attempts"].append(dict(attempt(record, "passed"), failures=[]))
                            record["next"].update(fingerprint="final-after-correction",
                                                  changedCondition="complete required validation",
                                                  command=["check", "final-after-correction"])
                        if mode == "recurring":
                            record["attempts"][1]["failures"] = ["regression:A", f"{stage}:B"]
                        if mode == "gated":
                            record["gates"] = ["operator review required; source fix cannot clear gate"]
                        logs = {}
                        for index, entry in enumerate([record["original"], *record["attempts"]]):
                            log = root / f"retained {index}.log"
                            log.write_text(json.dumps({"outcome": entry["outcome"], "failures": entry["failures"]}))
                            entry["log"] = str(log)
                            logs[log] = log.read_bytes()
                        if mode == "corrected":
                            reassess(record)
                        path.write_text(json.dumps({} if mode == "invalid" else record))
                        before = path.read_bytes()
                        for options in ([], ["-e"]):
                            if sentinel.exists():
                                sentinel.unlink()
                            result = subprocess.run(
                                ["/bin/bash", *options, str(script),
                                 str(ROOT / "scripts/local_validation_recovery.py"), str(path),
                                 sys.executable, str(child), str(sentinel), str(child_status)],
                                env=env, text=True, capture_output=True, timeout=20)
                            self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
                            decision = json.loads(result.stdout)
                            self.assertEqual(decision["decision"], "continue-diagnosis" if allowed else "stop")
                            if allowed:
                                self.assertEqual(set(decision), {"decision", "reason", "attempt", "remainingAttempts",
                                                                 "remainingSeconds", "checkpoint", "finalValidation"})
                                self.assertEqual(sentinel.read_text(), "ran\n")
                                self.assertIn("not a pass or permission", decision["finalValidation"])
                            else:
                                self.assertFalse(sentinel.exists())
                            self.assertEqual(path.read_bytes(), before)
                            self.assertTrue(all(log.read_bytes() == data for log, data in logs.items()))

    def test_distinct_diagnosis_after_failure_is_allowed_but_not_delivery(self):
        record = ledger()
        self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
        record["attempts"].append(attempt(record))
        record["next"].update(fingerprint="subprocess-contention",
                              diagnosis="short subprocess times out under parallel load",
                              changedCondition="VITEST_MAX_WORKERS=2; same tests/assertions")
        result = evaluate(record)
        self.assertEqual(result["decision"], "continue-diagnosis")
        self.assertEqual(result["attempt"], 2)
        self.assertIn("not a pass or permission", result["finalValidation"])
        self.assertEqual(record["original"]["outcome"], "incomplete")

    def test_no_progress_survives_head_changes_and_intervening_failure(self):
        record = ledger()
        record["attempts"].append(attempt(record))
        record["original"]["head"] = "different-head-does-not-reset"
        record["attempts"].append(dict(attempt(record), fingerprint="other-failure"))
        self.assertIn("no progress", evaluate(record)["reason"])
        record["next"]["changedCondition"] = "new-condition"
        record["attempts"][1] = copy.deepcopy(record["attempts"][0])
        self.assertIn("no progress", evaluate(record)["reason"])

    def test_attempt_and_elapsed_limits_and_narrower_task_budgets(self):
        record = ledger()
        for index in range(3):
            self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
            record["attempts"].append(attempt(record))
            record["next"]["changedCondition"] = f"distinct supported condition {index}"
        self.assertIn("budget exhausted", evaluate(record)["reason"])
        record = ledger()
        self.assertIn("budget exhausted", evaluate(record, record["startedAt"] + 3600)["reason"])
        record["maxAttempts"] = 1
        record["attempts"].append(attempt(record))
        self.assertIn("budget exhausted", evaluate(record)["reason"])
        record = ledger()
        record["maxSeconds"] = 5
        self.assertEqual(evaluate(record, record["startedAt"] + 2)["remainingSeconds"], 3)
        self.assertIn("budget exhausted", evaluate(record, record["startedAt"] + 5)["reason"])

    def test_unsafe_ambiguous_and_actual_gates_stop(self):
        for classification in ("unsafe", "ambiguous"):
            record = ledger()
            self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
            record["next"]["classification"] = classification
            self.assertEqual(evaluate(record)["decision"], "stop")
        for gate in ("missing credentials", "no disk space; no authorized cleanup",
                     "selected HITL", "another member's work", "public API redesign",
                     "test skip/assertion weakening", "explicit task prohibition"):
            record = ledger()
            record["gates"] = [gate]
            self.assertIn(gate, evaluate(record)["reason"])

    def test_deterministic_retry_and_unauthorized_repair_refused(self):
        record = ledger()
        record["next"].update(classification="deterministic")
        self.assertIn("necessary repair", evaluate(record)["reason"])
        record["next"].update(action="localized-repair", necessity="fixture shares state",
                              impact="test-only unique temp root", regression="failing isolation control")
        self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
        record["repairAuthorized"] = False
        self.assertIn("not authorized", evaluate(record)["reason"])

    def test_invalid_or_unbounded_controls_and_missing_evidence_fail_closed(self):
        for key, values in {
            "schemaVersion": (True, 2),
            "maxAttempts": (0, -1, 4, True, "3", float("inf")),
            "maxSeconds": (0, 3601, float("nan")),
            "startedAt": (0, float("nan"), time.time() + 1000),
            "gates": (None, [""]), "repairAuthorized": (None, "true"),
            "attempts": (None, [{}]), "next": (None, {}), "original": (None, {}),
        }.items():
            for value in values:
                with self.subTest(key=key, value=value):
                    record = ledger()
                    record[key] = value
                    with self.assertRaises(ValueError):
                        evaluate(record)

    def test_progress_beyond_count_and_elapsed_checkpoints_requires_fresh_review(self):
        for completed, elapsed in ((3, 10), (1, 3601), (5, 7200)):
            with self.subTest(completed=completed, elapsed=elapsed):
                record = progress_ledger(completed)
                now = record["startedAt"] + elapsed
                result = evaluate(record, now)
                self.assertEqual(result["decision"], "stop")
                self.assertEqual(result["checkpoint"], "required")
                self.assertIn("reassessment", result["reason"])
                result = evaluate(reassess(record), now)
                self.assertEqual(result["decision"], "continue-diagnosis")
                self.assertEqual(result["checkpoint"], "reviewed")
                self.assertIsNone(result["remainingAttempts"])
                self.assertIsNone(result["remainingSeconds"])
                self.assertEqual(record["next"]["timeoutSeconds"], 3600)
                self.assertIn("not a pass or permission", result["finalValidation"])
                record["attempts"].append(dict(attempt(record), failures=["build:new-field"], log="new.log"))
                record["next"]["changedCondition"] = "repair new field"
                self.assertIn("stale", evaluate(record, now)["reason"])

    def test_renamed_proposals_and_heads_do_not_hide_observed_no_progress(self):
        record = progress_ledger(2)
        self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
        record["attempts"][1]["failures"] = record["attempts"][0]["failures"] + ["unrelated:new"]
        record["attempts"][1].update(fingerprint="renamed", head="new-head", changedCondition="resumed")
        self.assertIn("no progress", evaluate(record)["reason"])
        record = progress_ledger(2)
        record["attempts"][1]["failures"] = record["original"]["failures"]
        self.assertIn("no progress", evaluate(record)["reason"])
        record = reassess(progress_ledger())
        self.assertIn("no observed", evaluate(record, record["startedAt"] + 3601)["reason"])

    def test_v2_explicit_hard_limits_and_all_safety_gates_survive_reassessment(self):
        for field, value in (("maxAttempts", 3), ("maxSeconds", 60)):
            record = reassess(progress_ledger(3))
            self.assertEqual(evaluate(record)["decision"], "continue-diagnosis")
            record[field] = value
            self.assertIn("hard episode budget exhausted", evaluate(record, record["startedAt"] + 61)["reason"])
        for patch, expected in (({"classification": "unsafe"}, "unsafe"),
                                ({"classification": "ambiguous"}, "ambiguous"),
                                ({"classification": "deterministic"}, "necessary repair"),
                                ({"action": "escalate"}, "escalation")):
            record = reassess(progress_ledger(3))
            record["next"].update(patch)
            self.assertIn(expected, evaluate(record)["reason"])
        record = reassess(progress_ledger(3))
        record["gates"] = ["Stop/Pause or selected HITL"]
        self.assertIn("explicit gate", evaluate(record)["reason"])
        record["gates"] = []
        record["repairAuthorized"] = False
        record["next"].update(action="localized-repair", necessity="required", impact="fixture", regression="control")
        self.assertIn("not authorized", evaluate(record)["reason"])

    def test_v2_invalid_evidence_fails_closed_and_stale_bindings_stop(self):
        for key, value in (("failures", None), ("failures", []), ("failures", ["a", "a"]),
                           ("failures", [""]), ("failures", [False])):
            record = progress_ledger()
            record["original"][key] = value
            with self.assertRaises(ValueError):
                evaluate(record)
        for key, value in (("timeoutSeconds", 0), ("timeoutSeconds", True),
                           ("timeoutSeconds", float("inf")), ("command", [])):
            record = progress_ledger()
            record["next"][key] = value
            with self.assertRaises(ValueError):
                evaluate(record)
        for key, value in (("hardLimits", {}), ("maxAttempts", None), ("schemaVersion", 3),
                           ("reassessment", {}), ("reassessment", "approved")):
            record = progress_ledger(3)
            record[key] = value
            with self.assertRaises(ValueError):
                evaluate(record)
        for key, value in (("afterAttempt", 2), ("originalLog", "other"),
                           ("latestLog", "other"), ("nextCommand", ["unrelated"])):
            record = reassess(progress_ledger(3))
            record["reassessment"][key] = value
            self.assertIn("stale", evaluate(record)["reason"])
        record = reassess(progress_ledger(3))
        record["reassessment"]["progress"] = ""
        with self.assertRaises(ValueError):
            evaluate(record)

    def test_disposable_fourth_fixture_repair_cli_smoke(self):
        with tempfile.TemporaryDirectory(prefix="progress recovery smoke ") as directory:
            root = Path(directory)
            fixture = root / "fixture.py"
            fixture.write_text("import json, sys\ndata = json.load(open(sys.argv[1]))\n"
                               "for field in ('name', 'status', 'revision', 'statusText'):\n"
                               "    assert data[field] == 'valid', field\n")
            data = root / "data.json"
            data.write_text("{}")
            command = ["/bin/bash", str(ROOT / "scripts/local-full-ci.sh"), "--focused", "--",
                       sys.executable, str(fixture), str(data)]
            env = {k: v for k, v in os.environ.items() if not k.startswith("PIVAN_") and k != "BASH_ENV"}
            env.update(PIVAN_HARNESS_PYTHON=sys.executable, TMPDIR=str(root))
            fields = ["name", "status", "revision", "statusText"]
            values = {}
            assertion = fixture.read_bytes()
            record = progress_ledger()
            record["next"].update(command=command, timeoutSeconds=20, action="localized-repair",
                                  classification="deterministic", necessity="required fixture field",
                                  impact="disposable input only", regression="unchanged fixture assertions")
            logs = {}
            for index in range(5):
                result = subprocess.run(command, env=env, text=True, capture_output=True, timeout=20)
                log = root / f"run-{index}.log"
                log.write_text(result.stdout + result.stderr)
                logs[log] = log.read_bytes()
                failed = index < 4
                self.assertEqual(result.returncode, 1 if failed else 0, result.stderr)
                observed = dict(record["original"], command=command, log=str(log),
                                outcome="failed" if failed else "passed",
                                failures=[f"fixture:{fields[index]}"] if failed else [])
                if index == 0:
                    record["original"] = observed
                else:
                    record["attempts"].append(dict(record["next"], **observed))
                if not failed:
                    break
                self.assertIn(f"KeyError: '{fields[index]}'", result.stderr)
                record["next"].update(fingerprint=f"fixture:{fields[index]}",
                                      diagnosis=f"missing required {fields[index]}",
                                      changedCondition=f"add required {fields[index]}")
                if index >= 3:
                    self.assertEqual(evaluate(record)["checkpoint"], "required")
                    reassess(record)
                path = root / "episode.json"
                path.write_text(json.dumps(record))
                before = path.read_bytes()
                checked = subprocess.run([sys.executable, str(ROOT / "scripts/local_validation_recovery.py"), str(path)],
                                         capture_output=True, text=True, timeout=20)
                self.assertEqual(checked.returncode, 0, checked.stdout + checked.stderr)
                self.assertEqual(path.read_bytes(), before)
                self.assertIn("not a pass or permission", checked.stdout)
                values[fields[index]] = "valid"
                data.write_text(json.dumps(values))
            self.assertEqual(len(record["attempts"]), 4)
            self.assertNotIn("profile passed", result.stdout)
            self.assertEqual(fixture.read_bytes(), assertion)
            self.assertTrue(all(log.read_bytes() == content for log, content in logs.items()))
            self.assertEqual(list(root.glob("pivan-local-ci-*")), [])
            self.assertIn("no progress", evaluate(record)["reason"])

    def test_read_only_cli_and_disposable_necessary_fixture_repair(self):
        with tempfile.TemporaryDirectory(prefix="recovery smoke ") as directory:
            root = Path(directory)
            fixture = root / "fixture.py"
            fixture.write_text("assert 2 + 2 == 4\n")
            command = ["/bin/bash", str(ROOT / "scripts/local-full-ci.sh"),
                       "--focused", "--", sys.executable, str(fixture)]
            env = {k: v for k, v in os.environ.items() if not k.startswith("PIVAN_") and k != "BASH_ENV"}
            env.update(PIVAN_HARNESS_PYTHON=sys.executable, TMPDIR=str(root))
            def run():
                return subprocess.run(command, env=env, text=True, capture_output=True, timeout=20)
            self.assertEqual(run().returncode, 0)  # Non-vacuous passing control.
            # Deterministic shared-fixture bug; preserve the assertion through repair.
            fixture.write_text("from pathlib import Path\nvalue = Path(__file__).with_name('value').read_text()\nassert value == 'isolated'\n")
            (root / "value").write_text("sibling state")
            failed = run()
            self.assertEqual(failed.returncode, 1)
            log = root / "original.log"
            log.write_text(failed.stdout + failed.stderr)
            original_bytes = log.read_bytes()
            record = ledger()
            record["original"].update(command=command, log=str(log), outcome="failed")
            record["next"].update(classification="deterministic", action="localized-repair",
                                  fingerprint="shared-fixture", diagnosis="sibling fixture supplied value",
                                  changedCondition="task-owned isolated fixture input", necessity="required assertion reads wrong fixture",
                                  impact="disposable input only; assertion unchanged", regression="passing control then failing shared input")
            path = root / "episode.json"
            path.write_text(json.dumps(record))
            before = path.read_bytes()
            result = subprocess.run([sys.executable, str(ROOT / "scripts/local_validation_recovery.py"), str(path)],
                                    text=True, capture_output=True, timeout=20)
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertEqual(path.read_bytes(), before)
            assertion = fixture.read_bytes()
            (root / "value").write_text("isolated")
            repaired = run()
            self.assertEqual(repaired.returncode, 0, repaired.stderr)
            self.assertEqual(fixture.read_bytes(), assertion)
            self.assertEqual(log.read_bytes(), original_bytes)
            record["attempts"].append(attempt(record, "passed"))
            self.assertEqual(evaluate(record)["decision"], "stop")  # No rerun on identical condition.
            self.assertNotIn("profile passed", repaired.stdout)  # Focused is never final.
            self.assertEqual(list(root.glob("pivan-local-ci-*")), [])
            path.write_text(json.dumps(record))
            result = subprocess.run([sys.executable, str(ROOT / "scripts/local_validation_recovery.py"), str(path)],
                                    text=True, capture_output=True, timeout=20)
            self.assertEqual(result.returncode, 1)
            self.assertIn("no progress", result.stdout)
            path.write_text("{}")
            result = subprocess.run([sys.executable, str(ROOT / "scripts/local_validation_recovery.py"), str(path)],
                                    text=True, capture_output=True, timeout=20)
            self.assertEqual(result.returncode, 2)


if __name__ == "__main__":
    unittest.main()
