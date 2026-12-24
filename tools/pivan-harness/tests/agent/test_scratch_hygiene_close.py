import json

import pytest

from fixtures.task_completion_workspace import make_workspace
from harness_kit import HARNESS_ROOT, load_module
from test_rh_task_finalize import finish
from test_scratch_hygiene import cargo, inject_bulk, justification, snapshot
from task_scratch import task_scratch_path
from task_scratch_categories import resolve
from test_scratch_executable_groups import native, native_bulk, group_justification
import task_scratch_hygiene as hygiene

finalize_cli = load_module(HARNESS_ROOT / "runtime/agent/rh-task-finalize.py", "finalize_cli")


@pytest.mark.parametrize("dry_run", [False, True])
def test_first_close_proven_bulk_refuses_before_lifecycle_writes(tmp_path, monkeypatch, dry_run):
    task = make_workspace(tmp_path)
    scratch = task_scratch_path(task, create=True)
    cargo(scratch / "target/debug")
    inject_bulk(monkeypatch)
    before = snapshot(task), snapshot(scratch)
    result = finish(task, dry_run=dry_run)
    assert result.outcome == "blocked" and not result.lifecycle_persisted
    assert result.scratch_hygiene["refuseClose"]
    assert (snapshot(task), snapshot(scratch)) == before
    assert (task / ".lock").exists()


@pytest.mark.parametrize("scenario", ["disposable", "small", "unknown", "justified"])
def test_warnings_and_unknown_do_not_veto_attributed_completion(tmp_path, monkeypatch, scenario):
    task = make_workspace(tmp_path, phase_box=" ", evidence="Original test failure retained.")
    scratch = task_scratch_path(task, create=True)
    parent = resolve(task, "disposable", create=True) if scenario == "disposable" else scratch
    cargo(parent / "target/debug")
    if scenario != "small":
        inject_bulk(monkeypatch)
    kwargs = {}
    if scenario == "unknown":
        monkeypatch.setattr(hygiene.Scan, "walk", lambda *args: (_ for _ in ()).throw(OSError("diagnostic unavailable")))
    if scenario == "justified":
        kwargs["recovery_justification"] = justification(hygiene.inspect(task))
    result = finish(task, judgment="Accept lifecycle while retaining original failure facts.", **kwargs)
    assert result.outcome == "finalized", result.blockers
    assert result.lifecycle_written and result.lifecycle_persisted
    assert not result.scratch_hygiene["refuseClose"]
    assert "[ ] Fixture work complete" in (task / "checklist.md").read_text()
    assert "Original test failure retained." in (task / "kanban.json").read_text()
    if scenario == "unknown":
        assert not result.scratch_hygiene["complete"]


def test_dry_run_reports_once_without_lifecycle_effects(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    cargo(task_scratch_path(task, create=True) / "target/debug")
    original = hygiene.inspect
    calls = []
    def inspect(*args, **kwargs):
        calls.append(args)
        return original(*args, **kwargs)
    monkeypatch.setattr(hygiene, "inspect", inspect)
    before = snapshot(task)
    result = finish(task, dry_run=True)
    assert result.outcome == "finalized" and not result.lifecycle_persisted
    assert result.scratch_hygiene["complete"] and len(calls) == 1
    assert snapshot(task) == before


def test_already_done_tail_never_recertifies_or_reclocks(tmp_path, monkeypatch):
    task = make_workspace(tmp_path, malformed_index=True)
    first = finish(task)
    assert first.outcome == "finalized-partial" and first.lifecycle_persisted
    checklist = (task / "checklist.md").read_bytes()
    cargo(task_scratch_path(task, create=True) / "target/debug")
    monkeypatch.setattr(hygiene, "inspect", lambda *a, **k: pytest.fail("Prior accepted lifecycle must skip hygiene"))
    second = finish(task)
    assert second.lifecycle_preexisting and second.outcome == "finalized-partial"
    assert second.scratch_hygiene is None
    assert (task / "checklist.md").read_bytes() == checklist


def test_explicit_legacy_resolution_skips_hygiene(tmp_path, monkeypatch):
    task = make_workspace(tmp_path, status="✅ Done")
    monkeypatch.setattr(hygiene, "inspect", lambda *a, **k: pytest.fail("Legacy resolution must skip hygiene"))
    import task_closure
    monkeypatch.setattr(task_closure, "resolve_legacy", lambda *args: (task / "checklist.md").read_text())
    result = finish(task, resolve_closure=True)
    assert result.outcome == "finalized" and result.scratch_hygiene is None
    assert result.completed_tails == ["closure resolution"]


def test_foreign_owner_is_checked_before_diagnostic(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    (task / ".lock").write_text(json.dumps(dict(owner="foreign")))
    monkeypatch.setattr(hygiene, "inspect", lambda *a, **k: pytest.fail("Owner refused before scanner"))
    result = finish(task)
    assert result.outcome == "blocked" and not result.lifecycle_persisted


def test_concurrent_control_change_still_refuses_before_done(tmp_path, monkeypatch):
    task = make_workspace(tmp_path)
    original = hygiene.inspect
    def inspect(*args, **kwargs):
        report = original(*args, **kwargs)
        path = task / "kanban.json"
        data = json.loads(path.read_text())
        data["scheduler"]["stopRequested"] = "2026-11-03T18:00:00Z"
        path.write_text(json.dumps(data))
        return report
    monkeypatch.setattr(hygiene, "inspect", inspect)
    result = finish(task)
    assert not result.lifecycle_persisted and result.outcome == "failed"
    assert "🟡 In progress" in (task / "checklist.md").read_text()


@pytest.mark.parametrize("dry_run", [False, True])
def test_first_close_native_group_refuses_without_lifecycle_writes(tmp_path, monkeypatch, dry_run):
    task = make_workspace(tmp_path)
    parent = resolve(task, "evidence", create=True)
    for n in range(1, 4):
        native(parent, n)
    native_bulk(monkeypatch)
    before = snapshot(task), snapshot(parent)
    original, calls = hygiene.inspect, []
    def inspect(*args, **kwargs):
        calls.append(args)
        return original(*args, **kwargs)
    monkeypatch.setattr(hygiene, "inspect", inspect)
    result = finish(task, dry_run=dry_run)
    assert result.outcome == "blocked" and not result.lifecycle_persisted
    assert result.scratch_hygiene["refuseClose"] and len(calls) == 1
    assert (snapshot(task), snapshot(parent)) == before
    assert (task / ".lock").exists()


@pytest.mark.parametrize("scenario", ["disposable", "justified", "unknown"])
def test_native_diagnostic_keeps_attributed_completion_independent(tmp_path, monkeypatch, scenario):
    task = make_workspace(tmp_path)
    parent = resolve(task, "disposable" if scenario == "disposable" else "evidence", create=True)
    for n in range(1, 4):
        run = native(parent, n)
    native_bulk(monkeypatch)
    kwargs = {}
    if scenario == "justified":
        kwargs["recovery_justification"] = group_justification(hygiene.inspect(task))
    elif scenario == "unknown":
        (run / "receipt.json").write_text("{")
    before = snapshot(parent)
    result = finish(task, **kwargs)
    assert result.outcome == "finalized" and result.lifecycle_persisted, result.blockers
    assert not result.scratch_hygiene["refuseClose"]
    assert snapshot(parent) == before
    if scenario == "unknown":
        assert not result.scratch_hygiene["complete"]


def test_cli_parser_and_rendered_diagnostic_include_recovery_and_limits(tmp_path, capsys):
    task = make_workspace(tmp_path)
    cargo(task_scratch_path(task, create=True) / "target/debug")
    result = finish(task, dry_run=True)
    finalize_cli.print_summary(result)
    output = capsys.readouterr().out
    assert "Scratch hygiene:" in output and "small-generated-fixture" in output
    assert "Lifecycle persisted: no" in output
    args = finalize_cli.build_parser().parse_args([str(task), "--close-authorized", "--recovery-justification", "{}"])
    assert args.recovery_justification == "{}"
