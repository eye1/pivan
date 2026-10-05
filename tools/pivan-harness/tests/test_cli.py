from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

import pytest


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
    assert report["python"] == sys.executable
    assert report["pythonMinimum"] == "3.9"
    assert report["pythonSupported"] is True


def test_cwd_workspace_discovery_and_dispatch_exit_code(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    nested = ws / "epics" / "E0001-test"
    nested.mkdir()
    result = run("checklist", "verify", "missing.md", cwd=nested)

    assert result.returncode == 1
    assert "missing.md" in result.stderr


def test_checklist_item_operations_route_through_source_and_copied_package(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    for package in (PACKAGE, copied):
        ws = workspace(tmp_path / ("source-ws" if package == PACKAGE else "copied-ws"))
        task = ws / "epics" / "E0005-test" / "T0001-test"
        task.mkdir(parents=True)
        checklist = task / "checklist.md"
        content = ("# Task T0001 — Test\n## Status: 🟡 In progress\n**Epic:** E0005-test\n"
                   "## Goal\nCLI test.\n## Phases\n### Phase A\n- [ ] First\n- [ ] Second\n")
        checklist.write_text(content)
        def invoke(*args):
            return subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                                   "checklist", *args], capture_output=True, text=True)
        listed = invoke("list", str(checklist))
        assert listed.returncode == 0, listed.stderr
        assert "A/1 [ ] - [ ] First" in listed.stdout
        assert checklist.read_text() == content
        checked = invoke("check", str(checklist), "A/2")
        assert checked.returncode == 0, checked.stderr
        assert "A/2 changed: - [ ] Second" in checked.stdout
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")
        invalid = invoke("check", str(checklist), "A/1", "A/3")
        assert invalid.returncode == 1 and invalid.stdout == ""
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")
        # Ordinary dispatcher identity guard stays ahead of the new writer.
        (ws / "epics" / "E0005-test" / "T10000-unsafe").mkdir()
        rejected = invoke("check", str(checklist), "A/1")
        assert rejected.returncode == 1 and rejected.stdout == ""
        assert "T10000" in rejected.stderr
        assert checklist.read_text() == content.replace("- [ ] Second", "- [x] Second")


def test_explicit_workspace_wins_over_environment(tmp_path: Path):
    explicit = workspace(tmp_path / "explicit")
    other = workspace(tmp_path / "other")
    env = os.environ.copy()
    env["PIVAN_WORKSPACE_ROOT"] = str(other)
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


def test_copied_package_discovers_validation_only_kanban_command(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")

    validator = subprocess.run(
        [
            sys.executable,
            str(copied / "cli.py"),
            "--workspace",
            str(ws),
            "kanban-json-validate",
            str(ws),
        ],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )
    help_result = subprocess.run(
        [sys.executable, str(copied / "cli.py"), "--help"],
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert validator.returncode == 0, validator.stderr
    assert "files: 0" in validator.stdout
    assert help_result.returncode == 0, help_result.stderr
    assert "kanban-json-validate" in help_result.stdout
    assert "task-source-setup" in help_result.stdout
    assert "kanban-json-migrate" not in help_result.stdout
    assert "migrate-task-ids" not in help_result.stdout
    assert not (copied / "runtime/agent/rh-migrate-task-ids.py").exists()
    assert not (copied / "runtime/agent/task_id_migration.py").exists()


def test_trace_help_is_discoverable_from_source_dispatcher(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")

    result = run("--workspace", str(ws), "trace", "--help")

    assert result.returncode == 0, result.stderr
    assert "append" in result.stdout
    assert "pivan-harness trace" in result.stdout


def test_create_epic_help_is_discoverable_from_source_dispatcher(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")

    result = run("--workspace", str(ws), "create-epic", "--help")

    assert result.returncode == 0, result.stderr
    assert "--goal-file" in result.stdout
    assert "--repo-catalog-file" in result.stdout
    assert "--json" in result.stdout


def test_copied_package_dispatches_trace_append_without_source_checkout(tmp_path: Path):
    copied = tmp_path / "installed" / "pivan-harness"
    shutil.copytree(PACKAGE, copied, ignore=shutil.ignore_patterns("__pycache__", ".pytest_cache"))
    ws = workspace(tmp_path / "workspace")
    trace = ws / "epics" / "E0001-test" / "T0001-test" / "trace.md"
    trace.parent.mkdir(parents=True)
    trace.write_text("# Trace\n", encoding="utf-8")

    result = subprocess.run(
        [
            sys.executable,
            str(copied / "cli.py"),
            "--workspace",
            str(ws),
            "trace",
            "append",
            str(trace),
            "--bullet",
            "installed-style append",
        ],
        cwd=tmp_path,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )

    assert result.returncode == 0, result.stderr
    assert "- installed-style append\n" in trace.read_text(encoding="utf-8")


def test_generic_task_worktree_dispatch_uses_app_owned_root(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    home = tmp_path / "home with spaces"
    home.mkdir()
    env = os.environ.copy()
    env["HOME"] = str(home)
    env["PIVAN_WORKSPACE_ROOT"] = str(ws)
    env["PIVAN_REPOSITORIES_ROOT"] = str(home / "Library/Application Support/com.pivan.app/repositories")
    env["PIVAN_WORKTREE_ROOT"] = str(home / "Library/Application Support/com.pivan.app/worktrees")
    result = run(
        "--workspace",
        str(ws),
        "task-worktree",
        "--repo",
        "km-payment",
        "--task",
        "T0001-generic-create",
        "--harness-root",
        str(ws),
        "--repositories-root",
        str(home / "Library/Application Support/com.pivan.app/repositories"),
        "--root",
        str(home / "Library/Application Support/com.pivan.app/worktrees"),
        "--dry-run",
        env=env,
    )

    assert result.returncode == 0, result.stderr
    expected = home / "Library/Application Support/com.pivan.app/worktrees/km-payment/t0001-generic-create"
    assert str(expected) in result.stdout
    assert "repos/_worktrees" not in result.stdout
    assert "Would ensure Spotlight marker" in result.stdout


def test_dispatch_exports_selected_python_to_helpers(tmp_path: Path):
    helper = PACKAGE / "runtime" / "agent" / "print-selected-python.py"
    helper.write_text(
        "import os\n"
        "import sys\n"
        "print(os.environ.get('PIVAN_HARNESS_PYTHON'))\n"
        "print(sys.executable)\n",
        encoding="utf-8",
    )
    try:
        ws = workspace(tmp_path / "workspace")
        result = run("--workspace", str(ws), "run", "agent/print-selected-python.py")
    finally:
        helper.unlink(missing_ok=True)

    assert result.returncode == 0, result.stderr
    assert result.stdout.splitlines() == [sys.executable, sys.executable]


@pytest.mark.parametrize("layout", ["source", "installed"])
def test_shell_dispatch_pins_selected_python_under_hostile_path(tmp_path: Path, layout):
    # Disposable layouts avoid writing helpers into the checkout or installed app.
    package = tmp_path / layout / "harness package"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__"))
    if layout == "installed":
        (package / "VERSION").write_text("9.9.9\n")
    helper = package / "runtime/agent/selected-python.sh"
    helper.write_text('#!/bin/bash\nexec /bin/bash -c \'exec python3 -c "import json, os, sys; print(json.dumps([sys.executable, os.environ[\\\"PIVAN_HARNESS_PYTHON\\\"], sys.argv[1:]])); sys.exit(17)" "$@"\' nested "$@"\n')
    poison = tmp_path / "ambient bin"
    poison.mkdir()
    marker = poison / "called"
    (poison / "python3").write_text(f'#!/bin/sh\n: > "{marker}"\nexit 91\n')
    (poison / "python3").chmod(0o755)
    env = dict(os.environ, PATH=str(poison) + os.pathsep + os.environ.get("PATH", ""),
               VIRTUAL_ENV=str(poison), PIVAN_HARNESS_PYTHON="/ignored-caller-selection")
    ws = workspace(tmp_path / "workspace")
    args = ["space value", "quotes'\"", "", "$HOME; $(false)"]
    result = subprocess.run([sys.executable, str(package / "cli.py"), "--workspace", str(ws),
                             "run", "agent/selected-python.sh", *args],
                            env=env, capture_output=True, text=True, timeout=20)
    assert result.returncode == 17, result.stderr
    assert json.loads(result.stdout) == [sys.executable, sys.executable, args]
    assert not marker.exists()


def test_run_rejects_runtime_path_escape(tmp_path: Path):
    ws = workspace(tmp_path / "workspace")
    result = run("--workspace", str(ws), "run", "../cli.py")

    assert result.returncode != 0
    assert "escapes package root" in result.stderr
