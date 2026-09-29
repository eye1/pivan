"""Evidence state-machine controls; simulated identities are not real CI passes."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import local_ci_stage_evidence as evidence


class EvidenceTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.directory.chmod(0o700)
        evidence.atomic(self.directory / "key", b"a" * 32)
        self.path = self.directory / "current.json"
        self.value = {"schema": evidence.SCHEMA, "namespace": "fixture", "root": str(evidence.ROOT),
                      "owner": os.geteuid(), "coordinator": os.getpid(), "forceFresh": False,
                      "stages": [{"name": evidence.REUSABLE, "disposition": "executed", "outcome": "running", "started": evidence.time.monotonic()}]}
        evidence.publish(self.path, self.value)
        self.observation = patch.object(evidence, "observed_inputs", return_value=("input", "observation", "input"))
        self.observation.start()
        self.addCleanup(self.observation.stop)
        artifact = patch.object(evidence, "artifact_identity", return_value="artifact")
        artifact.start()
        self.addCleanup(artifact.stop)

    def success(self):
        log = b"fixture original output"
        evidence.atomic(self.directory / "success.log", log)
        evidence.publish(self.directory / "success.json", {"schema": evidence.SCHEMA,
            "namespace": "fixture", "stage": evidence.REUSABLE, "artifact": "artifact",
            "input": "input", "outcome": "passed", "origin": "original-head",
            "seconds": 9.0, "logHash": evidence.hashlib.sha256(log).hexdigest()})

    def choose(self):
        return evidence.choose_reuse(self.path, evidence.load(self.path))

    def test_verified_reuse_retains_original_provenance_not_fake_execution(self):
        self.success()
        self.assertEqual(self.choose(), 0)
        stage = evidence.load(self.path)["stages"][-1]
        self.assertEqual(stage["disposition"], "reused")
        self.assertEqual(stage["origin"], "original-head")
        self.assertEqual(stage["historicalSeconds"], 9.0)
        self.assertGreaterEqual(stage["verificationSeconds"], 0)

    def test_missing_corrupt_oversized_unsigned_and_missing_log_execute(self):
        for kind in ("missing", "corrupt", "oversized", "unsigned", "missing-log", "changed-log"):
            with self.subTest(kind=kind):
                self.success()
                path = self.directory / "success.json"
                if kind == "missing":
                    path.unlink()
                elif kind == "corrupt":
                    path.write_text("{")
                elif kind == "oversized":
                    path.write_bytes(b"x" * (evidence.MAX_JSON + 1))
                elif kind == "unsigned":
                    record = json.loads(path.read_text())
                    record["body"]["origin"] = "forged"
                    path.write_text(json.dumps(record))
                elif kind == "missing-log":
                    (self.directory / "success.log").unlink()
                elif kind == "changed-log":
                    (self.directory / "success.log").write_text("forged log")
                evidence.publish(self.path, self.value)
                self.assertEqual(self.choose(), 10)
                self.assertEqual(evidence.load(path)["outcome"], "unsatisfied")

    def test_force_fresh_tombstone_survives_failure_or_interruption(self):
        self.success()
        self.value["forceFresh"] = True
        evidence.publish(self.path, self.value)
        self.assertEqual(self.choose(), 10)
        self.assertEqual(evidence.load(self.directory / "success.json")["outcome"], "unsatisfied")
        self.value["forceFresh"] = False
        evidence.publish(self.path, self.value)
        # No publication happened after a failed/interrupted real command.
        self.assertEqual(self.choose(), 10)

    def test_changed_input_foreign_namespace_and_schema_are_misses(self):
        for field, value in (("input", "changed"), ("namespace", "another-task"), ("schema", 99)):
            self.success()
            record = evidence.load(self.directory / "success.json")
            record[field] = value
            evidence.publish(self.directory / "success.json", record)
            evidence.publish(self.path, self.value)
            self.assertEqual(self.choose(), 10)

    def test_unknown_input_executes_without_reuse_or_candidate(self):
        self.success()
        with patch.object(evidence, "observed_inputs", side_effect=evidence.UnprovenInput("unknown environment")):
            self.assertEqual(self.choose(), 10)
        self.assertNotIn("input", evidence.load(self.path)["stages"][-1])

    def test_links_and_foreign_owned_context_do_not_follow_evidence_paths(self):
        self.success()
        foreign = self.directory / "foreign"
        foreign.write_text("do not mutate")
        (self.directory / "success.log").unlink()
        (self.directory / "success.log").symlink_to(foreign)
        self.assertEqual(self.choose(), 10)
        self.assertEqual(foreign.read_text(), "do not mutate")
        self.value["root"] = "/foreign/source"
        evidence.publish(self.path, self.value)
        with self.assertRaises(ValueError):
            evidence.context(self.path)

    def test_mutation_before_publication_is_not_passed(self):
        self.success()
        self.assertEqual(self.choose(), 0)
        with patch.object(evidence, "observed_inputs", return_value=("changed", "observation", "changed")):
            with self.assertRaises(evidence.UnprovenInput):
                evidence.event(self.path, "finish", ["0"])
        self.assertEqual(evidence.load(self.path)["stages"][-1]["outcome"], "running")

    def test_missing_or_changed_artifact_requires_real_execution(self):
        self.success()
        with patch.object(evidence, "artifact_identity", return_value="changed artifact"):
            self.assertEqual(self.choose(), 10)
        evidence.publish(self.path, self.value)
        self.success()
        with patch.object(evidence, "artifact_identity", side_effect=evidence.UnprovenInput("missing artifact")):
            self.assertEqual(self.choose(), 10)

    def test_record_publication_failure_never_publishes_completed_manifest(self):
        evidence.publish(self.directory / "last.json", {"schema": evidence.SCHEMA, "outcome": "running"})
        (self.directory / "last.log").write_bytes(b"successful fixture commands")
        value = {"schema": evidence.SCHEMA, "namespace": "fixture", "head": "head", "gitDirty": False,
                 "final": True, "profile": "frontend", "required": [evidence.REUSABLE], "inputVerified": True,
                 "stages": [{"name": evidence.REUSABLE, "input": "input", "outcome": "passed", "status": 0,
                             "disposition": "executed", "seconds": 1, "artifact": "artifact"}]}
        publish = evidence.publish
        def fail_record(path, payload):
            if path.name == "success.json":
                raise OSError("fixture publication failure")
            return publish(path, payload)
        with patch.object(evidence, "publish", side_effect=fail_record), self.assertRaises(OSError):
            evidence.settle(self.directory, value, 0, 1, evidence.time.monotonic())
        self.assertEqual(evidence.load(self.directory / "last.json")["outcome"], "running")

    def test_partial_atomic_file_is_not_selected_as_success(self):
        (self.directory / "success.json.new").write_text("partial")
        with self.assertRaises(FileExistsError):
            self.choose()
        self.assertFalse((self.directory / "success.json").exists())


if __name__ == "__main__":
    unittest.main()
