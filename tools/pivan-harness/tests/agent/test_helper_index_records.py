"""Observational helper provenance must not become Git or lifecycle authority."""
from contextlib import nullcontext
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys

import pytest
import task_content as content
from test_rh_task_finalize import make_workspace, finish, mod

records = content.managed_tools


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    root = tmp_path / "workspace"
    root.mkdir()
    (root / ".gitignore").write_text(".pivan-state-log/\n")
    task = make_workspace(root)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    monkeypatch.delenv("PIVAN_STATE_LOG_DIR", raising=False)
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)
    monkeypatch.chdir(root)
    return root, task


def helpers(root):
    return [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")
            if json.loads(p.read_bytes()).get("producer") == "helper-index-lock"]


def observation(root):
    return records.observe_index_lock(shutil.which("git"), dict(os.environ))


def test_held_between_children_contention_and_absence(workspace):
    root, task = workspace
    before = (root / ".git/index").read_bytes()
    with content.index_lock(root, task=task, purpose="content-status") as (_, lock, fd):
        content.git(root, "rev-parse", "HEAD")
        held = helpers(root)[0]
        assert held["lifecycle"] == "helper-held" and held["helper"]["outcome"] == "unknown"
        assert held["context"]["taskPath"] == str(task)
        assert held["git"]["pid"] is None
        assert held["helper"]["physical"]["inode"] == os.fstat(fd).st_ino
        assert lock.read_bytes() == b""
        observed = observation(root)
        assert observed["presence"] == "present" and observed["confidence"] == "candidate"
        assert observed["holderReason"] == "holder-inspection-unavailable"
        assert observed["operations"][0]["operationId"] == held["operationId"]
        with pytest.raises(content.ContentError, match="writer is busy"):
            with content.index_lock(root):
                pytest.fail("contended acquisition must not yield")
        refused = next(r for r in helpers(root) if r["lifecycle"] == "helper-refused")
        assert refused["helper"]["acquiredAt"] is None and refused["helper"]["physical"] is None
        assert refused["helper"]["release"] == "not-acquired"
        content.git(root, "status", "--porcelain")
        assert lock.stat().st_ino == os.fstat(fd).st_ino
    ended = records.read_operation(held["operationId"])["record"]
    assert ended["helper"]["release"] == "unlinked" and ended["helper"]["outcome"] == "returned"
    assert ended["exitCode"] is None and ended["signal"] is None
    assert observation(root)["presence"] == "absent"
    assert observation(root)["operations"] == [{"store": str(root / ".pivan-state-log/git-operations"),
                                                 "operationId": refused["operationId"], "relation": "historical-failure"}]
    assert (root / ".git/index").read_bytes() == before


@pytest.mark.parametrize("effect", ["replace", "missing", "raise", "close-failure", "unlink-failure"])
def test_exit_facts_preserve_foreign_lock_and_failure(workspace, monkeypatch, effect):
    root, task = workspace
    original_close, original_unlink = os.close, Path.unlink
    with pytest.raises(RuntimeError) if effect in ("raise", "close-failure", "unlink-failure") else nullcontext():
        with content.index_lock(root, task=task) as (_, lock, fd):
            if effect == "replace":
                other = lock.with_name("foreign")
                other.write_bytes(b"foreign sentinel")
                other.replace(lock)
            elif effect == "missing":
                lock.unlink()
            elif effect == "raise":
                raise RuntimeError("underlying helper failed")
            elif effect == "close-failure":
                injected = False
                def fail_close(value):
                    nonlocal injected
                    if value == fd and not injected:
                        injected = True
                        original_close(value)
                        raise RuntimeError("close interrupted")
                    return original_close(value)
                monkeypatch.setattr(os, "close", fail_close)
            else:
                def fail_unlink(path, *a, **kw):
                    if path == lock:
                        raise RuntimeError("unlink interrupted")
                    return original_unlink(path, *a, **kw)
                monkeypatch.setattr(Path, "unlink", fail_unlink)
    result = helpers(root)[0]["helper"]
    assert result["release"] == {"replace": "replaced", "missing": "missing", "raise": "unlinked"}.get(effect, "unobserved")
    assert result["outcome"] == ("raised" if effect in ("raise", "close-failure", "unlink-failure") else "returned")
    if effect == "replace":
        assert lock.read_bytes() == b"foreign sentinel"
    assert observation(root)["confidence"] == "unknown"


@pytest.mark.parametrize("stage", ["intent", "helper-held", "helper-ended"])
def test_storage_failure_preserves_index_and_last_durable_unknown(workspace, monkeypatch, stage):
    root, _ = workspace
    original = records.OperationStore._snapshot
    def fail(store, record):
        if record["producer"] == "helper-index-lock" and record["lifecycle"] == stage:
            raise OSError("diagnostic disk failure")
        return original(store, record)
    monkeypatch.setattr(records.OperationStore, "_snapshot", fail)
    before = (root / ".git/index").read_bytes()
    with content.index_lock(root) as (_, lock, _):
        assert lock.read_bytes() == b""
    assert not lock.exists() and (root / ".git/index").read_bytes() == before
    assert records.recording_health()["availability"] == "degraded"
    saved = helpers(root)
    assert not saved if stage == "intent" else saved[0]["lifecycle"] == ("intent" if stage == "helper-held" else "helper-held")
    assert not saved or saved[0]["helper"]["outcome"] == "unknown"


def test_nested_scope_restores_context_and_redacts_private_index(workspace):
    root, task = workspace
    original = dict(os.environ)
    with content.index_lock(root, task=task) as (index, _, _):
        outer = records.helper_git_environment({})
        with records.helper_index_interval(root, index, purpose="private text not persisted"):
            inner = records.helper_git_environment({})
            assert inner["PIVAN_GIT_PARENT_OPERATION"] != outer["PIVAN_GIT_PARENT_OPERATION"]
            assert "PIVAN_TASK_PATH" not in inner
        assert records.helper_git_environment({}) == outer
        private = index.parent / "private-sensitive-path"
        env = records.helper_git_environment(dict(os.environ, GIT_INDEX_FILE=str(private)), private_index=True)
        identity = records.repository_identity(shutil.which("git"), [], True, env)
        projected = records._repository_projection(identity)
        assert projected["index"]["scope"] == "helper-private"
        assert "path" not in projected["index"] and str(private) not in json.dumps(projected)
    assert records.helper_git_environment({}) == {} and dict(os.environ) == original
    assert "private text" not in json.dumps(helpers(root))


def test_scrubbed_child_environment_keeps_only_scoped_diagnostic_context(workspace, monkeypatch, tmp_path):
    root, task = workspace
    monkeypatch.setenv("PIVAN_GIT_DIAGNOSTIC_SESSION", "actual-session")
    monkeypatch.setenv("PIVAN_GIT_DIAGNOSTIC_CALL", "call|fixture")
    adapter = tmp_path / "adapters"
    adapter.mkdir()
    records.write_adapters(adapter, Path(records.__file__), sys.executable)
    with content.index_lock(root, task=task):
        helper = helpers(root)[0]
        env = records.helper_git_environment({"PATH": str(adapter) + os.pathsep + os.environ["PATH"],
                                              "PIVAN_WORKSPACE_ROOT": str(root),
                                              "PIVAN_GIT_DIAGNOSTIC_SESSION": "foreign",
                                              "PIVAN_LOG_ORIGIN_RECEIPT": "capability-not-diagnostic",
                                              "PIVAN_GIT_PARENT_OPERATION": "a" * 32})
        result = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], env=env,
                                capture_output=True, timeout=20)
        assert result.returncode == 0
        assert "PIVAN_LOG_ORIGIN_RECEIPT" not in env
        children = [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")]
        child = next(r for r in children if r["parentOperationId"] == helper["operationId"])
        assert child["context"]["sessionId"] == "actual-session"
        assert child["context"]["toolCallId"] == "call|fixture"
        assert child["context"]["taskPath"] == str(task)
    assert "capability-not-diagnostic" not in json.dumps(children)


def test_scoped_adapter_children_are_distinct_and_reference_helper(workspace, monkeypatch, tmp_path):
    root, task = workspace
    adapter = tmp_path / "adapters"
    adapter.mkdir()
    records.write_adapters(adapter, Path(records.__file__), sys.executable)
    monkeypatch.setenv("PATH", str(adapter) + os.pathsep + os.environ["PATH"])
    with content.index_lock(root, task=task) as (index, _, _):
        helper = helpers(root)[0]
        content.git(root, "rev-parse", "HEAD")
        content.git(root, "status", "--porcelain")
        content.git(root, "read-tree", "HEAD", index=index.parent / "sensitive-private-index")
    all_records = [json.loads(p.read_bytes()) for p in (root / ".pivan-state-log/git-operations").glob("*.json")]
    children = [r for r in all_records if r.get("parentOperationId") == helper["operationId"]]
    assert len({r["operationId"] for r in children}) == len(children) >= 3
    assert all(r["producer"] == "managed-adapter" and r["lifecycle"] == "exited" for r in children)
    assert all(r["context"]["taskPath"] == str(task) for r in children)
    private = [r for r in children if r["repository"].get("index", {}).get("scope") == "helper-private"]
    assert len(private) == 1 and "sensitive-private-index" not in json.dumps(private)


@pytest.mark.parametrize("death", ["intent", "acquisition-gap", "exit", "signal"])
def test_helper_crash_leaves_unknown_lock_without_live_candidate(workspace, death):
    root, _ = workspace
    script = """import os, sys
from pathlib import Path
sys.path.insert(0, sys.argv[1])
import task_content
if sys.argv[3] == 'intent':
    original = os.open
    def stop_before_open(path, *a, **kw):
        if str(path).endswith('/index.lock'): os._exit(9)
        return original(path, *a, **kw)
    os.open = stop_before_open
elif sys.argv[3] == 'acquisition-gap':
    task_content.managed_tools.HelperIndexInterval.acquired = lambda *a: os._exit(10)
with task_content.index_lock(Path(sys.argv[2])):
    print('held', flush=True)
    if sys.argv[3] == 'exit': os._exit(8)
    sys.stdin.readline()
"""
    child = subprocess.Popen([sys.executable, "-c", script, str(Path(content.__file__).parent), str(root), death],
                             stdout=subprocess.PIPE, stdin=subprocess.PIPE, text=True)
    try:
        assert child.stdout.readline() == ("" if death in ("intent", "acquisition-gap") else "held\n")
        if death == "signal":
            child.send_signal(signal.SIGTERM)
        child.communicate(timeout=10)
        assert child.returncode != 0
        record = helpers(root)[0]
        assert record["lifecycle"] == ("intent" if death in ("intent", "acquisition-gap") else "helper-held")
        assert record["helper"]["endedAt"] is None
        observed = observation(root)
        assert observed["presence"] == ("absent" if death == "intent" else "present")
        assert observed["confidence"] == "unknown" and observed["operations"] == []
        if death != "intent":
            assert (root / ".git/index.lock").read_bytes() == b""
    finally:
        if child.poll() is None:
            child.kill(); child.communicate()


def test_pid_reuse_and_lock_replacement_cannot_inherit_candidate(workspace, monkeypatch):
    root, _ = workspace
    with content.index_lock(root) as (_, lock, _):
        assert observation(root)["confidence"] == "candidate"
        identity = records.process_identity
        monkeypatch.setattr(records, "process_identity", lambda pid: dict(identity(pid), birth="reused"))
        assert observation(root)["operations"] == []
        monkeypatch.setattr(records, "process_identity", identity)
        other = lock.with_name("foreign")
        other.write_bytes(b"foreign")
        other.replace(lock)
        assert observation(root)["operations"] == []
    assert lock.read_bytes() == b"foreign"


def test_commit_replacement_and_finalizer_outcomes_are_independent(workspace, monkeypatch):
    root, task = workspace
    (task / "content").mkdir()
    (task / "content/input.md").write_text("secret content never diagnostic payload")
    sha = content.commit(task, root)
    committed = helpers(root)[0]
    assert sha and committed["helper"]["purpose"] == "content-commit"
    assert committed["helper"]["release"] == "index-replaced"
    assert committed["exitCode"] is None
    assert "secret content" not in json.dumps(helpers(root))
    dry = finish(task, dry_run=True)
    assert dry.outcome == "finalized" and not dry.lifecycle_persisted
    assert any(r["helper"]["purpose"] == "task-finalize-dry-run" for r in helpers(root))
    monkeypatch.setattr(mod, "run_index_row_sync", lambda *a: False)
    partial = finish(task)
    assert partial.outcome == "finalized-partial" and partial.lifecycle_persisted
    final = max(helpers(root), key=lambda r: r["intentAt"])
    assert final["helper"]["purpose"] == "task-finalize" and final["helper"]["release"] == "unlinked"
    assert final["helper"]["outcome"] == "returned"  # Not a lifecycle success claim.
    assert not (root / ".git/index.lock").exists() and (task / ".lock").exists()
