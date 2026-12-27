import hashlib
import re

def validate_target_path(canonical_in_workspace):
    if not canonical_in_workspace:
        raise ValueError("task path must be canonical inside the originating workspace")


def validate_target_parts(parts):
    if len(parts) != 3 or parts[0] != "epics" or not re.fullmatch(r"E\d{4}-.+", parts[1]) or not re.fullmatch(r"T\d{4}-.+", parts[2]):
        raise ValueError("invalid canonical task path")


def validate_checklist(checklist):
    if re.search(r"^\*\*Task creation state:\*\* creating\s*$", checklist, re.M):
        raise ValueError("task creation transaction is still in progress")
    if re.search(r"^## Status: (?:🔵 Proposed|❌ Cancelled|✅ Done)\s*$", checklist, re.M):
        raise ValueError("worker start requires an unfinished approved ticket")


def validate_kanban(metadata):
    if (not isinstance(metadata, dict) or type(metadata.get("schemaVersion")) is not int
            or metadata["schemaVersion"] != 1):
        raise ValueError("unsupported Kanban mutation representation; raw inspection remains available")


def target_digest(task, device, inode):
    binding = f"task-target-v1\0{task}\0{device}:{inode}"
    return hashlib.sha256(binding.encode()).hexdigest()
