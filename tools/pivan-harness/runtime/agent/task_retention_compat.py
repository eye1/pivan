import math
import re
import stat

TAG = "scheduled-inode-birth-v1"


def validate_generation_records(records):
    from task_retention_policy import instant

    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded terminal generation ledger")
    try:
        for record in records.values():
            if not isinstance(record, dict):
                raise ValueError("invalid generation record")
            first, last = instant(record["firstObservedAt"]), instant(record["lastObservedAt"])
            if last < first:
                raise ValueError("reversed observation history")
            if record.get("generation") is None:
                if instant(record["notTerminalSince"]) != first or record.get("terminalAt") is not None:
                    raise ValueError("invalid ineligible tombstone")
            else:
                if not isinstance(record["generation"], str) or not re.fullmatch(r"[a-f0-9]{64}", record["generation"]):
                    raise ValueError("invalid generation identity")
                clock = instant(record["clockAt"])
                if record.get("clockSource") == "first-observed grace":
                    if clock != first:
                        raise ValueError("grace clock predates observation")
                elif record.get("clockSource") == "terminal timestamp":
                    if clock != instant(record["terminalAt"]) or clock > first:
                        raise ValueError("invalid terminal clock")
                else:
                    raise ValueError("invalid clock source")
    except (KeyError, TypeError, ValueError) as exc:
        raise ValueError("corrupt retention generation ledger; preserve resources") from exc


def validate_physical_clock(record):
    from task_retention_policy import instant

    epoch = instant(record["clockAt"])
    first, last = instant(record["firstObservedAt"]), instant(record["lastObservedAt"])
    if last < first or epoch > first:
        raise ValueError("corrupt physical worktree observation")
    if record["clockSource"] == "first-observed grace":
        if epoch != first:
            raise ValueError("physical worktree grace predates observation")
    elif record["clockSource"] == "physical creation":
        if instant(record.get("createdAt")) != epoch:
            raise ValueError("physical creation disagrees with retained clock")
    else:
        raise ValueError("unknown physical worktree clock source")


def validate_physical_records(records):
    if not isinstance(records, dict) or len(records) > 100000:
        raise ValueError("invalid/bounded physical worktree ledger")
    for key, record in records.items():
        if not isinstance(key, str) or not re.fullmatch(r"[a-f0-9]{64}", key):
            raise ValueError("invalid physical worktree identity")
        if not isinstance(record, dict):
            raise ValueError("invalid physical worktree clock")
        try:
            validate_physical_clock(record)
        except (ValueError, TypeError, KeyError) as exc:
            raise ValueError("corrupt physical worktree ledger; preserve resources") from exc


def normalized(value):
    if (not isinstance(value, list) or len(value) != 4
            or not (value[0] == TAG or type(value[0]) is int)
            or type(value[1]) is not int or value[1] <= 0
            or type(value[2]) is not int or value[2] not in (stat.S_IFDIR, stat.S_IFREG)
            or type(value[3]) not in (int, float) or not math.isfinite(value[3]) or value[3] <= 0):
        raise ValueError("incomplete/unsupported scheduled identity; preserve evidence and reconcile exact target")
    return [TAG, *value[1:]]


def reconcile_receipt_identity(old, scheduled):
    value = normalized(scheduled)
    if (not isinstance(old, list) or len(old) != 4 or type(old[0]) is not int
            or old[1:3] != value[1:3] or (old[3] is not None and old[3] != value[3])):
        raise ValueError("conflicting scheduled and legacy receipt identity; preserve")
    return value
