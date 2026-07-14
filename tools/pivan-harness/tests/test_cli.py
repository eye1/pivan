from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path


PACKAGE = Path(__file__).resolve().parents[1]
CLI = PACKAGE / "cli.py"


def workspace(root: Path) -> Path:
    (root / "epics").mkdir(parents=True)
    (root / "AGENTS.md").write_text("# rules\n")
    (root / "README.md").write_text("# tasks\n")
    return root


def run(*args: str, cwd: Path | None = None, env: dict[str, str] | None = None):
    return subprocess.run(
        [sys.executable, str(CLI), *args],
        cwd=cwd,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def test_version_and_doctor_report_runtime(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    result = run("--workspace", str(ws), "doctor", "--json")

    assert result.returncode == 0, result.stderr
    report = json.loads(result.stdout)
    assert report["runtimeAvailable"] is True
    assert report["workspace"] == str(ws)
    assert report["version"] != "unknown"


def test_cwd_workspace_discovery_and_dispatch_exit_code(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    nested = ws / "epics" / "E0001-test"
    nested.mkdir()
    result = run("checklist", "verify", "missing.md", cwd=nested)

    assert result.returncode == 1
    assert "missing.md" in result.stderr


def test_explicit_workspace_wins_over_environment(tmp_path: Path):
    explicit = workspace(tmp_path / "explicit")
    other = workspace(tmp_path / "other")
    env = os.environ.copy()
    env["KM_REPO_TASKS_ROOT"] = str(other)
    result = run("--workspace", str(explicit), "doctor", "--json", env=env)

    assert json.loads(result.stdout)["workspace"] == str(explicit)


def test_copied_package_runs_without_source_checkout(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    (copied / "VERSION").write_text("9.9.9\n")
    ws = workspace(tmp_path / "workspace")
    result = subprocess.run(
        [sys.executable, str(copied / "cli.py"), "--workspace", str(ws), "--version"],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0
    assert result.stdout.strip() == "pivan-harness 9.9.9"


def test_run_rejects_runtime_path_escape(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    result = run("--workspace", str(ws), "run", "../cli.py")

    assert result.returncode != 0
    assert "escapes package root" in result.stderr
