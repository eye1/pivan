"""Real shell/xdist qualification on disposable workloads, never the live workspace."""
from concurrent.futures import ThreadPoolExecutor
import os
from pathlib import Path
import signal
import shutil
import subprocess
import sys
import time
import unittest

from scripts.tests import test_local_ci_toolchain as fixtures


def ready_pid(path):
    """Existence is not readiness: a newly created file can still be empty."""
    try:
        text = path.read_text().strip()
    except FileNotFoundError:
        return None
    return int(text) if text.isdecimal() and int(text) > 0 else None


class TestHarnessWorkers(unittest.TestCase):
    setUp = fixtures.TestLocalCiToolchain.setUp
    executable = fixtures.TestLocalCiToolchain.executable
    commands = fixtures.TestLocalCiToolchain.commands

    def invoke(self, workers="2", diagnostic=False, **extra):
        env = dict(self.env, PROFILE="harness", **extra)
        if workers is None:
            env.pop("PIVAN_HARNESS_WORKERS", None)
        else:
            env["PIVAN_HARNESS_WORKERS"] = workers
        return subprocess.run(
            ["/bin/bash", "scripts/local-full-ci.sh", *(["--diagnostic-all"] if diagnostic else [])], cwd=self.repo,
            env=env,
            capture_output=True, text=True, timeout=30,
        )

    def real_workload(self, text):
        (self.root / "test_workload.py").write_text(text)
        source = Path(fixtures.__file__).resolve().parents[2]
        for name in ("python_pytest_tier.py", "python_unittest_tier.py"):
            shutil.copy2(source / "scripts" / name, self.repo / "scripts" / name)
        # Keep production argv and preflight, replace only suite selection and
        # stop after a green test fixture rather than invoke unrelated stages.
        (self.bin / "python3.py").write_text(fixtures.DRIVER + '''
if name == "python3" and args[:2] == ["-m", "pytest"] and args[2:] != ["--version"]:
    args[2] = str(root / "test_workload.py")
    args.extend(["-p", "scripts.python_pytest_tier"])
    sys.exit(subprocess.call([sys.executable, *args]) or 37)
if name == "python3" and args[:2] == ["-c", "import xdist, execnet"]:
    sys.exit(subprocess.call([sys.executable, *args]))
''')

    def test_invalid_values_fail_before_heavy_work(self):
        for workers in ("0", "-1", "7", "auto", "1.5", "02", " "):
            with self.subTest(workers=workers):
                result = self.invoke(workers)
                self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
                self.assertIn("integer from 1 to 6", result.stderr)
                self.assertNotIn("━━━ npm dependencies", result.stdout)
        self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_missing_plugin_fails_but_explicit_serial_does_not_probe_it(self):
        (self.bin / "python3.py").write_text(fixtures.DRIVER + '''
if name == "python3" and args[:2] == ["-c", "import xdist, execnet"]:
    sys.exit("No module named xdist (fixture)")
''')
        result = self.invoke()
        self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
        self.assertIn("pinned pytest-xdist/execnet", result.stderr)
        self.assertNotIn("━━━ npm dependencies", result.stdout)
        result = self.invoke("1")
        # Later actual shell/platform checks retain their normal result.
        self.assertIn("Portable harness scheduling: workers=1", result.stdout)
        commands = self.commands()
        suites = [c["args"] for c in commands if c["args"][:3] == ["-m", "pytest", "tools/pivan-harness/tests"]]
        self.assertEqual(len(suites), 1)
        self.assertNotIn("-n", suites[0])

    def test_serial_parallel_complete_unique_enrollment_and_isolated_resources(self):
        self.real_workload('''import os
from pathlib import Path
import pytest
@pytest.mark.parametrize('scenario', range(6))
def test_scenario(scenario, tmp_path):
    (tmp_path / 'mutable').write_text(str(scenario))
    output = Path(os.environ['PROBE_ROOT']) / f'scenario-{scenario}'
    assert not output.exists(), 'duplicate enrollment'
    output.write_text(str(tmp_path))
''')
        for workers in ("1", "2", "4", "6", None):
            with self.subTest(workers=workers):
                result = self.invoke(workers)
                self.assertEqual(result.returncode, 37, result.stdout + result.stderr)
                self.assertIn("6 passed", result.stdout)
                effective = workers or "6"
                self.assertIn(f"workers={effective} tier=routine", result.stdout)
                command = [c['args'] for c in self.commands() if c['args'][:3] == ['-m', 'pytest', 'tools/pivan-harness/tests']][-1]
                self.assertIn('--pivan-python-tier=routine', command)
                if effective == '1':
                    self.assertNotIn('-n', command)
                else:
                    self.assertEqual(command[command.index('-n') + 1], effective)
                    self.assertIn('--dist=load', command)
                    self.assertIn('--max-worker-restart=0', command)
                outputs = list(self.root.glob("scenario-*"))
                self.assertEqual(len(outputs), 6)
                self.assertEqual(len({p.read_text() for p in outputs}), 6)
                for path in outputs:
                    path.unlink()
        self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_assertion_collection_crash_and_mismatched_enrollment_never_pass(self):
        cases = (
            ("def test_fail(): assert False, 'retained failure'\n", "retained failure"),
            ("this is invalid python !\n", "SyntaxError"),
            ("import os\ndef test_crash(): os._exit(7)\n", "crashed"),
            ("import os, pytest\n@pytest.mark.parametrize('case', range(1 if os.environ.get('PYTEST_XDIST_WORKER') == 'gw0' else 2))\ndef test_collection(case): pass\n", "Different tests were collected"),
        )
        for source, diagnostic in cases:
            with self.subTest(diagnostic=diagnostic):
                self.real_workload(source)
                result = self.invoke("6")
                output = result.stdout + result.stderr
                self.assertNotIn(result.returncode, (0, 37), output)
                self.assertIn(diagnostic, output)
                self.assertNotIn("profile passed", output)
                self.assertNotIn("replacing crashed worker", output)
                self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_parallel_early_late_failures_and_complete_diagnostics_keep_status(self):
        for failing in (0, 5):
            self.real_workload(f"""import pytest
@pytest.mark.parametrize('scenario', range(6))
def test_case(scenario):
    assert scenario != {failing}, 'original parallel failure'
""")
            for diagnostic in (False, True):
                with self.subTest(failing=failing, diagnostic=diagnostic):
                    result = self.invoke(diagnostic=diagnostic)
                    output = result.stdout + result.stderr
                    self.assertEqual(result.returncode, 1 if diagnostic else 2, output)
                    self.assertIn("original parallel failure", output)
                    if diagnostic:
                        self.assertIn("1 failed, 5 passed", output)
                    self.assertNotIn("profile passed", output)
        self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])

    def test_concurrent_invocations_have_separate_mutable_roots(self):
        peer = TestHarnessWorkers("test_invalid_values_fail_before_heavy_work")
        peer.setUp()
        self.addCleanup(peer.doCleanups)
        workload = "from pathlib import Path\nimport os\ndef test_write(tmp_path):\n    (Path(os.environ['PROBE_ROOT']) / 'owned').write_text(str(tmp_path))\n"
        self.real_workload(workload)
        peer.real_workload(workload)
        with ThreadPoolExecutor(max_workers=2) as executor:
            results = [executor.submit(owner.invoke) for owner in (self, peer)]
            for future in results:
                result = future.result()
                self.assertEqual(result.returncode, 37, result.stdout + result.stderr)
        self.assertNotEqual((self.root / "owned").read_text(), (peer.root / "owned").read_text())
        for owner in (self, peer):
            self.assertEqual(list(owner.root.glob("pivan-local-ci-*")), [])

    def test_readiness_created_before_contents_is_not_a_pid(self):
        ready = self.root / 'ready'
        ready.touch()
        self.assertIsNone(ready_pid(ready))  # Deterministic original interleaving.
        for incomplete in ('', ' ', 'not-ready', '0', '-1'):
            ready.write_text(incomplete)
            self.assertIsNone(ready_pid(ready))
        ready.write_text('12345')
        self.assertEqual(ready_pid(ready), 12345)

    def test_runner_tiers_select_real_cases_without_nested_workers(self):
        self.real_workload('import pytest\ndef test_new(): pass\n@pytest.mark.qualification\ndef test_retained(): assert False, "qualification failure"\n')
        routine = self.invoke(None)
        self.assertEqual(routine.returncode, 37, routine.stdout + routine.stderr)
        self.assertIn('1 passed', routine.stdout)
        exhaustive = self.invoke(None, PIVAN_PYTHON_TIER='exhaustive')
        self.assertNotIn(exhaustive.returncode, (0, 37), exhaustive.stdout + exhaustive.stderr)
        self.assertIn('qualification failure', exhaustive.stdout)
        self.assertIn('workers=6 tier=exhaustive', exhaustive.stdout)

    def test_invalid_tier_refuses_before_heavy_work(self):
        result = self.invoke(PIVAN_PYTHON_TIER='nightly')
        self.assertEqual(result.returncode, 2, result.stdout + result.stderr)
        self.assertIn('routine or exhaustive', result.stderr)
        self.assertNotIn('━━━ npm dependencies', result.stdout)

    def test_group_interruption_preserves_neighbor(self):
        self.real_workload('''import os, subprocess, sys, time
from pathlib import Path
def test_owned_child():
    root = Path(os.environ['PROBE_ROOT'])
    child = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(20)'])
    (root / 'ready').write_text(str(child.pid))
    try:
        child.wait()
    finally:
        if child.poll() is None:
            child.terminate()
        child.wait()
''')
        neighbor = subprocess.Popen([sys.executable, "-c", "import time; time.sleep(60)"], start_new_session=True)
        env = dict(self.env, PROFILE="harness", PIVAN_HARNESS_WORKERS="6")
        with (self.root / "interrupted.log").open("w") as log:
            process = subprocess.Popen(["/bin/bash", "scripts/local-full-ci.sh"], cwd=self.repo,
                                       env=env, stdout=log, stderr=subprocess.STDOUT, start_new_session=True)
            try:
                deadline = time.monotonic() + 15
                child_pid = None
                while process.poll() is None and time.monotonic() < deadline:
                    child_pid = ready_pid(self.root / "ready")
                    if child_pid is not None:
                        break
                    time.sleep(.01)
                self.assertIsNotNone(child_pid)
                os.killpg(process.pid, signal.SIGTERM)
                self.assertEqual(process.wait(timeout=10), 143)
                self.assertIsNone(neighbor.poll())
                # Zombie-only entries are terminated children awaiting OS reap,
                # not surviving work. No unrelated process is signalled here.
                state = subprocess.run(["ps", "-o", "stat=", "-p", str(child_pid)], capture_output=True, text=True)
                self.assertTrue(not state.stdout.strip() or state.stdout.strip().startswith("Z"), state.stdout)
                self.assertIn("outcome=interrupted", (self.root / "interrupted.log").read_text())
                self.assertEqual(list(self.root.glob("pivan-local-ci-*")), [])
            finally:
                if process.poll() is None:
                    os.killpg(process.pid, signal.SIGKILL)
                process.wait()
                neighbor.terminate()
                neighbor.wait()
