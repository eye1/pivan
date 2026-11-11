"""Actual-child policy and finite observed-result recovery (T1479)."""
from contextlib import contextmanager
import errno
import fcntl
import json
import os
import signal
import subprocess
import sys
import threading
import time

import pytest

from test_git_operation_records import PACKAGE, adapters, environment, git, snapshots, tools


@pytest.mark.parametrize("value", ["call_123|fc_456", "session:abc-123", "", "x" * 161, "call\nsecret", "call secret", "token=secret", "é"])
def test_diagnostic_context_ingestion_and_stored_projection(tmp_path, value):
    env = dict(environment(tmp_path), PIVAN_GIT_DIAGNOSTIC_SESSION=value,
               PIVAN_GIT_DIAGNOSTIC_CALL=value, PI_SESSION_ID="not-the-pi-session")
    context = tools.operation_context(env)
    store = tools.OperationStore(env)
    writer = store.begin("status", {}, context, None)
    valid = value in ("call_123|fc_456", "session:abc-123")
    for field in ("sessionId", "toolCallId"):
        assert writer.record["context"].get(field) == (value if valid else None)
    # Direct producers pass the same projection, not just ingestion.
    assert tools._context_projection({"sessionId": value}).get("sessionId") == (value if valid else None)
    writer.close(); store.close()


@pytest.mark.parametrize("optional,option,refresh", [(None, None, False), ("0", None, False),
                                                       ("1", None, True), ("1", "--no-optional-locks", False)])
def test_actual_git_optional_refresh_and_required_writes(tmp_path, optional, option, refresh):
    env = adapters(tmp_path, environment(tmp_path))
    if optional is not None:
        env["GIT_OPTIONAL_LOCKS"] = optional
    repo = tmp_path / "repo"
    assert git(env, "init", str(repo)).returncode == 0
    authored = repo / "file"
    authored.write_bytes(b"authored bytes\n")
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    assert git(env, "-C", str(repo), "commit", "-m", "fixture").returncode == 0
    head = (repo / ".git/refs/heads" / git(env, "-C", str(repo), "branch", "--show-current").stdout.decode().strip()).read_bytes()
    index = repo / ".git/index"
    before = index.read_bytes(), index.stat().st_ino, index.stat().st_mtime_ns
    metadata = authored.stat()
    # Same bytes and size, different stat data: status would optionally refresh.
    os.utime(authored, ns=(metadata.st_atime_ns, metadata.st_mtime_ns - 2_000_000_000))
    options = [option] if option else []
    result = git(env, "-C", str(repo), *options, "status", "--porcelain")
    assert (result.returncode, result.stdout, result.stderr) == (0, b"", b"")
    after = index.read_bytes(), index.stat().st_ino, index.stat().st_mtime_ns
    assert (after != before) is refresh
    assert authored.read_bytes() == b"authored bytes\n"
    assert git(env, "-C", str(repo), "rev-parse", "HEAD").stdout.strip() == head.strip()
    assert git(env, "-C", str(repo), "ls-files", "--stage").stdout.count(b"file") == 1
    authored.write_bytes(b"new authored bytes\n")
    # Required writes still run even when optional locks are disabled.
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    lock = repo / ".git/index.lock"
    lock.write_bytes(b"foreign lock")
    held = index.read_bytes()
    refused = git(env, "-C", str(repo), "add", "file")
    assert refused.returncode != 0 and b"index.lock" in refused.stderr
    assert lock.read_bytes() == b"foreign lock" and index.read_bytes() == held
    assert all(r["lifecycle"] == "exited" for r in snapshots(tmp_path))


@pytest.mark.parametrize("suppress", [False, True])
def test_actual_diff_refresh_hole_and_scoped_suppression(tmp_path, suppress):
    env = adapters(tmp_path, environment(tmp_path))
    repo = tmp_path / "repo"
    assert git(env, "init", str(repo)).returncode == 0
    authored = repo / "file"
    authored.write_bytes(b"authored bytes\n")
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    assert git(env, "-C", str(repo), "commit", "-m", "fixture").returncode == 0
    # Persisted opt-in must lose to the scoped command, but remain unchanged.
    assert git(env, "-C", str(repo), "config", "diff.autoRefreshIndex", "true").returncode == 0
    index, config = repo / ".git/index", repo / ".git/config"
    before = index.read_bytes(), index.stat().st_ino, index.stat().st_mtime_ns
    config_before = config.read_bytes()
    head = git(env, "-C", str(repo), "rev-parse", "HEAD").stdout
    staged = git(env, "-C", str(repo), "ls-files", "--stage").stdout
    metadata = authored.stat()
    os.utime(authored, ns=(metadata.st_atime_ns, metadata.st_mtime_ns - 2_000_000_000))
    trace = tmp_path / "trace.jsonl"
    options = ["-c", "diff.autoRefreshIndex=false"] if suppress else []
    result = git(dict(env, GIT_OPTIONAL_LOCKS="0", GIT_TRACE2_EVENT=str(trace)),
                 "-C", str(repo), *options, "diff", "--", "file")
    assert (result.returncode, result.stdout, result.stderr) == (0, b"", b"")
    writes = [json.loads(line) for line in trace.read_text().splitlines()
              if json.loads(line).get("label") == "do_write_index"]
    after = index.read_bytes(), index.stat().st_ino, index.stat().st_mtime_ns
    assert (after == before) is suppress
    assert bool(writes) is not suppress  # actual Git's lock-held write region
    assert config.read_bytes() == config_before and authored.read_bytes() == b"authored bytes\n"
    assert git(env, "-C", str(repo), "rev-parse", "HEAD").stdout == head
    assert git(env, "-C", str(repo), "ls-files", "--stage").stdout == staged
    # Suppression of this diff never weakens an intentional writer's lock.
    lock = repo / ".git/index.lock"
    lock.write_bytes(b"held required lock")
    refused = git(env, "-C", str(repo), "add", "file")
    assert refused.returncode != 0 and b"index.lock" in refused.stderr
    assert lock.read_bytes() == b"held required lock" and index.read_bytes() == after[0]


@pytest.mark.parametrize("stage", ["start-before", "start-after", "finish-before", "finish-after", "sync"])
def test_transient_partial_snapshot_reconciles_one_observed_child(tmp_path, monkeypatch, stage):
    env = environment(tmp_path)
    original = tools.OperationStore._snapshot
    calls = []
    failed = False
    def snapshot(self, record):
        nonlocal failed
        calls.append(record["lifecycle"])
        target = "running" if stage.startswith("start") else "exited"
        if record["lifecycle"] == target and not failed:
            failed = True
            if stage.endswith("after"):
                original(self, record)
            raise OSError(errno.EIO, "injected")
        return original(self, record)
    if stage == "sync":
        sync = tools.OperationStore._sync_directory
        def sync_once(self):
            nonlocal failed
            if calls and calls[-1] == "exited" and not failed:
                failed = True
                raise OSError(errno.EIO, "injected directory sync")
            return sync(self)
        monkeypatch.setattr(tools.OperationStore, "_sync_directory", sync_once)
        def counted(self, record):
            calls.append(record["lifecycle"])
            return original(self, record)
        monkeypatch.setattr(tools.OperationStore, "_snapshot", counted)
    else:
        monkeypatch.setattr(tools.OperationStore, "_snapshot", snapshot)
    monkeypatch.setattr(tools.os, "environ", env)
    monkeypatch.chdir(tmp_path)
    assert tools.run_git("/bin/sh", ["-c", "printf once >> count; exit 23"]) == 23
    assert (tmp_path / "count").read_bytes() == b"once"
    assert failed
    records = snapshots(tmp_path)
    assert len(records) == 1
    record = tools.read_operation(records[0]["operationId"], env)["record"]
    assert record["lifecycle"] == "exited" and record["exitCode"] == 23
    assert record["revision"] == (1 if stage == "start-before" else 2)
    assert calls.count("exited") == (2 if stage == "finish-before" else 1)


@pytest.mark.parametrize("permanent", [False, True])
def test_terminal_flock_contention_has_finite_budget(tmp_path, monkeypatch, permanent):
    env = environment(tmp_path)
    store = tools.OperationStore(env)
    writer = store.begin("status", {}, {}, None)
    writer.update(pid=os.getpid())
    holder = tools.OperationStore(env)
    fcntl.flock(holder.lock, fcntl.LOCK_EX)
    release = threading.Event()
    released = threading.Event()
    def hold():
        assert release.wait(5)
        fcntl.flock(holder.lock, fcntl.LOCK_UN)
        released.set()
    thread = threading.Thread(target=hold)
    thread.start()
    original = store.transaction
    busy = []
    @contextmanager
    def transaction():
        try:
            with original():
                yield
        except tools.RecordingUnavailable as error:
            if str(error) == "store-busy":
                busy.append(True)
                if not permanent:
                    release.set()
                    assert released.wait(5)
            raise
    monkeypatch.setattr(store, "transaction", transaction)
    started = time.monotonic()
    try:
        if permanent:
            with pytest.raises(tools.RecordingUnavailable, match="store-busy"):
                writer.finish(returncode=-signal.SIGTERM)
        else:
            writer.finish(returncode=-signal.SIGTERM)
        assert time.monotonic() - started < 2
    finally:
        release.set(); thread.join(5)
    assert len(busy) == (tools.TERMINAL_ATTEMPTS if permanent else 1)
    record = tools.read_operation(writer.record["operationId"], env)["record"]
    assert record["lifecycle"] == ("running" if permanent else "exited")
    assert record["signal"] == (None if permanent else signal.SIGTERM)
    writer.close(); holder.close(); store.close()


def test_terminal_conflict_never_adopts_newer_unrelated_facts(tmp_path):
    store = tools.OperationStore(environment(tmp_path))
    writer = store.begin("status", {}, {}, None)
    old = dict(writer.record)
    writer.update(pid=os.getpid())
    newer = dict(writer.record)
    writer.record = old
    with pytest.raises(tools.RecordingUnavailable, match="revision-conflict"):
        writer.finish(returncode=0)
    assert store.read(newer["operationId"])["record"] == newer
    writer.close(); store.close()


@pytest.mark.parametrize("spawn_failed", [False, True])
def test_permanent_terminal_io_preserves_result_and_degraded_health(tmp_path, monkeypatch, spawn_failed):
    original = tools.OperationStore._snapshot
    attempts = []
    def snapshot(self, record):
        if record["lifecycle"] in ("exited", "spawn-failed"):
            attempts.append(record)
            raise OSError(errno.ENOSPC, "fixture full")
        return original(self, record)
    env = environment(tmp_path)
    monkeypatch.setattr(tools.OperationStore, "_snapshot", snapshot)
    monkeypatch.setattr(tools.os, "environ", env)
    if spawn_failed:
        with pytest.raises(FileNotFoundError):
            tools.run_git(str(tmp_path / "missing"), ["--unknown"])
    else:
        assert tools.run_git("/bin/sh", ["-c", "exit 23"]) == 23
    assert len(attempts) == tools.TERMINAL_ATTEMPTS
    assert all(r == attempts[0] for r in attempts)
    record = snapshots(tmp_path)[0]
    assert record["lifecycle"] == ("intent" if spawn_failed else "running")
    assert record["exitCode"] is None and record["signal"] is None
    assert tools.recording_health(env)["availability"] == "degraded"


def test_partial_replace_never_overwrites_newer_revision(tmp_path, monkeypatch):
    store = tools.OperationStore(environment(tmp_path))
    writer = store.begin("status", {}, {}, None)
    original = store._snapshot
    newer = []
    def replaced_then_conflicted(record):
        original(record)
        other = dict(record, revision=record["revision"] + 1, exitCode=42)
        original(other)
        newer.append(other)
        raise OSError(errno.EIO, "after replaced snapshot and newer writer")
    monkeypatch.setattr(store, "_snapshot", replaced_then_conflicted)
    with pytest.raises(tools.RecordingUnavailable, match="revision-conflict"):
        writer.finish(returncode=23)
    assert len(newer) == 1 and store.read(writer.record["operationId"])["record"] == newer[0]
    writer.close(); store.close()


def test_permanent_post_replace_sync_is_readable_but_degraded(tmp_path, monkeypatch):
    env = environment(tmp_path)
    original = tools.OperationStore._snapshot
    terminal = []
    def snapshot(self, record):
        terminal[:] = [record["lifecycle"] == "exited"]
        return original(self, record)
    sync = tools.OperationStore._sync_directory
    def fail_sync(self):
        if terminal == [True]:
            raise OSError(errno.EIO, "persistent sync failure")
        return sync(self)
    monkeypatch.setattr(tools.OperationStore, "_snapshot", snapshot)
    monkeypatch.setattr(tools.OperationStore, "_sync_directory", fail_sync)
    monkeypatch.setattr(tools.os, "environ", env)
    assert tools.run_git("/bin/sh", ["-c", "exit 23"]) == 23
    record = snapshots(tmp_path)[0]
    assert record["lifecycle"] == "exited" and record["exitCode"] == 23 and record["revision"] == 2
    assert tools.read_operation(record["operationId"], env)["availability"] == "available"
    assert tools.recording_health(env)["availability"] == "degraded"


def test_observed_spawn_failure_recovers_without_child_or_second_record(tmp_path, monkeypatch):
    original = tools.OperationStore._snapshot
    failed = []
    def snapshot(self, record):
        if record["lifecycle"] == "spawn-failed" and not failed:
            failed.append(True)
            raise OSError(errno.EIO, "injected")
        return original(self, record)
    monkeypatch.setattr(tools.OperationStore, "_snapshot", snapshot)
    monkeypatch.setattr(tools.os, "environ", environment(tmp_path))
    with pytest.raises(FileNotFoundError):
        tools.run_git(str(tmp_path / "missing"), ["--unknown"])
    records = snapshots(tmp_path)
    assert len(records) == 1 and records[0]["lifecycle"] == "spawn-failed"
    assert records[0]["exitCode"] is None and records[0]["git"]["pid"] is None


@pytest.mark.parametrize("group", [False, True])
def test_cancellation_result_survives_transient_terminal_failure(tmp_path, group):
    program = """import runpy,sys,errno
m=runpy.run_path(sys.argv[1]); cls=m['OperationStore']; original=cls._snapshot; failed=[]
def snapshot(self,record):
    if record['lifecycle']=='exited' and not failed:
        failed.append(True); raise OSError(errno.EIO,'injected')
    return original(self,record)
cls._snapshot=snapshot
# Readiness must follow stderr emission: the parent may cancel the entire group
# immediately after reading it, before this shell can execute another command.
sys.exit(m['run_git']('/bin/sh',['-c','printf original-error >&2; printf ready; exec sleep 30']))
"""
    child = subprocess.Popen([sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py")],
                             env=environment(tmp_path), start_new_session=True,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert child.stdout.read(5) == b"ready"
    if group:
        os.killpg(child.pid, signal.SIGTERM)
    else:
        child.send_signal(signal.SIGTERM)
    stdout, stderr = child.communicate(timeout=10)
    assert (child.returncode, stdout, stderr) == (-signal.SIGTERM, b"", b"original-error")
    records = snapshots(tmp_path)
    assert len(records) == 1 and records[0]["signal"] == signal.SIGTERM
    assert records[0]["exitCode"] is None and records[0]["lifecycle"] == "exited"
    with pytest.raises(ProcessLookupError):
        os.kill(records[0]["git"]["pid"], 0)


@pytest.mark.parametrize("observed", [False, True])
def test_sigkill_before_durable_terminal_never_synthesizes_outcome(tmp_path, observed):
    program = """import runpy,sys,os,signal
m=runpy.run_path(sys.argv[1]); cls=m['OperationWriter']
if sys.argv[2]=='yes':
    def finish(self,**kwargs):
        print('observed',flush=True); signal.pause()
    cls.finish=finish
    command='exit 23'
else:
    update=cls.update
    def running(self,**kwargs):
        update(self,**kwargs)
        if kwargs.get('pid') is not None: print('running',end='',flush=True)
    cls.update=running
    command='exec sleep 30'
m['run_git']('/bin/sh',['-c',command])
"""
    child = subprocess.Popen([sys.executable, "-I", "-B", "-c", program,
                              str(PACKAGE / "managed_tools.py"), "yes" if observed else "no"],
                             env=environment(tmp_path), start_new_session=True,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    assert child.stdout.read(9 if observed else 7) == (b"observed\n" if observed else b"running")
    # Only fixture-owned group. Before observation, both supervisor and Git die;
    # after observation, Git was reaped and only supervisor remains.
    os.killpg(child.pid, signal.SIGKILL)
    child.communicate(timeout=10)
    assert child.returncode == -signal.SIGKILL
    record = snapshots(tmp_path)[0]
    assert record["lifecycle"] == "running"
    assert record["exitCode"] is None and record["signal"] is None and record["finishedAt"] is None
