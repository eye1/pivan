"""Location policy for durable lifecycle records, not execution authority.

A legacy set stays at root until explicit inactive closed-task migration. Mixed
sets are never silently deduplicated, even if their bytes happen to agree.
"""
from pathlib import Path
import json
import os
import stat

NAMES = ("delivery-facts.json", "close-operation.json", "closure.json")
LIMITS = (32 * 1024, 4 * 1024 * 1024, 256 * 1024)
MIGRATION = ".lifecycle-migration.json"


def regular(path, *, directory=False):
    try:
        info = path.lstat()
    except FileNotFoundError:
        return False
    if not (stat.S_ISDIR(info.st_mode) if directory else stat.S_ISREG(info.st_mode)):
        raise ValueError(f"Unsafe lifecycle path: {path}")
    return True


def directory(task, *, create=False):
    task = Path(task)
    if not regular(task, directory=True):
        raise ValueError("Lifecycle task directory unavailable")
    state = task / "state"
    exists = regular(state, directory=True)
    if exists and os.path.lexists(state / MIGRATION):
        raise ValueError("Interrupted lifecycle migration; inspect and resume explicit migration")
    legacy = any([regular(task / name) for name in NAMES])
    canonical = any([regular(state / name) for name in NAMES]) if exists else False
    if legacy and canonical:
        raise ValueError("Mixed lifecycle layouts; explicit reviewed recovery required")
    if legacy:
        return task
    if create and not exists:
        state.mkdir(mode=0o700)
        fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
    return state


def record_path(task, name, *, create=False):
    if name not in NAMES:
        raise ValueError("Unknown lifecycle record name")
    return directory(task, create=create) / name


def migrate(task):
    """Explicit byte-preserving, resumable migration of an inactive closed set.

    The marker binds all bytes and canonical state to the original task inode.
    Interruption retains both evidence and a refusal marker; ordinary consumers
    cannot use a partially migrated set. No active/incomplete task is eligible.
    """
    from task_state_io import atomic_text, task_writer, read_task_metadata
    from task_delivery import identity, validate_facts
    from task_close import completed, digest
    from task_completion import load
    task = Path(task)
    from task_scratch import task_workspace
    if not task.is_absolute() or ".." in task.parts:
        raise ValueError("Migration requires an absolute task path without traversal")
    task_workspace(task, workspace=os.environ.get("PIVAN_WORKSPACE_ROOT"))
    with task_writer(task):
        metadata, metadata_text = read_task_metadata(task, current_writer=True)
        if os.path.lexists(task / ".lock") or (metadata.get("scheduler") or {}).get("runState") in ("running", "launching", "claimed", "queued"):
            raise ValueError("Lifecycle migration refuses active task ownership")
        state = task / "state"
        regular(state, directory=True)
        marker = state / MIGRATION
        if marker.exists():
            journal = load("task-successor").read_record(marker, limit=8 * 1024 * 1024, category="lifecycle migration")
        else:
            if directory(task) != task or not completed(task):
                raise ValueError("Migration requires a complete legacy closed record set")
            payloads = {}
            for name, limit in zip(NAMES, LIMITS):
                value = load("task-successor").read_record(task / name, limit=limit, category="lifecycle migration input")
                if value.get("version") != 1 or value.get("taskIdentity") != identity(task):
                    raise ValueError("Lifecycle migration identity/version mismatch")
                if name == NAMES[0]:
                    validate_facts(value, task)
                payloads[name] = (task / name).read_bytes().decode("utf-8")
            journal = {"version": 1, "taskIdentity": identity(task), "checklistDigest": digest((task / "checklist.md").read_text()),
                       "metadataDigest": digest(metadata_text), "records": payloads}
            if not state.exists():
                state.mkdir(mode=0o700)
            encoded = json.dumps(journal, ensure_ascii=False) + "\n"
            if len(encoded.encode()) > 8 * 1024 * 1024:
                raise ValueError("Migration journal exceeds budget; no records moved")
            atomic_text(marker, encoded)
        if (set(journal) != {"version", "taskIdentity", "checklistDigest", "metadataDigest", "records"}
                or journal["version"] != 1 or journal["taskIdentity"] != identity(task)
                or journal["checklistDigest"] != digest((task / "checklist.md").read_text())
                or journal["metadataDigest"] != digest(metadata_text)
                or set(journal["records"]) != set(NAMES)):
            raise ValueError("Migration journal differs from current task; preserve for review")
        # Validate every remaining original and destination before any next effect.
        for name, limit in zip(NAMES, LIMITS):
            text = journal["records"][name]
            if not isinstance(text, str) or len(text.encode()) > limit:
                raise ValueError("Invalid migration payload")
            value = json.loads(text)
            if value.get("version") != 1 or value.get("taskIdentity") != identity(task):
                raise ValueError("Migration payload identity mismatch")
            if name == NAMES[0]:
                validate_facts(value, task)
            copies = (task / name, state / name)
            present = [regular(path) for path in copies]
            if not any(present):
                raise ValueError("Migration input removed; preserve journal for review")
            for path, exists in zip(copies, present):
                if exists and path.read_bytes() != text.encode("utf-8"):
                    raise ValueError("Migration input changed; preserve both layouts for review")
        operation = json.loads(journal["records"][NAMES[1]])
        receipt = json.loads(journal["records"][NAMES[2]])
        if (operation.get("state") != "completed" or receipt.get("closure") != "closed"
                or receipt.get("operationId") != operation.get("id")
                or operation.get("checklistDigest") != journal["checklistDigest"]
                or metadata.get("currentLane") != "Done" or metadata.get("substate") != "Complete"):
            raise ValueError("Migration payload is not a coherent closed task")
        for name in NAMES:
            if not (state / name).exists():
                atomic_text(state / name, journal["records"][name])
        for name in NAMES:
            if regular(task / name):
                (task / name).unlink()
        # Sync directories before releasing the refusal marker/lease.
        for path in (task, state):
            fd = os.open(path, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
            try:
                os.fsync(fd)
            finally:
                os.close(fd)
        marker.unlink()
        fd = os.open(state, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        try:
            os.fsync(fd)
        finally:
            os.close(fd)
        return {"version": 1, "taskIdentity": identity(task), "layout": "state", "migrated": list(NAMES)}
