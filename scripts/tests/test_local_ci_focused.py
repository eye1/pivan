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
        self.assertFalse(any(line.startswith("Local CI timing:") for line in result.stdout.splitlines()))
        self.assertRegex(result.stderr, r"stage=Focused command elapsed=\d+s outcome=passed status=0")
        self.assertRegex(result.stderr, r"total elapsed=\d+s outcome=passed status=0")
        self.assertEqual(self.env["PIVAN_SOURCE_FUTURE_ROUTING_KEY"], "contamination")
        self.assert_clean()

    def test_managed_git_path_is_removed_without_losing_other_entries(self):
        managed = self.root / "Library/Application Support/com.pivan.app/runtime/git-tools"
        retained = str(managed) + "-other"
        self.env.update(dict.fromkeys(ROUTING_KEYS, "contamination"))
        hook = self.root / "empty hook.sh"
        hook.write_text("")
        self.env.update(BASH_ENV=str(hook), PIVAN_HARNESS_PYTHON=sys.executable,
                        PIVAN_BUILD_SENTINEL="keep", PIVAN_TOOL_BOUNDARY_SENTINEL="keep guard")
        self.env["PATH"] = f"{managed}/one::{retained}:{managed}/two:/usr/bin:/bin:"
        result = self.run_focused("python3", "-c", f'''
import json, os, shutil, sys
assert not set({ROUTING_KEYS!r}) & set(os.environ)
assert os.environ['PIVAN_BUILD_SENTINEL'] == 'keep'
assert os.environ['PIVAN_TOOL_BOUNDARY_SENTINEL'] == 'keep guard'
assert shutil.which('git') == '/usr/bin/git'
print(json.dumps(os.environ['PATH'].split(':')))
sys.exit(37)
''')
        self.assertEqual(result.returncode, 37, result.stdout + result.stderr)
        entries = json.loads(result.stdout.splitlines()[-1])
        self.assertTrue(entries[0].startswith(str(self.root / "pivan-local-ci-python.")))
        self.assertEqual(entries[1:], ["", retained, "/usr/bin", "/bin", ""])
        self.assert_clean()

    def test_failure_and_invalid_selection(self):
        result = self.run_focused("/bin/bash", "-c", "exit 37")
        self.assertEqual(result.returncode, 37)
        self.assertRegex(result.stderr, r"stage=Focused command elapsed=\d+s outcome=failed status=37")
        self.assertRegex(result.stderr, r"total elapsed=\d+s outcome=failed status=37")
        self.assert_clean()
        marker = self.root / "unexpected-child"
        for selection in ("relative-python", str(self.root / "missing"), "/usr/bin/false"):
            self.env["PIVAN_HARNESS_PYTHON"] = selection
            result = self.run_focused("/usr/bin/touch", str(marker))
            self.assertNotEqual(result.returncode, 0)
            self.assertFalse(marker.exists())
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
        (self.repo / "scripts/script-tests.txt").write_text("")
        self.executable(self.bin / "python3", '#!/bin/bash\nexec "$PROBE_PYTHON" "$0.py" python3 "$@"\n')
        driver = self.bin / "python3.py"
        driver.write_text(fixtures.DRIVER + '''
if name == "python3" and args[:3] == ["-m", "pytest", "tools/pivan-harness/tests"]:
    args[2] = str(root / "test_slow.py")
    sys.exit(subprocess.call([sys.executable, *args]) or 37)
''')
        for failing in (False, True):
            (self.root / "test_slow.py").write_text(
                "import time\ndef test_slow_diagnostic():\n    time.sleep(0.2)\n"
                + ("    assert False, 'real failure'\n" if failing else ""))
            env = dict(self.env, PROFILE="harness", PIVAN_LOCAL_CI_STACK_SECONDS="0.05",
                       PYTEST_ADDOPTS="-o faulthandler_timeout=0 --tb=short")
            result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh"], cwd=self.repo,
                                    env=env, capture_output=True, text=True, timeout=20)
            output = result.stdout + result.stderr
            self.assertIn("test_slow_diagnostic", output)
            self.assertIn("Timeout (", output)
            self.assertEqual(result.returncode, 1 if failing else 37, output)
            self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])


class TestStageTimings(unittest.TestCase):
    setUp = fixtures.TestLocalCiToolchain.setUp
    executable = fixtures.TestLocalCiToolchain.executable
    run_ci = fixtures.TestLocalCiToolchain.run_ci
    commands = fixtures.TestLocalCiToolchain.commands

    def test_success_and_exempt_timings_preserve_stage_enrollment(self):
        expected = [
            "Initialization", "Classification", "ADR code locations", "Harness layers", "Production file sizes",
            "Doc budgets", "Markdown links", "Doc test inputs", "Python dead code", "Python correctness lint", "No code comments",
            "Rust final prerequisites",
            "Tool availability", "Rust format", "Rust backend guardrails",
            "Rust clippy", "Rust build", "Rust tests", "cargo-udeps",
            "Release-note fragments",
        ]
        for profile, stages in (("rust", expected),
                                ("exempt", ["Initialization", "Classification", "ADR code locations", "Harness layers",
                                            "Production file sizes", "Doc budgets", "Markdown links", "Doc test inputs",
                                            "Release-note fragments"]),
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
        self.assertFalse(any(c["args"] == ["scripts/collect_release_note_fragments.py", "--check"] for c in self.commands()))

    def test_preflight_failure_retains_exact_status_and_skips_builds(self):
        output = self.run_ci(profile="full", scenario="missing-toolchain", success=False)
        self.assertRegex(output, r"stage=Rust final prerequisites elapsed=\d+s outcome=failed status=1")
        self.assertFalse(any(c["name"] == "npm" for c in self.commands()))
        output = self.run_ci(profile="full", success=False, STOP_AT_NPM="1")
        self.assertRegex(output, r"stage=npm dependencies elapsed=\d+s outcome=failed status=73")
        self.assertRegex(output, r"total elapsed=\d+s outcome=failed status=73")
        self.assertFalse(any(c["args"] == ["run", "-s", "version:check"] for c in self.commands()))


if __name__ == "__main__":
    unittest.main()
