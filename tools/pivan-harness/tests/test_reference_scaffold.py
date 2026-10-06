"""Retiring package references must not weaken unrelated scaffold drift checks."""
from __future__ import annotations

import shutil
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[3]
SCAFFOLD = ROOT / "src-tauri/workspace-scaffold"


def drift(workspace):
    return subprocess.run(
        [sys.executable, str(ROOT / "scripts/check_workspace_scaffold_drift.py"),
         "--workspace-root", str(workspace), "--scaffold-root", str(SCAFFOLD)],
        capture_output=True, text=True,
    )


def test_retired_docs_absent_or_customized_are_not_required_drift(tmp_path):
    workspace = tmp_path / "workspace"
    shutil.copytree(SCAFFOLD, workspace)
    assert not (workspace / "docs").exists()
    assert drift(workspace).returncode == 0
    (workspace / "docs").mkdir()
    for name in ("project.md", "kanban.schema.json", "checklist-schema.md"):
        (workspace / "docs" / name).write_text("customized content")
    assert drift(workspace).returncode == 0
    assert all(path.read_text() == "customized content" for path in (workspace / "docs").iterdir())
    (workspace / "AGENTS.md").unlink()
    skill = workspace / ".agents/skills/rh-task/SKILL.md"
    skill.parent.mkdir(parents=True)
    skill.write_text("old customized guidance")
    assert not (workspace / ".agents/commands").exists()
    (workspace / ".agents/commands").mkdir()
    (workspace / ".agents/commands/rh-hygiene.md").write_text("old retained command")
    result = drift(workspace)
    assert result.returncode != 0
    assert "AGENTS.md" in result.stdout
    assert "Changed scaffold-owned files:" not in result.stdout
    assert (workspace / ".agents/commands/rh-hygiene.md").read_text() == "old retained command"
    assert skill.read_text() == "old customized guidance"
    assert not (workspace / ".agents/skills/bash-cli").exists()
