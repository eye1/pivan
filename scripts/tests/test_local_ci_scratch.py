import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import tempfile
import time
import unittest

DRIVER = r'''
import json, os, pathlib, subprocess, sys, time
root = pathlib.Path(os.environ["PROBE_ROOT"])
identity = os.environ["INVOCATION"]
args = sys.argv[1:]

def record(kind, payload):
    (root / (identity + "." + kind)).write_text(json.dumps(payload))

if args[0] == "scripts/local_full_ci_applicability.py":
    record("environment", {key: os.environ.get(key) for key in (
        "TMPDIR", "PYTHONDONTWRITEBYTECODE", "PIVAN_WORKSPACE_ROOT",
        "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT", "BASH_ENV")})
    if os.environ.get("FAIL") == "classifier":
        sys.exit(41)
    print(json.dumps(dict(tier=args[args.index("--tier") + 1], profile="exempt",
        applicable=False, domains=[], release_notes_changed=True,
        classification_failed=False, scaffold_changed=False, app_build_required=False,
        reason=identity, stages=[], files=[identity])))
elif args[0] == "-":
    decision = pathlib.Path(args[1])
    record("decision", {"path": str(decision), "payload": json.loads(decision.read_text()),
                        "mode": decision.stat().st_mode & 0o777})
    os.execv(sys.executable, [sys.executable, *args])
elif args[0] in {"scripts/check_adr_code_locations.py", "scripts/check_harness_layers.py",
                 "scripts/check_production_file_sizes.py", "scripts/check_doc_budgets.py",
                 "scripts/check_markdown_links.py", "scripts/check_doc_test_inputs.py"}:
    sys.exit(0)
elif args[:2] == ["-m", "unittest"] and args[2:] in (
        ["scripts.tests.test_check_harness_layers", "scripts.tests.test_python_test_separation"],
        ["scripts.tests.test_check_production_file_sizes"],
        ["scripts.tests.test_check_doc_budgets"],
        ["scripts.tests.test_check_markdown_links"],
        ["scripts.tests.test_check_doc_test_inputs", "scripts.tests.test_documentation_routes"]):
    sys.exit(0)
elif args[0] == "scripts/collect_release_note_fragments.py":
    if os.environ.get("NESTED") == "1":
        result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--final"],
            env={**os.environ, "INVOCATION": identity + "-child", "NESTED": "0"},
            timeout=15)
        assert result.returncode == 0, result.returncode
        child = json.loads((root / (identity + "-child.decision")).read_text())
        parent = json.loads((root / (identity + ".decision")).read_text())
        assert not pathlib.Path(child["path"]).exists(), child
        assert pathlib.Path(parent["path"]).exists(), parent
        record("nested", {"parent_alive": True, "child_cleaned": True})
    record("ready", True)
    if os.environ.get("HOLD") == "1":
        leak_guard = time.monotonic() + 600
        while not (root / (identity + ".release")).exists():
            if time.monotonic() > leak_guard:
                sys.exit("fixture hold leak guard expired before release")
            time.sleep(0.01)
    if os.environ.get("FAIL") == "stage":
        sys.exit(42)
else:
    sys.exit("unexpected fixture command: " + repr(args))
'''


class TestLocalCiScratch(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="local CI scratch ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.repo = self.root / "repo with spaces"
        (self.repo / "scripts").mkdir(parents=True)
        source = Path(__file__).resolve().parents[2]
        shutil.copy2(source / "scripts/local-full-ci.sh", self.repo / "scripts/local-full-ci.sh")
        self.scratch = self.root / "shared temp with spaces"
        self.scratch.mkdir()
        self.sentinels = {
            "pivan-local-ci-decision.XXXXXX.json": "legacy file, not ours\n",
            "unrelated sentinel": "keep me\n",
        }
        for name, content in self.sentinels.items():
            (self.scratch / name).write_text(content)
        self.bin = self.root / "bin with spaces"
        self.bin.mkdir()
        for name in ("dirname", "mktemp", "rm"):
            (self.bin / name).symlink_to(shutil.which(name))
        wrapper = self.bin / "python3"
        wrapper.write_text('#!/bin/bash\nexec "$PROBE_PYTHON" "$PROBE_ROOT/driver.py" "$@"\n')
        wrapper.chmod(0o755)
        (self.root / "driver.py").write_text(DRIVER)
        self.env = {
            key: value for key, value in os.environ.items()
            if not key.startswith("PIVAN_") and key not in (
                "BASH_ENV", "PYTHONPATH", "PYTHONPYCACHEPREFIX", "PYTHONDONTWRITEBYTECODE")
        }
        self.env.update(PATH=str(self.bin), PROBE_ROOT=str(self.root), PROBE_PYTHON=sys.executable,
                        TMPDIR=str(self.scratch) + "//", PIVAN_WORKSPACE_ROOT="sentinel",
                        PIVAN_WORKTREE_ROOT="sentinel", PIVAN_REPOSITORIES_ROOT="sentinel")

    def start(self, identity, tier="fast", restore_sighup=False, **env):
        log = (self.root / (identity + ".log")).open("w+")
        self.addCleanup(log.close)
        child_env = {**self.env, "INVOCATION": identity, **env}
        child_env = {key: value for key, value in child_env.items() if value is not None}
        command = ["/bin/bash", "scripts/local-full-ci.sh", "--" + tier]
        if restore_sighup:
            command = [
                sys.executable, "-c",
                "import os, signal, sys; signal.signal(signal.SIGHUP, signal.SIG_DFL); "
                "os.execv(sys.argv[1], sys.argv[1:])",
                *command,
            ]
        process = subprocess.Popen(
            command, cwd=self.repo,
            env=child_env, stdout=log, stderr=log, start_new_session=True,
        )
        self.addCleanup(self.stop, process)
        return process, log

    @staticmethod
    def stop(process):
        if process.poll() is None:
            os.killpg(process.pid, signal.SIGKILL)
        process.wait(timeout=5)

    def finish(self, run, expected=0):
        process, log = run
        result = process.wait(timeout=20)
        log.seek(0)
        output = log.read()
        self.assertEqual(result, expected, output)
        if expected:
            self.assertNotIn("profile not applicable", output)
            self.assertNotIn("profile passed", output)
        return output

    def wait_ready(self, identity, run):
        deadline = time.monotonic() + 10
        while not (self.root / (identity + ".ready")).exists():
            if run[0].poll() is not None or time.monotonic() > deadline:
                run[1].seek(0)
                self.fail("runner never reached barrier: " + run[1].read())
            time.sleep(0.01)
        return self.read_record(identity, "decision")

    def read_record(self, identity, kind):
        return json.loads((self.root / (identity + "." + kind)).read_text())

    def assert_clean(self):
        self.assertEqual({path.name: path.read_text() for path in self.scratch.iterdir()}, self.sentinels)

    def assert_decision(self, identity, tier):
        record = self.read_record(identity, "decision")
        self.assertEqual(record["payload"]["reason"], identity)
        self.assertEqual(record["payload"]["files"], [identity])
        self.assertEqual(record["payload"]["tier"], tier)
        self.assertEqual(record["mode"], 0o600)
        return Path(record["path"])

    def test_legacy_sentinel_and_child_environment_preserved_for_both_tiers(self):
        for tier in ("fast", "final"):
            with self.subTest(tier=tier):
                self.finish(self.start(tier, tier))
                self.assertFalse(self.assert_decision(tier, tier).exists())
                env = self.read_record(tier, "environment")
                self.assertEqual(env["TMPDIR"], self.env["TMPDIR"])
                self.assertEqual(env["PYTHONDONTWRITEBYTECODE"], "1")
                for key in ("PIVAN_WORKSPACE_ROOT", "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT", "BASH_ENV"):
                    self.assertIsNone(env[key])
                self.assert_clean()

    def test_overlapping_fast_final_lifetimes_do_not_cross_delete(self):
        first = self.start("first", "fast", HOLD="1")
        self.wait_ready("first", first)
        second = self.start("second", "final", HOLD="1")
        self.wait_ready("second", second)
        first_path = self.assert_decision("first", "fast")
        second_path = self.assert_decision("second", "final")
        self.assertNotEqual(first_path, second_path)
        self.assertTrue(first_path.exists())
        self.assertTrue(second_path.exists())
        (self.root / "first.release").touch()
        self.finish(first)
        self.assertFalse(first_path.exists())
        self.assertEqual(json.loads(second_path.read_text())["reason"], "second")
        (self.root / "second.release").touch()
        self.finish(second)
        self.assert_clean()

    def test_nested_invocation_cleans_child_while_parent_remains_live(self):
        self.finish(self.start("parent", NESTED="1"))
        parent = self.assert_decision("parent", "fast")
        child = self.assert_decision("parent-child", "final")
        self.assertNotEqual(parent, child)
        self.assertEqual(self.read_record("parent", "nested"), {"parent_alive": True, "child_cleaned": True})
        self.assertFalse(parent.exists())
        self.assertFalse(child.exists())
        self.assert_clean()

    def test_classifier_and_stage_failures_preserve_status_and_other_live_scratch(self):
        survivor = self.start("survivor", HOLD="1")
        self.wait_ready("survivor", survivor)
        survivor_path = self.assert_decision("survivor", "fast")
        for tier in ("fast", "final"):
            for failure, status in (("classifier", 41), ("stage", 42)):
                with self.subTest(tier=tier, failure=failure):
                    output = self.finish(self.start(tier + failure, tier, FAIL=failure), status)
                    stage = "Classification" if failure == "classifier" else "Release-note fragments"
                    self.assertRegex(output, rf"stage={stage} elapsed=\d+s outcome=failed status={status}")
                    self.assertEqual(json.loads(survivor_path.read_text())["reason"], "survivor")
                    self.assertEqual(len(list(self.scratch.iterdir())), len(self.sentinels) + 1)
        (self.root / "survivor.release").touch()
        self.finish(survivor)
        self.assert_clean()

    def test_unavailable_temp_root_fails_actionably_without_cleanup(self):
        for tier in ("fast", "final"):
            with self.subTest(tier=tier):
                output = self.finish(self.start(tier, tier, TMPDIR=str(self.scratch / "missing")), 1)
                self.assertIn("Unable to allocate local CI classification scratch", output)
                self.assertRegex(output, r"stage=Initialization elapsed=\d+s outcome=failed status=1")
                self.assertFalse((self.root / (tier + ".environment")).exists())
                self.assert_clean()

    def test_catchable_signals_exit_nonzero_and_preserve_other_live_scratch(self):
        survivor = self.start("survivor", HOLD="1")
        self.wait_ready("survivor", survivor)
        survivor_path = self.assert_decision("survivor", "fast")
        for tier in ("fast", "final"):
            for sig in (signal.SIGHUP, signal.SIGINT, signal.SIGTERM):
                with self.subTest(tier=tier, signal=int(sig)):
                    identity = tier + str(sig)
                    run = self.start(identity, tier, restore_sighup=True, HOLD="1")
                    self.wait_ready(identity, run)
                    run[0].send_signal(sig)
                    (self.root / (identity + ".release")).touch()
                    output = self.finish(run, 128 + sig)
                    self.assertRegex(output, rf"stage=Release-note fragments elapsed=\d+s outcome=interrupted status={128 + sig}")
                    self.assertRegex(output, rf"total elapsed=\d+s outcome=interrupted status={128 + sig}")
                    self.assertFalse(self.assert_decision(identity, tier).exists())
                    self.assertTrue(survivor_path.exists())
        (self.root / "survivor.release").touch()
        self.finish(survivor)
        self.assert_clean()

    def test_unset_and_empty_tmpdir_use_default_without_mutating_children(self):
        for index, value in enumerate((None, "")):
            with self.subTest(tmpdir=value):
                identity = "default" + str(index)
                self.finish(self.start(identity, TMPDIR=value))
                path = self.assert_decision(identity, "fast")
                self.assertEqual(str(path.parent), "/tmp")
                self.assertFalse(path.exists())
                self.assertEqual(self.read_record(identity, "environment")["TMPDIR"], value)
                self.assert_clean()


if __name__ == "__main__":
    unittest.main()
