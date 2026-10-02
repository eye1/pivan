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
    (workspace / ".agents/skills/rh-task/SKILL.md").write_text("old guidance")
    result = drift(workspace)
    assert result.returncode != 0
    assert "AGENTS.md" in result.stdout
    assert ".agents/skills/rh-task/SKILL.md" in result.stdout


def test_current_guidance_routes_preserve_profile_authority_and_cleanup():
    skill = (SCAFFOLD / ".agents/skills/rh-task/SKILL.md").read_text()
    lifecycle = (SCAFFOLD / ".agents/skills/rh-task/task-lifecycle.md").read_text()
    sweep = (SCAFFOLD / ".agents/skills/rh-task/task-state.md").read_text()
    for obligation in (
        "Fresh creation uses schema3/journal2",
        "historical schema1/2/journal1 artifacts remain readable, not executable",
        "in-flight older workers retain their installed-profile restrictions",
        "Never invent missing Kanban metadata",
        "Stop/Pause allows observational non-working declarations only",
        "Current writer ownership is separate from observation provenance",
        "final validation and smoke are distinct per repo",
        "Missing required references/capability blocks the dependent action",
    ):
        assert obligation in skill
    assert "taskRecover: 2" not in skill
    for text in (lifecycle, sweep):
        assert "source" in text and "aliases" in text
        assert "finalizer" in text and "acknowledgment" in text
        assert "non-Kanban/historical" in text
    assert "Source evidence retained through close" in lifecycle
    assert "Only after successful finalization" in lifecycle
    assert "genuinely no-source" in lifecycle
    assert "link the new version" not in lifecycle
    assert "Preserve prior trace history" in lifecycle


def test_schema_packet_test_integrity_and_async_guidance_are_consistent():
    successors = (ROOT / "docs/task-successors.md").read_text()
    state = (ROOT / "docs/task-state.md").read_text()
    dispatcher = (SCAFFOLD / ".agents/prompts/kanban-dispatcher.md").read_text()
    clean = (SCAFFOLD / ".agents/skills/clean-code/SKILL.md").read_text()
    git = (SCAFFOLD / ".agents/skills/rh-gh-git/SKILL.md").read_text()
    assert "full schema-v1" not in successors
    assert "schema3/journal2" in successors and "complete canonical" in successors
    assert "emptyKanbanMetadata" in successors
    assert "Scripts own evidence recording, optional child check execution" in state
    assert "Native owns actual worker identity, connection, Start/Resume/Stop and consent" in state
    assert "/tech-spec.md when applicable" in dispatcher
    assert "Spec-absent legacy/exempt" in dispatcher
    assert "Explicit existing packet prerequisites remain binding" in dispatcher
    assert "Fix or quarantine" not in clean
    assert "preserving assertions and coverage" in clean
    assert "never skip/quarantine tests" in clean
    assert "run_in_background" not in git and "sleep 30" not in git
    assert "Explicit hosted-CI gates retain their own" in git
    assert "Known failures, unregistered coverage" in git
