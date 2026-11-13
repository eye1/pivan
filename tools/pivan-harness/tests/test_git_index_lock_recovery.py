"""Public flows with isolated ps input; real lsof and unpatched live-Git refusal.

Successful recovery needs a deterministic process inventory, not a quiescent host.
Only these test children replace ps acquisition; production guard code is unchanged.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import time

import pytest
from test_git_operation_records import PACKAGE, environment, git, tools

sys.path.insert(0, str(PACKAGE))
import git_index_lock as recovery


@pytest.fixture
def fixture(tmp_path):
    env = environment(tmp_path)
    repo = tmp_path / "repo"
    assert git(env, "init", str(repo)).returncode == 0
    (repo / "file").write_bytes(b"authored\n")
    assert git(env, "-C", str(repo), "add", "file").returncode == 0
    assert git(env, "-C", str(repo), "commit", "-m", "fixture").returncode == 0
    lock = repo / ".git/index.lock"
    lock.write_bytes(b"stale fixture")
    (repo / ".git/unrelated.lock").write_bytes(b"unrelated")
    return repo.resolve(), env, lock


@pytest.fixture
def unrelated_git(fixture):
    repo, env, _ = fixture
    other = repo.parent / 'unrelated.git'
    assert git(env, 'init', '--bare', str(other)).returncode == 0
    holder = subprocess.Popen([tools.select('git')['path'], '-C', str(other),
                               'cat-file', '--batch-check'], env=env,
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        holder.stdin.write(b'HEAD\n')
        holder.stdin.flush()
        # A response is an actual Git readiness handshake, not an arbitrary sleep.
        assert holder.stdout.readline() == b'HEAD missing\n'
        assert holder.poll() is None
        yield holder
    finally:
        holder.communicate(timeout=10)


def qualified(snapshot):
    return {"availability": "available", "holderPids": [], "gitPids": [], "processes": [], "observedAt": time.time()}


def inspect_fixture(fixture, monkeypatch):
    repo, env, lock = fixture
    monkeypatch.setattr(recovery, "current_evidence", qualified)
    executable = tools.select("git")["path"]
    result = recovery.inspect(executable, str(repo), env)
    assert result["eligible"], result
    return executable, result["confirmation"]


def invariants(repo):
    return {str(p.relative_to(repo)): p.read_bytes() for p in
            (repo / "file", repo / ".git/index", repo / ".git/HEAD", repo / ".git/config", repo / ".git/unrelated.lock")}


def dispatch(repo, env, *args, isolated_inventory=True):
    command = [sys.executable, str(PACKAGE / 'cli.py')]
    if isolated_inventory:
        # Replace only external ps acquisition in a disposable test process.
        # The production parser/guard, exact-path lsof, CLI and all Git/file
        # identity/confirmation/effect checks still execute normally.
        command = [sys.executable, '-c', '''
import os, sys
sys.path.insert(0, sys.argv.pop(1))
import cli
import git_index_lock
original = git_index_lock.bounded
def fixture_inventory(argv):
    if argv == ['/bin/ps', '-axo', 'pid=,comm=']:
        return 0, f'{os.getpid()} python3\\n'.encode(), b''
    return original(argv)
git_index_lock.bounded = fixture_inventory
raise SystemExit(cli.main())
''', str(PACKAGE)]
    result = subprocess.run([*command, 'git-index-lock', *args, '--checkout', str(repo)],
                            env=env, capture_output=True, timeout=15)
    return result, json.loads(result.stdout)


@pytest.mark.skipif(sys.platform != "darwin", reason="Real holder/process recovery evidence requires macOS")
def test_public_dispatch_recovery_and_live_unrecorded_holder(fixture, unrelated_git):
    repo, env, lock = fixture
    assert unrelated_git.poll() is None
    before = invariants(repo)
    inspected, result = dispatch(repo, env, "inspect")
    assert inspected.returncode == 0 and result["eligible"], (inspected.stderr, result)
    expected = result["confirmation"]
    refused, result = dispatch(repo, env, "recover", "--expect", expected)
    assert refused.returncode == 1 and result["reason"] == "fresh-exact-target-confirmation-required"
    assert lock.exists() and invariants(repo) == before
    # An unrecorded Python holder is not mistaken for a stale Git process.
    holder = subprocess.Popen([sys.executable, "-c", "import sys; f=open(sys.argv[1]); print('ready',flush=True); sys.stdin.read()", str(lock)],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, env=env)
    try:
        assert holder.stdout.readline() == b"ready\n"
        refused, result = dispatch(repo, env, "recover", "--expect", expected, "--confirm-remove-lock")
        assert refused.returncode == 1 and result["reason"] == "possible-active-owner", result
        assert holder.pid in result["evidence"]["holderPids"]
        assert lock.exists() and invariants(repo) == before
    finally:
        holder.communicate(timeout=10)
    inspected, result = dispatch(repo, env, "inspect")
    assert inspected.returncode == 0 and result["eligible"], result
    removed, result = dispatch(repo, env, "recover", "--expect", result["confirmation"], "--confirm-remove-lock")
    assert removed.returncode == 0 and result["disposition"] == "removed", result
    assert not lock.exists() and invariants(repo) == before
    absent, result = dispatch(repo, env, "inspect")
    assert absent.returncode == 0 and result["disposition"] == "already-absent"
    assert git(env, "-C", str(repo), "fsck", "--no-progress").returncode == 0
    (repo / "file").write_bytes(b"intentional change\n")
    assert git(env, "-C", str(repo), "add", "file").returncode == 0


@pytest.mark.skipif(sys.platform != "darwin", reason="Real public recovery evidence requires macOS")
@pytest.mark.parametrize("route", ["alternate", "linked", "index-alias"])
def test_public_routed_fixture_and_changed_confirmation(fixture, route, unrelated_git):
    repo, env, lock = fixture
    assert unrelated_git.poll() is None
    if route == "linked":
        linked = repo.parent / "linked"
        assert git(env, "-C", str(repo), "worktree", "add", "-b", "linked", str(linked)).returncode == 0
        repo = linked.resolve()
        selected = git(env, "-C", str(repo), "rev-parse", "--path-format=absolute", "--git-path", "index").stdout.decode().strip()
        lock = Path(selected + ".lock")
        lock.write_bytes(b"linked fixture")
    else:
        alternate = repo / ".git/alternate-index"
        alternate.write_bytes((repo / ".git/index").read_bytes())
        selected = alternate
        if route == "index-alias":
            selected = repo / ".git/index-alias"
            selected.symlink_to(alternate)
        env["GIT_INDEX_FILE"] = str(selected)
        lock = Path(str(alternate) + ".lock")
        lock.write_bytes(b"alternate fixture")
    _, result = dispatch(repo, env, "inspect")
    assert result["eligible"], result
    expected = result["confirmation"]
    foreign = lock.with_name("foreign")
    foreign.write_bytes(b"foreign same-path replacement")
    foreign.replace(lock)
    refused, result = dispatch(repo, env, "recover", "--expect", expected, "--confirm-remove-lock")
    assert refused.returncode == 1 and result["reason"] == "confirmation-target-changed", result
    assert lock.read_bytes() == b"foreign same-path replacement"
    _, result = dispatch(repo, env, "inspect")
    assert result["eligible"], result
    removed, result = dispatch(repo, env, "recover", "--expect", result["confirmation"], "--confirm-remove-lock")
    assert removed.returncode == 0 and result["disposition"] == "removed", result
    assert not lock.exists()
    assert unrelated_git.poll() is None


@pytest.mark.skipif(sys.platform != 'darwin', reason='Real public process evidence requires macOS')
def test_unpatched_public_dispatch_refuses_real_unrelated_git_without_mutation(fixture, unrelated_git):
    repo, env, lock = fixture
    before = invariants(repo)
    lock_bytes = lock.read_bytes()
    # Establish exact-target confirmation under deterministic fixture inventory,
    # then exercise the *unmodified* public command with a known unrelated Git.
    _, inspected = dispatch(repo, env, 'inspect')
    assert inspected['eligible'], inspected
    actual, result = dispatch(repo, env, 'inspect', isolated_inventory=False)
    assert actual.returncode == 0 and not result['eligible'], result
    assert result['evidence']['availability'] == 'available'
    assert unrelated_git.pid in result['evidence']['gitPids']
    assert 'confirmation' not in result
    refused, result = dispatch(repo, env, 'recover', '--expect', inspected['confirmation'],
                               '--confirm-remove-lock', isolated_inventory=False)
    assert refused.returncode == 1 and result['reason'] == 'possible-active-owner', result
    assert result['mutation'] == 'none'
    assert unrelated_git.pid in result['evidence']['gitPids']
    assert lock.read_bytes() == lock_bytes and invariants(repo) == before
    assert unrelated_git.poll() is None


@pytest.mark.parametrize("change", ["lock", "index", "routing", "expired", "incorrect", "absent"])
def test_confirmation_binds_physical_objects_and_routing(fixture, monkeypatch, change):
    repo, env, lock = fixture
    executable, expected = inspect_fixture(fixture, monkeypatch)
    before = invariants(repo)
    if change in ("lock", "index"):
        path = lock if change == "lock" else repo / ".git/index"
        other = path.with_name("replacement")
        other.write_bytes(path.read_bytes())
        other.replace(path)
    elif change == "routing":
        alternate = repo / ".git/alternate-index"
        alternate.write_bytes((repo / ".git/index").read_bytes())
        Path(str(alternate) + ".lock").write_bytes(b"other")
        env["GIT_INDEX_FILE"] = str(alternate)
    elif change == "expired":
        issued = int(time.time()) - 61
        with recovery.target(executable, str(repo), env) as (snapshot, _, _):
            expected = recovery.token(snapshot, issued)
    elif change == "incorrect":
        expected = expected[:11] + "0" * 64
    else:
        lock.unlink()
    result = recovery.recover(executable, str(repo), expected, True, env)
    assert result["mutation"] == "none", result
    assert result["disposition"] == ("already-absent" if change == "absent" else "refused")
    assert invariants(repo) == before
    assert lock.exists() == (change != "absent")


@pytest.mark.parametrize("unsafe", ["symlink", "hardlink", "fifo", "public", "owner", "external-index"])
def test_unsafe_objects_refuse_without_effect(fixture, monkeypatch, unsafe):
    repo, env, lock = fixture
    executable, expected = inspect_fixture(fixture, monkeypatch)
    if unsafe == "owner":
        original = recovery.safe
        def wrong_owner(value, **kwargs):
            if value.st_ino == lock.stat().st_ino:
                raise recovery.Refused("unsafe-type-ownership-or-links")
            return original(value, **kwargs)
        monkeypatch.setattr(recovery, "safe", wrong_owner)
    elif unsafe == "external-index":
        env["GIT_INDEX_FILE"] = str(repo.parent / "external")
    elif unsafe == "public":
        lock.chmod(0o666)
    else:
        lock.unlink()
        if unsafe == "symlink":
            lock.symlink_to(repo / "file")
        elif unsafe == "hardlink":
            os.link(repo / "file", lock)
        else:
            os.mkfifo(lock)
    result = recovery.recover(executable, str(repo), expected, True, env)
    assert result["disposition"] == "refused" and result["mutation"] == "none", result
    assert (repo / "file").read_bytes() == b"authored\n" and lock.lstat()


@pytest.mark.parametrize("failure", ["unknown", "live", "pid-reused", "replacement", "parent", "unlink", "post-unlink", "admission"])
def test_effect_time_races_and_failures_are_truthful(fixture, monkeypatch, failure):
    repo, env, lock = fixture
    executable, expected = inspect_fixture(fixture, monkeypatch)
    original = invariants(repo)
    def evidence(snapshot):
        if failure == "unknown":
            raise recovery.Refused("holder-inspection-incomplete")
        if failure in ("live", "pid-reused"):
            # Any current possible owner refuses, irrespective of historical PID identity.
            return dict(qualified(snapshot), gitPids=[os.getpid()])
        if failure == "replacement":
            replacement = lock.with_name("replacement")
            replacement.write_bytes(b"foreign")
            replacement.replace(lock)
        if failure == "parent":
            (repo / ".git").rename(repo / "old-git")
            (repo / ".git").mkdir()
        return qualified(snapshot)
    monkeypatch.setattr(recovery, "current_evidence", evidence)
    unlink = recovery.os.unlink
    def effect(name, **kwargs):
        if name == "index.lock":
            if failure == "unlink":
                raise PermissionError("fixture")
            unlink(name, **kwargs)
            if failure == "post-unlink":
                raise OSError("post effect failure")
            return
        return unlink(name, **kwargs)
    monkeypatch.setattr(recovery.os, "unlink", effect)
    if failure == "admission":
        import fcntl
        with (repo / ".git/pivan-creation-mutation.lock").open("w") as fd:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            result = recovery.recover(executable, str(repo), expected, True, env)
    else:
        result = recovery.recover(executable, str(repo), expected, True, env)
    assert result["disposition"] in ("refused", "partial"), result
    if failure == "replacement":
        assert lock.read_bytes() == b"foreign"
    elif failure == "parent":
        assert (repo / "old-git/index.lock").read_bytes() == b"stale fixture"
    elif failure != "post-unlink":
        assert lock.exists() and invariants(repo) == original


@pytest.mark.parametrize("response", [(1, b"", b"denied"), (0, b"f3\n", b""), (0, b"p12\nunknown\n", b""), (0, b"", b"")])
def test_incomplete_holder_output_refuses(fixture, monkeypatch, response):
    repo, env, lock = fixture
    monkeypatch.setattr(recovery.sys, "platform", "darwin")
    monkeypatch.setattr(recovery, "bounded", lambda argv: response)
    result = recovery.inspect(tools.select("git")["path"], str(repo), env)
    assert result["disposition"] == "refused" and result["reason"] == "holder-inspection-incomplete"
    assert lock.exists()


def test_unsupported_platform_fails_closed(fixture, monkeypatch):
    repo, env, lock = fixture
    monkeypatch.setattr(recovery.sys, "platform", "unsupported")
    result = recovery.inspect(tools.select("git")["path"], str(repo), env)
    assert result["disposition"] == "refused" and lock.exists()
    assert result["reason"] == "platform-holder-inspection-unsupported"


def test_help_explains_purpose_and_two_step_flow_without_workspace(tmp_path):
    env = {key: value for key, value in os.environ.items() if not key.startswith("PIVAN_")}
    env["HOME"] = str(tmp_path / "home")
    result = subprocess.run([sys.executable, str(PACKAGE / "cli.py"), "git-index-lock", "--help"],
                            cwd=tmp_path, env=env, capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stderr
    text = result.stdout
    assert "Safely remove a stale Git index lock" in text
    assert text.index("1. pivan-harness git-index-lock inspect") < text.index("2. pivan-harness git-index-lock recover")
    assert "--confirm-remove-lock" in text and "60 seconds" in text and "not historical creator proof" in text
    assert not list(tmp_path.iterdir())


def test_piped_output_stays_one_json_line(fixture):
    repo, env, _ = fixture
    result, payload = dispatch(repo, env, "inspect")
    assert result.stdout.count(b"\n") == 1 and payload["disposition"] in {"present", "refused"}
