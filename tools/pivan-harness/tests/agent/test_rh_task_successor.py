import importlib.util
import json
from pathlib import Path

import pytest
from test_rh_task_finalize import mod as finalizer, make_delivery_workspace as make_workspace, add_dependent_task

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("successor", AGENT / "rh-task-successor.py")
successor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(successor)
WIRE = json.loads((Path(__file__).parent.parent / "fixtures/task-successor-v1.json").read_text())


@pytest.fixture
def fixture(tmp_path, monkeypatch):
    monkeypatch.delenv("PI_SESSION_FILE", raising=False)
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    root = tmp_path.resolve()
    predecessor = make_workspace(root)
    target = predecessor.parent / "T0002-second"
    target.mkdir()
    channel = root / "channel"
    channel.mkdir()
    binding = {**WIRE["binding"], "workspaceRoot": str(root), "predecessor": str(predecessor), "successor": str(target)}
    for key in ("predecessor", "successor"):
        metadata = Path(binding[key]).stat()
        binding[key + "Identity"] = f"{metadata.st_dev}:{metadata.st_ino}"
    metadata = json.loads((predecessor / "kanban.json").read_text())
    metadata["scheduler"].update(runId=binding["runId"], piSessionPath=binding["sessionPath"])
    (predecessor / "kanban.json").write_text(json.dumps(metadata))
    (channel / "context.json").write_text(json.dumps(binding))
    monkeypatch.setenv("PIVAN_TASK_SUCCESSOR_CHANNEL", str(channel))
    return root, predecessor, target, channel, binding


def test_shared_contract_and_immutable_idempotent_registration(fixture):
    _, _, target, channel, binding = fixture
    assert set(WIRE["binding"]) == successor.FIELDS
    assert successor.register(target)["status"] == "registered"
    original = (channel / "request.json").stat().st_ino
    assert successor.register(target)["status"] == "registered"
    assert (channel / "request.json").stat().st_ino == original
    assert json.loads((channel / "request.json").read_text()) == binding
    assert not (channel / "completion.json").exists()


@pytest.mark.parametrize("case", ["no-channel", "wrong-target", "foreign-run", "stopped", "replaced", "symlink", "oversized", "version", "unknown-field"])
def test_rejections(fixture, monkeypatch, case):
    root, predecessor, target, channel, binding = fixture
    if case == "no-channel":
        monkeypatch.delenv("PIVAN_TASK_SUCCESSOR_CHANNEL")
    elif case == "wrong-target":
        target = predecessor
    elif case in {"foreign-run", "stopped"}:
        metadata = json.loads((predecessor / "kanban.json").read_text())
        metadata["scheduler"]["runId" if case == "foreign-run" else "stopRequested"] = "changed"
        (predecessor / "kanban.json").write_text(json.dumps(metadata))
    elif case == "replaced":
        target.rename(target.with_name("old"))
        target.mkdir()
    elif case == "symlink":
        (channel / "context.json").rename(root / "context.json")
        (channel / "context.json").symlink_to(root / "context.json")
    elif case == "oversized":
        (channel / "context.json").write_text(" " * 16385)
    else:
        binding["schemaVersion" if case == "version" else "extra"] = 2
        (channel / "context.json").write_text(json.dumps(binding))
    with pytest.raises((ValueError, OSError)):
        successor.register(target)
    assert not (channel / "request.json").exists()


@pytest.mark.parametrize("stage", ["dry-run", "verify", "dependents", "index", "success"])
def test_finalizer_only_publishes_after_successful_tail(fixture, monkeypatch, stage):
    root, predecessor, target, channel, binding = fixture
    successor.register(target)
    # Real structured assessment/effects; inject only the named tail fault.
    if stage == "verify":
        monkeypatch.setattr(finalizer, "verify_checklist", lambda *args: False)
    if stage == "dependents":
        dependent = add_dependent_task(root, blockers=["E9999/T0999 — predecessor"])
        original = finalizer.verify_checklist_path
        monkeypatch.setattr(finalizer, "verify_checklist_path", lambda ctx, result, path: False if path == dependent / "checklist.md" else original(ctx, result, path))
    if stage == "index":
        monkeypatch.setattr(finalizer, "run_index_row_sync", lambda *args: False)
    result = finalizer.finalize(finalizer.resolve_context(predecessor), close_authorized=True, dry_run=stage == "dry-run", current_owner="tester")
    assert (channel / "completion.json").exists() == (stage == "success")
    if stage == "success":
        assert result.outcome == "finalized"
        assert not (predecessor / ".lock").exists()
        assert json.loads((channel / "completion.json").read_text()) == binding
    elif stage != "dry-run":
        assert result.outcome == "failed"


def test_conflicting_registration_does_not_overwrite(fixture):
    _, _, target, channel, binding = fixture
    (channel / "request.json").write_text(json.dumps({**binding, "runId": "other"}))
    with pytest.raises(ValueError, match="conflicts"):
        successor.register(target)
    assert json.loads((channel / "request.json").read_text())["runId"] == "other"
