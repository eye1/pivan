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
