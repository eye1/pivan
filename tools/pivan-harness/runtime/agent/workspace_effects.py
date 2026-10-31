"""Private workspace mutation coordination, not authorization or Git index locks.

Stable private inodes live outside task cleanup. Caller and command supervisor
share ownership; actual commands inherit no operation FD. Neither a deadline nor
an absent receipt permits releasing ownership before protected work has stopped.
"""
from __future__ import annotations

from contextlib import contextmanager
from contextvars import ContextVar
import ctypes
import errno
import fcntl
import json
import os
from pathlib import Path
import signal
import stat
import subprocess
import sys
import threading
import time

_ACTIVE = ContextVar("pivan_workspace_effect", default=None)
FD_ENV = "PIVAN_WORKSPACE_EFFECT_FD"
DOMAINS = {"workspace-git", "artifact-folder", "process-cleanup"}
_SOURCE = None
STOP_GRACE = 2.0


class Busy(ValueError):
    """Ordinary contention; distinct from storage/identity/acquisition failure."""


class Contention(Busy):
    """Pre-effect EAGAIN/EWOULDBLOCK deadline; not interrupted acquisition."""


def identity(fd):
    info = os.fstat(fd)
    return info.st_dev, info.st_ino


def namespace(root, *, git_env=None):
    """Git metadata keeps coordination bytes out of commits, even commit-all.

    The root inode distinguishes linked workspaces sharing one common Git dir.
    Non-Git workspaces use the existing permanent maintenance namespace instead.
    """
    dotgit = root / ".git"
    if dotgit.is_symlink():
        raise ValueError("Symlinked workspace Git metadata is unsafe")
    if not dotgit.exists():
        return root, ("tmp", ".pivan-maintenance"), ""
    env = dict(os.environ if git_env is None else git_env)
    for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
        env.pop(key, None)
    try:
        result = subprocess.run(["git", "-C", str(root), "rev-parse", "--path-format=absolute",
                                 "--git-common-dir", "--show-toplevel"],
                                env=env, capture_output=True, text=True, timeout=5, check=True)
    except subprocess.SubprocessError as exc:
        raise ValueError("Cannot resolve workspace effect Git metadata") from exc
    paths = result.stdout.splitlines()
    if len(paths) != 2 or Path(paths[1]).resolve(strict=True) != root:
        raise ValueError("Workspace effect requires the exact Git checkout root")
    common = Path(paths[0]).resolve(strict=True)
    info = root.stat()
    return common, ("pivan-effects-v1",), f"{info.st_dev}-{info.st_ino}-"


@contextmanager
def directory(root, *, git_env=None):
    descriptors = []
    base, names, prefix = namespace(root, git_env=git_env)
    try:
        fd = os.open(base, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        descriptors.append(fd)
        device = os.fstat(fd).st_dev
        for name in names:
            try:
                os.mkdir(name, 0o700, dir_fd=fd)
            except FileExistsError:
                pass
            fd = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            descriptors.append(fd)
            info = os.fstat(fd)
            if info.st_dev != device or info.st_uid != os.getuid() or info.st_mode & 0o022:
                raise ValueError("Unsafe workspace effect directory identity/permissions")
        yield fd, prefix
    finally:
        for fd in reversed(descriptors):
            os.close(fd)


def regular(fd):
    info = os.fstat(fd)
    if (not stat.S_ISREG(info.st_mode) or info.st_nlink != 1
            or info.st_uid != os.getuid() or info.st_mode & 0o077):
        raise ValueError("Unsafe workspace effect lock identity/permissions")


@contextmanager
def effect(workspace, domain="workspace-git", *, wait=3.0, git_env=None):
    if domain not in DOMAINS or not 0 <= wait <= 10:
        raise ValueError("Invalid workspace effect domain/wait")
    if domain == "workspace-git":
        # Owners that deliberately sanitize Git routing must admit against the
        # same environment they actually pass to every Git command.
        environment = os.environ if git_env is None else git_env
        for key in ("GIT_DIR", "GIT_WORK_TREE", "GIT_COMMON_DIR", "GIT_INDEX_FILE"):
            if environment.get(key):
                raise ValueError(f"Unset {key}; workspace Git effects require the selected checkout")
    root = Path(workspace).resolve(strict=True)
    root_identity = root.stat().st_dev, root.stat().st_ino
    active = _ACTIVE.get()
    if active and active[:2] == (root_identity, domain):
        yield active[2]
        return
    if active:
        raise ValueError("Nested different workspace effects are unsupported")
    fd = candidate = None
    with directory(root, git_env=git_env) as (parent, prefix):
        try:
            name = prefix + domain + "-v1.lock"
            try:
                flags = os.O_RDWR | os.O_NOFOLLOW | os.O_NONBLOCK
                try:
                    candidate = os.open(name, flags | os.O_CREAT | os.O_EXCL, 0o600, dir_fd=parent)
                except FileExistsError:
                    candidate = os.open(name, flags, dir_fd=parent)
            except OSError as exc:
                raise OSError(exc.errno, f"Workspace effect open failed: {exc.strerror}", name) from exc
            regular(candidate)
            inherited = os.environ.get(FD_ENV)
            if inherited is not None:
                inherited_fd = int(inherited)
                regular(inherited_fd)
                if identity(inherited_fd) != identity(candidate):
                    raise ValueError("Inherited workspace effect identity mismatch")
                os.set_inheritable(inherited_fd, False)
                fd = os.dup(inherited_fd)
            else:
                fd, candidate = candidate, None
            os.set_inheritable(fd, False)
            deadline = time.monotonic() + wait
            while True:
                try:
                    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except OSError as exc:
                    if exc.errno == errno.EINTR:
                        if time.monotonic() < deadline:
                            continue
                        raise Busy("Workspace effect acquisition interrupted at deadline") from exc
                    if exc.errno not in (errno.EAGAIN, errno.EWOULDBLOCK):
                        raise
                    if time.monotonic() >= deadline:
                        raise Contention(f"Workspace {domain} busy; retry after the current operation finishes") from exc
                    time.sleep(min(0.02, max(0, deadline - time.monotonic())))
            try:
                current = os.stat(name, dir_fd=parent, follow_symlinks=False)
            except OSError as exc:
                raise OSError(exc.errno, f"Workspace effect validation failed: {exc.strerror}", name) from exc
            regular(fd)
            with directory(root, git_env=git_env) as (refreshed, refreshed_prefix):
                if identity(parent) != identity(refreshed) or refreshed_prefix != prefix:
                    raise ValueError("Workspace effect directory changed")
            if ((root.stat().st_dev, root.stat().st_ino) != root_identity
                    or (current.st_dev, current.st_ino) != identity(fd)):
                raise ValueError("Workspace effect identity changed")
            token = _ACTIVE.set((root_identity, domain, fd))
            try:
                yield fd
            finally:
                _ACTIVE.reset(token)
        finally:
            if candidate is not None:
                os.close(candidate)
            if fd is not None:
                # Never LOCK_UN: surviving supervisors share this description.
                os.close(fd)


def cadence(workspace, job, interval_ms, *, now_ms=None):
    """Return remaining delay, or durably admit one attempt under its effect lock.

    This is scheduling/idempotency state, never kernel ownership or permission.
    Clock rollback starts a fresh bounded interval rather than blocking forever.
    """
    domains = {"git-background": "workspace-git", "artifact-folder": "artifact-folder", "process-cleanup": "process-cleanup"}
    root = Path(workspace).resolve(strict=True)
    key = root.stat().st_dev, root.stat().st_ino
    active = _ACTIVE.get()
    if job not in domains or not active or active[:2] != (key, domains[job]) or not 0 < interval_ms <= 3_600_000:
        raise ValueError("Job cadence requires its held workspace effect")
    now = int(time.time() * 1000) if now_ms is None else now_ms
    if type(now) is not int or now < 0:
        raise ValueError("Invalid cadence clock")
    with directory(root) as (parent, prefix):
        name = prefix + job + "-cadence-v1.json"
        previous = None
        try:
            fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=parent)
        except FileNotFoundError:
            pass
        else:
            with os.fdopen(fd, "rb") as stream:
                regular(stream.fileno())
                raw = stream.read(4097)
            if len(raw) > 4096:
                raise ValueError("Oversized job cadence state")
            value = json.loads(raw)
            if (not isinstance(value, dict) or set(value) != {"schemaVersion", "lastAttemptMs"}
                    or type(value["schemaVersion"]) is not int or value["schemaVersion"] != 1
                    or type(value["lastAttemptMs"]) is not int or value["lastAttemptMs"] < 0):
                raise ValueError("Malformed job cadence state")
            previous = value["lastAttemptMs"]
        rollback = previous is not None and previous > now
        if previous is not None and not rollback and now - previous < interval_ms:
            return previous + interval_ms - now
        temporary = f".{job}-{os.getpid()}-{time.monotonic_ns()}.tmp"
        fd = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=parent)
        with os.fdopen(fd, "w") as stream:
            json.dump({"schemaVersion": 1, "lastAttemptMs": now}, stream)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, name, src_dir_fd=parent, dst_dir_fd=parent)
        os.fsync(parent)
        return interval_ms if rollback else 0


class Capacity(ValueError):
    """Protected output exceeded its declared capacity; work was settled."""


def exited_unreaped(pid):
    """Keep the owned group leader's PID reserved until its descendants settle.

    Darwin supplies waitid(2), but Python does not expose os.waitid there. Use
    the POSIX ABI, an oversized aligned opaque siginfo buffer, and only si_signo
    (the leading int on Darwin/Linux); no platform-private payload is decoded.
    """
    info = (ctypes.c_long * 64)()
    libc = ctypes.CDLL(None, use_errno=True)
    waitid = libc.waitid
    waitid.argtypes = (ctypes.c_int, ctypes.c_uint, ctypes.c_void_p, ctypes.c_int)
    waitid.restype = ctypes.c_int
    result = waitid(os.P_PID, pid, ctypes.byref(info), os.WEXITED | os.WNOWAIT | os.WNOHANG)
    if result != 0:
        code = ctypes.get_errno()
        if code == errno.EINTR:
            return False
        raise OSError(code, "Cannot inspect protected child without reaping")
    return ctypes.cast(info, ctypes.POINTER(ctypes.c_int))[0] != 0


def live_group(group, exclude):
    snapshot = subprocess.run(["/bin/ps", "-axo", "pid=,pgid=,stat="],
                              capture_output=True, timeout=5, check=True, start_new_session=True)
    if len(snapshot.stdout) > 1024 * 1024:
        raise ValueError("Protected group inspection exceeds capacity")
    for line in snapshot.stdout.splitlines():
        row = line.split()
        if len(row) != 3:
            raise ValueError("Malformed protected group inspection")
        if int(row[1]) == group and int(row[0]) != exclude and not row[2].startswith(b"Z"):
            return True
    return False


def stop_group(group, number=signal.SIGKILL):
    try:
        os.killpg(group, number)
    except ProcessLookupError:
        pass


def settle_group(group, exclude, deadline, *, stop=False):
    """Identity must remain pinned by a live or unreaped owned group leader."""
    requested = None
    forced = False
    reported = False
    while True:
        try:
            live = live_group(group, exclude)
            if not live:
                return requested is not None
        except (OSError, ValueError, subprocess.SubprocessError):
            if not reported:
                print("Protected group settlement unavailable; ownership retained", file=sys.stderr)
                reported = True
            live = True  # Unknown is never permission to release the descriptor.
        now = time.monotonic()
        if live and (stop or now >= deadline):
            number = None
            if requested is None:
                requested = now
                number = signal.SIGTERM
            elif now >= requested + STOP_GRACE and not forced:
                forced = True
                number = signal.SIGKILL
            if number is not None:
                try:
                    stop_group(group, number)
                except OSError:
                    if not reported:
                        print("Protected group stop refused; ownership retained", file=sys.stderr)
                        reported = True
        time.sleep(0.02)


def read_only_git(command):
    """Fixed owner argv only; unknown/global-option forms stay protected."""
    if not command or Path(command[0]).name != "git":
        return False
    index = 1
    while index < len(command) and command[index] in ("-C", "-c"):
        index += 2
    if index >= len(command) or any(str(arg).startswith("--output") for arg in command[index + 1:]):
        return False
    name = command[index]
    return (name in {"rev-parse", "status", "diff", "diff-tree", "log", "show", "ls-files", "rev-list", "ls-tree", "merge-base"}
            or name == "hash-object" and "-w" not in command[index + 1:])


def run(command, *, cooperating=False, read_only=False, **kwargs):
    """Run only protected commands through a bounded, lease-owning supervisor.

    An exact packaged helper may explicitly receive/validate the FD; arbitrary
    commands and their descendants never do. A dead supervisor is left unreaped
    while the caller stops/settles its pinned owned process group.
    """
    active = _ACTIVE.get()
    if active is None or read_only:
        if read_only:
            environment = kwargs.get("env")
            kwargs["env"] = {**(os.environ if environment is None else environment), "GIT_OPTIONAL_LOCKS": "0"}
            kwargs["env"].pop(FD_ENV, None)
        return subprocess.run(command, **kwargs)
    fd = active[2]
    output_limit = kwargs.pop("output_limit", 64 * 1024 * 1024)
    if type(output_limit) is not int or not 0 < output_limit <= 64 * 1024 * 1024:
        raise ValueError("Invalid protected output capacity")
    timeout = kwargs.pop("timeout", 120)
    if timeout is None or not 0 < timeout <= 1800:
        raise ValueError("Protected execution requires a finite deadline")
    if any(kwargs.get(key) for key in ("shell", "preexec_fn", "pass_fds", "start_new_session")):
        raise ValueError("Unsupported protected execution options")
    source = _SOURCE if _SOURCE is not None else Path(__file__).read_text()
    environment = kwargs.pop("env", None)
    env = dict(os.environ if environment is None else environment)
    env.pop(FD_ENV, None)
    checked = kwargs.pop("check", False)
    capture = kwargs.pop("capture_output", False)
    value = kwargs.pop("input", None)
    if capture:
        if "stdout" in kwargs or "stderr" in kwargs:
            raise ValueError("capture_output conflicts with explicit streams")
        kwargs.update(stdout=subprocess.PIPE, stderr=subprocess.PIPE)
    if value is not None:
        if "stdin" in kwargs:
            raise ValueError("input conflicts with stdin")
        kwargs["stdin"] = subprocess.PIPE
    read_fd, write_fd = os.pipe()
    argv = [sys.executable, "-I", "-B", "-c", source, "executor", str(fd),
            str(write_fd), str(timeout), "cooperating" if cooperating else "isolated", *map(os.fspath, command)]
    process = None
    readers = []
    output = {}
    errors = []
    capacity = threading.Event()
    deadline = time.monotonic() + timeout

    def drain(name, stream):
        try:
            blocks = []
            count = 0
            while True:
                block = stream.read(8192)
                if not block:
                    break
                count += len(block.encode() if isinstance(block, str) else block)
                if count > output_limit:
                    capacity.set()
                else:
                    blocks.append(block)
            output[name] = ("" if getattr(stream, "encoding", None) else b"").join(blocks)
        except (OSError, ValueError) as exc:
            errors.append(exc)
        finally:
            stream.close()

    try:
        # The caller's process-group cancellation must not kill the surviving
        # lock holder while leaving its command alive.
        process = subprocess.Popen(argv, env=env, pass_fds=(fd, write_fd), start_new_session=True, **kwargs)
        os.close(write_fd)
        write_fd = None
        for name in ("stdout", "stderr"):
            stream = getattr(process, name)
            if stream is not None:
                thread = threading.Thread(target=drain, args=(name, stream))
                thread.start()
                readers.append(thread)
        if value is not None:
            try:
                process.stdin.write(value)
                process.stdin.close()
            except BrokenPipeError:
                pass
        expired = False
        try:
            while not exited_unreaped(process.pid):
                if (time.monotonic() >= deadline + STOP_GRACE + 1 or capacity.is_set()) and not expired:
                    stop_group(process.pid)
                    expired = True
                time.sleep(0.01)
        except BaseException:
            # Do not let KeyboardInterrupt/error unwind the final descriptor
            # while the supervisor's command remains capable of mutation.
            stop_group(process.pid, signal.SIGTERM)
            grace = time.monotonic() + STOP_GRACE
            while not exited_unreaped(process.pid):
                if time.monotonic() >= grace:
                    stop_group(process.pid)
                time.sleep(0.01)
            settle_group(process.pid, process.pid, deadline, stop=True)
            process.wait()
            raise
        # Even an abnormal supervisor exit retains the caller's lock until all
        # live group members stop. Reaping before this point permits PGID reuse.
        settle_group(process.pid, process.pid, deadline, stop=True)
        status = process.wait()
        for thread in readers:
            thread.join()
        receipt = os.read(read_fd, 4096)
        result = subprocess.CompletedProcess(command, status, output.get("stdout"), output.get("stderr"))
        if capacity.is_set():
            raise Capacity("Protected output capacity exceeded; owned work settled; partial effects retained")
        if expired or receipt == b"timeout":
            raise subprocess.TimeoutExpired(command, timeout, result.stdout, result.stderr)
        if errors or not receipt.startswith(b"settled:"):
            raise ValueError("Protected supervisor failed; owned work settled; inspect partial effects")
        actual = int(receipt.split(b":", 1)[1])
        if not -127 <= actual <= 255 or status != (actual if actual >= 0 else 128 - actual):
            raise ValueError("Protected supervisor status mismatch; owned work settled; inspect partial effects")
        result.returncode = actual
        if checked:
            result.check_returncode()
        return result
    finally:
        os.close(read_fd)
        if write_fd is not None:
            os.close(write_fd)
        for thread in readers:
            thread.join()


def send_receipt(fd, value):
    # Parent loss closes the evidence pipe. That must never interrupt stopping
    # owned work or prematurely close the last surviving operation descriptor.
    try:
        os.write(fd, value)
    except OSError:
        pass


def executor(fd, receipt, timeout, cooperating, command):
    regular(fd)
    os.set_inheritable(fd, False)
    os.set_inheritable(receipt, False)
    if os.getpgrp() != os.getpid():
        raise ValueError("Protected supervisor requires its own process group")
    env = dict(os.environ)
    env.pop(FD_ENV, None)
    if cooperating:
        env[FD_ENV] = str(fd)
    child = None
    interrupted = False

    def cancel(number, frame):
        nonlocal interrupted
        interrupted = True

    for number in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP, signal.SIGQUIT):
        signal.signal(number, cancel)
    deadline = time.monotonic() + timeout
    child = subprocess.Popen(command, env=env, pass_fds=(fd,) if cooperating else ())
    requested = None

    def bounded_stop():
        nonlocal requested
        now = time.monotonic()
        if requested is None:
            requested = now
            send_receipt(receipt, b"cancelled" if interrupted else b"timeout")
            # Give Git its own signal cleanup opportunity before a forced stop;
            # never delete or truncate Git's index.lock on its behalf.
            stop_group(os.getpid(), signal.SIGTERM)
        elif now >= requested + STOP_GRACE:
            stop_group(os.getpid())

    while not exited_unreaped(child.pid):
        if interrupted or time.monotonic() >= deadline:
            bounded_stop()
        time.sleep(0.01)
    status = child.wait()
    # Remain the live group-identity anchor while any command descendant lives.
    try:
        while live_group(os.getpgrp(), os.getpid()):
            if interrupted or time.monotonic() >= deadline:
                bounded_stop()
            time.sleep(0.02)
    except (OSError, ValueError, subprocess.SubprocessError):
        send_receipt(receipt, b"settlement-unavailable")
        stop_group(os.getpid())
        raise
    if requested is None:
        send_receipt(receipt, b"settled:" + str(status).encode())
    return status if status >= 0 else 128 - status


if __name__ == "__main__":
    if sys.argv[1:2] == ["native"]:
        # Embedded source coordinator: native and this process retain ownership;
        # run() additionally supervises its own descriptor-free actual command.
        fd = int(sys.argv[2])
        regular(fd)
        os.set_inheritable(fd, False)
        _SOURCE = sys.argv[4]
        _ACTIVE.set((None, "workspace-git", fd))
        try:
            status = run(sys.argv[5:], timeout=float(sys.argv[3])).returncode
            if status < 0:
                signal.signal(-status, signal.SIG_DFL)
                os.kill(os.getpid(), -status)
            raise SystemExit(status)
        except (RuntimeError, OSError, ValueError, subprocess.SubprocessError) as exc:
            print(str(exc)[:800], file=sys.stderr)
            raise SystemExit(124)
    if len(sys.argv) < 7 or sys.argv[1] != "executor":
        raise SystemExit("Private workspace effect executor arguments required")
    raise SystemExit(executor(int(sys.argv[2]), int(sys.argv[3]), float(sys.argv[4]),
                              sys.argv[5] == "cooperating", sys.argv[6:]))
