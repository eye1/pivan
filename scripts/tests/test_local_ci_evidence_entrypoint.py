"""Real Git + unchanged Bash/coordinator; tool work and runtime identity are fixtures.

These controls prove execution decisions, not real-project performance or a CI pass.
"""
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

from scripts.local_full_ci_applicability import FINAL_STAGES
from scripts.tests.test_local_ci_toolchain import BASH_32

ROOT = Path(__file__).resolve().parents[2]
RUNTIME = '''from pathlib import Path
import hashlib
from scripts.local_ci_inputs import Snapshot, UnprovenInput
BUILD_STAGE = "TypeScript/Vite build"
KNIP_STAGE = "Dead code check (knip)"
LINT_STAGE = "ESLint"
def runtime_identity(root):
    data = (root.parent / "tool-version").read_bytes()
    return Snapshot(hashlib.sha256(data).hexdigest(), hashlib.sha256(data).hexdigest())
def artifact_identity(root, stage):
    if stage != BUILD_STAGE: return None
    path = root / "dist/index.html"
    if not path.is_file(): raise UnprovenInput("missing fixture artifact")
    return hashlib.sha256(path.read_bytes()).hexdigest()
'''
DRIVER = r'''
import json, os, pathlib, signal, subprocess, sys, time
name, *args = sys.argv[1:]
root = pathlib.Path(os.environ['FIXTURE_ROOT'])
repo = root / 'repo'
with (root / 'commands.jsonl').open('a') as output:
    output.write(json.dumps([name, args]) + '\n')
if name == 'npm':
    if args == ['ci', '--no-audit', '--no-fund'] and (root / 'block').exists():
        (root / 'ready').write_text('ready')
        deadline = time.monotonic() + 20
        while not (root / 'release').exists():
            if time.monotonic() > deadline: sys.exit(80)
            time.sleep(.01)
    if args == ['run', '-s', 'build']:
        if (root / 'failure').exists(): sys.exit(47)
        (repo / 'dist').mkdir(exist_ok=True)
        (repo / 'dist/index.html').write_text('fixture artifact')
        if (root / 'mutate').exists():
            (repo / 'src/App.tsx').write_text('mutated during command')
elif name == 'rustup':
    print(root / 'bin' / args[-1])
elif name in ('rustc', 'rustdoc'):
    print(name + ' 1.98.0-nightly')
'''


class EntrypointTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="stage evidence ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.repo = self.root / "repo"
        (self.repo / "scripts").mkdir(parents=True)
        for name in ("local-full-ci.sh", "local_ci_stage_evidence.py", "local_ci_inputs.py",
                     "local_full_ci_applicability.py", "ci_path_classifier.py"):
            shutil.copy2(ROOT / "scripts" / name, self.repo / "scripts" / name)
        (self.repo / "scripts/local_ci_runtime_inputs.py").write_text(RUNTIME)
        self.put(".gitignore", "dist/\nnode_modules/\n__pycache__/\nsrc-tauri/target/\n")
        self.put("src/App.tsx", "initial frontend")
        self.put("src-tauri/src/lib.rs", "fn initial() {}")
        self.put("src-tauri/src/pi_auth_ops/helper.js", "initial helper")
        self.put("tools/pivan-harness/runtime/check.sh", "true\n")
        # Only project checks are controlled tools. The interpreter and every
        # coordinator/event/classifier invocation remain the real implementation.
        self.put("pytest.py", "print('pytest fixture')\n")
        for name in ("scripts/collect_release_note_fragments.py", "tools/pivan-harness/cli.py",
                     "scripts/check-rust-backend-guardrails.py",
                     "scripts/tests/test_rust_backend_guardrails.py", "scripts/tests/test_web_inspector_cli.py"):
            body = "# controlled project check fixture\n"
            if name.startswith("scripts/tests/"):
                body = "import os, unittest\nclass FixtureCheck(unittest.TestCase):\n    def test_selected(self):\n        self.assertTrue(os.path.isdir(os.environ['FIXTURE_ROOT']))\n"
            self.put(name, body)
        self.put("build-prod.sh", "#!/bin/sh\nexit 0\n").chmod(0o755)
        (self.root / "tool-version").write_text("version one")
        self.task = self.root / "workspace/epics/E9999-fixture/T0001-fixture"
        self.task.mkdir(parents=True)
        (self.task / "checklist.md").write_text("fixture task")
        self.scratch = self.root / "workspace/tmp/E9999/T0001"
        self.scratch.mkdir(parents=True)
        bin_dir = self.root / "bin"
        bin_dir.mkdir()
        driver = self.root / "driver.py"
        driver.write_text(DRIVER)
        import shlex
        for name in ("npm", "npx", "cargo", "rustup", "rustc", "rustdoc", "xcrun"):
            path = bin_dir / name
            path.write_text(f'#!/bin/sh\nexec {shlex.quote(sys.executable)} {shlex.quote(str(driver))} {name} "$@"\n')
            path.chmod(0o755)
        self.env = {key: value for key, value in os.environ.items()
                    if not key.startswith(("PIVAN_", "RUST", "CARGO")) and key not in ("BASH_ENV", "PYTHONPATH")}
        self.env.update(PATH=str(bin_dir) + os.pathsep + self.env["PATH"], FIXTURE_ROOT=str(self.root),
                        PIVAN_TASK_PATH=str(self.task), PIVAN_TASK_SCRATCH=str(self.scratch),
                        PIVAN_HARNESS_PYTHON=sys.executable, PYTHONDONTWRITEBYTECODE="1",
                        PIVAN_HARNESS_WORKERS="1",  # Controlled pytest.py is deliberately not a plugin runtime.
                        GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                        GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.invalid",
                        GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.invalid")
        self.git("init", "-q", "-b", "main")
        self.git("add", ".")
        self.git("commit", "-qm", "initial")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-qb", "task")
        self.put("src/App.tsx", "task frontend")
        self.git("commit", "-qam", "task")

    def put(self, name, text):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
        return path

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.repo), *args], env=self.env,
                              check=True, text=True, capture_output=True, timeout=15).stdout.strip()

    def run_ci(self, *args, expected=0):
        result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", *args], cwd=self.repo,
                                env=self.env, capture_output=True, text=True, timeout=45)
        self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def manifest(self):
        paths = list((self.scratch / "local-ci-stage-evidence").glob("*/last.json"))
        self.assertEqual(len(paths), 1)
        return json.loads(paths[0].read_text())["body"]

    def assert_reused(self, expected):
        manifest = self.manifest()
        self.assertEqual(manifest["outcome"], "passed")
        selected = [stage for stage in manifest["stages"] if stage["name"] in manifest["required"]]
        self.assertEqual([stage["name"] for stage in selected], list(FINAL_STAGES[manifest["profile"]]))
        self.assertEqual(sum(stage["disposition"] == "reused" for stage in selected), expected)
        return selected

    def command_count(self, name, args):
        return sum(row == [name, args] for row in
                   (json.loads(line) for line in (self.root / "commands.jsonl").read_text().splitlines()))

    def test_exempt_profile_is_not_reported_as_validation_pass(self):
        self.git("checkout", "-q", "main")
        self.put("docs/change.md", "documentation only")
        output = self.run_ci("--final")
        self.assertEqual(self.manifest()["outcome"], "not-applicable")
        self.assertEqual(self.manifest()["required"], list(FINAL_STAGES["exempt"]))
        self.assertNotIn("final local CI profile passed", output)
        self.assertFalse((self.root / "commands.jsonl").exists())

    def test_coordinator_preserves_exact_selected_python_wrapper(self):
        import shlex
        wrapper = self.root / "selected Python"
        log = self.root / "python-selection.log"
        wrapper.write_text(f'#!/bin/sh\necho selected >> {shlex.quote(str(log))}\nexec {shlex.quote(sys.executable)} "$@"\n')
        wrapper.chmod(0o755)
        self.env["PIVAN_HARNESS_PYTHON"] = str(wrapper)
        self.run_ci("--final")
        self.assertGreater(len(log.read_text().splitlines()), 10)
        self.assert_reused(0)

    def test_repeat_identical_commit_dirty_input_and_force_fresh(self):
        self.run_ci("--final", "--force-fresh")
        self.assert_reused(0)
        origin = self.git("rev-parse", "HEAD")
        self.run_ci("--final")
        self.assert_reused(3)
        self.assertEqual(self.command_count("npm", ["run", "-s", "build"]), 1)
        self.git("commit", "--allow-empty", "-qm", "same content")
        self.run_ci("--final")
        stages = self.assert_reused(3)
        self.assertTrue(all(stage["origin"] == origin and not stage["originGitDirty"] for stage in stages if stage["disposition"] == "reused"))
        self.put("src/App.tsx", "dirty frontend at unchanged HEAD")
        self.run_ci("--final")
        self.assert_reused(0)
        self.assertTrue(self.manifest()["gitDirty"])
        self.run_ci("--final", "--force-fresh")
        self.assert_reused(0)

    def test_incoming_main_selective_invalidation_not_branch_diff(self):
        self.run_ci("--final")
        self.git("checkout", "-q", "main")
        self.put("src-tauri/src/lib.rs", "fn incoming() {}")
        self.git("commit", "-qam", "incoming Rust body")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-q", "task")
        self.git("merge", "main", "--no-edit")
        self.assertNotIn("lib.rs", self.git("diff", "--name-only", "origin/main...HEAD"))
        self.run_ci("--final")
        stages = self.assert_reused(1)
        self.assertEqual([stage["name"] for stage in stages if stage["disposition"] == "reused"], ["ESLint"])
        self.git("checkout", "-q", "main")
        self.put("src-tauri/src/pi_auth_ops/helper.js", "incoming JS helper")
        self.git("commit", "-qam", "incoming frontend dependency")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-q", "task")
        self.git("merge", "main", "--no-edit")
        self.run_ci("--final")
        self.assert_reused(0)

    def test_artifact_record_loss_and_dependency_drift(self):
        self.run_ci("--final")
        (self.repo / "dist/index.html").unlink()
        self.run_ci("--final")
        self.assert_reused(2)
        directory = next((self.scratch / "local-ci-stage-evidence").iterdir())
        (directory / "success.json").write_text("corrupted")
        outside = self.root / "retained-caller-log"
        outside.write_text("caller data must not be truncated")
        (directory / "last.log").unlink()
        os.link(outside, directory / "last.log")
        self.run_ci("--final")
        self.assert_reused(2)
        self.assertEqual(outside.read_text(), "caller data must not be truncated")
        (directory / "knip-success.log").unlink()
        self.run_ci("--final")
        self.assert_reused(2)
        (self.root / "tool-version").write_text("version two")
        self.run_ci("--final")
        self.assert_reused(0)
        shutil.rmtree(directory)
        self.run_ci("--final")
        self.assert_reused(0)

    def test_newer_failure_and_iteration_failure_do_not_resurrect_green(self):
        self.run_ci("--final")
        (self.root / "failure").touch()
        self.run_ci("--final", "--force-fresh", expected=47)
        (self.root / "failure").unlink()
        self.run_ci("--final")
        self.assert_reused(0)
        self.run_ci("--focused", "--", "/bin/sh", "-c", "exit 31", expected=31)
        self.run_ci("--final")
        self.assert_reused(0)
        self.run_ci("--focused", "--", "/bin/sh", "-c", "exit 0")
        self.run_ci("--final")
        self.assert_reused(3)

    def test_mutation_is_unsatisfied_not_a_new_success(self):
        self.run_ci("--final")
        (self.root / "mutate").touch()
        result = self.run_ci("--final", "--force-fresh", expected=2)
        self.assertIn("inputs changed", result)
        self.assertEqual(self.manifest()["outcome"], "unsatisfied")

    def test_full_profile_keeps_every_stage_and_platform_guard(self):
        self.put("src-tauri/src/lib.rs", "fn mixed_change() {}")
        self.run_ci("--final", expected=0 if BASH_32 else 1)
        if BASH_32:
            self.assert_reused(0)
            self.run_ci("--final")
            self.assert_reused(3)
        else:
            self.assertEqual(self.manifest()["outcome"], "unsatisfied")

    def test_concurrent_checkout_refusal_interruption_and_resume(self):
        self.run_ci("--final")
        (self.root / "block").touch()
        log = (self.root / "interrupted.log").open("w")
        child = subprocess.Popen(["/bin/bash", "scripts/local-full-ci.sh", "--final"],
                                 cwd=self.repo, env=self.env, stdout=log, stderr=subprocess.STDOUT,
                                 start_new_session=True)
        try:
            deadline = time.monotonic() + 15
            while not (self.root / "ready").exists():
                self.assertIsNone(child.poll())
                self.assertLess(time.monotonic(), deadline)
                time.sleep(.01)
            self.run_ci("--final", expected=2)
            child.send_signal(signal.SIGTERM)
            self.assertEqual(child.wait(timeout=12), 143)
        finally:
            if child.poll() is None:
                os.killpg(child.pid, signal.SIGKILL)
                child.wait(timeout=10)
            log.close()
        (self.root / "block").unlink()
        self.run_ci("--final")
        self.assert_reused(0)


if __name__ == "__main__":
    unittest.main()
