"""Offline executable coverage of installer-owned Python generation transactions."""
import os
from pathlib import Path
import shlex
import shutil
import subprocess
import sys
import tempfile
import unittest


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
