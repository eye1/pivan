from pathlib import Path
import re
import subprocess
import sys
import unittest

from scripts.tests import test_local_ci_toolchain as fixtures


ROUTING_KEYS = (
    "PIVAN_WORKSPACE_ROOT", "PIVAN_WORKTREE_ROOT", "PIVAN_REPOSITORIES_ROOT", "PIVAN_MANAGED_GIT_TOOLS_ROOT",
    "PIVAN_TASK_PATH", "PIVAN_TASK_SCRATCH", "PIVAN_EPIC_PATH", "PIVAN_EPIC_ID", "PIVAN_REPO_NAME",
    "PIVAN_REPO_PATH", "PIVAN_GUI_PATH", "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL",
    "PIVAN_HARNESS_PYTHON", "PIVAN_HARNESS_RUNTIME_ROOT", "PIVAN_HARNESS_PACKAGE_ROOT",
    "PIVAN_SOURCE_REPO", "PIVAN_SOURCE_WORKTREE", "PIVAN_SOURCE_REPO_COUNT",
    "PIVAN_SOURCE_REPO_1_NAME", "PIVAN_SOURCE_REPO_999_WORKTREE",
    "PIVAN_SOURCE_FUTURE_ROUTING_KEY", "BASH_ENV",
)


class TestLocalCiEnvironment(unittest.TestCase):
    setUp = fixtures.TestLocalCiToolchain.setUp
    executable = fixtures.TestLocalCiToolchain.executable
    run_ci = fixtures.TestLocalCiToolchain.run_ci
    commands = fixtures.TestLocalCiToolchain.commands
    assert_no_heavy_work = fixtures.TestLocalCiToolchain.assert_no_heavy_work

    def test_nested_boundary_clears_routing_preserves_controls_and_parent(self):
        script = (self.repo / "scripts/local-full-ci.sh").read_text()
        functions = []
        for name in ("clear_pivan_session_context", "run_isolated_pivan_root_tests"):
            match = re.search(r"^" + name + r"\(\) \{\n.*?^\}", script, re.M | re.S)
            if match:
                functions.append(match.group(0))
        hook = self.root / "session hook.sh"
        hook.write_text("export PIVAN_SOURCE_REPO_999_WORKTREE='reinjected'\n")
        controls = dict(PATH=self.env["PATH"], TMPDIR=str(self.root),
                        RUSTC="compiler with spaces", RUSTDOC="docs with spaces",
                        RUSTC_WRAPPER="cache wrapper", CARGO_TARGET_DIR="target with spaces",
                        UDEPS_TOOLCHAIN="nightly-custom", PIVAN_BUILD_SENTINEL="keep me",
                        UNRELATED_SENTINEL="keep this too")
        env = {**self.env, **dict.fromkeys(ROUTING_KEYS, "stale context"),
               **controls, "BASH_ENV": str(hook)}
        probe = self.root / "environment.py"
        probe.write_text(
            "import os, subprocess, sys\n"
            f"keys = {ROUTING_KEYS!r}\ncontrols = {controls!r}\n"
            "assert not {k: os.environ[k] for k in keys if k in os.environ}\n"
            "assert all(os.environ[k] == v for k, v in controls.items())\n"
            "subprocess.run(['/bin/bash', '-c', 'test -z \"${BASH_ENV+x}\" && "
            "test -z \"${PIVAN_SOURCE_REPO_999_WORKTREE+x}\"'], check=True)\n"
            "child = dict(os.environ, PIVAN_SOURCE_REPO_999_WORKTREE='test-owned', "
            "PIVAN_HARNESS_PYTHON=sys.executable)\n"
            "subprocess.run(['/bin/bash', '-c', 'test \"$PIVAN_SOURCE_REPO_999_WORKTREE\" = test-owned "
            "&& test -x \"$PIVAN_HARNESS_PYTHON\"'], env=child, check=True)\n"
        )
        shell = "\n".join(functions) + '\nrun_isolated_pivan_root_tests "$1" "$2"\n'
        shell += 'test "$PIVAN_SOURCE_REPO_999_WORKTREE" = reinjected\n'
        shell += 'test "$PIVAN_HARNESS_PYTHON" = "stale context"\n'
        result = subprocess.run(["/bin/bash", "-ec", shell, "probe", sys.executable, str(probe)],
                                env=env, text=True, capture_output=True)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
        failed = subprocess.run(["/bin/bash", "-ec", "\n".join(functions) +
                                 "\nrun_isolated_pivan_root_tests /bin/bash -c 'exit 37'"], env=env)
        self.assertEqual(failed.returncode, 37)
        self.assertEqual(env["PIVAN_SOURCE_REPO_999_WORKTREE"], "stale context")

    def test_git_adapter_executes_after_real_ci_boundary_scrubs_routing(self):
        import importlib.util
        policy = Path(__file__).resolve().parents[2] / "tools/pivan-harness/managed_tools.py"
        spec = importlib.util.spec_from_file_location("managed_tools", policy)
        tools = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(tools)
        adapters, old, compatible = (self.root / name for name in ("adapters", "old", "compatible"))
        for path in (adapters, old, compatible):
            path.mkdir()
        self.executable(old / "git", '#!/bin/sh\necho "git version 2.24.3"\n')
        self.executable(compatible / "git", '#!/bin/sh\nif [ "$1" = --version ]; then echo "git version 2.55.0"; else echo selected-compatible-git; fi\n')
        self.executable(old / "node", '#!/bin/sh\necho original-node\n')
        tools.write_adapters(adapters, policy, sys.executable, self.root / "absent")
        script = (self.repo / "scripts/local-full-ci.sh").read_text()
        functions = [re.search(r"^" + name + r"\(\) \{\n.*?^\}", script, re.M | re.S).group(0)
                     for name in ("clear_pivan_session_context", "run_isolated_pivan_root_tests")]
        shell = "\n".join(functions) + "\nrun_isolated_pivan_root_tests /bin/bash -c 'git child; node --version; test -z \"${PIVAN_SOURCE_WORKTREE+x}\"'\n"
        env = {**self.env, "PATH": f"{adapters}:{old}:{compatible}:" + self.env["PATH"],
               "PIVAN_SOURCE_WORKTREE": "must-not-leak"}
        result = subprocess.run(["/bin/bash", "-ec", shell], env=env, text=True, capture_output=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(result.stdout.splitlines(), ["selected-compatible-git", "original-node"])

    def test_missing_or_broken_pytest_fails_before_any_expensive_stage(self):
        for profile in ("harness", "full"):
            for scenario in ("missing-pytest", "broken-pytest"):
                with self.subTest(profile=profile, scenario=scenario):
                    self.run_ci(profile=profile, scenario=scenario, success=False)
                    probes = [c["args"][2:] for c in self.commands() if c["args"][:2] == ["-m", "pytest"]]
                    self.assertEqual(probes, [["--version"]])
                    self.assert_no_heavy_work()
                    self.assertFalse(any(c["name"] == "rustup" for c in self.commands()))
                    (self.root / "commands.jsonl").unlink()

    def test_missing_or_broken_xdist_fails_actionably_before_expensive_work(self):
        for scenario in ("missing-xdist", "broken-xdist"):
            with self.subTest(scenario=scenario):
                self.run_ci(profile="harness", scenario=scenario, success=False)
                self.assert_no_heavy_work()
                probes = [c for c in self.commands() if c["name"] == "python3" and c["args"][:2] == ["-m", "pytest"]]
                self.assertEqual([c["args"][2:] for c in probes], [["--version"], ["--help"]])
                (self.root / "commands.jsonl").unlink()

    def test_non_pytest_profiles_do_not_acquire_prerequisite(self):
        for profile in ("frontend", "rust", "harness", "full", "none", "exempt"):
            for tier in ("fast", "final"):
                if tier == "final" and profile in ("harness", "full"):
                    continue
                with self.subTest(profile=profile, tier=tier):
                    self.env.update(PROFILE=profile, SCENARIO="missing-pytest")
                    result = subprocess.run(["/bin/bash", "scripts/local-full-ci.sh", "--" + tier],
                                            cwd=self.repo, env=self.env, text=True, capture_output=True)
                    unsupported_shell = not fixtures.BASH_32 and profile in ("harness", "full")
                    self.assertEqual(result.returncode, int(unsupported_shell), result.stdout + result.stderr)
                    calls = self.commands()
                    self.assertTrue(any(c["args"][:1] == ["scripts/local_full_ci_applicability.py"] for c in calls))
                    self.assertFalse(any(c["args"][:2] == ["-m", "pytest"] for c in calls))
                    (self.root / "commands.jsonl").unlink()

    def test_managed_selection_defeats_old_ambient_python_and_preserves_nested_boundary(self):
        managed = self.root / "managed Python"
        self.executable(managed, '#!/bin/bash\nexec "$PROBE_PYTHON" "$0.py" python3 "$@"\n')
        Path(str(managed) + ".py").write_text(fixtures.DRIVER)
        self.executable(self.bin / "python3", '#!/bin/bash\necho ambient-old-python >&2\nexit 89\n')
        output = self.run_ci(profile="harness", scenario="failing-pytest", success=False,
                             PIVAN_HARNESS_PYTHON=str(managed))
        self.assertNotIn("ambient-old-python", output)
        self.assertEqual(self.last_result.returncode, 1)
        probes = [c for c in self.commands() if c["args"][:2] == ["-m", "pytest"]]
        self.assertEqual(len(probes), 3)
        self.assertEqual([probe["args"][2:] for probe in probes], [
            ["--version"], ["--help"],
            ["tools/pivan-harness/tests", "-q", "-n", "8", "--dist=worksteal", "-o", "faulthandler_timeout=120",
             "@scripts/script-tests.txt"],
        ])
        self.assertTrue(all(probe["python"] == probes[0]["python"] for probe in probes))
        self.assertTrue(all(not c["routing"] for c in self.commands()))

    def test_managed_adapter_does_not_reenter_test_owned_bash_env(self):
        managed = self.root / "managed Python"
        self.executable(managed, '#!/bin/sh\nexec "$PROBE_PYTHON" "$0.py" python3 "$@"\n')
        hook = self.root / "test-owned hook.sh"
        hook.write_text(
            'export HOOK_DEPTH=$((${HOOK_DEPTH:-0} + 1))\n'
            'if [ "$HOOK_DEPTH" -gt 1 ]; then echo recursive-python-adapter >&2; exit 72; fi\n'
            'python3 -c "pass"\n'
        )
        Path(str(managed) + ".py").write_text(fixtures.DRIVER + '''
if args == ["scripts/collect_release_note_fragments.py", "--check"]:
    # Mirrors Rust shell-context tests: a fixture hook itself invokes Python.
    child = dict(os.environ, BASH_ENV=os.environ["FIXTURE_HOOK"])
    sys.exit(subprocess.call(["/bin/bash", "-ec", "true"], env=child))
''')
        self.run_ci(profile="exempt", PIVAN_HARNESS_PYTHON=str(managed), FIXTURE_HOOK=str(hook))
        self.assertTrue(any(c["args"] == ["scripts/collect_release_note_fragments.py", "--check"] for c in self.commands()))

    def test_missing_managed_path_never_falls_back(self):
        self.run_ci(profile="full", success=False, PIVAN_HARNESS_PYTHON=str(self.root / "missing"))
        self.assertFalse((self.root / "commands.jsonl").exists())

    def test_managed_missing_pytest_reports_installer_repair_and_exempt_skips_probe(self):
        self.run_ci(profile="full", scenario="missing-pytest", success=False,
                    PIVAN_HARNESS_PYTHON=str(self.bin / "python3"))
        self.assert_no_heavy_work()
        (self.root / "commands.jsonl").unlink()
        self.run_ci(profile="exempt", scenario="missing-pytest",
                    PIVAN_HARNESS_PYTHON=str(self.bin / "python3"))
        self.assertFalse(any(c["args"][:2] == ["-m", "pytest"] for c in self.commands()))

    def test_healthy_probe_and_failing_suite_use_same_python_without_session_context(self):
        self.env.update(dict.fromkeys(ROUTING_KEYS, "stale context"))
        hook = self.root / "runner hook.sh"
        hook.write_text("export PIVAN_SOURCE_REPO_999_WORKTREE='reinjected'\n")
        self.run_ci(profile="harness", scenario="failing-pytest", success=False,
                             BASH_ENV=str(hook), PIVAN_BUILD_SENTINEL="preserved",
                             PIVAN_HARNESS_PYTHON=str(self.bin / "python3"))
        commands = self.commands()
        probes = [c for c in commands if c["args"][:2] == ["-m", "pytest"]]
        self.assertEqual([c["args"][2:] for c in probes],
                         [["--version"], ["--help"], ["tools/pivan-harness/tests", "-q", "-n", "8", "--dist=worksteal", "-o",
                                                     "faulthandler_timeout=120", "@scripts/script-tests.txt"]])
        self.assertEqual(probes[0]["python"], probes[1]["python"])
        for command in commands:
            self.assertFalse(set(ROUTING_KEYS) & set(command["routing"]))
            self.assertEqual(command["sentinel"], "preserved")


    def test_operator_wording(self):
        for profile, scenario, env, expected in (
            ("harness", "missing-pytest", {}, ("Missing or unusable Python module: pytest",)),
            ("harness", "missing-xdist", {}, ("Missing or unusable pytest-xdist plugin", "portable harness tests require pytest -n 8",
                                              "installer/pivan-python-requirements.txt")),
            ("full", "", {"PIVAN_HARNESS_PYTHON": str(self.root / "missing")}, ("Managed Python is unavailable",)),
            ("full", "missing-pytest", {"PIVAN_HARNESS_PYTHON": str(self.bin / "python3")},
             ("Repair the installer-managed Python/pytest",)),
        ):
            with self.subTest(scenario=scenario or "managed-missing"):
                output = self.run_ci(profile=profile, scenario=scenario, success=False, **env)
                for action in expected:
                    self.assertIn(action, output)
                if "PIVAN_HARNESS_PYTHON" in env:
                    self.assertNotIn("pip install", output)
                (self.root / "commands.jsonl").unlink(missing_ok=True)


if __name__ == "__main__":
    unittest.main()
