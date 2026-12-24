import errno
import importlib.util
import json
import os
from pathlib import Path
import signal
import select
import shlex
import shutil
import subprocess
import sys

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("record_tools", PACKAGE / "managed_tools.py")
tools = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tools)


def environment(root):
    env = {k: v for k, v in os.environ.items() if not k.startswith(("PIVAN_", "GIT_")) and k not in ("BASH_ENV", "ENV")}
    env.update(PIVAN_WORKSPACE_ROOT=str(root), HOME=str(root), GIT_CONFIG_NOSYSTEM="1",
               GIT_CONFIG_GLOBAL=os.devnull, GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.test",
               GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.test")
    return env


def snapshots(root):
    return [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")]


def adapters(root, env):
    directory = root / "adapters"
    directory.mkdir()
    tools.write_adapters(directory, PACKAGE / "managed_tools.py", sys.executable, root / "absent-managed")
    return dict(env, PATH=str(directory) + os.pathsep + env["PATH"])


RECORDED_READ = ("-c", "diff.autoRefreshIndex=false", "diff", "--quiet")


def git(env, *args, **kwargs):
    return subprocess.run(["git", *args], env=env, capture_output=True, timeout=20, **kwargs)


def test_atomic_revisions_unknown_schema_and_no_false_finish(tmp_path, monkeypatch):
    env = environment(tmp_path)
    store = tools.OperationStore(env)
    writer = store.begin("status", {"reason": "not-resolved"}, {}, None)
    operation_id = writer.record["operationId"]
    assert tools.read_operation(operation_id, env)["record"]["lifecycle"] == "intent"
    assert tools.read_operation(operation_id, env)["observation"] == {
        "terminalOutcome": "unobserved", "processActivity": "not-assessed"}
    writer.update(pid=os.getpid())
    assert writer.record["git"]["birth"]
    before = tools.read_operation(operation_id, env)["record"]
    replace = tools.os.replace
    monkeypatch.setattr(tools.os, "replace", lambda *a, **kw: (_ for _ in ()).throw(OSError("injected before commit")))
    with pytest.raises(OSError):
        writer.update(returncode=0)
    assert tools.read_operation(operation_id, env)["record"] == before
    monkeypatch.setattr(tools.os, "replace", replace)
    writer.close()
    assert tools.read_operation(operation_id, env)["record"]["lifecycle"] == "running"
    with pytest.raises(tools.RecordingUnavailable):
        writer.update(returncode=0)
    path = store.path / (operation_id + ".json")
    path.write_text(json.dumps(dict(before, schemaVersion=999)))
    assert tools.read_operation(operation_id, env)["availability"] == "unavailable"
    store.close()


def test_shared_lock_publication_uses_exclusive_create_then_nofollow_open(tmp_path, monkeypatch):
    env = environment(tmp_path)
    real_open = tools.os.open
    def guarded_open(path, flags, *args, **kwargs):
        if path == ".lock" and flags & os.O_CREAT:
            assert flags & os.O_EXCL, "nonexclusive O_CREAT can race on macOS"
        return real_open(path, flags, *args, **kwargs)
    monkeypatch.setattr(tools.os, "open", guarded_open)
    first = tools.OperationStore(env)
    second = tools.OperationStore(env)
    assert os.fstat(first.lock).st_ino == os.fstat(second.lock).st_ino
    first.close(); second.close()


def test_conflicting_revision_does_not_overwrite(tmp_path):
    store = tools.OperationStore(environment(tmp_path))
    writer = store.begin("status", {}, {}, None)
    stale = dict(writer.record)
    writer.update(pid=os.getpid())
    current = dict(writer.record)
    writer.record = stale
    with pytest.raises(tools.RecordingUnavailable) as refused:
        writer.update(returncode=0)
    assert refused.value.args == ("revision-conflict",)
    assert store.read(current["operationId"])["record"] == current
    writer.close(); store.close()


@pytest.mark.parametrize("kind", ["symlink-root", "symlink-record", "fifo-record", "hardlink-record", "public-record", "oversized"])
def test_unsafe_paths_and_bounded_reader(tmp_path, kind):
    env = environment(tmp_path)
    target = tmp_path / "untouched"
    target.write_bytes(b"sentinel")
    if kind == "symlink-root":
        (tmp_path / ".pivan-state-log").symlink_to(tmp_path)
        assert tools.read_operation("a" * 32, env)["availability"] == "unavailable"
        with pytest.raises(OSError):
            tools.OperationStore(env)
    else:
        store = tools.OperationStore(env)
        path = store.path / ("a" * 32 + ".json")
        if kind == "symlink-record": path.symlink_to(target)
        elif kind == "fifo-record": os.mkfifo(path, 0o600)
        elif kind == "hardlink-record": os.link(target, path)
        elif kind == "public-record": path.write_bytes(b"{}"); path.chmod(0o644)
        else: path.write_bytes(b"x" * (tools.RECORD_BYTES + 1)); path.chmod(0o600)
        assert tools.read_operation("a" * 32, env)["availability"] == "unavailable"
        store.close()
    assert target.read_bytes() == b"sentinel"


def test_retention_never_evicts_active_and_expiry_is_unavailable(tmp_path, monkeypatch):
    env = environment(tmp_path)
    monkeypatch.setattr(tools, "RECORD_LIMIT", 2)
    store = tools.OperationStore(env)
    first = store.begin("status", {}, {}, None)
    second = store.begin("status", {}, {}, None)
    with pytest.raises(tools.RecordingUnavailable) as refused:
        store.begin("status", {}, {}, None)
    assert refused.value.args == ("active-capacity",)
    first_id = first.record["operationId"]
    second.update(returncode=0); second.close()
    third = store.begin("status", {}, {}, None)
    assert tools.read_operation(first_id, env)["availability"] == "available"
    assert tools.read_operation(second.record["operationId"], env)["availability"] == "unavailable"
    monkeypatch.setattr(tools.time, "time", lambda: first.record["updatedAt"] + tools.RECORD_AGE + 1)
    assert tools.read_operation(first_id, env)["reason"] == "expired"
    with pytest.raises(tools.RecordingUnavailable):
        store.begin("status", {}, {}, None)
    first.close(); third.close(); store.close()


def test_successful_inspection_churn_preserves_causal_and_legacy_records(tmp_path, monkeypatch):
    env = environment(tmp_path)
    monkeypatch.setattr(tools, "RECORD_LIMIT", 18)
    store = tools.OperationStore(env)
    useful = []
    def save(category, *, returncode=None, spawn_failed=False, pid=None, producer="managed-adapter", helper_event=None):
        writer = store.begin(category, {}, {}, None, producer=producer)
        if returncode is not None or spawn_failed or pid is not None or helper_event:
            writer.update(returncode=returncode, spawn_failed=spawn_failed, pid=pid,
                          helper_event=helper_event, release="not-acquired")
        writer.close()
        useful.append(dict(writer.record))
        return writer.record
    save("commit", returncode=0)
    save("update-index", returncode=0)
    save("config", returncode=0)
    save("unrecognized-command", returncode=0)
    save("status", returncode=23)
    save("rev-parse", returncode=-signal.SIGTERM)
    save("status", spawn_failed=True)
    save("status")
    save("status", pid=os.getpid())
    save("index-lock", producer="helper-index-lock", helper_event="ended")
    helper = store.begin("index-lock", {}, {}, None, producer="helper-index-lock")
    helper.update(helper_event="acquired", physical=tmp_path.stat())
    helper.update(helper_event="ended", release="unlinked", outcome="returned")
    helper.close(); useful.append(dict(helper.record))
    for kind in ("legacy", "unknown"):
        record = save("status", returncode=0)
        record = dict(record)
        if kind == "legacy":
            record.pop("producer")
        else:
            record["category"] = "future-category"
        with store.transaction():
            store._snapshot(record)
        useful[-1] = record
    for _ in range(60):
        writer = store.begin("status", {}, {}, None, producer="native")
        writer.update(returncode=0)
        writer.close()
    assert all(store.read(record["operationId"])["record"] == record for record in useful)
    rows = list(store.path.glob("*.json"))
    assert len(rows) == tools.RECORD_LIMIT
    assert sum(p.stat().st_size for p in rows) <= tools.RECORD_LIMIT * tools.RECORD_BYTES
    assert len(list(store.path.iterdir())) <= 2 * tools.RECORD_LIMIT + 4
    assert all(p.stat().st_mode & 0o777 == 0o600 for p in store.path.iterdir())
    store.close()


def test_priority_still_expires_useful_and_evicts_oldest_at_finite_capacity(tmp_path, monkeypatch):
    env = environment(tmp_path)
    monkeypatch.setattr(tools, "RECORD_LIMIT", 3)
    clock = [1000000.0]
    monkeypatch.setattr(tools.time, "time", lambda: clock[0])
    store = tools.OperationStore(env)
    ids = []
    for _ in range(4):
        writer = store.begin("commit", {}, {}, None)
        writer.update(returncode=0); writer.close()
        ids.append(writer.record["operationId"])
        clock[0] += 1
    assert store.read(ids[0])["availability"] == "unavailable"
    assert len(list(store.path.glob("*.json"))) == 3
    clock[0] += tools.RECORD_AGE + 1
    assert store.read(ids[-1])["reason"] == "expired"
    writer = store.begin("status", {}, {}, None)
    assert len(list(store.path.glob("*.json"))) == 1
    assert all(store.read(i)["availability"] == "unavailable" for i in ids)
    writer.close(); store.close()


def test_completed_inspection_lease_wins_over_retention_priority(tmp_path, monkeypatch):
    monkeypatch.setattr(tools, "RECORD_LIMIT", 2)
    store = tools.OperationStore(environment(tmp_path))
    leased = store.begin("status", {}, {}, None)
    leased.update(returncode=0)
    useful = store.begin("commit", {}, {}, None)
    useful.update(returncode=0); useful.close()
    newest = store.begin("status", {}, {}, None)
    assert store.read(leased.record["operationId"])["record"]["exitCode"] == 0
    assert store.read(useful.record["operationId"])["availability"] == "unavailable"
    newest.close(); leased.close(); store.close()


@pytest.mark.parametrize("stage", ["begin", "running", "exited"])
def test_default_transaction_admission_refuses_busy_without_partial_read(tmp_path, stage):
    assert tools.LOCK_SECONDS == 0.1
    env = environment(tmp_path)
    store = tools.OperationStore(env)
    contender = tools.OperationStore(env)
    writer = None
    try:
        writer = store.begin("commit", {}, {}, None)
        if stage == "exited":
            writer.update(pid=os.getpid())
        operation = {"begin": lambda: store.begin("status", {}, {}, None),
                     "running": lambda: writer.update(pid=os.getpid()),
                     "exited": lambda: writer.update(returncode=0)}[stage]
        before = dict(writer.record)
        with contender.transaction():
            with pytest.raises(tools.RecordingUnavailable) as refused:
                operation()
            assert refused.value.args == ("store-busy",)
            result = tools.read_operation(writer.record["operationId"], env)
            assert result["availability"] == "unavailable"
            assert result["category"] == "store-busy"
            assert "record" not in result
        assert tools.read_operation(writer.record["operationId"], env)["record"] == before
        assert snapshots(tmp_path) == [before]
        recovered = operation()
        if recovered is not None:
            recovered.close()
        assert tools.read_operation(writer.record["operationId"], env)["record"] == writer.record
    finally:
        if writer is not None:
            writer.close()
        contender.close(); store.close()


def test_concurrent_churn_pruning_and_canonical_reader_preserve_useful(tmp_path, monkeypatch):
    env = environment(tmp_path)
    monkeypatch.setattr(tools, "RECORD_LIMIT", 8)
    store = tools.OperationStore(env)
    writer = store.begin("commit", {}, {}, None)
    writer.update(returncode=0); writer.close()
    operation_id = writer.record["operationId"]
    program = """import runpy,sys
m=runpy.run_path(sys.argv[1])
# Test churn progress/integrity, not a loaded runner's 100ms scheduling. The
# independent busy-admission test retains the unchanged production bound.
m['OperationStore'].begin.__globals__.update(RECORD_LIMIT=8, LOCK_SECONDS=5)
s=m['OperationStore']()
for _ in range(16):
    w=s.begin('status',{}, {},None); w.update(returncode=0); w.close()
    r=s.read(sys.argv[2])
    assert r['availability']=='available' and r['record']['exitCode']==0, r
s.close()
"""
    children = [subprocess.Popen([sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py"), operation_id],
                                env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE) for _ in range(3)]
    outcomes = [(child.communicate(timeout=20), child.returncode) for child in children]
    assert all(code == 0 for _, code in outcomes), outcomes
    assert store.read(operation_id)["record"] == writer.record
    assert len(list(store.path.glob("*.json"))) == 8
    store.close()


def test_read_only_missing_and_invalid_lookup(tmp_path):
    env = environment(tmp_path)
    assert tools.read_operation("../escape", env)["availability"] == "unavailable"
    assert not (tmp_path / ".pivan-state-log").exists()
    assert tools.recording_health(env)["availability"] == "unavailable"


def test_context_and_projection_do_not_serialize_extra_fields(tmp_path):
    env = environment(tmp_path)
    task = tmp_path / "epics/E0005-test/T1406-test"
    task.mkdir(parents=True)
    env.update(PIVAN_TASK_PATH=str(task), PIVAN_LOG_ORIGIN_SESSION="session:123", PIVAN_LOG_ORIGIN_CALL="call.456", PASSWORD="secret-credential")
    context = tools.operation_context(env)
    assert context["taskPath"] == str(task.resolve())
    store = tools.OperationStore(env)
    writer = store.begin("secret-credential", {"argv": "secret-credential", "reason": "secret-credential"}, dict(context, password="secret-credential"), "secret-credential")
    raw = (store.path / (writer.record["operationId"] + ".json")).read_bytes()
    assert b"secret-credential" not in raw
    assert writer.record["category"] == "redacted"
    writer.close(); store.close()


def test_process_identity_unavailable_does_not_imply_absence(monkeypatch):
    monkeypatch.setattr(tools.sys, "platform", "unsupported")
    result = tools.process_identity(123)
    assert result["pid"] == 123 and result["birth"] is None and result["reason"]


def test_concurrent_writers_readers_and_pruner(tmp_path, monkeypatch):
    env = environment(tmp_path)
    program = """import runpy,sys,json,os
m=runpy.run_path(sys.argv[1])
g=m['OperationStore'].begin.__globals__
# Progress/integrity has a finite child-local budget; default refusal is tested
# separately. Keep real flock and report actual contention, not just readiness.
g['LOCK_SECONDS']=5
s=m['OperationStore'](); w=None
flock=g['fcntl'].flock
reported=False
def observed_flock(fd, flags):
    global reported
    try:
        return flock(fd, flags)
    except BlockingIOError:
        if fd == s.lock and not reported:
            reported=True
            print('contended', flush=True)
        raise
g['fcntl'].flock=observed_flock
try:
    for stage in ('intent', 'running', 'exited'):
        assert sys.stdin.readline().strip() == stage
        reported=False
        if stage == 'intent': w=s.begin('status',{}, {},None)
        elif stage == 'running': w.update(pid=os.getpid())
        else: w.update(returncode=0)
        print(json.dumps(w.record), flush=True)
finally:
    if w is not None: w.close()
    s.close()
"""
    def receive(child):
        assert select.select([child.stdout], [], [], 20)[0], "writer response timed out"
        line = child.stdout.readline()
        assert line, ("writer exited before its response", child.communicate(timeout=5), child.returncode)
        return line.strip()

    contender = tools.OperationStore(env)
    children = []
    ids = []
    try:
        for _ in range(6):
            children.append(subprocess.Popen(
                [sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py")],
                env=env, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
        for revision, stage in enumerate(("intent", "running", "exited")):
            with contender.transaction():
                for child in children:
                    child.stdin.write(stage + "\n"); child.stdin.flush()
                assert [receive(child) for child in children] == ["contended"] * 6
                result = tools.read_operation(ids[0] if ids else "a" * 32, env)
                assert result["category"] == "store-busy" and "record" not in result
            records = []
            with monkeypatch.context() as progress:
                progress.setattr(tools, "LOCK_SECONDS", 5)
                for child in children:
                    record = json.loads(receive(child))
                    records.append(record)
                    result = tools.read_operation(record["operationId"], env)
                    assert result["availability"] == "available", result
                    assert result["record"] == record
                    assert record["lifecycle"] == stage and record["revision"] == revision
                    assert record["exitCode"] == (0 if stage == "exited" else None)
                current_ids = [record["operationId"] for record in records]
                assert len(set(current_ids)) == 6 and all(current_ids)
                if ids:
                    assert current_ids == ids
                ids = current_ids
        outcomes = [(child.communicate(timeout=20), child.returncode) for child in children]
        assert all(code == 0 for _, code in outcomes), outcomes
        assert all(tools.read_operation(i, env)["record"]["exitCode"] == 0 for i in ids)
        root = tools.record_root(env)
        assert root.stat().st_mode & 0o777 == 0o700
        assert all(p.stat().st_mode & 0o777 == 0o600 for p in root.iterdir())
    finally:
        for child in children:
            if child.poll() is None:
                child.kill()
            child.communicate(timeout=5)
        contender.close()


def test_real_git_worktree_index_routing_redaction_and_trace2(tmp_path):
    env = adapters(tmp_path, environment(tmp_path))
    repo = tmp_path / "checkout"
    assert git(env, "init", str(repo)).returncode == 0
    secret = "sentinel-password-content"
    (repo / "file").write_text(secret)
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    assert git(env, "-C", str(repo), "-c", "user.password=" + secret, "commit", "-m", secret).returncode == 0
    worktree = tmp_path / "linked"
    assert git(env, "-C", str(repo), "worktree", "add", "-b", "linked", str(worktree)).returncode == 0
    trace = tmp_path / "trace2"
    index = worktree / "alternate index"
    result = git(dict(env, GIT_TRACE2_EVENT=str(trace), GIT_INDEX_FILE=str(index)), "-C", str(worktree), *RECORDED_READ)
    assert result.returncode == 0, result.stderr
    records = snapshots(tmp_path)
    assert len(records) == 5
    initial = next(r for r in records if r["category"] == "init")
    assert initial["repository"]["reason"] == "unsupported-routing"
    assert "gitDir" not in initial["repository"]
    status = next(r for r in records if r["category"] == "diff")
    identity = status["repository"]
    assert identity["checkout"] == str(worktree.resolve())
    assert identity["index"]["path"] == str(index.resolve())
    assert identity["commonDir"]["path"] == str((repo / ".git").resolve())
    assert identity["gitDir"]["path"] != identity["commonDir"]["path"]
    events = [json.loads(line) for line in trace.read_text().splitlines()]
    assert len([e for e in events if e["event"] == "start"]) == 1
    assert all(r["lifecycle"] == "exited" and r["exitCode"] == 0 for r in records)
    assert all(secret.encode() not in p.read_bytes() for p in tools.record_root(env).iterdir())
    assert not (repo / ".git/index.lock").exists()


def test_explicit_gitdir_relative_index_and_redacted_alias(tmp_path):
    env = adapters(tmp_path, environment(tmp_path))
    repo = tmp_path / "checkout"
    assert git(env, "init", str(repo)).returncode == 0
    result = git(dict(env, GIT_INDEX_FILE="relative-index"), "-C", str(repo), "--git-dir=.git", "--work-tree=.", *RECORDED_READ)
    assert result.returncode == 0, result.stderr
    status = next(r for r in snapshots(tmp_path) if r["category"] == "diff")
    assert status["repository"]["index"]["path"] == str((repo / "relative-index").resolve())
    assert status["repository"]["checkout"] == str(repo.resolve())
    assert git(env, "-C", str(repo), "-c", "alias.sentinel-secret=status", "sentinel-secret", "--porcelain").returncode == 0
    records = snapshots(tmp_path)
    alias = next(r for r in records if r["category"] == "redacted")
    assert alias["exitCode"] == 0 and alias["repository"]["reason"] == "unsupported-routing"
    assert all(b"sentinel-secret" not in p.read_bytes() for p in tools.record_root(env).iterdir())


def test_passthrough_streams_argv_failure_and_diagnostic_degradation(tmp_path):
    env = environment(tmp_path)
    executable = tmp_path / "child.py"
    executable.write_text("#!/usr/bin/env python3\nimport sys,json,os\nprint(json.dumps(sys.argv[1:]))\nprint(sys.stdin.read(),end='')\nprint('original-error',file=sys.stderr)\nsys.exit(23)\n")
    executable.chmod(0o755)
    program = "import runpy,sys; m=runpy.run_path(sys.argv[1]); sys.exit(m['run_git'](sys.argv[2],sys.argv[3:]))"
    args = ["--unknown", "", "space value", "quotes'\"", "sentinel-secret", "$HOME", "--flag"]
    command = [sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py"), str(executable), *args]
    result = subprocess.run(command, input="input-bytes\n", env=env, capture_output=True, text=True, timeout=20)
    assert result.returncode == 23 and result.stderr == "original-error\n"
    assert json.loads(result.stdout.splitlines()[0]) == args
    assert result.stdout.endswith("input-bytes\n")
    assert snapshots(tmp_path)[0]["exitCode"] == 23
    (tmp_path / ".pivan-state-log/git-operations/.lock").unlink()
    os.mkfifo(tmp_path / ".pivan-state-log/git-operations/.lock", 0o600)
    failed_recording = subprocess.run(command, input="input-bytes\n", env=env, capture_output=True, text=True, timeout=20)
    assert (failed_recording.returncode, failed_recording.stdout, failed_recording.stderr) == (result.returncode, result.stdout, result.stderr)
    assert tools.recording_health(env)["availability"] == "unavailable"


@pytest.mark.parametrize("crash", ["intent", "spawn", "identity", "exit", "finish"])
def test_injected_supervisor_crashes_preserve_incomplete_truth(tmp_path, crash):
    program = """import runpy,os,sys
m=runpy.run_path(sys.argv[1]); s=m['OperationStore'](); w=s.begin('status',{}, {},None)
if sys.argv[2]=='intent': os._exit(91)
p=__import__('subprocess').Popen(['/bin/sh','-c','exit 0'])
if sys.argv[2]=='spawn': p.wait(); os._exit(91)
w.update(pid=p.pid)
if sys.argv[2]=='identity': p.wait(); os._exit(91)
status=p.wait()
if sys.argv[2]=='exit': os._exit(91)
w.update(returncode=status); os._exit(91)
"""
    result = subprocess.run([sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py"), crash], env=environment(tmp_path), capture_output=True, timeout=20)
    assert result.returncode == 91, result.stderr
    record = snapshots(tmp_path)[0]
    assert record["lifecycle"] == ("exited" if crash == "finish" else "running" if crash in ("identity", "exit") else "intent")
    assert record["exitCode"] == (0 if crash == "finish" else None)


def test_signal_identity_and_direct_cancellation(tmp_path):
    program = "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['run_git']('/bin/sh',['-c',sys.argv[2]]))"
    env = environment(tmp_path)
    child = subprocess.Popen([sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py"), 'echo ready; exec sleep 30'], env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert child.stdout.readline() == "ready\n"
    child.send_signal(signal.SIGTERM)
    stdout, stderr = child.communicate(timeout=10)
    assert child.returncode == -signal.SIGTERM, stderr
    record = snapshots(tmp_path)[0]
    assert record["signal"] == signal.SIGTERM and record["exitCode"] is None


def test_copied_standalone_and_native_embedded_source_layouts(tmp_path):
    env = environment(tmp_path)
    module = tmp_path / "packaged module.py"
    shutil.copy2(PACKAGE / "managed_tools.py", module)
    for command in ([sys.executable, "-I", "-B", str(module), "run", "git", "--", "--version"],
                    [sys.executable, "-I", "-B", "-c", module.read_text(), "run", "git", "--", "--version"]):
        result = subprocess.run(command, env=env, cwd=tmp_path, capture_output=True, text=True, timeout=20)
        assert result.returncode == 0, result.stderr
        assert result.stdout.startswith("git version ") and not result.stderr
    records = snapshots(tmp_path)
    assert len(records) == 2 and all(r["exitCode"] == 0 for r in records)


def test_gh_nested_bash_and_hook_children_are_actual_distinct_git_records(tmp_path):
    env = adapters(tmp_path, environment(tmp_path))
    backing = tmp_path / "backing"
    backing.mkdir()
    gh = backing / "gh"
    gh.write_text('#!/bin/sh\nif [ "$1" = --version ]; then echo "gh version 2.98.0"; else exec /bin/bash -c \'git -C "$1" diff --quiet\' fixture "$1"; fi\n')
    gh.chmod(0o755)
    env["PATH"] = str(tmp_path / "adapters") + os.pathsep + str(backing) + os.pathsep + env["PATH"]
    repo = tmp_path / "checkout"
    assert git(env, "init", str(repo)).returncode == 0
    (repo / "file").write_text("fixture")
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    hook = repo / ".git/hooks/pre-commit"
    hook.write_text('#!/bin/sh\nexport PATH=' + shlex.quote(str(tmp_path / "adapters")) + ':"$PATH"\ngit status --porcelain >/dev/null\n')
    hook.chmod(0o755)
    assert git(env, "-C", str(repo), "commit", "-m", "fixture").returncode == 0
    result = subprocess.run(["gh", str(repo)], env=env, capture_output=True, timeout=20)
    assert result.returncode == 0 and result.stdout == b"", result.stderr
    records = snapshots(tmp_path)
    assert len(records) == 5
    commit = next(r for r in records if r["category"] == "commit")
    nested = [r for r in records if r["parentOperationId"] == commit["operationId"]]
    assert len(nested) == 1 and nested[0]["category"] == "status"
    assert len({r["operationId"] for r in records}) == 5
    assert all(r["exitCode"] == 0 for r in records)


def test_collision_and_spawn_failure_are_not_success(tmp_path, monkeypatch):
    env = environment(tmp_path)
    store = tools.OperationStore(env)
    writer = store.begin("status", {}, {}, None)
    first = dict(writer.record)
    monkeypatch.setattr(tools.uuid, "uuid4", lambda: type("ID", (), {"hex": first["operationId"]})())
    with pytest.raises(tools.RecordingUnavailable) as refused:
        store.begin("status", {}, {}, None)
    assert refused.value.args == ("id-collision",)
    assert store.read(first["operationId"])["record"] == first
    writer.close(); store.close()
    monkeypatch.undo()
    with monkeypatch.context() as context:
        context.setattr(tools.os, "environ", env)
        with pytest.raises(FileNotFoundError):
            tools.run_git(str(tmp_path / "missing"), ["--unknown"])
    failed = next(r for r in snapshots(tmp_path) if r["lifecycle"] == "spawn-failed")
    assert failed["exitCode"] is None and failed["signal"] is None


@pytest.mark.parametrize("failed_snapshot", [1, 2, 3])
def test_storage_failure_at_each_stage_preserves_git_result(tmp_path, monkeypatch, failed_snapshot):
    env = environment(tmp_path)
    original = tools.OperationStore._snapshot
    calls = []
    def fail_at_stage(self, record):
        calls.append(record["lifecycle"])
        if len(calls) == failed_snapshot:
            raise RuntimeError("injected diagnostic failure")
        return original(self, record)
    monkeypatch.setattr(tools.OperationStore, "_snapshot", fail_at_stage)
    monkeypatch.setattr(tools.os, "environ", env)
    assert tools.run_git("/bin/sh", ["-c", "exit 23"]) == 23
    health = tools.recording_health(env)
    marker = tools.record_root(env) / "unavailable"
    assert marker.exists() and health["lastRecordingFailureAt"]
    if failed_snapshot != 2:
        assert health["availability"] == "degraded" and health["category"] == "recording-failed"
        assert health["recovery"]
    records = snapshots(tmp_path)
    if failed_snapshot == 1:
        assert not records
    elif failed_snapshot == 2:
        assert records[0]["lifecycle"] == "exited" and records[0]["exitCode"] == 23
        assert records[0]["git"]["pid"] is None
    else:
        assert records[0]["lifecycle"] == "running" and records[0]["exitCode"] is None


def test_recording_health_keeps_failure_date_after_a_newer_readable_write(tmp_path):
    env = environment(tmp_path)
    store = tools.OperationStore(env)
    marker = store.path / "unavailable"
    older = 946684800
    try:
        writer = store.begin("status", {}, {}, None)
        record = store.path / (writer.record["operationId"] + ".json")
        writer.close()
        os.utime(record, (older - 1, older - 1))
        store.unavailable()
        os.utime(marker, (older, older))
        corrupt = store.path / ("f" * 32 + ".json")
        corrupt.touch(mode=0o600)
        warning = tools.recording_health(env)
        assert warning["availability"] == "degraded" and warning["lastRecordingFailureAt"] == "2000-01-01T00:00:00Z"
        assert corrupt.exists()
        writer = store.begin("status", {}, {}, None)
        newer_record = store.path / (writer.record["operationId"] + ".json")
        writer.close()
        os.utime(newer_record, (older + 1, older + 1))
        recovered = tools.recording_health(env)
        assert recovered["availability"] == "available" and "reason" not in recovered
        assert recovered["lastRecordingFailureAt"] == warning["lastRecordingFailureAt"]
        assert marker.exists() and newer_record.exists() and record.exists()
        store.unavailable()
        current = tools.recording_health(env)
        assert current["availability"] == "degraded" and current["lastRecordingFailureAt"] > warning["lastRecordingFailureAt"]
    finally:
        store.close()


def test_group_cancellation_and_child_signal_passthrough(tmp_path):
    env = environment(tmp_path)
    program = "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['run_git']('/bin/sh',['-c',sys.argv[2]]))"
    command = [sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py")]
    child = subprocess.Popen([*command, "echo ready; exec sleep 30"], env=env, start_new_session=True,
                             stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    assert child.stdout.readline() == "ready\n"
    os.killpg(child.pid, signal.SIGINT)
    child.communicate(timeout=10)
    assert child.returncode == -signal.SIGINT
    result = subprocess.run([*command, "kill -PIPE $$"], env=env, capture_output=True, timeout=10)
    assert result.returncode == -signal.SIGPIPE
    assert {r["signal"] for r in snapshots(tmp_path)} == {signal.SIGINT, signal.SIGPIPE}


def test_cli_lookup_uses_exact_selected_workspace_and_bounded_id(tmp_path):
    env = environment(tmp_path)
    (tmp_path / "AGENTS.md").write_text("# Fixture")
    (tmp_path / "README.md").write_text("# Fixture")
    (tmp_path / "epics").mkdir()
    store = tools.OperationStore(env)
    writer = store.begin("status", {}, {}, None)
    writer.update(returncode=0)
    operation_id = writer.record["operationId"]
    writer.close(); store.close()
    command = [sys.executable, str(PACKAGE / "cli.py"), "--workspace", str(tmp_path), "git-record"]
    found = subprocess.run([*command, operation_id], env=env, capture_output=True, text=True, timeout=20)
    assert found.returncode == 0 and json.loads(found.stdout)["record"]["operationId"] == operation_id
    missing = subprocess.run([*command, "f" * 32], env=env, capture_output=True, text=True, timeout=20)
    assert missing.returncode == 1 and json.loads(missing.stdout)["availability"] == "unavailable"
    invalid = subprocess.run([*command, "../escape"], env=env, capture_output=True, text=True, timeout=20)
    assert invalid.returncode != 0 and not invalid.stdout
    assert found.stdout.count("\n") == 1
    pretty = subprocess.run([*command, "--pretty", operation_id], env=env, capture_output=True, text=True, timeout=20)
    assert pretty.returncode == 0 and pretty.stdout.count("\n") > 5
    assert json.loads(pretty.stdout) == json.loads(found.stdout)
    for args in (["--pretty"], ["--pretty", operation_id, "extra"], ["--json", operation_id]):
        refused = subprocess.run([*command, *args], env=env, capture_output=True, text=True, timeout=20)
        assert refused.returncode != 0 and not refused.stdout and "help git-record" in refused.stderr


@pytest.mark.parametrize("mode", [None, 0o700, 0o755])
@pytest.mark.parametrize("explicit", [False, True])
def test_shared_namespace_preserves_history_and_private_store(tmp_path, mode, explicit):
    env = environment(tmp_path)
    namespace = tmp_path / ("routed logs" if explicit else ".pivan-state-log")
    if explicit:
        env["PIVAN_STATE_LOG_DIR"] = str(namespace)
    sentinel = namespace / "local-ci-history/history.jsonl"
    if mode is not None:
        sentinel.parent.mkdir(parents=True)
        sentinel.write_bytes(b"existing history\x00\xff\n")
        namespace.chmod(mode)
    previous_umask = os.umask(0o077)
    try:
        store = tools.OperationStore(env)
        writer = store.begin("status", {}, {}, None)
        operation_id = writer.record["operationId"]
        writer.update(returncode=0)
        writer.close(); store.close()
    finally:
        os.umask(previous_umask)
    assert namespace.stat().st_mode & 0o777 == (mode if mode is not None else 0o700)
    if mode is not None:
        assert sentinel.read_bytes() == b"existing history\x00\xff\n"
    assert (namespace / "git-operations").stat().st_mode & 0o777 == 0o700
    assert all(p.stat().st_mode & 0o777 == 0o600 for p in (namespace / "git-operations").iterdir())
    assert tools.read_operation(operation_id, env)["record"]["exitCode"] == 0
    assert tools.recording_health(env)["availability"] == "available"


@pytest.mark.parametrize("target,unsafe", [
    ("namespace", "writable"), ("namespace", "symlink"), ("namespace", "wrong-owner"),
    ("store", "writable"), ("store", "symlink"), ("store", "public-store"), ("store", "wrong-owner"),
])
def test_unsafe_namespace_and_store_refused_on_read_and_write(tmp_path, monkeypatch, target, unsafe):
    env = environment(tmp_path)
    namespace = tmp_path / ".pivan-state-log"
    store = tools.OperationStore(env)
    store.close()
    path = namespace if target == "namespace" else namespace / "git-operations"
    if unsafe == "symlink":
        moved = tmp_path / "untouched"
        path.rename(moved)
        path.symlink_to(moved, target_is_directory=True)
    elif unsafe == "wrong-owner":
        monkeypatch.setattr(tools.os, "geteuid", lambda: path.stat().st_uid + 1)
    else:
        path.chmod(0o777 if unsafe == "writable" else 0o755)
    before = {str(p): (p.lstat().st_mode, p.read_bytes() if p.is_file() else None)
              for p in tmp_path.rglob("*") if not p.is_symlink()}
    with pytest.raises((OSError, tools.RecordingUnavailable)):
        tools.OperationStore(env)
    for result in (tools.read_operation("a" * 32, env), tools.recording_health(env)):
        assert result["availability"] == "unavailable"
        assert result["category"] == "unsafe-storage", result
        assert "Inspect" in result["recovery"]
    after = {str(p): (p.lstat().st_mode, p.read_bytes() if p.is_file() else None)
             for p in tmp_path.rglob("*") if not p.is_symlink()}
    assert before == after


@pytest.mark.parametrize("error,category", [
    (PermissionError(errno.EACCES, "secret-path"), "permission-denied"),
    (OSError(errno.ENOSPC, "secret-path"), "storage-full"),
    (OSError(errno.EIO, "secret-path"), "storage-io"),
    (tools.RecordingUnavailable("store-busy"), "store-busy"),
    (tools.RecordingUnavailable("workspace-unavailable"), "routing-unavailable"),
])
def test_failure_before_store_has_bounded_nonsecret_explanation(tmp_path, monkeypatch, error, category):
    def fail(*args, **kwargs):
        raise error
    monkeypatch.setattr(tools, "OperationStore", fail)
    monkeypatch.setattr(tools.os, "environ", environment(tmp_path))
    assert tools.run_git("/bin/sh", ["-c", "exit 23"]) == 23
    for result in (tools.read_operation("a" * 32), tools.recording_health()):
        assert result["category"] == category
        assert result["reason"] == "store-unavailable"
        assert result["recovery"] and len(json.dumps(result)) < 600
        assert "secret-path" not in json.dumps(result)
    assert not (tmp_path / ".pivan-state-log").exists()


def test_pre_store_failure_preserves_exact_streams_and_exit(tmp_path):
    env = environment(tmp_path)
    namespace = tmp_path / ".pivan-state-log"
    namespace.mkdir(mode=0o777); namespace.chmod(0o777)
    command = [sys.executable, "-I", "-B", str(PACKAGE / "managed_tools.py"),
               "native-run", "git", "/bin/sh", "a" * 32,
               "-c", "printf 'out'; printf 'err' >&2; exit 23"]
    result = subprocess.run(command, env=env, capture_output=True, timeout=20)
    assert (result.returncode, result.stdout, result.stderr) == (23, b"out", b"err")
    assert not (namespace / "git-operations").exists()
    assert tools.recording_health(env)["category"] == "unsafe-storage"


def test_outside_managed_roots_is_not_recorded_but_managed_roots_are(tmp_path):
    workspace = tmp_path / "workspace"
    repositories = tmp_path / "repositories"
    worktrees = tmp_path / "worktrees"
    foreign = tmp_path / "os-temp"
    for path in (workspace, repositories, worktrees, foreign):
        path.mkdir()
    env = adapters(tmp_path, environment(workspace))
    env.update(PIVAN_REPOSITORIES_ROOT=str(repositories), PIVAN_WORKTREE_ROOT=str(worktrees))
    checkouts = {name: root / "checkout" for name, root in
                 (("workspace", workspace), ("repositories", repositories), ("worktrees", worktrees), ("foreign", foreign))}
    for checkout in checkouts.values():
        assert git(env, "init", str(checkout)).returncode == 0
    before = {r["operationId"] for r in snapshots(workspace)}
    for checkout in checkouts.values():
        result = git(env, "-C", str(checkout), *RECORDED_READ)
        assert result.returncode == 0, result.stderr
    foreign_add = git(env, "-C", str(checkouts["foreign"]), "add", "--all")
    assert foreign_add.returncode == 0, foreign_add.stderr
    recorded = [r for r in snapshots(workspace) if r["operationId"] not in before]
    assert sorted(r["repository"]["checkout"] for r in recorded) == sorted(
        str(checkouts[name].resolve()) for name in ("workspace", "repositories", "worktrees"))
    assert tools.recording_health(env)["availability"] == "available"


def test_default_managed_roots_follow_home_when_not_exported(tmp_path):
    env = environment(tmp_path / "workspace")
    env.pop("PIVAN_REPOSITORIES_ROOT", None)
    env.pop("PIVAN_WORKTREE_ROOT", None)
    support = tmp_path / "workspace" / tools.APP_SUPPORT
    inside = {"reason": None, "checkout": str(support / "worktrees/pivan/branch"),
              "gitDir": {"path": str(support / "repositories/pivan/.git/worktrees/branch")}}
    outside = {"reason": None, "checkout": "/private/var/folders/x/T/tmp123",
               "gitDir": {"path": "/private/var/folders/x/T/tmp123/.git"}}
    assert not tools.outside_managed_roots(inside, env)
    assert tools.outside_managed_roots(outside, env)
    assert not tools.outside_managed_roots({"reason": "unsupported-routing"}, env)
    assert not tools.outside_managed_roots({"reason": "not-resolved"}, env)


def test_store_stays_inside_a_spotlight_skipped_directory(tmp_path):
    store = tools.record_root(environment(tmp_path))
    skipped = [part for part in store.relative_to(tmp_path.resolve()).parts
               if part.startswith(".") or part.endswith(".noindex")]
    assert skipped == [".pivan-state-log"]


@pytest.mark.parametrize("args,env,query", [
    (["status", "--porcelain"], {}, True),
    (["--no-optional-locks", "-C", "/repo", "log", "--oneline", "-n", "5"], {}, True),
    (["-c", "core.fsmonitor=", "ls-files", "--error-unmatch", "--", ":(icase)x"], {}, True),
    (["rev-parse", "--show-toplevel"], {}, True),
    (["config", "user.name"], {}, True),
    (["config", "--worktree", "--includes", "-z", "--list"], {}, True),
    (["config", "--type=bool", "--get", "core.bare"], {}, True),
    (["config", "get", "--all", "user.name"], {}, True),
    (["config", "list", "--show-origin"], {}, True),
    (["remote"], {}, True),
    (["remote", "-v"], {}, True),
    (["remote", "get-url", "--push", "origin"], {}, True),
    (["symbolic-ref", "--short", "-q", "HEAD"], {}, True),
    (["branch"], {}, True),
    (["branch", "--show-current"], {}, True),
    (["branch", "-a", "--list", "feature/*"], {}, True),
    (["status"], {"GIT_OPTIONAL_LOCKS": "0"}, True),
    (["--no-optional-locks", "status"], {"GIT_OPTIONAL_LOCKS": "1"}, True),
    (["status"], {"GIT_OPTIONAL_LOCKS": "1"}, False),
    (["status"], {"GIT_OPTIONAL_LOCKS": "false"}, False),
    (["diff", "--quiet"], {}, False),
    (["-c", "diff.autoRefreshIndex=false", "diff"], {}, False),
    (["describe", "--dirty"], {}, False),
    (["log", "--output=patch"], {}, False),
    (["grep", "-O", "x"], {}, False),
    (["config", "user.name", "Fixture"], {}, False),
    (["config", "--unset", "user.name"], {}, False),
    (["config", "set", "user.name", "Fixture"], {}, False),
    (["config", "--get", "user.name", "--add"], {}, False),
    (["remote", "add", "origin", "url"], {}, False),
    (["remote", "set-url", "origin", "url"], {}, False),
    (["symbolic-ref", "HEAD", "refs/heads/main"], {}, False),
    (["symbolic-ref", "-d", "HEAD"], {}, False),
    (["branch", "feature"], {}, False),
    (["branch", "-D", "feature"], {}, False),
    (["branch", "--set-upstream-to=origin/main"], {}, False),
    (["-c", "alias.st=status", "st"], {}, False),
    (["--unknown-global", "status"], {}, False),
    (["fetch"], {}, False),
    (["clone", "url"], {}, False),
])
def test_read_only_query_classification(args, env, query):
    assert tools.read_only_query(args, dict(env, GIT_OPTIONAL_LOCKS=env.get("GIT_OPTIONAL_LOCKS", "0"))) is query


def run_counted(tmp_path, monkeypatch, executable, args, extra=None):
    env = dict(environment(tmp_path), **(extra or {}))
    probes = []
    probe = tools._identity_probe
    monkeypatch.setattr(tools, "_identity_probe", lambda argv, env: probes.append(argv) or probe(argv, env))
    monkeypatch.setattr(tools.os, "environ", env)
    status = tools.run_git(executable, args)
    monkeypatch.undo()
    return status, probes


@pytest.mark.parametrize("args,status", [
    (["status", "--porcelain"], 0),
    (["ls-files", "--error-unmatch", "--", "missing"], 1),
    (["config", "--get", "fixture.missing"], 1),
    (["symbolic-ref", "--short", "HEAD"], 0),
])
def test_successful_read_only_queries_leave_no_record_or_probe(tmp_path, monkeypatch, args, status):
    assert git(environment(tmp_path), "init", "-b", "main", str(tmp_path)).returncode == 0
    monkeypatch.chdir(tmp_path)
    before = snapshots(tmp_path)
    result, probes = run_counted(tmp_path, monkeypatch, shutil.which("git"), args)
    assert (result, probes) == (status, [])
    assert snapshots(tmp_path) == before


@pytest.mark.parametrize("args,extra", [
    (["config", "fixture.key", "value"], None),
    (["symbolic-ref", "HEAD", "refs/heads/other"], None),
    (["status", "--porcelain"], {"GIT_OPTIONAL_LOCKS": "1"}),
    (["diff", "--quiet"], None),
])
def test_lock_capable_forms_keep_the_up_front_record(tmp_path, monkeypatch, args, extra):
    assert git(environment(tmp_path), "init", "-b", "main", str(tmp_path)).returncode == 0
    monkeypatch.chdir(tmp_path)
    original = tools.OperationStore.begin
    leases = []
    def begin(self, *a, **kw):
        writer = original(self, *a, **kw)
        leases.append((self.path / (writer.record["operationId"] + ".lease")).exists())
        return writer
    monkeypatch.setattr(tools.OperationStore, "begin", begin)
    result, probes = run_counted(tmp_path, monkeypatch, shutil.which("git"), args, extra)
    assert result == 0 and len(probes) == 2 and leases == [True]
    record = snapshots(tmp_path)[0]
    assert record["revision"] == 2 and record["lifecycle"] == "exited" and record["git"]["pid"]


def test_failed_read_only_query_writes_one_after_the_fact_record(tmp_path, monkeypatch):
    assert git(environment(tmp_path), "init", "-b", "main", str(tmp_path)).returncode == 0
    monkeypatch.chdir(tmp_path)
    original = tools.OperationStore._snapshot
    writes = []
    monkeypatch.setattr(tools.OperationStore, "_snapshot", lambda self, record: writes.append(record) or original(self, record))
    result, probes = run_counted(tmp_path, monkeypatch, shutil.which("git"), ["rev-parse", "--verify", "refs/heads/missing"])
    assert result == 128 and len(probes) == 2 and len(writes) == 1
    store = tools.record_root(environment(tmp_path))
    assert sorted(p.suffix for p in store.iterdir() if not p.name.startswith(".")) == [".json"]
    lookup = tools.read_operation(writes[0]["operationId"], environment(tmp_path))
    record = lookup["record"]
    assert lookup["observation"]["terminalOutcome"] == "observed"
    assert (record["revision"], record["lifecycle"], record["exitCode"], record["signal"]) == (0, "exited", 128, None)
    assert record["category"] == "rev-parse" and record["producer"] == "managed-adapter"
    assert record["repository"]["checkout"] == str(tmp_path.resolve())
    assert record["git"]["pid"] and record["startedAt"] <= record["finishedAt"]


def test_signalled_and_unspawned_queries_are_recorded_once(tmp_path, monkeypatch):
    fake = tmp_path / "git"
    fake.write_text("#!/bin/sh\nkill -TERM $$\n")
    fake.chmod(0o755)
    program = "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['run_git'](sys.argv[2],['status']))"
    result = subprocess.run([sys.executable, "-I", "-B", "-c", program, str(PACKAGE / "managed_tools.py"), str(fake)],
                            env=environment(tmp_path), capture_output=True, timeout=20)
    assert result.returncode == -signal.SIGTERM, result.stderr
    signalled = snapshots(tmp_path)
    assert [(r["lifecycle"], r["signal"], r["exitCode"]) for r in signalled] == [("exited", signal.SIGTERM, None)]
    monkeypatch.setattr(tools.os, "environ", environment(tmp_path))
    with pytest.raises(FileNotFoundError):
        tools.run_git(str(tmp_path / "missing"), ["status"])
    unspawned = [r for r in snapshots(tmp_path) if r["lifecycle"] == "spawn-failed"]
    assert len(unspawned) == 1 and unspawned[0]["git"]["pid"] is None


def test_queries_under_a_recorded_parent_or_helper_stay_recorded(tmp_path, monkeypatch):
    assert git(environment(tmp_path), "init", "-b", "main", str(tmp_path)).returncode == 0
    monkeypatch.chdir(tmp_path)
    result, probes = run_counted(tmp_path, monkeypatch, shutil.which("git"), ["status"],
                                 {"PIVAN_GIT_PARENT_OPERATION": "a" * 32})
    assert result == 0 and len(probes) == 2
    assert snapshots(tmp_path)[0]["parentOperationId"] == "a" * 32
    monkeypatch.setattr(tools.os, "environ", environment(tmp_path))
    assert tools.run_git(shutil.which("git"), ["-C", str(tmp_path), "status"], record_queries=True) == 0
    assert len(snapshots(tmp_path)) == 2
