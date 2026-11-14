#!/usr/bin/env python3
"""Invocation-local coordinator for routine Linux Rust dependency setup."""
from __future__ import annotations

import argparse
import hashlib
import json
import os
from pathlib import Path
import secrets
import signal
import stat
import subprocess
import sys
import tempfile
import time

SCHEMA = 1
ENV_DIR = "PIVAN_CI_SETUP_DIR"
ENV_TOKEN = "PIVAN_CI_SETUP_TOKEN"
CONTEXT_KEYS = ("GITHUB_RUN_ID", "GITHUB_RUN_ATTEMPT", "GITHUB_JOB", "PIVAN_CI_MATRIX_ID")
PACKAGE_SECONDS = 360.0
CLEANUP_SECONDS = 5.0
PACKAGE_COMMAND = ["bash", "scripts/prepare-ci-linux-deps.sh"]


def fail(message: str) -> None:
    raise RuntimeError(message)


def process_identity(pid: int) -> dict:
    """Capture a PID together with its birth identity, owner and exact command."""
    if pid <= 0:
        fail("invalid process identity")
    proc = Path(f"/proc/{pid}")
    if proc.is_dir():
        raw = (proc / "stat").read_text()
        tail = raw[raw.rfind(")") + 2 :].split()
        start = tail[19]  # Linux proc field 22 (starttime), after comm.
        uid_line = next(line for line in (proc / "status").read_text().splitlines()
                        if line.startswith("Uid:"))
        uid = uid_line.split()[1]
        cmd = (proc / "cmdline").read_bytes().rstrip(b"\0").decode(errors="replace")
        if not cmd:
            fail("process command identity unavailable")
        return {"pid": pid, "start": start, "uid": uid,
                "command": hashlib.sha256(cmd.encode()).hexdigest()}
    result = subprocess.run(["ps", "-p", str(pid), "-o", "lstart=,uid=,command="],
                           check=False, capture_output=True, text=True, timeout=2)
    line = result.stdout.strip()
    if result.returncode or not line:
        fail("process identity unavailable")
    parts = line.split(None, 6)
    if len(parts) < 7:
        fail("process identity malformed")
    start, uid, cmd = " ".join(parts[:5]), parts[5], parts[6]
    return {"pid": pid, "start": start, "uid": uid,
            "command": hashlib.sha256(cmd.encode()).hexdigest()}


def verify_identity(identity: dict) -> bool:
    try:
        return process_identity(int(identity["pid"])) == identity
    except (OSError, RuntimeError, KeyError, ValueError, subprocess.SubprocessError):
        return False


def atomic_json(directory: Path, name: str, value: dict) -> None:
    temporary = directory / ("." + name + "." + secrets.token_hex(8))
    flags = os.O_WRONLY | os.O_CREAT | os.O_EXCL
    if hasattr(os, "O_NOFOLLOW"):
        flags |= os.O_NOFOLLOW
    fd = os.open(temporary, flags, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as stream:
            json.dump(value, stream, sort_keys=True, separators=(",", ":"))
            stream.write("\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temporary, directory / name)
    finally:
        try:
            temporary.unlink()
        except FileNotFoundError:
            pass


def read_json(directory: Path, name: str) -> dict:
    path = directory / name
    info = path.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        fail(f"unsafe coordinator {name}")
    flags = os.O_RDONLY | (getattr(os, "O_NOFOLLOW", 0))
    fd = os.open(path, flags)
    with os.fdopen(fd, "r", encoding="utf-8") as stream:
        value = json.load(stream)
    if not isinstance(value, dict):
        fail(f"malformed coordinator {name}")
    return value


def context() -> dict:
    values = {key: os.environ.get(key, "") for key in CONTEXT_KEYS}
    if any(not value or "\n" in value or "\r" in value for value in values.values()):
        fail("missing or malformed GitHub job identity")
    return values


def state_from_environment() -> tuple[Path, str, dict]:
    raw = os.environ.get(ENV_DIR, "")
    token = os.environ.get(ENV_TOKEN, "")
    if not raw or not token or "\n" in raw + token:
        fail("setup handoff is missing")
    directory = Path(raw)
    runner_temp_value = os.environ.get("RUNNER_TEMP", "")
    runner_temp = Path(runner_temp_value) if runner_temp_value else None
    if runner_temp is None or directory.parent != runner_temp or not directory.name.startswith("pivan-rust-deps-"):
        fail("setup handoff is outside this job's runner temp root")
    info = directory.lstat()
    if not stat.S_ISDIR(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
        fail("unsafe setup handoff directory")
    record = read_json(directory, "invocation.json")
    if (record.get("schema") != SCHEMA or record.get("token") != token
            or record.get("context") != context()):
        fail("foreign or mismatched setup handoff")
    return directory, token, record


def write_env(directory: Path, token: str) -> None:
    target = os.environ.get("GITHUB_ENV", "")
    if not target or "\n" in str(directory) or "\r" in str(directory):
        fail("GITHUB_ENV is unavailable or setup path is malformed")
    with open(target, "a", encoding="utf-8") as stream:
        stream.write(f"{ENV_DIR}={directory}\n{ENV_TOKEN}={token}\n")


def supervisor(directory: Path, token: str, context_value: dict, command: list[str]) -> int:
    if not command:
        fail("dependency setup command is empty")
    started = time.monotonic()
    manager = process_identity(os.getpid())
    log_path = directory / "dependency.log"
    log = open(log_path, "ab", buffering=0)
    child = None
    cancelled = {"signal": None}

    def on_signal(signum, _frame):
        cancelled["signal"] = signum

    for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP):
        signal.signal(sig, on_signal)
    try:
        child = subprocess.Popen(command, cwd=os.environ.get("GITHUB_WORKSPACE") or None,
                                 stdin=subprocess.DEVNULL, stdout=log, stderr=subprocess.STDOUT,
                                 start_new_session=True, env=os.environ.copy())
        launch = {"schema": SCHEMA, "token": token, "context": context_value,
                  "manager": manager, "child_pid": child.pid,
                  "started_monotonic": started, "package_deadline": started + PACKAGE_SECONDS,
                  "command_hash": hashlib.sha256("\0".join(command).encode()).hexdigest()}
        atomic_json(directory, "launch.json", launch)
        atomic_json(directory, "ready.json", {"schema": SCHEMA, "token": token,
                    "manager": manager, "launched": True})
        while child.poll() is None and cancelled["signal"] is None:
            time.sleep(0.05)
        was_cancelled = cancelled["signal"] is not None
        if was_cancelled and child.poll() is None:
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=1)
        status = child.wait()
        result = {"schema": SCHEMA, "token": token, "context": context_value,
                  "manager": manager, "child_pid": child.pid, "exit_status": status,
                  "cancelled": was_cancelled, "signal": cancelled["signal"],
                  "elapsed": round(time.monotonic() - started, 3),
                  "outcome": "cancelled" if was_cancelled else ("success" if status == 0 else "failure")}
        atomic_json(directory, "result.json", result)
        return 0 if status == 0 and not was_cancelled else 1
    except BaseException:
        if child is not None and child.poll() is None:
            try:
                os.killpg(child.pid, signal.SIGTERM)
            except ProcessLookupError:
                pass
            try:
                child.wait(timeout=4)
            except subprocess.TimeoutExpired:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait(timeout=1)
        raise
    finally:
        log.close()


def wait_for_result(directory: Path, token: str, invocation: dict, deadline: float) -> dict:
    while time.monotonic() <= deadline:
        try:
            result = read_json(directory, "result.json")
        except FileNotFoundError:
            if verify_identity(invocation.get("manager", {})):
                time.sleep(0.1)
                continue
            # Identity observation (notably macOS ps) may overlap publication
            # and supervisor exit. Recheck the atomic result before refusing.
            try:
                result = read_json(directory, "result.json")
            except FileNotFoundError:
                fail("setup supervisor exited without a result")
        if (result.get("schema") != SCHEMA or result.get("token") != token
                or result.get("context") != invocation.get("context")
                or result.get("manager") != invocation.get("manager")):
            fail("invalid or foreign setup result")
        return result
    fail("Linux dependency setup exceeded its original 360-second deadline")


def log_excerpt(directory: Path, failed: bool) -> None:
    path = directory / "dependency.log"
    try:
        lines = path.read_text(errors="replace").splitlines()
    except FileNotFoundError:
        fail("dependency setup log is missing")
    limit = 80 if failed else 20
    print("Dependency setup output (bounded excerpt):")
    for line in lines[-limit:]:
        print(line[:220])


def signal_owned_supervisor(launch: dict, signum: int) -> None:
    manager = launch.get("manager", {})
    if not verify_identity(manager):
        return
    try:
        os.kill(int(manager["pid"]), signum)
    except ProcessLookupError:
        pass


def stop_supervisor_handle(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    process.send_signal(signal.SIGTERM)
    try:
        process.wait(timeout=CLEANUP_SECONDS)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=1)


def start() -> None:
    if os.environ.get(ENV_DIR) or os.environ.get(ENV_TOKEN):
        fail("dependency setup is already registered in this job")
    command = PACKAGE_COMMAND
    runner_temp = os.environ.get("RUNNER_TEMP", "")
    if not runner_temp:
        fail("RUNNER_TEMP is unavailable")
    if not os.environ.get("GITHUB_ENV"):
        fail("GITHUB_ENV is unavailable")
    temp = Path(runner_temp)
    temp_info = temp.lstat()
    if not stat.S_ISDIR(temp_info.st_mode) or temp_info.st_uid != os.getuid():
        fail("RUNNER_TEMP is not a trusted owned directory")
    job_context = context()
    if not os.environ.get("RUNNER_TRACKING_ID"):
        fail("runner process tracking identity is unavailable")
    launch_started = time.monotonic()
    token = secrets.token_hex(32)
    print(f"::add-mask::{token}", flush=True)
    directory = Path(tempfile.mkdtemp(prefix="pivan-rust-deps-", dir=temp))
    directory.chmod(0o700)
    invocation = {"schema": SCHEMA, "token": token, "context": job_context,
                  "started_monotonic": time.monotonic(),
                  "command_hash": hashlib.sha256("\0".join(command).encode()).hexdigest()}
    atomic_json(directory, "invocation.json", invocation)
    script = Path(__file__).resolve()
    child_env = os.environ.copy()
    child_env["PIVAN_CI_SETUP_TOKEN"] = token
    args = [sys.executable, str(script), "_supervise", str(directory), *command]
    manager_log = open(directory / "manager.log", "ab", buffering=0)
    try:
        supervisor_proc = subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=manager_log,
                                           stderr=subprocess.STDOUT, start_new_session=True, env=child_env)
    finally:
        manager_log.close()
    # The manager must positively establish that the dependency process was launched.
    try:
        limit = time.monotonic() + 5
        while time.monotonic() <= limit:
            try:
                ready = read_json(directory, "ready.json")
            except FileNotFoundError:
                ready = None
            if ready is not None:
                identity = ready.get("manager")
                if (ready.get("token") != token or ready.get("schema") != SCHEMA
                        or not isinstance(identity, dict) or identity.get("pid") != supervisor_proc.pid
                        or ready.get("launched") is not True):
                    fail("invalid setup launch receipt")
                try:
                    launch = read_json(directory, "launch.json")
                except FileNotFoundError:
                    fail("setup launch record is missing")
                if launch.get("manager") != identity or launch.get("token") != token:
                    fail("setup launch receipt does not match process record")
                invocation["manager"] = identity
                atomic_json(directory, "invocation.json", invocation)
                try:
                    completed = read_json(directory, "result.json")
                except FileNotFoundError:
                    completed = None
                if completed is None and not verify_identity(identity):
                    try:
                        completed = read_json(directory, "result.json")
                    except FileNotFoundError:
                        fail("setup supervisor identity changed before handoff")
                    if (completed.get("schema") != SCHEMA or completed.get("token") != token
                            or completed.get("context") != job_context or completed.get("manager") != identity):
                        fail("setup completion does not match launch identity")
                break
            if supervisor_proc.poll() is not None:
                try:
                    detail = " | ".join((directory / "manager.log").read_text(errors="replace").splitlines()[-4:])
                except OSError:
                    detail = "no supervisor diagnostic"
                fail("setup supervisor failed before launch proof" + (f": {detail}" if detail else ""))
            time.sleep(0.05)
        else:
            fail("setup supervisor launch proof timed out")
        write_env(directory, token)
    except BaseException:
        stop_supervisor_handle(supervisor_proc)
        raise
    print(f"Dependency setup launched (invocation {job_context['GITHUB_RUN_ID']}/"
          f"{job_context['GITHUB_RUN_ATTEMPT']} {job_context['GITHUB_JOB']}/"
          f"{job_context['PIVAN_CI_MATRIX_ID']}; launch_elapsed={time.monotonic() - launch_started:.3f}s).")


def join() -> int:
    directory, token, invocation = state_from_environment()
    try:
        launch = read_json(directory, "launch.json")
    except FileNotFoundError:
        fail("setup launch record is missing")
    if (launch.get("schema") != SCHEMA or launch.get("token") != token
            or launch.get("context") != invocation.get("context")
            or launch.get("manager") != invocation.get("manager")
            or launch.get("command_hash") != invocation.get("command_hash")):
        fail("setup launch record does not match this invocation")
    deadline = float(launch.get("package_deadline", 0))
    if deadline <= float(launch.get("started_monotonic", 0)):
        fail("invalid package deadline")
    join_started = time.monotonic()
    result = wait_for_result(directory, token, invocation, deadline)
    join_elapsed = time.monotonic() - join_started
    log_excerpt(directory, result.get("exit_status") != 0 or result.get("cancelled"))
    print(f"Dependency setup joined: outcome={result['outcome']} exit={result['exit_status']} "
          f"setup_total={result['elapsed']}s join_wait={join_elapsed:.3f}s.")
    return 0 if result.get("outcome") == "success" and result.get("exit_status") == 0 else 1


def settle() -> int:
    if not os.environ.get(ENV_DIR) and not os.environ.get(ENV_TOKEN):
        print("No dependency setup was launched; nothing to settle.")
        return 0
    directory, token, invocation = state_from_environment()
    try:
        launch = read_json(directory, "launch.json")
    except FileNotFoundError:
        fail("setup launch record is missing during settlement")
    if (launch.get("token") != token or launch.get("manager") != invocation.get("manager")
            or launch.get("context") != invocation.get("context")):
        fail("foreign setup state during settlement")
    settle_started = time.monotonic()
    deadline = settle_started + CLEANUP_SECONDS
    try:
        result = wait_for_result(directory, token, invocation, min(deadline, time.monotonic() + 0.2))
    except RuntimeError:
        if not verify_identity(invocation.get("manager", {})):
            fail("owned supervisor identity unavailable; cannot safely signal")
        signal_owned_supervisor(invocation, signal.SIGTERM)
        try:
            result = wait_for_result(directory, token, invocation, deadline)
        except RuntimeError as error:
            fail(f"owned setup did not settle within cleanup reserve: {error}")
    log_excerpt(directory, result.get("exit_status") != 0 or result.get("cancelled"))
    print(f"Dependency setup settled: outcome={result['outcome']} exit={result['exit_status']} "
          f"setup_total={result['elapsed']}s settle_wait={time.monotonic() - settle_started:.3f}s.")
    return 0 if result.get("outcome") == "success" and result.get("exit_status") == 0 else 1


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    sub.add_parser("start")
    sub.add_parser("join")
    sub.add_parser("settle")
    internal = sub.add_parser("_supervise")
    internal.add_argument("directory")
    internal.add_argument("command", nargs=argparse.REMAINDER)
    args = parser.parse_args()
    try:
        if args.mode == "start":
            start()
            return 0
        if args.mode == "_supervise":
            directory = Path(args.directory)
            token = os.environ.get("PIVAN_CI_SETUP_TOKEN", "")
            invocation = read_json(directory, "invocation.json")
            if not token or invocation.get("token") != token:
                fail("supervisor invocation token mismatch")
            command = args.command
            if command != PACKAGE_COMMAND or invocation.get("command_hash") != hashlib.sha256(
                    "\0".join(PACKAGE_COMMAND).encode()).hexdigest():
                fail("supervisor command is not the fixed Linux dependency provisioner")
            return supervisor(directory, token, invocation["context"], command)
        if args.mode == "join":
            return join()
        return settle()
    except (OSError, RuntimeError, ValueError, KeyError, json.JSONDecodeError,
            subprocess.SubprocessError) as error:
        print(f"Rust CI setup coordination failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
