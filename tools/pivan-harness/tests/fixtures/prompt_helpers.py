import json
import os
import runpy
import shutil
import subprocess
import sys
from pathlib import Path

import pytest

PACKAGE = Path(__file__).resolve().parents[2]
ROOT = PACKAGE.parents[1]
FIXTURE = runpy.run_path(str(ROOT / "scripts/tests/test_kanban_session_transition.py"))["canonical_kanban"]


@pytest.fixture
def transition_workspace(tmp_path):
    workspace = tmp_path / "control workspace"
    task = workspace / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    (workspace / "AGENTS.md").write_text("# rules\n")
    (workspace / "README.md").write_text("# tasks\n")
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    record = FIXTURE()
    record["scheduler"].pop("deadline")
    (task / "kanban.json").write_text(json.dumps(record))
    return workspace, task


@pytest.fixture
def installed(tmp_path, transition_workspace):
    package = tmp_path / "package with spaces"
    shutil.copytree(PACKAGE, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    assert not (package / "tests").exists(), "packaged commands must not depend on unshipped tests"
    workspace, task = transition_workspace
    return package, workspace, task


def command(installed, name, *args):
    package, workspace, _ = installed
    env = os.environ.copy()
    env["PIVAN_GUI_PATH"] = str(package / "unavailable-source")
    env["PIVAN_TASK_PATH"] = str(installed[2])
    return subprocess.run(
        [sys.executable, str(package / "cli.py"), "--workspace", str(workspace), name, *map(str, args)],
        cwd=workspace, env=env, text=True, capture_output=True, check=False,
    )
