"""Finite explicit legacy proof budgets and exact-attempt manifest identity.

The historical disposable task-observer detail store is retired. Branch health
owns durable facts; explicit hosted coverage/repair keep independent proof reads.
"""
from __future__ import annotations

from datetime import datetime
import time

PROVIDER_SECONDS = 30
SWEEP_SECONDS = 150
TASK_SECONDS = 45


class ObservationBudgetExceeded(Exception):
    """Separate from provider failures so domain fallback cannot consume exhaustion."""
    def __init__(self, message, *, cacheable=False):
        super().__init__(message)
        self.cacheable = cacheable


class Budget:
    def __init__(self):
        self.deadline = time.monotonic() + SWEEP_SECONDS
        self.task_deadline = self.deadline

    def begin_task(self):
        self.task_deadline = min(self.deadline, time.monotonic() + TASK_SECONDS)

    def timeout(self):
        remaining = min(self.deadline, self.task_deadline) - time.monotonic()
        if remaining <= 0:
            raise ObservationBudgetExceeded("remote CI observation provider budget exhausted; retained evidence preserved; next normal sweep reconciles")
        return min(PROVIDER_SECONDS, remaining)


def identity(repository, run, required_checks):
    """A complete provider manifest permits a pinned exact-attempt CLI read."""
    if (run.get("status") != "completed" or not isinstance(run.get("conclusion"), str)
        or not run["conclusion"] or run.get("event") != "push"
        or type(run.get("attempt")) is not int or run["attempt"] < 1
        or type(run.get("databaseId")) is not int or run["databaseId"] < 1
        or type(run.get("workflowDatabaseId")) is not int or run["workflowDatabaseId"] < 1
        or any(not isinstance(run.get(field), str) or not run[field]
               for field in ("headSha", "headBranch", "updatedAt", "createdAt", "url"))):
        return None
    try:
        if any(datetime.fromisoformat(run[field].replace("Z", "+00:00")).utcoffset() is None
               for field in ("createdAt", "updatedAt")):
            return None
    except ValueError:
        return None
    if run["url"] != f"https://github.com/{repository['owner']}/{repository['name']}/actions/runs/{run['databaseId']}":
        return None
    return [repository["owner"], repository["name"], run["databaseId"], run["workflowDatabaseId"],
            run["headSha"], run["headBranch"], run["attempt"], run["status"], run["conclusion"],
            run["updatedAt"], run["createdAt"], run["url"], sorted(set(required_checks))]
