"""Offline executable coverage of installer-owned Python generation transactions."""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest
from scripts.python_unittest_tier import qualification


ROOT = Path(__file__).resolve().parents[2]
DRIVER = r'''
import os, pathlib, shutil, subprocess, sys
path, *args = sys.argv[1:]
args = [arg for arg in args if arg not in ("-I", "-B")]
root = pathlib.Path(os.environ["FIXTURE_ROOT"])
with (root / "operations").open("a") as log:
    log.write(repr((path, args)) + "\n")
marker = pathlib.Path(path).parent.parent / "healthy"
requirements = root / "pivan-python-requirements.txt"
scenario = os.environ.get("FAIL_STAGE", "")
if args[0] == "-c":
    code = args[1]
    if "import os," in code:
        sys.exit(subprocess.call([sys.executable, "-I", "-B", *args]))
    if "importlib.metadata" in code:
        sys.exit(0 if marker.exists() and marker.read_bytes() == requirements.read_bytes() else 1)
    sys.exit(0)
if args == ["--version"]:
    print("Python 3.12.14")
elif args[:2] == ["-m", "venv"]:
    if scenario == "venv": sys.exit(31)
    target = pathlib.Path(args[2])
    (target / "bin").mkdir()
    shutil.copy2(path, target / "bin/python3")
elif args[:2] == ["-m", "pip"]:
    assert "--isolated" in args and "--no-deps" in args and "--only-binary=:all:" in args
    assert "environments" in path
    if scenario == "pip": sys.exit(32)
    if scenario == "interrupt":
        os.kill(os.getppid(), 15)
        sys.exit(35)
    marker.write_bytes(requirements.read_bytes())
    if scenario == "substitute":
        environments = pathlib.Path(path).parents[2]
        environments.rename(environments.with_name("retained-environments"))
        environments.symlink_to(root / "outside")
elif args[:2] == ["-m", "pytest"]:
    sys.exit(0 if marker.exists() and scenario != "pytest" else 33)
else:
    sys.exit(34)
'''


class TestInstallerPython(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="installer Python ' ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.runtime = self.root / "managed/python"
        self.entry = self.runtime / "bin/python3"
        shutil.copy2(ROOT / "scripts/pivan_managed_layout.sh", self.root)
        shutil.copy2(ROOT / "scripts/pivan_git_tools_setup.sh", self.root)
        shutil.copy2(ROOT / "tools/pivan-harness/managed_tools.py", self.root)
        self.manifest = self.root / "pivan-python-requirements.txt"
        shutil.copy2(ROOT / "scripts/pivan-python-requirements.txt", self.manifest)
        source = (ROOT / "scripts/pivan_prereq_setup.sh").read_text()
        # Keep production functions/argument handling; isolate unrelated host tools.
        self.script = self.root / "setup.sh"
        self.script.write_text(source.split('log "Pivan prerequisite setup starting')[0] + '''
find_harness_python_source() { printf '%s\n' "$FIXTURE_SOURCE"; }
case "$MODE" in
  install) ensure_python3; exit "$FAILED_ACTIONS" ;;
  verify) managed_harness_python_summary ;;
  dry-run) managed_harness_python_summary || true ;;
esac
''')
        driver = self.root / "driver.py"
        driver.write_text(DRIVER)
        self.base = self.root / "base-python"
        self.base.write_text('#!/bin/bash\nexec ' + shlex.quote(sys.executable) + ' ' +
                             shlex.quote(str(driver)) + ' "$0" "$@"\n')
        self.base.chmod(0o755)
        self.env = {k: v for k, v in os.environ.items()
                    if not k.startswith("PIVAN_") and k != "BASH_ENV"}
        self.env.update(FIXTURE_ROOT=str(self.root), FIXTURE_SOURCE=str(self.base),
                        PIVAN_MANAGED_HARNESS_PYTHON=str(self.entry))

    def run_setup(self, mode="install", failure=False, **env):
        result = subprocess.run(["/bin/bash", str(self.script), "--" + mode,
                                 "--log", str(self.root / "setup.log")],
                                env={**self.env, **env}, text=True, capture_output=True)
        self.assertEqual(result.returncode != 0, failure, result.stdout + result.stderr)
        return result.stdout + result.stderr

    def snapshot(self):
        return {str(p.relative_to(self.runtime)): (p.stat().st_mode, p.read_bytes())
                for p in self.runtime.rglob("*") if p.is_file()}

    def test_fresh_install_repeat_verify_and_permissions(self):
        self.run_setup()
        self.assertIn("environments/env.", self.entry.read_text())
        original = self.snapshot()
        self.assertIn("SKIP:", self.run_setup())
        self.assertEqual(original, self.snapshot())
        (self.root / "operations").unlink()
        (self.root / "setup.log").unlink()
        self.run_setup("verify")
        self.run_setup("dry-run")
        self.assertFalse((self.root / "setup.log").exists())
        self.assertEqual(original, self.snapshot())
        operations = (self.root / "operations").read_text()
        self.assertNotIn("'venv'", operations)
        self.assertNotIn("'pip'", operations)
        for path in (self.runtime, *self.runtime.rglob("*")):
            self.assertEqual(path.stat().st_mode & 0o022, 0, path)

    def test_old_python_only_shim_and_missing_dependency_are_repaired(self):
        self.entry.parent.mkdir(parents=True)
        self.entry.write_text('#!/bin/bash\nexec ' + shlex.quote(str(self.base)) + ' "$@"\n')
        self.entry.chmod(0o755)
        self.run_setup("verify", failure=True)
        self.run_setup()
        wrapper = self.entry.read_text()
        next(self.runtime.glob("environments/*/healthy")).unlink()
        self.run_setup()
        self.assertNotEqual(wrapper, self.entry.read_text())
        self.run_setup("verify")

    def test_failed_repair_preserves_entrypoint_and_old_generation(self):
        self.run_setup()
        original = self.snapshot()
        self.manifest.write_text(self.manifest.read_text() + "# revision\n")
        for stage in ("venv", "pip", "pytest", "interrupt"):
            with self.subTest(stage=stage):
                output = self.run_setup(failure=True, FAIL_STAGE=stage)
                self.assertIn("previous entrypoint preserved", output)
                self.assertEqual(original, self.snapshot())
                self.assertEqual(list(self.entry.parent.glob(".python3.*")), [])
        self.run_setup()
        self.run_setup("verify")

    def test_orphan_generation_is_not_selected_and_repair_remains_recoverable(self):
        orphan = self.runtime / "environments/env.interrupted"
        orphan.mkdir(parents=True)
        (orphan / "partial").write_text("interrupted download")
        self.run_setup()
        self.assertNotIn("env.interrupted", self.entry.read_text())
        self.assertTrue((orphan / "partial").exists())
        self.run_setup("verify")

    def test_unsafe_permissions_and_symlink_directories_are_rejected(self):
        self.runtime.mkdir(parents=True)
        self.runtime.chmod(0o777)
        self.run_setup(failure=True)
        self.assertFalse(self.entry.exists())
        self.runtime.chmod(0o755)
        outside = self.root / "outside"
        outside.mkdir()
        (self.runtime / "bin").symlink_to(outside)
        self.run_setup(failure=True)
        self.assertEqual(list(outside.iterdir()), [])

    def test_shared_legacy_parent_is_neither_executed_nor_modified(self):
        legacy = self.root / "usr/local/share"
        old = legacy / "pivan-harness/python/bin/python3"
        old.parent.mkdir(parents=True)
        legacy.chmod(0o775)
        sentinel = legacy / "unrelated"
        sentinel.write_text("keep")
        old.write_text('#!/bin/sh\ntouch ' + shlex.quote(str(self.root / "legacy-executed")) + '\nexit 0\n')
        old.chmod(0o755)
        before = (legacy.stat(), sentinel.read_bytes(), old.read_bytes())
        # Reproduce rejection when the destination still uses the shared parent.
        output = self.run_setup(failure=True, PIVAN_MANAGED_HARNESS_PYTHON=str(old))
        self.assertIn(str(legacy), output)
        self.run_setup()
        self.run_setup()
        after = (legacy.stat(), sentinel.read_bytes(), old.read_bytes())
        self.assertEqual(before, after)
        self.assertFalse((self.root / "legacy-executed").exists())

    def test_unsafe_entrypoint_never_executes_even_in_inspection_modes(self):
        self.entry.parent.mkdir(parents=True)
        sentinel = self.root / "executed"
        self.entry.write_text('#!/bin/sh\ntouch ' + shlex.quote(str(sentinel)) + '\n')
        self.entry.chmod(0o777)
        for mode in ("install", "verify", "dry-run"):
            self.run_setup(mode, failure=mode != "dry-run")
        self.assertFalse(sentinel.exists())
        self.assertEqual(self.entry.stat().st_mode & 0o777, 0o777)

    def test_ancestor_symlink_and_dangling_entry_are_rejected(self):
        outside = self.root / "outside"
        outside.mkdir()
        self.runtime.parent.symlink_to(outside)
        self.run_setup(failure=True)
        self.assertEqual(list(outside.iterdir()), [])
        self.runtime.parent.unlink()
        self.entry.parent.mkdir(parents=True)
        self.entry.symlink_to(outside / "missing")
        self.run_setup(failure=True)
        self.assertTrue(self.entry.is_symlink())
        self.assertEqual(list(outside.iterdir()), [])

    def test_substituted_staging_parent_is_not_executed_or_cleaned(self):
        outside = self.root / "outside"
        outside.mkdir()
        sentinel = outside / "keep"
        sentinel.write_text("unchanged")
        output = self.run_setup(failure=True, FAIL_STAGE="substitute")
        self.assertIn("symlink", output)
        self.assertEqual(list(outside.iterdir()), [sentinel])
        self.assertEqual(sentinel.read_text(), "unchanged")
        self.assertFalse(self.entry.exists())

    def test_package_layout_rejects_payload_links_without_repair(self):
        managed = self.root / "Library/Pivan"
        payload = managed / "harness/runtime"
        payload.mkdir(parents=True)
        outside = self.root / "outside"
        outside.mkdir()
        (payload / "agent").symlink_to(outside)
        result = subprocess.run(["/bin/bash", "-c", 'source "$1"; pivan_prepare_install_layout "$2"',
                                 "guard", str(self.root / "pivan_managed_layout.sh"), str(managed)],
                                env=self.env, text=True, capture_output=True)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn(str(payload / "agent"), result.stderr)
        self.assertEqual(list(outside.iterdir()), [])

    def test_privileged_owner_and_sticky_rejection_with_simulated_metadata(self):
        # Only metadata/EUID are simulated; no root execution or host mutation.
        guard = (self.root / "pivan_managed_layout.sh").read_text().replace('$EUID', '${FIXTURE_UID}')
        script = self.root / "root-guard.sh"
        script.write_text(guard + '\npivan_path_metadata() { printf "%s\\n" "$FIXTURE_METADATA"; }\npivan_check_node "$1"\n')
        for metadata, success in (("501 775", False), ("501 755", False), ("0 1777", False), ("0 755", True)):
            result = subprocess.run(["/bin/bash", str(script), str(self.root)],
                                    env={**self.env, "FIXTURE_UID": "0", "FIXTURE_METADATA": metadata},
                                    text=True, capture_output=True)
            self.assertEqual(result.returncode == 0, success, result.stderr)

    @qualification
    @unittest.skipUnless(os.environ.get("PIVAN_INSTALLER_SMOKE_PYTHON"), "opt-in real Python 3.12 / PyPI smoke")
    def test_native_python_pytest_install_upgrade_repair(self):
        self.env["FIXTURE_SOURCE"] = os.environ["PIVAN_INSTALLER_SMOKE_PYTHON"]
        legacy = self.root / "usr/local/share"
        legacy.mkdir(parents=True)
        legacy.chmod(0o775)
        (legacy / "unrelated").write_text("retained")
        before = legacy.stat()
        self.run_setup()
        wrapper = self.entry.read_bytes()
        self.assertIn("SKIP:", self.run_setup())
        self.assertEqual(self.entry.read_bytes(), wrapper)
        self.run_setup("verify")
        self.run_setup("dry-run")
        passing = self.root / "test_pass.py"
        passing.write_text("def test_pass(): assert True\n")
        failing = self.root / "test_fail.py"
        failing.write_text("def test_fail(): assert False\n")
        for file, expected in ((passing, 0), (failing, 1)):
            result = subprocess.run([str(self.entry), "-I", "-B", "-m", "pytest", "-q", "-p", "no:cacheprovider", "-n", "2", "--max-worker-restart=0", str(file)],
                                    env=self.env, text=True, capture_output=True)
            self.assertEqual(result.returncode, expected, result.stdout + result.stderr)
        generation = next(self.runtime.glob("environments/env.*"))
        config = generation / "pyvenv.cfg"
        config.write_text(config.read_text().replace("include-system-site-packages = false", "include-system-site-packages = true"))
        self.run_setup()
        self.assertNotEqual(self.entry.read_bytes(), wrapper)
        self.run_setup("verify")
        self.assertEqual(legacy.stat(), before)
        self.assertEqual((legacy / "unrelated").read_text(), "retained")

    def test_missing_manifest_and_nonmutating_unhealthy_modes(self):
        self.manifest.unlink()
        self.run_setup("verify", failure=True)
        self.run_setup("dry-run")
        self.assertFalse(self.runtime.exists())
        self.assertFalse((self.root / "setup.log").exists())
        self.run_setup(failure=True)
        self.assertFalse(self.entry.exists())


if __name__ == "__main__":
    unittest.main()
