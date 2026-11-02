"""Attributed completion and mechanical tail contracts (S1).

Retires legacy wording/green-evidence admission assertions. Their replacement is
public-CLI adverse-fact preservation in test_attributed_task_completion; these
fixtures also remain shared by interpreter, channel and provider owner tests.
"""
from __future__ import annotations
import json
from pathlib import Path

import pytest
from fixtures.task_completion_workspace import make_workspace
from terminal_gate_facts import owner

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools/pivan-harness"
mod = owner("rh-task-finalize")
validate_mod = owner("rh-kanban-json-validate")


def add_dependent_task(root, *, epic_slug="E9998-dependent", task_dir_name="T0123-dependent", status="🔴 Blocked",
                       progress="□□□□□□□□□□   0%", blockers=None, notes="Dependent notes.", malformed_index=False):
    epic = root / "epics" / epic_slug
    task = epic / task_dir_name
    task.mkdir(parents=True)
    if not (epic / "epic.md").exists():
        (epic / "epic.md").write_text("# Epic — Dependent\n\n**Status:** 🟡 In progress\n")
    if malformed_index or not (epic / "INDEX.md").exists():
        (epic / "INDEX.md").write_text("# Broken dependent index\n" if malformed_index else
            f"# Epic — Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n| {task_dir_name.split('-', 1)[0]} | [dependent]({task_dir_name}/checklist.md) | {progress} | {status} |\n")
    blocked = "".join(f"Blocked by: {value}\n" for value in blockers or [])
    (task / "checklist.md").write_text(f"# Task {task_dir_name.split('-', 1)[0]} — Dependent\n\n## Status: {status}\n{blocked}**Epic:** {epic_slug}\n**Progress:** {progress}\n\n## Goal\n\nDependent task.\n\n## Phases\n\n### Phase 1 — Dependent\n- [ ] Dependent work.\n\n## Notes\n\n{notes}\n")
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


def test_dry_run_has_no_lifecycle_or_enrollment_effects(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    monkeypatch.setattr(mod, "register_base_remote_ci", lambda *a: pytest.fail("Dry-run must not enroll"))
    result = finish(task, dry_run=True)
    assert result.outcome == "finalized" and not result.lifecycle_persisted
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


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled", "🟡 In progress"])
def test_unblocking_does_not_rewrite_other_lifecycle_judgments(tmp_path, status):
    task = make_workspace(tmp_path)
    dependent = add_dependent_task(tmp_path, status=status, blockers=["E9999/T0999 — prerequisite"])
    assert finish(task).outcome == "finalized"
    assert f"## Status: {status}" in (dependent / "checklist.md").read_text()


@pytest.mark.parametrize("fault", ["status", "stderr", "path", "lock", "malformed", "extra", "provider"])
def test_enrollment_does_not_misclassify_genuine_failures_as_busy(tmp_path, monkeypatch, fault):
    task = make_workspace(tmp_path)
    ctx = mod.resolve_context(task)
    pr = tmp_path / "merged.json"
    pr.write_text('{"state":"MERGED"}')
    diagnostic = {"outcome": "busy", "reason": "remote-ci-lock-held",
                  "kanban": str(ctx.kanban_path.resolve()), "lock": "remote-ci-operation.lock"}
    if fault == "path":
        diagnostic["kanban"] = str(tmp_path / "foreign/kanban.json")
    elif fault == "lock":
        diagnostic["lock"] = []
    elif fault == "extra":
        diagnostic["error"] = "failed independent guard"
    command = mod.CommandResult([], 1 if fault == "status" else 2,
                                "malformed" if fault == "malformed" else
                                "provider failed" if fault == "provider" else json.dumps(diagnostic),
                                "permission denied" if fault == "stderr" else "")
    monkeypatch.setattr(mod, "run_command", lambda *args: command)
    result = mod.FinalizeResult(outcome="finalized-partial")
    before = {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}
    assert not mod.register_base_remote_ci(ctx, pr, result)
    assert result.blockers == [(command.stderr or command.stdout).strip()]
    assert result.next_action is None
    assert not result.changed
    assert before == {p.name: p.read_bytes() for p in task.iterdir() if p.is_file()}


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
