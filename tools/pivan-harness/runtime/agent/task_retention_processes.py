"""Fail-closed live participants, including surviving native Pi process groups."""
import json
import os
import re
import stat

from task_resource_fence import state_directory
from task_scratch import path_identity


def file_use(probe, paths, *, own_pins=()):
    """Check selected paths, ignoring only our numeric fd for an exact task pin."""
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


def participant_use(probe, participants, paths):
    """Exclude unrelated participants only with complete current open-file evidence.

    A disappearing/uninspectable PID is uncertainty, not permission. Command-path
    references are checked by the caller too; cwd alone does not prove non-use.
    """
    prefixes = [str(path) for path in paths]
    path_types = {"DIR", "REG", "CHR", "BLK", "FIFO", "LINK"}
    non_path_types = {"PIPE", "unix", "IPv4", "IPv6", "KQUEUE", "PSXSEM", "PSXSHM", "systm"}
    seen, cwd = set(), set()
    pid, descriptor, kind, names = None, None, None, []
    conflict = None

    def finish_file():
        nonlocal conflict
        if pid not in participants or descriptor is None:
            return
        if kind not in path_types | non_path_types:
            raise ValueError("unproven participant open-file ownership")
        if kind in path_types and (not names or any(not name.startswith("/") for name in names)):
            raise ValueError("unproven participant open-file ownership")
        if descriptor == "cwd":
            if kind != "DIR" or not names:
                raise ValueError("unproven participant cwd ownership")
            cwd.add(pid)
        for name in names:
            if any(name == prefix or name.startswith(prefix + "/") for prefix in prefixes):
                conflict = participants[pid]

    for line in probe(["lsof", "-nP", "-F", "ftn"]).splitlines():
        if line.startswith("p"):
            finish_file()
            if not line[1:].isdigit():
                raise ValueError("unrecognized open-file ownership probe")
            pid = int(line[1:])
            seen.add(pid)
            descriptor, kind, names = None, None, []
        elif line.startswith("f"):
            finish_file()
            descriptor, kind, names = line[1:], None, []
        elif line.startswith("t"):
            kind = line[1:]
        elif line.startswith("n"):
            names.append(line[1:])
    finish_file()
    if os.getpid() not in seen or not participants.keys() <= cwd:
        raise ValueError("incomplete participant open-file ownership probe")
    return conflict


def processes(probe, app_pid, *, paths=None):
    groups, records, participants = set(), {}, {}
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
            participants[pid] = "uncoordinated app/Pi process; compatible quiescence required"
        if pid not in ancestors and re.search(
                r"(?:^|/)(?:pivan-harness|rh-[a-z-]+\.(?:py|sh))(?:\s|$)|/pivan-harness/cli\.py(?:\s|$)", executable):
            participants[pid] = "uncoordinated operational helper; compatible quiescence required"
    if not participants:
        return groups, None
    if paths is None:
        return groups, next(reversed(participants.values()))  # unchanged scratch guard
    for pid, reason in participants.items():
        if any(re.search(re.escape(str(path)) + r"(?:/|(?=[\s\"']|$))", records[pid][1]) for path in paths):
            return groups, reason
    return groups, participant_use(probe, participants, paths)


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
        if (not isinstance(data, dict) or type(data.get("schemaVersion")) is not int
                or data["schemaVersion"] not in (1, 2)
                or not isinstance(data.get("workspaceIdentity"), list) or data["workspaceIdentity"][1:] != identity[1:]
                or type(data.get("processGroup")) is not int or data["processGroup"] <= 1):
            raise ValueError("unproven Pi participant ownership")
        if data["schemaVersion"] == 2:
            if (type(data.get("idle")) is not bool
                    or not isinstance(data.get("leaderStart"), str) or not data["leaderStart"].strip()
                    or not isinstance(data.get("tasks"), list) or not 1 <= len(data["tasks"]) <= 64):
                raise ValueError("unproven scoped Pi participant ownership")
            # Historical scoped receipts retain their group ownership proof.
            # Never use idle/task bindings to exempt a live group: current
            # retention conservatively protects the entire selected workspace.
        result.append((name, data["processGroup"]))
    return result


def conflict(root, probe, app_pid, *, paths=None):
    groups, unknown = processes(probe, app_pid, paths=paths)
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
