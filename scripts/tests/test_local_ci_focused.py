"""Executable focused-command boundary and portable diagnostic probes."""
import json
import os
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import time
import unittest

from scripts.tests.test_local_ci_environment import ROUTING_KEYS
from scripts.tests import test_local_ci_toolchain as fixtures

ROOT = Path(__file__).resolve().parents[2]
RUNNER = ROOT / "scripts/local-full-ci.sh"


class TestFocusedCommand(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="focused CI ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith("PIVAN_") and k != "BASH_ENV"}
        self.env.update(TMPDIR=str(self.root), PIVAN_HARNESS_PYTHON=sys.executable)

    def run_focused(self, *args, **kwargs):
        return subprocess.run(["/bin/bash", str(RUNNER), "--focused", "--", *args],
                              env=self.env, text=True, capture_output=True, timeout=20, **kwargs)

    def assert_clean(self):
        self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_context_arguments_managed_identity_and_fixture_owned_routing(self):
        hook = self.root / "session hook.sh"
        hook.write_text("export PIVAN_SOURCE_FUTURE_ROUTING_KEY=reinjected\n")
        self.env.update(dict.fromkeys(ROUTING_KEYS, "contamination"))
        self.env.update(BASH_ENV=str(hook), PIVAN_HARNESS_PYTHON=sys.executable,
                        PIVAN_BUILD_SENTINEL="keep", CARGO_TARGET_DIR="target with spaces")
        result = self.run_focused("python3", "-c", f'''
import json, os, subprocess, sys
from pathlib import Path
assert not set({ROUTING_KEYS!r}) & set(os.environ)
assert sys.executable == {sys.executable!r}
assert Path.cwd() == Path({str(ROOT)!r}).resolve()
assert os.environ['TMPDIR'] == {str(self.root)!r}
assert os.environ['PIVAN_BUILD_SENTINEL'] == 'keep'
assert os.environ['CARGO_TARGET_DIR'] == 'target with spaces'
subprocess.run(['/bin/bash', '-ec', 'test -z "${{PIVAN_SOURCE_FUTURE_ROUTING_KEY+x}}"'], check=True)
subprocess.run(['/bin/bash', '-ec', 'test "$PIVAN_SOURCE_FUTURE_ROUTING_KEY" = fixture'],
               env=dict(os.environ, PIVAN_SOURCE_FUTURE_ROUTING_KEY='fixture'), check=True)
print(json.dumps(sys.argv[1:]))
''', "space argument", "$(not executed); ' punctuation", "--flag", cwd=self.root)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertEqual(json.loads(result.stdout.splitlines()[-1]),
                         ["space argument", "$(not executed); ' punctuation", "--flag"])
        self.assertNotIn("profile passed", result.stdout)
        self.assertRegex(result.stderr, r"stage=Focused command elapsed=\d+s outcome=passed status=0")
        self.assertRegex(result.stderr, r"total elapsed=\d+s outcome=passed status=0")
        self.assertNotIn("Local CI timing:", result.stdout)
        self.assertEqual(self.env["PIVAN_SOURCE_FUTURE_ROUTING_KEY"], "contamination")
        self.assert_clean()

    def test_failure_and_invalid_selection(self):
        result = self.run_focused("/bin/bash", "-c", "exit 37")
        self.assertEqual(result.returncode, 37)
        self.assertRegex(result.stderr, r"stage=Focused command elapsed=\d+s outcome=failed status=37")
        self.assertRegex(result.stderr, r"total elapsed=\d+s outcome=failed status=37")
        self.assert_clean()
        for selection in ("relative-python", str(self.root / "missing"), "/usr/bin/false"):
            self.env["PIVAN_HARNESS_PYTHON"] = selection
            result = self.run_focused("/bin/bash", "-c", "echo must-not-run")
            self.assertNotEqual(result.returncode, 0)
            self.assertNotIn("must-not-run", result.stdout)
            self.assertRegex(result.stderr, r"stage=Initialization elapsed=\d+s outcome=failed status=1")
            self.assert_clean()

    def test_unwritable_timing_stream_does_not_replace_child_status(self):
        for status in (0, 37):
            with self.subTest(status=status), open(os.devnull, "rb") as readonly:
                result = subprocess.run(
                    ["/bin/bash", str(RUNNER), "--focused", "--", "/bin/bash", "-c", f"exit {status}"],
                    env=self.env, stdout=subprocess.PIPE, stderr=readonly, timeout=10,
                )
                self.assertEqual(result.returncode, status)
                self.assert_clean()

    def test_invalid_command_contract(self):
        for args in (("--focused",), ("--focused", "--"), ("--focused", "echo"),
                     ("--fast", "--focused", "--", "true")):
            result = subprocess.run(["/bin/bash", str(RUNNER), *args], env=self.env,
                                    text=True, capture_output=True, timeout=10)
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assert_clean()

    def test_interruption_cleans_only_owned_adapter(self):
        ready = self.root / "ready"
        sentinel = self.root / "pivan-local-ci-python.other-invocation"
        sentinel.mkdir()
        sibling = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"],
                                   start_new_session=True)
        self.addCleanup(sibling.wait)
        self.addCleanup(sibling.terminate)
        process = subprocess.Popen(
            ["/bin/bash", str(RUNNER), "--focused", "--", "python3", "-c",
             f"from pathlib import Path; import time; Path({str(ready)!r}).touch(); time.sleep(20)"],
            env=self.env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, start_new_session=True)
        try:
            deadline = time.monotonic() + 10
            while not ready.exists() and process.poll() is None and time.monotonic() < deadline:
                time.sleep(0.01)
            self.assertTrue(ready.exists())
            os.killpg(process.pid, signal.SIGTERM)
            stdout, stderr = process.communicate(timeout=10)
            self.assertEqual(process.returncode, 143, (stdout, stderr))
            self.assertRegex(stderr.decode(), r"stage=Focused command elapsed=\d+s outcome=interrupted status=143")
            self.assertRegex(stderr.decode(), r"total elapsed=\d+s outcome=interrupted status=143")
            self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [sentinel])
            self.assertIsNone(sibling.poll(), "interruption must not kill unrelated processes")
        finally:
            if process.poll() is None:
                os.killpg(process.pid, signal.SIGKILL)
            process.communicate()


class TestPortableDiagnostics(unittest.TestCase):
    setUp = fixtures.TestLocalCiToolchain.setUp
    executable = fixtures.TestLocalCiToolchain.executable

    def test_invalid_diagnostic_threshold_fails_without_running_suite(self):
        for value in ("0", "-1", "nan", "inf", "not-a-number"):
            result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh"], cwd=self.repo,
                                    env=dict(self.env, PROFILE="harness", PIVAN_LOCAL_CI_STACK_SECONDS=value),
                                    capture_output=True, text=True, timeout=20)
            self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
            self.assertIn("must be finite and positive", result.stderr)
            self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_slow_pass_and_failure_keep_real_pytest_status_and_caller_options(self):
        # Run the production final-stage argv against a disposable real pytest fixture.
        # Exit 37 after a passing suite avoids unrelated platform-specific later stages.
        driver = self.bin / "python3.py"
        driver.write_text(fixtures.DRIVER + '''
if name == "python3" and args[:2] == ["-m", "pytest"] and args[2:] != ["--version"]:
    args[2] = str(root / "test_slow.py")
    args.extend(["-p", "scripts.python_pytest_tier"])
    sys.exit(subprocess.call([sys.executable, *args]) or 37)
''')
        for failing in (False, True):
            (self.root / "test_slow.py").write_text(
                "import time\ndef test_slow_diagnostic():\n    time.sleep(0.2)\n"
                + ("    assert False, 'real failure'\n" if failing else ""))
            env = dict(self.env, PROFILE="harness", PIVAN_HARNESS_WORKERS="1", PIVAN_LOCAL_CI_STACK_SECONDS="0.05",
                       PYTEST_ADDOPTS="-o faulthandler_timeout=0 --tb=short")
            result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh"], cwd=self.repo,
                                    env=env, capture_output=True, text=True, timeout=20)
            output = result.stdout + result.stderr
            self.assertIn("test_slow_diagnostic", output)
            self.assertIn("Timeout (", output)
            self.assertIn("1 failed" if failing else "1 passed", output)
            self.assertEqual(result.returncode, 1 if failing else 37, output)
            self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])


class TestStageTimings(unittest.TestCase):
    setUp = fixtures.TestLocalCiToolchain.setUp
    executable = fixtures.TestLocalCiToolchain.executable
    run_ci = fixtures.TestLocalCiToolchain.run_ci

    def test_success_and_exempt_timings_preserve_stage_enrollment(self):
        expected = [
            "Initialization", "Classification", "Rust final prerequisites",
            "Tool availability", "Rust format", "Rust backend guardrails",
            "Rust clippy", "Rust build", "Rust tests", "cargo-udeps",
            "Release-note fragments",
        ]
        for profile, stages in (("rust", expected),
                                ("exempt", ["Initialization", "Classification", "Release-note fragments"]),
                                ("none", ["Initialization", "Classification"])):
            with self.subTest(profile=profile):
                output = self.run_ci(profile=profile)
                timings = [line for line in output.splitlines() if line.startswith("Local CI timing:")]
                self.assertEqual(len(timings), len(stages) + 1)
                for line, stage in zip(timings, stages):
                    self.assertTrue(line.startswith("Local CI timing: stage=" + stage + " elapsed="), line)
                    self.assertRegex(line, r"elapsed=\d+s outcome=passed status=0$")
                self.assertRegex(timings[-1], r"total elapsed=\d+s outcome=passed status=0$")

    def test_failed_stage_is_reported_without_running_later_stages(self):
        output = self.run_ci(scenario="unused-dependency", success=False)
        self.assertRegex(output, r"stage=cargo-udeps elapsed=\d+s outcome=failed status=1")
        self.assertRegex(output, r"total elapsed=\d+s outcome=failed status=1")
        self.assertNotIn("━━━ Release-note fragments", output)
        self.assertNotIn("profile passed", output)

    def test_preflight_failure_retains_exact_status_and_skips_builds(self):
        output = self.run_ci(profile="full", scenario="missing-toolchain", success=False)
        self.assertRegex(output, r"stage=Rust final prerequisites elapsed=\d+s outcome=failed status=1")
        self.assertNotIn("━━━ npm dependencies", output)
        output = self.run_ci(profile="full", success=False, STOP_AT_NPM="1")
        self.assertRegex(output, r"stage=npm dependencies elapsed=\d+s outcome=failed status=73")
        self.assertRegex(output, r"total elapsed=\d+s outcome=failed status=73")
        self.assertNotIn("━━━ Version consistency", output)


class TestSmokeReadinessScenario(unittest.TestCase):
    """Executable example, not an agent simulator or a new workflow executor.

    The real shell dispatcher runs with existing controlled heavyweight tools;
    the disposable smoke driver really fails, changes source, then passes.
    Frontend final validation is portable. The full profile additionally requires
    macOS Bash 3.2; elsewhere its refusal remains an asserted production guard.
    """
    executable = fixtures.TestLocalCiToolchain.executable
    commands = fixtures.TestLocalCiToolchain.commands

    def setUp(self):
        fixtures.TestLocalCiToolchain.setUp(self)
        # Native compiler checks are outside this controlled-tool fixture.
        self.executable(self.bin / "uname", '#!/bin/sh\nprintf "Linux\\n"\n')

    def invoke(self, *args):
        result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", *args],
                                cwd=self.repo, env=self.env, text=True,
                                capture_output=True, timeout=20)
        self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])
        return result

    def assert_repair_order(self, profile):
        counts = {}
        for early in (False, True):
            with self.subTest(early=early):
                log = self.root / "commands.jsonl"
                log.unlink(missing_ok=True)
                driver = self.repo / "smoke driver.sh"
                driver.write_text("exit 37\n")
                self.env.update(PROFILE=profile, SCENARIO="")
                if not early:
                    full = self.invoke("--final")
                    self.assertEqual(full.returncode, 0, full.stdout + full.stderr)
                failed = self.invoke("--focused", "--", "/bin/bash", str(driver))
                self.assertEqual(failed.returncode, 37)
                self.assertIn("outcome=failed status=37", failed.stderr)
                self.assertNotIn("profile passed", failed.stdout)
                # Actual source repair invalidates any earlier final pass.
                driver.write_text("exit 0\n")
                final = self.invoke("--final")
                self.assertEqual(final.returncode, 0, final.stdout + final.stderr)
                self.assertIn(f"profile passed ({profile})", final.stdout)
                smoke = self.invoke("--focused", "--", "/bin/bash", str(driver))
                self.assertEqual(smoke.returncode, 0, smoke.stdout + smoke.stderr)
                self.assertIn("not final pre-PR evidence", smoke.stdout)
                counts[early] = sum(c["args"][:1] == ["scripts/local_full_ci_applicability.py"]
                                    for c in self.commands())
        self.assertEqual(counts, {False: 2, True: 1})

    def test_early_repair_avoids_one_final_invocation_but_keeps_final_smoke(self):
        # Both repair paths and their final gates run on Linux as well as macOS.
        self.assert_repair_order("frontend")

    def assert_unsupported_full_profile(self):
        self.env.update(PROFILE="full", SCENARIO="")
        result = self.invoke("--final")
        self.assertNotEqual(result.returncode, 0, result.stdout + result.stderr)
        self.assertIn("stage=Bash 3.2 compatibility", result.stderr)
        self.assertIn("outcome=failed status=1", result.stderr)
        self.assertNotIn("profile passed", result.stdout)
        self.assertNotIn("━━━ Rust clippy", result.stdout)
        self.assertNotIn("━━━ Tauri app build", result.stdout)

    def test_full_profile_repair_order_or_unsupported_shell_refusal(self):
        if fixtures.BASH_32:
            self.assert_repair_order("full")
        else:
            self.assert_unsupported_full_profile()

    def test_portable_repair_paths_survive_an_unsupported_full_profile_shell(self):
        # Deterministically reproduce the hosted version-probe result even on a
        # macOS developer host. Only the disposable runner copy is changed; the
        # actual equality guard must still reject the full profile.
        runner = self.repo / "scripts/local-full-ci.sh"
        script = runner.read_text()
        probe = """/bin/bash -c 'printf %s "${BASH_VERSINFO[0]}.${BASH_VERSINFO[1]}"'"""
        self.assertEqual(script.count(probe), 1)
        runner.write_text(script.replace(probe, "printf 5.2"))
        self.assert_repair_order("frontend")
        self.assert_unsupported_full_profile()


if __name__ == "__main__":
    unittest.main()
