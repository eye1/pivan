import errno
from concurrent.futures import ThreadPoolExecutor
import os
import stat
from threading import Barrier

import pytest

from atomic_write import PersistedWriteError, write_atomic


def test_replacement_keeps_mode_and_encodes_utf8(tmp_path):
    path = tmp_path / "checklist.md"
    path.write_bytes(b"old")
    path.chmod(0o751)
    write_atomic(path, "← ready\r\n")
    assert path.read_bytes() == "← ready\r\n".encode("utf-8")
    assert stat.S_IMODE(path.stat().st_mode) == 0o751
    assert list(tmp_path.iterdir()) == [path]


def test_new_file_uses_the_same_umask_as_plain_write(tmp_path):
    path = tmp_path / "INDEX.md"
    reference = tmp_path / "plain"
    previous = os.umask(0o027)
    try:
        reference.write_bytes(b"bytes")
        write_atomic(path, b"bytes")
    finally:
        os.umask(previous)
    assert path.read_bytes() == reference.read_bytes()
    assert stat.S_IMODE(path.stat().st_mode) == stat.S_IMODE(reference.stat().st_mode) == 0o640


@pytest.mark.parametrize("operation", ["fsync", "replace"])
@pytest.mark.parametrize("exists", [False, True])
def test_failure_before_publication_cleans_temp_and_preserves_target(tmp_path, monkeypatch, operation, exists):
    path = tmp_path / "kanban.json"
    if exists:
        path.write_bytes(b"old")

    injected = OSError(errno.EIO, "fixture write failure")

    def fail(*_args):
        raise injected

    monkeypatch.setattr(os, operation, fail)
    with pytest.raises(OSError) as failure:
        write_atomic(path, b"new")
    assert failure.value is injected
    assert list(tmp_path.iterdir()) == ([path] if exists else [])
    if exists:
        assert path.read_bytes() == b"old"


def test_directory_sync_failure_reports_persisted_replacement(tmp_path, monkeypatch):
    path = tmp_path / "README.md"
    sync = os.fsync
    injected = OSError(errno.EIO, "fixture directory failure")

    def fail_directory(fd):
        if stat.S_ISDIR(os.fstat(fd).st_mode):
            raise injected
        sync(fd)

    monkeypatch.setattr(os, "fsync", fail_directory)
    with pytest.raises(PersistedWriteError) as failure:
        write_atomic(path, b"complete")
    assert failure.value.path == path
    assert failure.value.__cause__ is injected
    assert path.read_bytes() == b"complete"
    assert list(tmp_path.iterdir()) == [path]


@pytest.mark.parametrize("dangling", [False, True])
def test_refuses_symlink_without_replacing_it(tmp_path, dangling):
    target = tmp_path / "other"
    if not dangling:
        target.write_bytes(b"not ours")
    link = tmp_path / "state"
    link.symlink_to(target)
    with pytest.raises(OSError) as refused:
        write_atomic(link, b"new")
    assert (refused.value.errno, refused.value.filename) == (errno.ELOOP, str(link))
    assert link.readlink() == target
    if dangling:
        assert not target.exists()
    else:
        assert target.read_bytes() == b"not ours"


def test_missing_parent_is_not_created(tmp_path):
    with pytest.raises(FileNotFoundError):
        write_atomic(tmp_path / "missing" / "state", b"new")
    assert not list(tmp_path.iterdir())


def test_exclusive_publication_has_one_complete_winner(tmp_path):
    path = tmp_path / "owner.json"
    staged = Barrier(2, timeout=5)

    def publish(payload):
        try:
            write_atomic(path, payload, exclusive=True, before_publish=staged.wait)
        except FileExistsError:
            return None
        return payload

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = list(pool.map(publish, [b"first", b"second"]))
    assert results.count(None) == 1
    assert path.read_bytes() == next(result for result in results if result is not None)
    assert list(tmp_path.iterdir()) == [path]
