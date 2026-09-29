"""Completion budgets and the post-close acknowledgment boundary (T1077)."""
import json

import pytest
from test_rh_task_start import fixture, start, finalizer
from test_rh_task_successor import successor
from test_rh_kanban_json_validate import mod as validator
from test_rh_task_successor import fixture as legacy_fixture
import task_completion


def retained_history(task):
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    metadata["transitions"] = [
        {"at": "2026-09-29T12:00:00Z", "phase": "qa", "fromLane": "Coding",
         "toLane": "QA", "reason": "Retained validation checkpoint",
         "evidence": f"Checkpoint {i}: native fixture /résumé/工程; local checks passed; remote CI registered",
         "nextAction": "Inspect retained completion evidence"}
        for i in range(64)
    ]
    metadata["repositories"] = [{"name": "pivan", "baseBranch": "main", "featureBranch": "fixture",
                                 "deployTarget": None, "pullRequests": []}]
    validator.validate(metadata, profile="terminal")
    path.write_text(json.dumps(metadata, ensure_ascii=False, indent=2))
    assert 20000 < path.stat().st_size < 40000
    return metadata


def stub_tail(monkeypatch):
    for name in ("register_base_remote_ci", "verify_lock_owner", "verify_checklist", "unblock_dependents", "run_index_row_sync"):
        monkeypatch.setattr(finalizer, name, lambda *args: True)
    monkeypatch.setattr(finalizer, "run_terminal_verifier", lambda *args: "close-eligible")


def test_retained_history_snapshot_and_finalization(fixture, monkeypatch):
    root, task, _, channel, binding = fixture
    metadata = retained_history(task)
    assert len(start.snapshot(task, root)) == 1
    stub_tail(monkeypatch)
    result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert result.outcome == "finalized"
    assert json.loads((channel / "start-completion.json").read_text()) == binding
    assert json.loads((task / "kanban.json").read_text())["transitions"][:64] == metadata["transitions"]


def test_post_close_publication_failure_is_not_failed_closure(fixture, monkeypatch):
    _, task, _, channel, _ = fixture
    stub_tail(monkeypatch)
    # Immutable conflict injects failure only after the entire close tail.
    (channel / "start-completion.json").write_text('{"conflict": true}')
    result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert result.outcome == "closed-ack-pending"
    assert result.closure == "closed"
    assert result.acknowledgment == "pending"
    assert not (task / ".lock").exists()
    assert json.loads((task / "kanban.json").read_text())["currentLane"] == "Done"
    assert (channel / "start-completion.json").read_text() == '{"conflict": true}'
    assert (channel / "start-close-tail.json").exists()
    assert finalizer.retry_acknowledgment(finalizer.resolve_context(task)).outcome == "blocked"


@pytest.mark.parametrize("limit", [successor.BINDING_LIMIT, successor.REQUEST_LIMIT, successor.METADATA_LIMIT])
@pytest.mark.parametrize("delta", [-1, 0, 1])
def test_record_read_and_publication_byte_boundaries(tmp_path, limit, delta):
    path = tmp_path / "record.json"
    # Unicode content makes byte/character confusion observable.
    payload = {"value": "é" * ((limit + delta - 13) // 2)}
    raw = json.dumps(payload, ensure_ascii=False).encode()
    raw += b" " * (limit + delta - len(raw))
    assert len(raw) == limit + delta
    path.write_bytes(raw)
    if delta > 0:
        with pytest.raises(ValueError, match="exceeds"):
            successor.read_record(path, limit=limit)
    else:
        assert successor.read_record(path, limit=limit) == payload
    output = tmp_path / "published.json"
    encoded_size = len(json.dumps(payload, ensure_ascii=False).encode())
    successor.publish(output, payload, limit=encoded_size)
    before = output.stat().st_ino
    successor.publish(output, payload, limit=encoded_size)
    assert output.stat().st_ino == before
    with pytest.raises(ValueError, match="exceeds"):
        successor.publish(tmp_path / "overflow.json", payload, limit=encoded_size - 1)
    assert not (tmp_path / "overflow.json").exists()
    assert not list(tmp_path.glob(".successor-*"))


def test_growth_after_stat_is_bounded_and_rejected(tmp_path, monkeypatch):
    path = tmp_path / "growing.json"
    path.write_text("{}")
    original = successor.os.fstat
    def grow(fd):
        observed = original(fd)
        path.write_bytes(b"{}" + b" " * 100000)
        return observed
    monkeypatch.setattr(successor.os, "fstat", grow)
    with pytest.raises(ValueError, match="exceeds 16384 bytes"):
        successor.read_record(path)


@pytest.mark.parametrize("kind", ["symlink", "directory", "fifo", "malformed", "utf8"])
def test_invalid_record_types_and_json_are_redacted(tmp_path, kind):
    path = tmp_path / "input"
    if kind == "symlink":
        target = tmp_path / "target"
        target.write_text("{}")
        path.symlink_to(target)
    elif kind == "directory":
        path.mkdir()
    elif kind == "fifo":
        successor.os.mkfifo(path)
    else:
        path.write_bytes(b"secret invalid json" if kind == "malformed" else b"\xff")
    with pytest.raises((ValueError, OSError)) as error:
        successor.read_record(path)
    assert "secret invalid json" not in str(error.value)


def close_with_injected_ack_failure(task, monkeypatch):
    stub_tail(monkeypatch)
    with monkeypatch.context() as injection:
        def fail(*args):
            raise OSError("injected publication failure")
        injection.setattr(task_completion, "acknowledge", fail)
        result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert result.outcome == "closed-ack-pending"
    return result


def protected_bytes(task):
    return {str(p): p.read_bytes() for p in task.parent.parent.parent.rglob("*")
            if p.is_file() and "channel" not in p.parts}


def test_ack_retry_is_idempotent_without_any_close_effects(fixture, monkeypatch):
    _, task, _, channel, _ = fixture
    close_with_injected_ack_failure(task, monkeypatch)
    before = protected_bytes(task)
    def forbidden(*args, **kwargs):
        pytest.fail("ack retry repeated close effects")
    for name in ("verify_checklist", "unblock_dependents", "run_index_row_sync", "remove_lock", "set_checklist_done", "set_kanban_done", "run_terminal_verifier"):
        monkeypatch.setattr(finalizer, name, forbidden)
    ctx = finalizer.resolve_context(task)
    assert finalizer.retry_acknowledgment(ctx).acknowledgment == "published"
    inode = (channel / "start-completion.json").stat().st_ino
    assert finalizer.retry_acknowledgment(ctx).outcome == "finalized"
    assert (channel / "start-completion.json").stat().st_ino == inode
    assert protected_bytes(task) == before
    assert not list(channel.glob("request-*"))


@pytest.mark.parametrize("case", ["missing-proof", "no-channel", "foreign-run", "foreign-session", "paused", "stopped", "relocked", "replaced", "invalidated", "changed-binding", "conflicting-proof"])
def test_retry_refuses_without_changing_task_or_completion(fixture, monkeypatch, case):
    _, task, _, channel, _ = fixture
    close_with_injected_ack_failure(task, monkeypatch)
    if case == "missing-proof":
        (channel / "start-close-tail.json").unlink()
    elif case == "no-channel":
        monkeypatch.delenv("PIVAN_TASK_START_CHANNEL")
    elif case == "relocked":
        (task / ".lock").write_text("{}")
    elif case == "replaced":
        task.rename(task.with_name("old"))
        task.mkdir()
    elif case == "invalidated":
        (channel / "completion-invalidated.json").write_text("{}")
    elif case == "changed-binding":
        path = channel / "start-context.json"
        value = json.loads(path.read_text())
        value["rpcSessionId"] = "other"
        path.write_text(json.dumps(value))
    elif case == "conflicting-proof":
        (channel / "start-close-tail.json").write_text("{}")
    else:
        path = task / "kanban.json"
        value = json.loads(path.read_text())
        key = {"foreign-run": "runId", "foreign-session": "piSessionPath", "paused": "pauseRequested", "stopped": "stopRequested"}[case]
        value["scheduler"][key] = True if case in {"paused", "stopped"} else "changed"
        path.write_text(json.dumps(value))
    before = protected_bytes(task)
    with pytest.raises((ValueError, OSError, KeyError)):
        task_completion.retry(task)
    assert protected_bytes(task) == before
    assert not (channel / "start-completion.json").exists()


@pytest.mark.parametrize("stage", ["verify", "dependents", "index", "dry-run"])
def test_incomplete_tail_has_no_recoverable_proof(fixture, monkeypatch, stage):
    _, task, _, channel, _ = fixture
    stub_tail(monkeypatch)
    name = {"verify": "verify_checklist", "dependents": "unblock_dependents", "index": "run_index_row_sync"}.get(stage)
    if name:
        monkeypatch.setattr(finalizer, name, lambda *args: False)
    finalizer.finalize(finalizer.resolve_context(task), close_authorized=True, dry_run=stage == "dry-run")
    assert not (channel / "start-close-tail.json").exists()
    with pytest.raises((ValueError, OSError)):
        task_completion.retry(task)


def test_legacy_large_history_and_ack_retry(legacy_fixture, monkeypatch):
    _, task, target, channel, binding = legacy_fixture
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    retained_history(task)
    successor.register(target)
    close_with_injected_ack_failure(task, monkeypatch)
    before = protected_bytes(task)
    assert task_completion.retry(task) == "published"
    assert task_completion.retry(task) == "published"
    assert json.loads((channel / "completion.json").read_text()) == binding
    assert protected_bytes(task) == before


def test_closed_task_cannot_manufacture_missing_proof(fixture, monkeypatch):
    _, task, _, channel, _ = fixture
    close_with_injected_ack_failure(task, monkeypatch)
    (channel / "start-close-tail.json").unlink()
    result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert result.outcome == "closed-ack-pending"
    assert not (channel / "start-close-tail.json").exists()


def test_failed_proof_persistence_does_not_reconstruct_from_done(fixture, monkeypatch):
    _, task, _, channel, _ = fixture
    stub_tail(monkeypatch)
    with monkeypatch.context() as injection:
        def fail(*args):
            raise OSError("injected proof persistence failure")
        injection.setattr(task_completion, "record_tail", fail)
        result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert result.outcome == "closed-ack-pending" and result.closure == "closed"
    assert not (channel / "start-close-tail.json").exists()
    assert finalizer.retry_acknowledgment(finalizer.resolve_context(task)).outcome == "blocked"
    assert finalizer.finalize(finalizer.resolve_context(task), close_authorized=True).outcome == "closed-ack-pending"
    assert not (channel / "start-close-tail.json").exists()


def test_lock_release_failure_never_records_tail(fixture, monkeypatch):
    _, task, _, channel, _ = fixture
    stub_tail(monkeypatch)
    def fail(*args):
        raise OSError("injected lock release failure")
    monkeypatch.setattr(finalizer, "remove_lock", fail)
    with pytest.raises(OSError):
        finalizer.finalize(finalizer.resolve_context(task), close_authorized=True)
    assert (task / ".lock").exists()
    assert not (channel / "start-close-tail.json").exists()
    assert not (channel / "start-completion.json").exists()


def test_retry_cli_rejects_close_arguments_without_effects(fixture):
    _, task, _, _, _ = fixture
    before = protected_bytes(task)
    with pytest.raises(SystemExit) as error:
        finalizer.main([str(task), "--retry-ack", "--close-authorized"])
    assert error.value.code == 2
    assert protected_bytes(task) == before


def test_native_python_budget_parity():
    import re
    from pathlib import Path
    native = (Path(__file__).resolve().parents[4] / "src-tauri/src/task_successor.rs").read_text()
    for name in ("BINDING_LIMIT", "REQUEST_LIMIT", "METADATA_LIMIT"):
        factor = int(re.search(rf"const {name}: u64 = (\d+) \* 1024;", native)[1])
        assert getattr(successor, name) == factor * 1024
