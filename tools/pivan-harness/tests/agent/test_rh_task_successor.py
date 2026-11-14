import importlib.util
import json
from pathlib import Path

import pytest
from test_rh_task_finalize import mod as finalizer, make_workspace

AGENT = Path(__file__).resolve().parents[2] / "runtime/agent"
spec = importlib.util.spec_from_file_location("successor", AGENT / "rh-task-successor.py")
successor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(successor)
WIRE = json.loads((Path(__file__).parent.parent / "fixtures/task-successor-v1.json").read_text())


@pytest.fixture
def fixture(tmp_path, monkeypatch):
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
    # Isolate finalizer ordering, not acceptance/PR policy, covered by finalizer suite.
    monkeypatch.setattr(finalizer, "register_base_remote_ci", lambda *args: True)
    monkeypatch.setattr(finalizer, "verify_lock_owner", lambda *args: True)
    monkeypatch.setattr(finalizer, "verify_checklist", lambda *args: stage != "verify")
    monkeypatch.setattr(finalizer, "unblock_dependents", lambda *args: stage != "dependents")
    monkeypatch.setattr(finalizer, "run_index_row_sync", lambda *args: stage != "index")
    result = finalizer.finalize(finalizer.resolve_context(predecessor), close_authorized=True, dry_run=stage == "dry-run")
    assert (channel / "completion.json").exists() == (stage == "success")
    if stage == "success":
        assert result.outcome == "finalized"
        assert not (predecessor / ".lock").exists()
        assert json.loads((channel / "completion.json").read_text()) == binding
    elif stage != "dry-run":
        assert result.outcome == ("failed" if stage == "verify" else "finalized-partial")
        assert result.lifecycle_persisted == (stage != "verify")


@pytest.mark.parametrize("limit", [16384, 262144, 1048576])
@pytest.mark.parametrize("excess", [0, 1])
def test_encoded_reader_boundary(tmp_path, limit, excess):
    path = tmp_path / "record.json"
    prefix = '{"text":"é"}'.encode("utf-8")
    path.write_bytes(prefix + b" " * (limit + excess - len(prefix)))
    if excess:
        with pytest.raises(ValueError, match=str(limit)):
            successor.read_record(path, limit=limit)
    else:
        assert successor.read_record(path, limit=limit) == {"text": "é"}


@pytest.mark.parametrize("limit", [16384, 262144, 1048576])
def test_growth_after_stat_is_bounded_and_refused(tmp_path, monkeypatch, limit):
    from types import SimpleNamespace
    path = tmp_path / "record.json"
    path.write_bytes(b"{}" + b" " * (limit + 10))
    original = successor.os.fstat
    monkeypatch.setattr(successor.os, "fstat", lambda fd: SimpleNamespace(st_mode=original(fd).st_mode, st_size=2))
    fdopen = successor.os.fdopen
    reads = []
    class Reader:
        def __init__(self, stream):
            self.stream = stream
        def __enter__(self):
            return self
        def __exit__(self, *args):
            self.stream.close()
        def fileno(self):
            return self.stream.fileno()
        def read(self, size=-1):
            reads.append(size)
            return self.stream.read(size)
    monkeypatch.setattr(successor.os, "fdopen", lambda *args: Reader(fdopen(*args)))
    with pytest.raises(ValueError, match=str(limit)):
        successor.read_record(path, limit=limit)
    assert reads == [limit + 1]


@pytest.mark.parametrize("limit", [16384, 262144])
def test_encoded_publication_and_replay_boundary(tmp_path, limit):
    path = tmp_path / "record.json"
    # Default JSON publication escapes é: encoded size, not characters, binds.
    payload = {"text": "é" * (limit // 12)}
    size = len(json.dumps(payload).encode("utf-8"))
    payload["text"] += "a" * (limit - size)
    assert len(json.dumps(payload).encode("utf-8")) == limit
    successor.publish(path, payload, limit=limit)
    original = (path.read_bytes(), path.stat().st_ino)
    successor.publish(path, payload, limit=limit)
    assert (path.read_bytes(), path.stat().st_ino) == original
    oversized = {"text": payload["text"] + "é"}
    for target in (path, tmp_path / "new.json"):
        with pytest.raises(ValueError, match=str(limit)):
            successor.publish(target, oversized, limit=limit)
    assert (path.read_bytes(), path.stat().st_ino) == original
    assert sorted(p.name for p in tmp_path.iterdir()) == ["record.json"]


def test_large_history_successor_registration_and_completion(fixture):
    from fixtures.task_completion_workspace import add_metadata_history
    _, predecessor, target, channel, binding = fixture
    metadata = add_metadata_history(predecessor)
    successor.register(target)
    metadata.update(currentLane="Done", substate="Complete")
    metadata["scheduler"]["runState"] = "failed"
    (predecessor / "kanban.json").write_text(json.dumps(metadata))
    (predecessor / ".lock").unlink()
    successor.complete(predecessor)
    assert json.loads((channel / "completion.json").read_text()) == binding
    assert json.loads((predecessor / "kanban.json").read_text()) == metadata


def test_conflicting_registration_does_not_overwrite(fixture):
    _, _, target, channel, binding = fixture
    (channel / "request.json").write_text(json.dumps({**binding, "runId": "other"}))
    with pytest.raises(ValueError, match="conflicts"):
        successor.register(target)
    assert json.loads((channel / "request.json").read_text())["runId"] == "other"


def test_saved_directory_bindings_ignore_device_but_not_inode_or_malformed_values():
    assert successor.same_directory("16777232:99", "16777233:99")
    assert not successor.same_directory("16777232:99", "16777232:100")
    for bad in ("99", "a:99", "1:2:3", None, ""):
        assert not successor.same_directory(bad, "1:99")


def test_saved_publication_task_identity_ignores_device_but_not_inode():
    import sys
    spec = importlib.util.spec_from_file_location("stub_identity", AGENT / "rh-create-task-stub.py")
    stub = importlib.util.module_from_spec(spec)
    sys.modules["stub_identity"] = stub
    spec.loader.exec_module(stub)
    assert stub.same_task_identity([1, 7], (2, 7))
    assert not stub.same_task_identity([1, 7], (1, 8))
    for bad in ([7], [True, 7], "1:7", None, [1, 7, 9]):
        assert not stub.same_task_identity(bad, (1, 7))
