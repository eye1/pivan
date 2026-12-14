import os
from pathlib import Path
import subprocess
import sys
import time

import pytest
from test_git_operation_records import tools, environment, git


@pytest.fixture
def checkout(tmp_path, monkeypatch):
    env = environment(tmp_path)
    monkeypatch.chdir(tmp_path)
    assert git(env, "init", "-b", "main").returncode == 0
    return tmp_path, env


def observe(checkout):
    root, env = checkout
    return tools.observe_index_lock("git", env)


def test_actual_contention_then_absence_keeps_failed_reference_and_ahead_separate(checkout):
    root, env = checkout
    (root / ".gitignore").write_text(".pivan-state-log/\n")
    (root / "README.md").write_text("fixture")
    assert git(env, "add", ".").returncode == 0
    assert git(env, "commit", "-m", "initial").returncode == 0
    initial = git(env, "rev-parse", "HEAD").stdout
    lock = root / ".git/index.lock"
    lock.write_bytes(b"")
    identity = tools.repository_identity("git", [], True, env)
    store = tools.OperationStore(env)
    writer = store.begin("add", identity, {}, None, producer="native")
    writer.update(pid=os.getpid())
    blocked = git(env, "add", "README.md")
    assert blocked.returncode != 0 and b"index.lock" in blocked.stderr
    writer.update(returncode=blocked.returncode)
    writer.close(); store.close()
    present = observe(checkout)
    assert present["presence"] == "present"
    assert present["confidence"] == "unknown"
    assert present["operations"][0]["relation"] == "historical-failure"
    assert lock.read_bytes() == b""
    lock.unlink()
    absent = observe(checkout)
    assert absent["presence"] == "absent"
    assert absent["operations"] == present["operations"]
    assert absent["observedAt"] >= present["observedAt"]
    assert git(env, "rev-parse", "HEAD").stdout == initial
    (root / "retained.md").write_text("not operational state")
    assert git(env, "add", "retained.md").returncode == 0
    assert git(env, "commit", "-m", "retained content").returncode == 0
    ahead = git(env, "rev-list", "--count", initial.strip().decode() + "..HEAD").stdout
    assert observe(checkout)["presence"] == "absent"
    assert ahead == b"1\n"
    assert git(env, "rev-list", "--count", initial.strip().decode() + "..HEAD").stdout == ahead


def test_candidate_requires_exact_checkout_index_and_fresh_birth_boot(checkout, monkeypatch):
    root, env = checkout
    lock = root / ".git/index.lock"
    lock.write_bytes(b"untouched")
    identity = tools.repository_identity("git", [], True, env)
    store = tools.OperationStore(env)
    writer = store.begin("add", identity, {}, None)
    writer.update(pid=os.getpid())
    reference = writer.record["operationId"]
    candidate = observe(checkout)
    assert candidate["confidence"] == "candidate"
    assert candidate["operations"][0]["operationId"] == reference
    assert candidate["holderReason"] == "holder-inspection-unavailable"
    actual = tools.process_identity
    monkeypatch.setattr(tools, "process_identity", lambda pid: dict(actual(pid), birth="reused-pid"))
    assert observe(checkout)["operations"] == []
    monkeypatch.setattr(tools, "process_identity", lambda pid: dict(actual(pid), boot=None))
    assert observe(checkout)["confidence"] == "unknown"
    writer.close()
    monkeypatch.setattr(tools, "process_identity", lambda pid: {"pid": pid, "birth": None, "boot": None})
    assert observe(checkout)["operations"] == []
    store.close()
    assert lock.read_bytes() == b"untouched"


def test_linked_worktree_and_index_override_do_not_correlate_common_dir_only(checkout):
    root, env = checkout
    assert git(env, "commit", "--allow-empty", "-m", "initial").returncode == 0
    other = root / "linked"
    assert git(env, "worktree", "add", "-b", "other", str(other)).returncode == 0
    identity = tools.repository_identity("git", [], True, env)
    store = tools.OperationStore(env)
    writer = store.begin("status", identity, {}, None)
    writer.update(pid=os.getpid())
    os.chdir(other)
    linked = tools.observe_index_lock("git", env)
    assert linked["indexPath"].endswith("worktrees/linked/index")
    assert linked["operations"] == []
    os.chdir(root)
    alternate = root / "alternate"
    routed = dict(env, GIT_INDEX_FILE=str(alternate))
    (root / "alternate.lock").write_bytes(b"")
    result = tools.observe_index_lock("git", routed)
    assert result["presence"] == "present" and result["indexPath"] == str(alternate)
    assert result["operations"] == []
    (root / "alias").symlink_to(root / ".git/index")
    (root / "alias.lock").write_bytes(b"")
    routed_alias = dict(env, GIT_INDEX_FILE=str(root / "alias"))
    alias = tools.observe_index_lock("git", routed_alias)
    assert alias["presence"] == "absent" and alias["lockPath"] == str(root / ".git/index.lock")
    assert git(routed_alias, "add", "--all").returncode == 0
    (root / ".git/index.lock").write_bytes(b"")
    assert git(routed_alias, "add", "--all").returncode != 0
    assert tools.observe_index_lock("git", routed_alias)["presence"] == "present"
    writer.close(); store.close()


@pytest.mark.parametrize("kind", ["symlink", "fifo", "directory"])
def test_nonregular_paths_never_open_follow_or_claim_absence(checkout, kind):
    root, env = checkout
    lock = root / ".git/index.lock"
    if kind == "symlink":
        target = root / "sentinel"
        target.write_bytes(b"private")
        lock.symlink_to(target)
    elif kind == "fifo":
        os.mkfifo(lock)
    else:
        lock.mkdir()
    result = observe(checkout)
    assert result["presence"] == "unknown" and result["reason"] == "nonregular-lock"
    if kind == "symlink":
        assert target.read_bytes() == b"private"


def test_replacement_during_lookup_invalidates_presence(checkout, monkeypatch):
    root, env = checkout
    lock = root / ".git/index.lock"
    lock.write_bytes(b"old")
    def replace(*args):
        replacement = root / ".git/new-lock"
        replacement.write_bytes(b"new")
        replacement.replace(lock)
        return [], None
    monkeypatch.setattr(tools, "_matching_operations", replace)
    result = observe(checkout)
    assert result["presence"] == "unknown" and result["reason"] == "lock-or-parent-replaced"
    assert lock.read_bytes() == b"new"


def test_external_live_descriptor_is_explicit_unknown_without_invented_operation(checkout):
    root, env = checkout
    child = subprocess.Popen([sys.executable, "-c",
        "import sys; f=open(sys.argv[1], 'xb'); print('ready', flush=True); sys.stdin.readline(); f.close()",
        str(root / ".git/index.lock")], stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True, env=env)
    try:
        assert child.stdout.readline() == "ready\n"
        result = observe(checkout)
        assert result["presence"] == "present" and result["confidence"] == "unknown"
        assert result["operations"] == []
        assert result["holderReason"] == "holder-inspection-unavailable"
    finally:
        child.communicate("done\n", timeout=5)
    assert child.returncode == 0


def test_missing_store_corrupt_record_and_inaccessible_parent_are_unknown_not_success(checkout, monkeypatch):
    root, env = checkout
    result = observe(checkout)
    assert result["presence"] == "absent" and result["lookupReason"] == "records-unavailable"
    store = tools.OperationStore(env)
    (store.path / ("a" * 32 + ".json")).write_text("not json")
    assert observe(checkout)["lookupReason"] == "some-records-unavailable"
    store.close()
    monkeypatch.setattr(tools, "_directory", lambda path: (_ for _ in ()).throw(PermissionError()))
    assert observe(checkout)["presence"] == "unknown"


def fake_git(root, body):
    script = root / "fake-git"
    script.write_text('#!/bin/sh\ncase "$1" in rev-parse) exec git "$@";; esac\n' + body)
    script.chmod(0o755)
    return script


def test_running_lock_capable_command_is_still_a_candidate(checkout):
    root, env = checkout
    lock = root / ".git/index.lock"
    script = fake_git(root, ': > .git/index.lock\necho ready\nexec sleep 30\n')
    program = "import runpy,sys; sys.exit(runpy.run_path(sys.argv[1])['run_git'](sys.argv[2],['add','file']))"
    child = subprocess.Popen([sys.executable, "-I", "-B", "-c", program, tools.__file__, str(script)],
                             env=env, cwd=root, stdout=subprocess.PIPE, text=True)
    try:
        assert child.stdout.readline() == "ready\n"
        deadline = time.monotonic() + 10
        observed = observe(checkout)
        while observed["confidence"] != "candidate" and time.monotonic() < deadline:
            time.sleep(0.05)
            observed = observe(checkout)
        assert observed["presence"] == "present" and observed["confidence"] == "candidate"
        reference = observed["operations"][0]
        assert reference["relation"] == "candidate"
        assert tools.read_operation(reference["operationId"], env)["record"]["category"] == "add"
    finally:
        child.terminate()
        child.communicate(timeout=10)
        lock.unlink()


def test_lock_refused_read_only_query_is_historical_failure_never_candidate(checkout, monkeypatch):
    root, env = checkout
    lock = root / ".git/index.lock"
    lock.write_bytes(b"held")
    script = fake_git(root, "echo \"fatal: Unable to create '.git/index.lock': File exists.\" >&2\nexit 128\n")
    monkeypatch.setattr(tools.os, "environ", env)
    assert tools.run_git(str(script), ["status", "--porcelain"]) == 128
    observed = observe(checkout)
    assert observed["presence"] == "present" and observed["confidence"] == "unknown"
    [reference] = observed["operations"]
    assert reference["relation"] == "historical-failure"
    record = tools.read_operation(reference["operationId"], env)["record"]
    assert (record["category"], record["lifecycle"], record["exitCode"]) == ("status", "exited", 128)
    assert lock.read_bytes() == b"held"
