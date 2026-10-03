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
from scripts.tests.controlled_tools import install_python_tool
from scripts.python_unittest_tier import qualification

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
import json, os, sys, time
name, *args = sys.argv[1:]
root = os.environ['FIXTURE_ROOT']
def path(*parts): return os.path.join(root, *parts)
def put(parts, text):
    with open(path(*parts), 'w') as output: output.write(text)
with open(path('commands.jsonl'), 'a') as output:
    output.write(json.dumps([name, args]) + '\n')
if name == 'npm':
    if args == ['ci', '--no-audit', '--no-fund'] and os.path.exists(path('block')):
        put(('ready',), 'ready')
        deadline = time.monotonic() + 20
        while not os.path.exists(path('release')):
            if time.monotonic() > deadline: sys.exit(80)
            time.sleep(.01)
    if args == ['run', '-s', 'build']:
        if os.path.exists(path('failure')): sys.exit(47)
        try: os.mkdir(path('repo', 'dist'))
        except FileExistsError:
            if not os.path.isdir(path('repo', 'dist')): raise
        put(('repo', 'dist', 'index.html'), 'fixture artifact')
        if os.path.exists(path('mutate')):
            put(('repo', 'src', 'App.tsx'), 'mutated during command')
elif name == 'rustup':
    print(path('bin', args[-1]))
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
        for name in ("npm", "npx", "cargo", "rustup", "rustc", "rustdoc", "xcrun"):
            install_python_tool(bin_dir / name, DRIVER, driver=self.root / "driver.py")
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

    @qualification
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

    @qualification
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

    @qualification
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


class ControlledToolTests(unittest.TestCase):
    """Enrolled contracts for the narrow stdlib recording-tool boundary."""

    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="controlled 'tools ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)

    def invoke(self, tool, *args, env=None):
        return subprocess.run([str(tool), *args], env=env, text=True,
                              capture_output=True, timeout=10)

    def test_arguments_name_and_exact_interpreter_survive_quoted_paths(self):
        source = "import json, sys; print(json.dumps([sys.executable, sys.argv[1:]]))"
        tool = install_python_tool(self.root / "tool 'with spaces", source)
        args = ["two words", "quote'\"value", "$literal; not a command", ""]
        result = self.invoke(tool, *args)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), [sys.executable, [tool.name, *args]])
        self.assertTrue(tool.with_name(tool.name + ".py").is_file())

    def test_explicit_interpreter_override_and_missing_tool_are_truthful(self):
        import shlex
        marker = self.root / "selection marker"
        wrapper = self.root / "selected 'Python"
        wrapper.write_text(f'#!/bin/sh\nprintf selected > {shlex.quote(str(marker))}\n'
                           f'exec {shlex.quote(sys.executable)} "$@"\n')
        wrapper.chmod(0o755)
        tool = install_python_tool(self.root / "probe", "print('fixture')",
                                   python_env="SELECTED_PYTHON", shell="/bin/bash")
        result = self.invoke(tool, env={"SELECTED_PYTHON": str(wrapper)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout, "fixture\n")
        self.assertEqual(marker.read_text(), "selected")
        missing = self.invoke(tool, env={"SELECTED_PYTHON": str(self.root / "missing")})
        self.assertNotEqual(missing.returncode, 0)
        self.assertIn("missing", missing.stderr)

    def test_failure_status_and_diagnostic_propagate(self):
        tool = install_python_tool(self.root / "failed", "import sys; sys.stderr.write('controlled failure\\n'); sys.exit(47)")
        result = self.invoke(tool)
        self.assertEqual(result.returncode, 47)
        self.assertEqual(result.stderr, "controlled failure\n")

    def test_current_source_replaces_old_driver_without_cache(self):
        tool = self.root / "fresh"
        install_python_tool(tool, "print('old')")
        self.assertEqual(self.invoke(tool).stdout, "old\n")
        install_python_tool(tool, "print('current')")
        self.assertEqual(self.invoke(tool).stdout, "current\n")
        self.assertEqual(tool.with_name("fresh.py").read_text(), "print('current')")

    def test_independent_roots_and_processes_keep_mutable_state_private(self):
        source = "import os, sys; open(os.path.join(os.path.dirname(sys.argv[0]), 'state'), 'w').write(sys.argv[2])"
        folders = [self.root / "first", self.root / "second"]
        children = []
        for index, folder in enumerate(folders):
            folder.mkdir()
            tool = install_python_tool(folder / "tool", source)
            children.append(subprocess.Popen([str(tool), str(index)]))
        for child in children:
            self.assertEqual(child.wait(timeout=10), 0)
        self.assertEqual([(folder / "state").read_text() for folder in folders], ["0", "1"])
        (folders[0] / "state").write_text("mutated")
        self.assertEqual((folders[1] / "state").read_text(), "1")
        self.assertNotEqual((folders[0] / "tool.py").stat().st_ino, (folders[1] / "tool.py").stat().st_ino)

    def test_stdlib_stub_ignores_unrelated_site_hooks(self):
        hooks = self.root / "hooks"
        hooks.mkdir()
        (hooks / "sitecustomize.py").write_text("raise RuntimeError('unrelated site hook')")
        tool = install_python_tool(self.root / "isolated", "import json; print(json.dumps({'fixture': True}))")
        result = self.invoke(tool, env={"PYTHONPATH": str(hooks)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stderr, "")
        self.assertEqual(json.loads(result.stdout), {"fixture": True})

    def test_caller_cleanup_removes_only_its_owned_root(self):
        neighbor = self.root / "retained"
        neighbor.write_text("caller data")
        with tempfile.TemporaryDirectory(dir=self.root) as directory:
            tool = install_python_tool(Path(directory) / "owned", "print('owned')")
            self.assertEqual(self.invoke(tool).stdout, "owned\n")
        self.assertFalse(Path(directory).exists())
        self.assertEqual(neighbor.read_text(), "caller data")

    def test_evidence_driver_missing_repo_keeps_failure_and_command_log(self):
        tool = install_python_tool(self.root / "npm", DRIVER)
        result = self.invoke(tool, "run", "-s", "build", env={"FIXTURE_ROOT": str(self.root)})
        self.assertNotEqual(result.returncode, 0)
        self.assertFalse((self.root / "repo").exists())
        self.assertEqual(json.loads((self.root / "commands.jsonl").read_text()),
                         ["npm", ["run", "-s", "build"]])

    def test_toolchain_driver_retains_extension_namespace(self):
        from scripts.tests.test_local_ci_toolchain import DRIVER as toolchain_driver
        extension = "\n(root / 'extension').write_text(type(root).__name__)\nassert callable(subprocess.run)\n"
        tool = install_python_tool(self.root / "python3", toolchain_driver + extension)
        result = self.invoke(tool, env={"PROBE_ROOT": str(self.root)})
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual((self.root / "extension").read_text(), type(self.root).__name__)

    def test_invalid_override_and_unwritable_layout_fail_before_launch(self):
        with self.assertRaises(ValueError):
            install_python_tool(self.root / "invalid", "pass", python_env="bad; expression")
        with self.assertRaises(FileNotFoundError):
            install_python_tool(self.root / "missing parent/tool", "pass")
        self.assertFalse((self.root / "invalid").exists())


if __name__ == "__main__":
    unittest.main()
