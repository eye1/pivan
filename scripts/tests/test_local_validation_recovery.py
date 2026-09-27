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
