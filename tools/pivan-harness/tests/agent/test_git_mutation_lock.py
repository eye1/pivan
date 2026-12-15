import os
from pathlib import Path
import subprocess
import sys
import threading
import time
from types import SimpleNamespace

import pytest

import git_mutation_lock as contract
from git_mutation_lock import INDEX, LOCK_NAME, MUTATION, GitMutationBusy, GitMutationUnsafe, git_mutation, index_writer

AGENT = Path(contract.__file__).resolve().parent
HOLDER = ("import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); "
          "from git_mutation_lock import git_mutation\n"
          "with git_mutation(Path(sys.argv[2]), anchor=Path(sys.argv[3])):\n"
          " print('held', flush=True); sys.stdin.readline()")


@pytest.fixture
def common(tmp_path):
    path = tmp_path / ".git"
    path.mkdir()
    return path


def identity(path):
    info = path.lstat()
    return info.st_dev, info.st_ino


def holder(common, anchor):
    child = subprocess.Popen([sys.executable, "-c", HOLDER, str(AGENT), str(common), str(anchor)],
                             stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    assert child.stdout.readline().strip() == "held"
    return child


def test_guard_excludes_other_descriptions_and_releases_on_exit(common, tmp_path):
    with git_mutation(common, anchor=tmp_path):
        with pytest.raises(GitMutationBusy) as busy:
            with git_mutation(common, anchor=tmp_path):
                pytest.fail("contended acquisition must not yield")
        assert (busy.value.resource, busy.value.wait) == (MUTATION, 0.0)
    with git_mutation(common, anchor=tmp_path):
        pass
    assert (common / LOCK_NAME).stat().st_mode & 0o777 == 0o600


def test_bounded_wait_admits_after_release(common, tmp_path):
    entered, release, admitted = threading.Event(), threading.Event(), []

    def own():
        with git_mutation(common, anchor=tmp_path):
            entered.set()
            release.wait(60)

    owner = threading.Thread(target=own)
    owner.start()
    assert entered.wait(60)
    def wait():
        with git_mutation(common, anchor=tmp_path, wait=60):
            admitted.append(True)

    waiter = threading.Thread(target=wait)
    waiter.start()
    started = time.monotonic()
    with pytest.raises(GitMutationBusy):
        with git_mutation(common, anchor=tmp_path):
            pass
    assert time.monotonic() - started < 30
    release.set()
    owner.join(60)
    waiter.join(60)
    assert admitted == [True]


@pytest.mark.parametrize("unsafe", ["symlink", "hardlink", "public", "fifo", "directory"])
def test_unsafe_lock_files_refuse_without_repair(common, tmp_path, unsafe):
    lock, other = common / LOCK_NAME, tmp_path / "other"
    other.write_bytes(b"other")
    if unsafe == "symlink":
        lock.symlink_to(other)
    elif unsafe == "hardlink":
        os.link(other, lock)
    elif unsafe == "public":
        lock.write_bytes(b"")
        lock.chmod(0o666)
    elif unsafe == "fifo":
        os.mkfifo(lock, 0o600)
    else:
        lock.mkdir()
    before = identity(lock)
    with pytest.raises((GitMutationUnsafe, OSError)):
        with git_mutation(common, anchor=tmp_path):
            pytest.fail("unsafe lock must not yield")
    assert identity(lock) == before and other.read_bytes() == b"other"


@pytest.mark.parametrize("change", ["workspace", "lock"])
def test_identity_change_while_waiting_refuses(common, tmp_path, monkeypatch, change):
    anchor = tmp_path / "workspace"
    anchor.mkdir()
    entered, release, polling, outcome = threading.Event(), threading.Event(), threading.Event(), []

    def sleep(seconds):
        polling.set()
        time.sleep(seconds)

    monkeypatch.setattr(contract, "time", SimpleNamespace(monotonic=time.monotonic, sleep=sleep))

    def own():
        with git_mutation(common, anchor=anchor):
            entered.set()
            release.wait(60)

    def wait():
        try:
            with git_mutation(common, anchor=anchor, wait=60):
                outcome.append("held")
        except GitMutationUnsafe as error:
            outcome.append(error.kind)

    owner = threading.Thread(target=own)
    owner.start()
    assert entered.wait(60)
    waiter = threading.Thread(target=wait)
    waiter.start()
    assert polling.wait(60)
    if change == "workspace":
        anchor.rename(tmp_path / "moved")
        anchor.mkdir()
    else:
        replacement = common / "replacement"
        replacement.write_bytes(b"")
        replacement.chmod(0o600)
        replacement.replace(common / LOCK_NAME)
    release.set()
    owner.join(60)
    waiter.join(60)
    assert outcome == ["replaced"]


def test_python_holder_crash_releases_without_unlink(common, tmp_path):
    child = holder(common, tmp_path)
    try:
        before = identity(common / LOCK_NAME)
        with pytest.raises(GitMutationBusy):
            with git_mutation(common, anchor=tmp_path):
                pass
        child.kill()
        child.wait(60)
        with git_mutation(common, anchor=tmp_path):
            assert identity(common / LOCK_NAME) == before
    finally:
        if child.poll() is None:
            child.kill()
            child.wait(60)


def test_index_writer_refuses_existing_lock_and_removes_only_its_own(tmp_path, monkeypatch):
    monkeypatch.syspath_prepend(str(AGENT.parents[1]))
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    index = tmp_path / ".git/index"
    lock = tmp_path / ".git/index.lock"
    lock.write_bytes(b"foreign")
    with pytest.raises(GitMutationBusy) as busy:
        with index_writer(tmp_path, index):
            pytest.fail("existing index lock must not yield")
    assert busy.value.resource == INDEX and lock.read_bytes() == b"foreign"
    lock.unlink()
    with index_writer(tmp_path, index) as (held, fd):
        assert held == lock and os.fstat(fd).st_ino == lock.stat().st_ino
    assert not lock.exists()
