"""Bounded read-only reuse of current scratch-category proof for disk estimates.

Unproven/held/orphan allocations remain evidence/default. Never allocate state,
read task contents, adopt directories or invoke retention to discover categories.
"""
import os
from pathlib import Path
import re
import time

from task_resource_fence import state_directory
from task_scratch_categories import read_receipt, verify

MAX_RECEIPTS = 16384
MAX_SECONDS = 5


def inventory(workspace):
    workspace = Path(workspace)
    targets = []
    examined = 0
    deadline = time.monotonic() + MAX_SECONDS
    try:
        with state_directory(workspace) as directory:
            # Listing only this exact private registration directory, not tmp or epics.
            with os.scandir(directory) as entries:
                for entry in entries:
                    examined += 1
                    if examined > MAX_RECEIPTS or time.monotonic() >= deadline:
                        # An incomplete proof inventory cannot imply a complete split.
                        return {"targets": [], "complete": False}
                    if not re.fullmatch(r"scratch-category-E[0-9]{4}-T[0-9]{4}-disposable\.json", entry.name):
                        continue
                    try:
                        receipt = read_receipt(directory, entry.name)
                        task = Path(receipt["paths"]["task"])
                        if (task.parent.parent != workspace / "epics"
                                or not re.fullmatch(r"E[0-9]{4}-.+", task.parent.name)
                                or not re.fullmatch(r"T[0-9]{4}-.+", task.name)
                                or entry.name != f"scratch-category-{task.parent.name[:5]}-{task.name[:5]}-disposable.json"):
                            continue
                        proof = verify(task, "disposable", workspace)
                        target = Path(proof["paths"]["target"])
                        info = target.lstat()
                        targets.append({"path": str(target), "device": info.st_dev, "inode": info.st_ino})
                    except (OSError, ValueError, KeyError, TypeError):
                        # Missing/stale/foreign/recovery proof never shortens classification.
                        continue
    except FileNotFoundError:
        pass
    except (OSError, ValueError):
        return {"targets": [], "complete": False}
    return {"targets": targets, "complete": True}
