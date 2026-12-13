from __future__ import annotations
from pathlib import Path

import pytest
import task_finalize as mod
from fixtures.task_completion_workspace import make_workspace as make_workspace
from harness_kit import HARNESS_ROOT as HARNESS_ROOT, build_epic, build_task, write_raw

ROOT = Path(__file__).resolve().parents[4]


def add_dependent_task(root, *, epic_slug="E9998-dependent", task_dir_name="T0123-dependent", status="🔴 Blocked",
                       progress="□□□□□□□□□□   0%", blockers=None, notes="Dependent notes.", malformed_index=False):
    epic = build_epic(root, epic_slug)
    task = build_task(epic / task_dir_name, title="Dependent", status=status, progress=progress,
                      blocked_by=blockers or (), items=((" ", "Dependent work."),), notes=notes)
    if malformed_index:
        write_raw(epic / "INDEX.md", "# Broken dependent index\n")
    return task


def finish(task, **kwargs):
    return mod.finalize(mod.resolve_context(task), close_authorized=True, current_owner="tester", **kwargs)


@pytest.mark.parametrize("kanban", [False, True])
@pytest.mark.parametrize("phase_box", ["x", " ", "-"])
def test_completion_is_attributed_without_certifying_checkbox_work(tmp_path, kanban, phase_box):
    task = make_workspace(tmp_path, kanban=kanban, phase_box=phase_box)
    result = finish(task, judgment="Accept this lifecycle disposition; unfinished work remains separately recorded.")
    assert result.outcome == "finalized", result.blockers
    assert result.accepted_by == "tester" and result.lifecycle_persisted
    assert "accepted by tester" in (task / "checklist.md").read_text()
    assert f"[{phase_box}] Fixture work complete" in (task / "checklist.md").read_text()
    assert "✅ Done" in (task.parent / "INDEX.md").read_text()
    assert not (task / ".lock").exists()
    assert (task / "kanban.json").exists() == kanban


@pytest.mark.parametrize("fault", ["owner", "schema", "checklist", "authorization", "symlink"])
def test_prewrite_refusals_preserve_all_lifecycle_bytes(tmp_path, fault):
    task = make_workspace(tmp_path)
    if fault == "owner":
        (task / ".lock").write_text('{"owner":"foreign"}')
    elif fault == "schema":
        (task / "kanban.json").write_text('{"schemaVersion":999}')
    elif fault == "checklist":
        (task / "checklist.md").write_text("# unsupported\n")
    elif fault == "symlink":
        (task / "kanban.json").rename(tmp_path / "target.json")
        (task / "kanban.json").symlink_to(tmp_path / "target.json")
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    result = mod.finalize(mod.resolve_context(task), close_authorized=fault != "authorization", current_owner="tester")
    assert result.outcome in {"blocked", "failed", "needs-operator"}
    assert not result.lifecycle_persisted
    assert before == {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}


@pytest.mark.parametrize("remaining,status", [(False, "🟡 Not started"), (True, "🔴 Blocked")])
def test_dependent_unblock_is_scoped_and_preserves_other_owners(tmp_path, remaining, status):
    task = make_workspace(tmp_path)
    blockers = ["E9999/T0999 — prerequisite"] + (["E9998/T0998 — other work"] if remaining else [])
    dependent = add_dependent_task(tmp_path, blockers=blockers, notes="Historical E9999/T0999 remains.")
    (dependent / ".lock").write_text('{"owner":"another-worker"}')
    assert finish(task).outcome == "finalized"
    text = (dependent / "checklist.md").read_text()
    assert "Blocked by: E9999/T0999" not in text
    assert "Historical E9999/T0999 remains." in text
    assert f"## Status: {status}" in text
    assert (dependent / ".lock").read_text() == '{"owner":"another-worker"}'
    before = (dependent / "checklist.md").read_bytes()
    assert finish(task).outcome == "finalized"
    assert (dependent / "checklist.md").read_bytes() == before


@pytest.mark.parametrize("tail", ["index", "dependent", "registration"])
def test_partial_tail_retains_lifecycle_and_owned_lock(tmp_path, monkeypatch, tail):
    task = make_workspace(tmp_path, malformed_index=tail == "index")
    if tail == "dependent":
        add_dependent_task(tmp_path, blockers=["E9999/T0999 — prerequisite"], malformed_index=True)
    if tail == "registration":
        monkeypatch.setattr(mod, "register_base_remote_ci", lambda *a: False)
    result = finish(task)
    assert result.outcome == "finalized-partial" and result.lifecycle_persisted
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / ".lock").exists()
