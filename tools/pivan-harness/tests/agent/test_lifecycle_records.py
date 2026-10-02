"""Storage compatibility never supplies execution authority or loses evidence."""
import json
import shutil

import pytest

from test_task_close import close_task, finalize
from lifecycle_records import NAMES, directory, migrate, record_path
from task_close import completed
from task_delivery import read_facts, record_facts
from task_state_io import task_writer


def legacy_closed(task):
    assert finalize(task).closure == "closed"
    for name in NAMES:
        (task / "state" / name).rename(task / name)
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["scheduler"]["runState"] = "succeeded"
    (task / "kanban.json").write_text(json.dumps(metadata))
    return {name: (task / name).read_bytes() for name in NAMES}


def test_new_records_and_unknown_siblings(close_task):
    task = close_task
    (task / "state" / "unknown.json").write_text("retained")
    assert directory(task) == task / "state"
    assert finalize(task).closure == "closed"
    assert all((task / "state" / name).is_file() for name in NAMES)
    assert not any((task / name).exists() for name in NAMES)
    assert (task / "state" / "unknown.json").read_text() == "retained"


def test_legacy_writer_does_not_split_set(close_task):
    task = close_task
    (task / "state" / NAMES[0]).rename(task / NAMES[0])
    facts = read_facts(task)
    record_facts(task, {k: facts[k] for k in ("repositories", "noSource")})
    assert directory(task) == task
    assert finalize(task).closure == "closed"
    assert all((task / name).is_file() for name in NAMES)
    assert not any((task / "state" / name).exists() for name in NAMES)


@pytest.mark.parametrize("same", [True, False])
def test_mixed_layout_never_selects_convenient_evidence(close_task, same):
    task = close_task
    payload = (task / "state" / NAMES[0]).read_bytes()
    (task / NAMES[0]).write_bytes(payload if same else b"{}")
    with pytest.raises(ValueError, match="Mixed lifecycle"):
        read_facts(task)
    with pytest.raises(ValueError, match="Mixed lifecycle"):
        finalize(task)
    assert (task / ".lock").exists()


@pytest.mark.parametrize("target", ["state", "record"])
def test_redirected_paths_refuse(close_task, tmp_path, target):
    task = close_task
    if target == "state":
        saved = tmp_path / "saved"
        (task / "state").rename(saved)
        (task / "state").symlink_to(saved, target_is_directory=True)
    else:
        path = task / "state" / NAMES[0]
        saved = tmp_path / "saved.json"
        path.rename(saved)
        path.symlink_to(saved)
    before = saved.read_bytes() if saved.is_file() else (saved / NAMES[0]).read_bytes()
    with pytest.raises(ValueError, match="Unsafe lifecycle"):
        read_facts(task)
    assert before == (saved.read_bytes() if saved.is_file() else (saved / NAMES[0]).read_bytes())


def test_copied_task_is_not_portable_close_authority(close_task, tmp_path):
    assert finalize(close_task).closure == "closed"
    copied = tmp_path / "copied"
    shutil.copytree(close_task, copied)
    with pytest.raises(ValueError, match="identity"):
        completed(copied)


@pytest.mark.parametrize("newline", [b"\n", b"\r\n"])
def test_explicit_migration_preserves_bytes_and_unknown_files(close_task, newline):
    task = close_task
    original = legacy_closed(task)
    before = {name: data.replace(b"\n", newline) for name, data in original.items()}
    for name, data in before.items():
        (task / name).write_bytes(data)
    (task / "state" / "unknown.json").write_text("keep")
    answer = migrate(task)
    assert answer["layout"] == "state"
    assert before == {name: (task / "state" / name).read_bytes() for name in NAMES}
    assert not any((task / name).exists() for name in NAMES)
    assert completed(task)["closure"] == "closed"
    assert (task / "state" / "unknown.json").read_text() == "keep"


def test_active_and_incomplete_migration_refuse(close_task, monkeypatch):
    task = close_task
    with pytest.raises(ValueError, match="active"):
        migrate(task)
    before = legacy_closed(task)
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["scheduler"]["runState"] = "running"
    (task / "kanban.json").write_text(json.dumps(metadata))
    with pytest.raises(ValueError, match="active"):
        migrate(task)
    assert before == {name: (task / name).read_bytes() for name in NAMES}


def test_interrupted_migration_is_bound_and_resumable(close_task, monkeypatch):
    task = close_task
    before = legacy_closed(task)
    import task_state_io
    original = task_state_io.atomic_text
    def interrupt(path, content):
        original(path, content)
        if path.name == NAMES[0]:
            raise OSError("injected interruption after destination publication")
    with monkeypatch.context() as injection:
        injection.setattr(task_state_io, "atomic_text", interrupt)
        with pytest.raises(OSError, match="injected"):
            migrate(task)
    with pytest.raises(ValueError, match="Interrupted lifecycle"):
        completed(task)
    assert before == {name: (task / name).read_bytes() for name in NAMES}
    assert migrate(task)["layout"] == "state"
    assert before == {name: (task / "state" / name).read_bytes() for name in NAMES}


def test_foreign_changes_refuse_interrupted_migration(close_task, monkeypatch):
    task = close_task
    legacy_closed(task)
    import task_state_io
    original = task_state_io.atomic_text
    def interrupt(path, content):
        original(path, content)
        if path.name.startswith(".lifecycle"):
            raise OSError("injected journal interruption")
    with monkeypatch.context() as injection:
        injection.setattr(task_state_io, "atomic_text", interrupt)
        with pytest.raises(OSError):
            migrate(task)
    (task / "checklist.md").write_text((task / "checklist.md").read_text() + "\nNew decision\n")
    with pytest.raises(ValueError, match="differs from current"):
        migrate(task)
    assert (task / "state" / ".lifecycle-migration.json").exists()
    assert all((task / name).exists() for name in NAMES)


def test_interrupted_migration_does_not_recreate_removed_input(close_task, monkeypatch):
    task = close_task
    legacy_closed(task)
    import task_state_io
    original = task_state_io.atomic_text
    def interrupt(path, content):
        original(path, content)
        if path.name == NAMES[0]:
            raise OSError("injected destination interruption")
    with monkeypatch.context() as injection:
        injection.setattr(task_state_io, "atomic_text", interrupt)
        with pytest.raises(OSError, match="injected"):
            migrate(task)
    (task / NAMES[1]).unlink()
    with pytest.raises(ValueError, match="input removed"):
        migrate(task)
    assert not (task / "state" / NAMES[1]).exists()
    assert (task / "state" / ".lifecycle-migration.json").exists()


def test_dangling_lock_refuses_migration(close_task, tmp_path):
    before = legacy_closed(close_task)
    (close_task / ".lock").symlink_to(tmp_path / "absent-lock")
    with pytest.raises(ValueError, match="active"):
        migrate(close_task)
    assert before == {name: (close_task / name).read_bytes() for name in NAMES}


def test_migration_writer_exclusion(close_task):
    legacy_closed(close_task)
    with task_writer(close_task):
        with pytest.raises(ValueError, match="writer busy"):
            migrate(close_task)


@pytest.mark.parametrize("payload", ["not-json", "x" * (32 * 1024 + 1)])
def test_malformed_and_oversize_do_not_supply_facts(close_task, payload):
    record_path(close_task, NAMES[0]).write_text(payload)
    with pytest.raises(ValueError):
        read_facts(close_task)
