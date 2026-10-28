"""Real process regressions for the private workspace-effect protocol."""
import os
from pathlib import Path
import selectors
import signal
import subprocess
import sys

import pytest

ROOT = Path(__file__).resolve().parents[1] / "runtime/agent"
sys.path.insert(0, str(ROOT))
import workspace_effects as effects


def child(code, *args, **kwargs):
    kwargs.setdefault("bufsize", 0)
    return subprocess.Popen([sys.executable, "-c", "import sys; sys.path.insert(0, sys.argv[1]); " + code,
                             str(ROOT), *map(str, args)], **kwargs)


def line(stream):
    with selectors.DefaultSelector() as selector:
        selector.register(stream, selectors.EVENT_READ)
        assert selector.select(8), "process handshake deadline"
        return stream.readline().decode().strip()


def attempt(root, wait=0):
    return child("import workspace_effects as e; from pathlib import Path; "
                 "\ntry:\n with e.effect(Path(sys.argv[2]), wait=float(sys.argv[3])): print('entered', flush=True)"
                 "\nexcept e.Busy: print('busy', flush=True)", root, wait,
                 stdout=subprocess.PIPE, stderr=subprocess.PIPE)


@pytest.mark.parametrize("git_workspace", [False, True])
def test_simultaneous_first_process_admissions_keep_one_inode(tmp_path, git_workspace):
    root = tmp_path / "fresh"
    root.mkdir()
    if git_workspace:
        subprocess.run(["git", "init", str(root)], check=True, capture_output=True)
    code = """import os,time; import workspace_effects as e; from pathlib import Path
root = Path(sys.argv[2])
print('ready', flush=True)
sys.stdin.buffer.read(1)
with e.effect(root) as held:
    marker = root / 'inside'
    fd = os.open(marker, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        time.sleep(0.03)
        print('owned:' + str(os.fstat(held).st_ino), flush=True)
    finally:
        os.close(fd)
        marker.unlink()
"""
    processes = [child(code, root, stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                 for _ in range(4)]
    try:
        for process in processes:
            assert line(process.stdout) == "ready"
        for process in processes:
            process.stdin.write(b"G")
            process.stdin.flush()
        outputs = [process.communicate(timeout=8) for process in processes]
        assert all(process.returncode == 0 for process in processes), outputs
        owned = {stdout.strip() for stdout, _stderr in outputs}
        assert len(owned) == 1
        base, components, prefix = effects.namespace(root)
        path = base.joinpath(*components, prefix + "workspace-git-v1.lock")
        assert owned == {f"owned:{path.stat().st_ino}".encode()}
    finally:
        for process in processes:
            if process.poll() is None:
                process.kill()
            process.communicate(timeout=5)


def test_disappearing_existing_inode_is_not_recreated(tmp_path, monkeypatch):
    state = tmp_path / "tmp/.pivan-maintenance"
    state.mkdir(parents=True)
    path = state / "workspace-git-v1.lock"
    owner = os.open(path, os.O_RDWR | os.O_CREAT | os.O_EXCL, 0o600)
    effects.fcntl.flock(owner, effects.fcntl.LOCK_EX | effects.fcntl.LOCK_NB)
    original = os.open

    def raced_open(name, flags, *args, **kwargs):
        try:
            return original(name, flags, *args, **kwargs)
        except FileExistsError:
            if name == path.name:
                path.unlink()  # Deliberate fixture corruption, never a repair.
            raise

    try:
        monkeypatch.setattr(os, "open", raced_open)
        with pytest.raises(FileNotFoundError, match="Workspace effect open failed"):
            with effects.effect(tmp_path):
                pytest.fail("missing existing inode was recreated")
        assert not path.exists()
        assert os.fstat(owner).st_nlink == 0
    finally:
        os.close(owner)


def test_independent_process_alias_contention_workspace_isolation_and_inode(tmp_path):
    first = tmp_path / "first"
    second = tmp_path / "second"
    first.mkdir()
    second.mkdir()
    alias = tmp_path / "alias"
    alias.symlink_to(first, target_is_directory=True)
    with effects.effect(first):
        lock = first / "tmp/.pivan-maintenance/workspace-git-v1.lock"
        inode = lock.stat().st_ino
        for root, expected in ((alias, "busy"), (second, "entered")):
            process = attempt(root)
            assert process.communicate(timeout=8) == ((expected + "\n").encode(), b"")
            assert process.returncode == 0
    process = attempt(first)
    assert process.communicate(timeout=8) == (b"entered\n", b"")
    assert lock.stat().st_ino == inode


def test_error_unwind_and_deadline_do_not_steal_live_owner(tmp_path):
    with pytest.raises(RuntimeError, match="actual-error"):
        with effects.effect(tmp_path):
            raise RuntimeError("actual-error")
    with effects.effect(tmp_path):
        process = attempt(tmp_path, 0.08)
        assert process.communicate(timeout=8) == (b"busy\n", b"")
    with effects.effect(tmp_path):
        pass


@pytest.mark.parametrize("unsafe", ["symlink", "directory", "permissions", "hardlink"])
def test_unsafe_identity_is_error_not_busy(tmp_path, unsafe):
    parent = tmp_path / "tmp/.pivan-maintenance"
    parent.mkdir(parents=True)
    lock = parent / "workspace-git-v1.lock"
    if unsafe == "symlink":
        lock.symlink_to(tmp_path / "elsewhere")
    elif unsafe == "directory":
        lock.mkdir()
    else:
        lock.touch(mode=0o600)
        if unsafe == "permissions":
            lock.chmod(0o666)
        else:
            os.link(lock, parent / "other")
    with pytest.raises((OSError, ValueError)) as caught:
        with effects.effect(tmp_path):
            pytest.fail("unsafe lock admitted an effect")
    assert not isinstance(caught.value, effects.Busy)


def test_abrupt_parent_death_keeps_executor_lease_until_real_child_settles(tmp_path):
    gate = tmp_path / "gate"
    os.mkfifo(gate)
    program = "import sys; print('executing', flush=True); open(sys.argv[1], 'rb').read(1); print('settled', flush=True)"
    parent = child("import workspace_effects as e; from pathlib import Path; "
                   "\nwith e.effect(Path(sys.argv[2])):\n e.run([sys.executable, '-c', sys.argv[3], sys.argv[4]], timeout=8)",
                   tmp_path, program, gate, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        assert line(parent.stdout) == "executing"
        lock = tmp_path / "tmp/.pivan-maintenance/workspace-git-v1.lock"
        inode = lock.stat().st_ino
        parent.kill()
        parent.wait(timeout=4)
        contender = attempt(tmp_path, 0.05)
        assert contender.communicate(timeout=4) == (b"busy\n", b"")
        with gate.open("wb") as stream:
            stream.write(b"x")
        assert line(parent.stdout) == "settled"
        # EOF comes only after the independent executor's final descriptor close.
        assert parent.stdout.read() == b""
        contender = attempt(tmp_path)
        assert contender.communicate(timeout=4) == (b"entered\n", b"")
        assert lock.stat().st_ino == inode
    finally:
        if parent.poll() is None:
            parent.kill()
        parent.communicate(timeout=12)


def assert_stopped(pid):
    result = subprocess.run(["/bin/ps", "-p", str(pid), "-o", "stat="], capture_output=True, text=True)
    assert not result.stdout.strip() or result.stdout.strip().startswith("Z"), "protected work survived release"


def release_gate(gate):
    # Recovery is allowed to terminate the owned work, so no live FIFO reader
    # may remain. Never block fixture cleanup waiting for a killed process.
    try:
        fd = os.open(gate, os.O_WRONLY | os.O_NONBLOCK)
    except OSError:
        return
    try:
        os.write(fd, b"x")
    finally:
        os.close(fd)


def test_cancelled_executor_does_not_release_a_surviving_command_child(tmp_path):
    gate = tmp_path / "gate"
    os.mkfifo(gate)
    grandchild = "import os,signal,sys; signal.signal(signal.SIGTERM, signal.SIG_IGN); print(os.getpid(), flush=True); open(sys.argv[1], 'rb').read(1)"
    program = ("import os,subprocess,sys; print(os.getppid(), flush=True); "
               "subprocess.Popen([sys.executable, '-c', sys.argv[1], sys.argv[2]]); "
               "import signal; signal.pause()")
    parent = child("import workspace_effects as e; from pathlib import Path; "
                   "\nwith e.effect(Path(sys.argv[2])):\n e.run([sys.executable, '-c', sys.argv[3], sys.argv[4], sys.argv[5]], timeout=1)",
                   tmp_path, program, grandchild, gate,
                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        executor_pid = int(line(parent.stdout))
        command_child = int(line(parent.stdout))
        contender = attempt(tmp_path, 0.05)
        assert contender.communicate(timeout=4) == (b"busy\n", b"")
        parent.kill()
        parent.wait(timeout=4)
        os.kill(executor_pid, signal.SIGTERM)
        parent.communicate(timeout=4)
        assert_stopped(command_child)
        contender = attempt(tmp_path, 0.1)
        assert contender.communicate(timeout=4) == (b"entered\n", b"")
    finally:
        release_gate(gate)
        if parent.poll() is None:
            parent.kill()
        parent.communicate(timeout=8)


def test_executor_crash_does_not_release_surviving_mutation(tmp_path):
    gate = tmp_path / "gate"
    os.mkfifo(gate)
    program = "import os,sys; print(os.getppid(), flush=True); print(os.getpid(), flush=True); open(sys.argv[1], 'rb').read(1)"
    parent = child("import workspace_effects as e; from pathlib import Path; "
                   "\nwith e.effect(Path(sys.argv[2])):\n e.run([sys.executable, '-c', sys.argv[3], sys.argv[4]], timeout=5)",
                   tmp_path, program, gate, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        executor_pid = int(line(parent.stdout))
        command_pid = int(line(parent.stdout))
        contender = attempt(tmp_path)
        assert contender.communicate(timeout=4) == (b"busy\n", b"")
        os.kill(executor_pid, signal.SIGKILL)
        assert parent.wait(timeout=4) != 0
        # Repair must settle the live command before the caller reports failure
        # and drops its last descriptor. Busy while live, reusable only once dead.
        assert_stopped(command_pid)
        contender = attempt(tmp_path)
        assert contender.communicate(timeout=4) == (b"entered\n", b"")
        assert b"owned work settled" in parent.stderr.read()
    finally:
        release_gate(gate)
        if parent.poll() is None:
            parent.kill()
        parent.communicate(timeout=8)


def test_command_has_no_descriptor_or_environment_inheritance(tmp_path):
    with effects.effect(tmp_path) as fd:
        result = effects.run([sys.executable, "-c",
            "import os,sys; assert 'PIVAN_WORKSPACE_EFFECT_FD' not in os.environ; "
            "\ntry: os.fstat(int(sys.argv[1]))\nexcept OSError: print('closed')\nelse: raise AssertionError('descriptor inherited')",
            str(fd)], capture_output=True, text=True, check=True)
        assert result.stdout == "closed\n"


def test_timeout_settles_child_before_releasing_and_preserves_inode(tmp_path):
    lock = tmp_path / "tmp/.pivan-maintenance/workspace-git-v1.lock"
    with effects.effect(tmp_path):
        inode = lock.stat().st_ino
        with pytest.raises(subprocess.TimeoutExpired):
            effects.run([sys.executable, "-c", "import signal; signal.pause()"], timeout=0.08,
                        capture_output=True)
    with effects.effect(tmp_path):
        assert lock.stat().st_ino == inode


def test_cooperating_helper_validates_descriptor_without_reacquisition(tmp_path):
    with effects.effect(tmp_path):
        result = effects.run([sys.executable, "-c",
            "import sys; sys.path.insert(0, sys.argv[1]); import workspace_effects as e; "
            "\nwith e.effect(sys.argv[2], wait=0): print('cooperating')", str(ROOT), str(tmp_path)],
            cooperating=True, capture_output=True, text=True, check=True)
        assert result.stdout == "cooperating\n"


def test_git_namespace_never_enters_index_and_linked_workspaces_are_independent(tmp_path):
    primary = tmp_path / "primary"
    linked = tmp_path / "linked"
    primary.mkdir()
    subprocess.run(["git", "init", str(primary)], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(primary), "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid",
                    "commit", "--allow-empty", "-qm", "seed"], check=True, capture_output=True)
    subprocess.run(["git", "-C", str(primary), "worktree", "add", "-b", "peer", str(linked)], check=True, capture_output=True)
    before = subprocess.run(["git", "-C", str(primary), "status", "--porcelain"], check=True, capture_output=True).stdout
    with effects.effect(primary):
        peer = attempt(linked)
        assert peer.communicate(timeout=5) == (b"entered\n", b"")
        status = effects.run(["git", "-C", str(primary), "status", "--porcelain"],
                             read_only=True, capture_output=True, check=True)
        assert status.stdout == before == b""
        assert not (primary / "tmp").exists()
        assert not (primary / ".git/index.lock").exists()
        common, names, prefix = effects.namespace(primary)
        assert (common.joinpath(*names) / (prefix + "workspace-git-v1.lock")).is_file()


def test_sequential_process_cadence_handover_and_clock_rollback(tmp_path):
    with effects.effect(tmp_path, "artifact-folder"):
        assert effects.cadence(tmp_path, "artifact-folder", 300_000, now_ms=1000) == 0
    code = ("import workspace_effects as e; "
            "\nwith e.effect(sys.argv[2], 'artifact-folder'):\n print(e.cadence(sys.argv[2], 'artifact-folder', 300000, now_ms=int(sys.argv[3])))")
    for now, expected in ((2000, b"299000\n"), (301000, b"0\n"), (100, b"300000\n"), (300100, b"0\n")):
        peer = child(code, tmp_path, now, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        assert peer.communicate(timeout=5) == (expected, b"")


def test_corrupt_cadence_fails_safe_without_overwriting(tmp_path):
    with effects.effect(tmp_path, "artifact-folder"):
        base, names, prefix = effects.namespace(tmp_path)
        path = base.joinpath(*names) / (prefix + "artifact-folder-cadence-v1.json")
        path.write_bytes(b"not-json")
        path.chmod(0o600)
        before = path.stat().st_ino
        with pytest.raises(ValueError):
            effects.cadence(tmp_path, "artifact-folder", 300_000)
        assert path.read_bytes() == b"not-json" and path.stat().st_ino == before


def test_process_cleanup_shared_cadence_does_not_duplicate_signals(tmp_path, monkeypatch):
    import importlib.util
    path = ROOT.parent / "hygiene/rh-dev-process-audit.py"
    spec = importlib.util.spec_from_file_location("effect_cleanup_fixture", path)
    domain = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = domain
    spec.loader.exec_module(domain)
    calls = []
    monkeypatch.setattr(domain, "build_audit", lambda: ([], []))
    monkeypatch.setattr(domain, "apply_safe_only", lambda groups, **kw: (calls.append("applied") or domain.ApplyResult("safe-only", [], [], [], 0)))
    assert domain.coordinated_cleanup(tmp_path, automatic=True)[3] is False
    assert domain.coordinated_cleanup(tmp_path, automatic=True)[3] is True
    assert calls == ["applied"]
    assert domain.coordinated_cleanup(tmp_path, automatic=False)[3] is False
    assert calls == ["applied", "applied"]


def test_protected_signal_status_is_preserved(tmp_path):
    with effects.effect(tmp_path):
        result = effects.run([sys.executable, "-c", "import os,signal; os.kill(os.getpid(), signal.SIGTERM)"], capture_output=True)
        assert result.returncode == -signal.SIGTERM


def test_real_git_timeout_allows_git_index_cleanup_without_lock_deletion(tmp_path):
    import socket
    root = tmp_path / "repo"
    root.mkdir()
    subprocess.run(["git", "init", str(root)], check=True, capture_output=True)
    (root / "file").write_text("one")
    subprocess.run(["git", "-C", str(root), "add", "file"], check=True, capture_output=True)
    commit = ["git", "-C", str(root), "-c", "user.name=fixture", "-c", "user.email=fixture@example.invalid", "commit", "-qm", "seed"]
    subprocess.run(commit, check=True, capture_output=True)
    before = subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], check=True, capture_output=True).stdout
    (root / "file").write_text("two")
    subprocess.run(["git", "-C", str(root), "add", "file"], check=True, capture_output=True)
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind(("127.0.0.1", 0))
    address = listener.getsockname()
    listener.listen(1)
    listener.settimeout(8)
    hook = root / ".git/hooks/pre-commit"
    hook.write_text("#!" + sys.executable + "\nimport socket\ns=socket.socket(socket.AF_INET, socket.SOCK_STREAM)\ns.connect(" + repr(address) + ")\ns.sendall(b'ready')\ns.recv(1)\n")
    hook.chmod(0o700)
    parent = child("import workspace_effects as e; "
                   "\nwith e.effect(sys.argv[2]):\n e.run(['git','-C',sys.argv[2],'-c','user.name=fixture','-c','user.email=fixture@example.invalid','commit','-qm','timed'], timeout=5, capture_output=True)",
                   root, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    try:
        connection, _ = listener.accept()
        connection.settimeout(8)
        assert connection.recv(5, socket.MSG_WAITALL) == b"ready"
        assert parent.wait(timeout=9) != 0
        assert connection.recv(1) == b""
        connection.close()
        assert b"timed out" in parent.stderr.read()
        assert not (root / ".git/index.lock").exists()
        assert subprocess.run(["git", "-C", str(root), "rev-parse", "HEAD"], check=True, capture_output=True).stdout == before
        peer = attempt(root)
        assert peer.communicate(timeout=5) == (b"entered\n", b"")
    finally:
        listener.close()
        if parent.poll() is None:
            parent.kill()
        parent.communicate(timeout=10)


@pytest.mark.parametrize("key", ["GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"])
def test_git_admission_checks_actual_owner_environment(tmp_path, monkeypatch, key):
    monkeypatch.setenv(key, "/not-the-selected-checkout")
    with pytest.raises(ValueError, match="Unset " + key):
        with effects.effect(tmp_path):
            pytest.fail("redirected Git environment admitted")
    clean = {name: value for name, value in os.environ.items() if not name.startswith("GIT_")}
    with effects.effect(tmp_path, git_env=clean):
        result = effects.run([sys.executable, "-c", "print('selected')"], env=clean,
                             capture_output=True, text=True, check=True)
    assert result.stdout == "selected\n"


@pytest.mark.parametrize("read_only", [False, True])
def test_explicit_empty_command_environment_does_not_inherit_parent(tmp_path, monkeypatch, read_only):
    monkeypatch.setenv("PIVAN_EFFECT_TEST_MARKER", "must-not-leak")
    with effects.effect(tmp_path):
        result = effects.run([sys.executable, "-c", "import os; print(os.environ.get('PIVAN_EFFECT_TEST_MARKER'))"],
                             env={}, read_only=read_only, capture_output=True, text=True, check=True)
    assert result.stdout == "None\n"


def test_output_capacity_stops_owned_work_then_releases(tmp_path):
    with effects.effect(tmp_path):
        with pytest.raises(effects.Capacity):
            effects.run([sys.executable, "-c", "import sys; sys.stdout.write('x'*1000000)"],
                        output_limit=1024, capture_output=True, timeout=2)
    peer = attempt(tmp_path)
    assert peer.communicate(timeout=5) == (b"entered\n", b"")
