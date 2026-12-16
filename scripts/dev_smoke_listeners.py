from __future__ import annotations

import os
import re
import socket
import subprocess
import sys


def lsof_listeners(output: str, endpoints: set[str]) -> set[tuple[int, str]]:
    listeners = set()
    pid, command = None, ""
    for line in output.splitlines():
        field, value = line[:1], line[1:]
        if field == "p":
            pid, command = (int(value) if re.fullmatch(r"[1-9][0-9]*", value) else None), ""
        elif field == "c":
            command = value
        elif field == "n" and value in endpoints and pid is not None and command:
            listeners.add((pid, command))
    return listeners


def ss_listeners(output: str, endpoints: set[str]) -> set[tuple[int, str]]:
    listeners = set()
    for line in output.splitlines():
        fields = line.split(maxsplit=5)
        if len(fields) == 6 and fields[3] in endpoints:
            listeners.update((int(pid), command) for command, pid in
                             re.findall(r'\("([^"]+)",pid=([1-9][0-9]*),fd=\d+\)', fields[5]))
    return listeners


def listener_owner(family: int, address: str, port: int) -> dict:
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    ipv4 = family == socket.AF_INET
    endpoints = {f"{address}:{port}", f"*:{port}"}
    endpoints.update({f"0.0.0.0:{port}"} if ipv4 else {f"[{address}]:{port}", f"[::]:{port}"})
    if sys.platform == "darwin":
        tool = "lsof"
        args = ["-nP", "-a", f"-i{'4' if ipv4 else '6'}TCP:{port}", "-sTCP:LISTEN", "-Fpcn"]
        parse = lsof_listeners
    elif sys.platform.startswith("linux"):
        tool = "ss"
        args = ["-H", "-ltnp", "-4" if ipv4 else "-6", f"sport = :{port}"]
        parse = ss_listeners
    else:
        return unavailable(f"listener lookup not supported on {sys.platform}")
    try:
        result = subprocess.run([tool, *args], capture_output=True, text=True, errors="replace", timeout=1)
    except FileNotFoundError:
        return unavailable(f"{tool} not found")
    except subprocess.TimeoutExpired:
        return unavailable(f"{tool} timed out")
    except OSError as error:
        return unavailable(f"{tool} could not run: {error.strerror or type(error).__name__}")
    if result.returncode:
        return unavailable(f"{tool} returned {result.returncode} (lookup failed or no visible listener)")
    listeners = parse(result.stdout, endpoints)
    if not listeners:
        return unavailable(f"{tool} found no visible PID and command for this endpoint")
    if len(listeners) != 1:
        return unavailable(f"{tool} found multiple possible owners")
    pid, command = listeners.pop()
    try:
        owned = os.getpgid(pid) == os.getpid()
    except OSError as error:
        return unavailable(f"process group for PID {pid} could not be read: {error.strerror or type(error).__name__}")
    return {"pid": pid, "command": command, "ownedGroup": owned}


def listener_cwd(pid: int) -> dict:
    def unavailable(reason):
        return {"status": "unavailable", "reason": reason}

    if sys.platform.startswith("linux"):
        try:
            return {"cwd": os.readlink(f"/proc/{pid}/cwd")}
        except OSError as error:
            return unavailable(f"/proc/{pid}/cwd unreadable: {error.strerror or type(error).__name__}")
    if sys.platform != "darwin":
        return unavailable(f"working-directory lookup not supported on {sys.platform}")
    try:
        result = subprocess.run(["lsof", "-nP", "-a", "-p", str(pid), "-d", "cwd", "-Fn"],
                                capture_output=True, text=True, errors="replace", timeout=1)
    except FileNotFoundError:
        return unavailable("lsof not found")
    except subprocess.TimeoutExpired:
        return unavailable("lsof timed out")
    except OSError as error:
        return unavailable(f"lsof could not run: {error.strerror or type(error).__name__}")
    paths = [line[1:] for line in result.stdout.splitlines() if line.startswith("n/")]
    if result.returncode or len(paths) != 1:
        return unavailable(f"lsof gave no single working directory for PID {pid}")
    return {"cwd": paths[0]}
