"""Fail-closed live participants, including surviving native Pi process groups."""
import json
import os
import re
import stat

from task_resource_fence import state_directory
from task_scratch import path_identity


def file_use(probe, paths, *, own_pins=()):
    """Observe target file/cwd use, independent of global participant policy.

    A manual caller may pin the task directory; selective retention may pin its
    traversal directories. Ignore only its own numeric descriptors for those
    exact directories, never cwd, children or another process's descriptors.
    Callers without explicit pins (including retention preflight) ignore nothing.
    """
    prefixes = [str(path) for path in paths]
    pins = {str(path) for path in own_pins}
    files = probe(["lsof", "-nP", "-F", "fn" if pins else "n"]).splitlines()
    if f"p{os.getpid()}" not in files:
        raise ValueError("incomplete open-file ownership probe")
    pid, descriptor = None, ""
    for line in files:
        if line.startswith("p"):
            pid, descriptor = line[1:], ""
        elif line.startswith("f"):
            descriptor = line[1:]
        elif line.startswith("n/"):
            path = line[1:]
            if pid == str(os.getpid()) and descriptor.isdigit() and path in pins:
                continue
            if any(path == prefix or path.startswith(prefix + "/") for prefix in prefixes):
                return "live process file/cwd use"
    return None


def processes(probe, app_pid):
    groups, records, conflict = set(), {}, None
    for line in probe(["ps", "-axo", "pid=,ppid=,pgid=,command="]).splitlines():
        if not line.strip():
            continue
        fields = line.strip().split(None, 3)
        if len(fields) != 4 or not all(value.isdigit() for value in fields[:3]):
            raise ValueError("unrecognized process ownership probe")
        pid, parent, group, text = fields
        groups.add(int(group))
        records[int(pid)] = (int(parent), text)
    if os.getpid() not in records:
        raise ValueError("incomplete process ownership probe")
    ancestors, cursor = set(), os.getpid()
    for _ in range(16):
        if cursor not in records or cursor in ancestors:
            break
        ancestors.add(cursor)
        cursor = records[cursor][0]
    for pid, (_, text) in records.items():
        if pid in (os.getpid(), app_pid):
            continue
        executable = text.split(" --", 1)[0]
        if (re.search(r"(?:^|/)Pivan(?:\s|$)", executable)
                or "pi-coding-agent" in text or re.search(r"(?:^|/)pi\s+--mode\s+rpc", text)):
            conflict = "uncoordinated app/Pi process; compatible quiescence required"
        if pid not in ancestors and re.search(
                r"(?:^|/)(?:pivan-harness|rh-[a-z-]+\.(?:py|sh)|kanban_session_transition\.py|task_worktree\.sh)(?:\s|$)|/pivan-harness/cli\.py(?:\s|$)", executable):
            conflict = "uncoordinated operational helper; compatible quiescence required"
    return groups, conflict


def receipts(root, directory):
    names = [name for name in os.listdir(directory) if name.startswith("participant-")]
    if len(names) > 100000:
        raise ValueError("Pi participant history exceeds safety bound")
    identity = path_identity(root)[:2]
    result = []
    for name in names:
        fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        with os.fdopen(fd) as stream:
            info = os.fstat(stream.fileno())
            if not stat.S_ISREG(info.st_mode) or info.st_size > 4096:
                raise ValueError("unsafe Pi participant receipt")
            data = json.load(stream)
        if (not isinstance(data, dict) or data.get("schemaVersion") != 1
                or data.get("workspaceIdentity") != identity
                or type(data.get("processGroup")) is not int or data["processGroup"] <= 1):
            raise ValueError("unproven Pi participant ownership")
        result.append((name, data["processGroup"]))
    return result


def conflict(root, probe, app_pid):
    groups, unknown = processes(probe, app_pid)
    if unknown:
        return unknown
    try:
        with state_directory(root) as directory:
            if any(group in groups for _, group in receipts(root, directory)):
                return "owned Pi process group still running, including possible orphan helpers"
    except FileNotFoundError:
        pass
    return None


def retire_quiescent(root, directory, probe, app_pid):
    """Caller holds exclusive resource admission; never terminate a process."""
    records = receipts(root, directory)
    if not records:
        return
    groups, _ = processes(probe, app_pid)
    for name, group in records:
        if group not in groups:
            os.unlink(name, dir_fd=directory)
