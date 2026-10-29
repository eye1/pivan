"""Bounded retention observations and candidate-local planning budgets, not authority."""
from contextlib import contextmanager
from contextvars import ContextVar
from datetime import datetime, timezone
import json
import math
import os
import time
import uuid

RUN = ContextVar("retention_run", default=None)
DEADLINE = ContextVar("retention_planning_deadline", default=None)
PLANNING_SECONDS = 30
STAGES = frozenset(("starting", "canonical-discovery", "scratch-planning", "worktree-discovery",
                    "worktree-inventory", "worktree-planning", "origin-planning", "scratch-effect",
                    "worktree-effect", "worktree-registration-effect", "origin-branch-effect", "effect", "other"))


def probe_timeout(kind):
    run = RUN.get()
    if run:
        run.data["probes"][kind] = run.data["probes"].get(kind, 0) + 1
        run.tick()
    deadline = DEADLINE.get()
    if deadline is None:
        return 30
    remaining = deadline - time.monotonic()
    if remaining <= 0:
        raise ValueError("candidate planning budget exhausted; retry on next hourly opportunity")
    return min(30, remaining)


@contextmanager
def planning(deadline=None):
    token = DEADLINE.set(deadline if deadline is not None else time.monotonic() + PLANNING_SECONDS)
    try:
        yield
    finally:
        DEADLINE.reset(token)


def validate(value):
    if (not isinstance(value, dict) or value.get("schemaVersion") != 1
            or not isinstance(value.get("runId"), str) or len(value["runId"]) > 200
            or value.get("state") not in ("incomplete", "complete", "failed", "cancelled")
            or not isinstance(value.get("probes"), dict) or len(value["probes"]) > 16
            or not isinstance(value.get("counts"), dict) or len(value["counts"]) > 4
            or not isinstance(value.get("stages"), list) or len(value["stages"]) > 32
            or not isinstance(value.get("effects"), list) or len(value["effects"]) > 16
            or len(json.dumps(value)) > 32768):
        raise ValueError("corrupt/oversized retention progress; preserve resources")
    totals = value.get("stageTotals", {})  # Older schema-v1 observations remain readable.
    if (not isinstance(totals, dict) or not set(totals).issubset(STAGES)
            or any(not isinstance(row, dict) or set(row) != {"count", "seconds"}
                   or type(row["count"]) is not int or row["count"] < 0
                   or type(row["seconds"]) not in (int, float)
                   or not math.isfinite(row["seconds"]) or row["seconds"] < 0
                   for row in totals.values())):
        raise ValueError("corrupt retention stage totals; preserve resources")


class Progress:
    """Latest run only, <=32 KiB, 32 stage summaries, 16 recent effects.

    Writes occur at stage boundaries, never per probe or per catalog row. Started
    effects remain uncertain until the existing effect returns; durable resource
    journals remain authoritative for reconciliation even after observation eviction.
    """
    def __init__(self, root, fd, ledger, retention):
        self.root, self.fd, self.ledger, self.retention = root, fd, ledger, retention
        self.started = self.stage_started = time.monotonic()
        self.data = {"schemaVersion": 1, "runId": os.environ.get("PIVAN_RETENTION_RUN_ID", uuid.uuid4().hex)[:200],
                     "helperPid": os.getpid(), "helperSource": str(__file__)[:512],
                     "startedAt": self.now(), "state": "incomplete", "stage": "starting",
                     "probes": {}, "counts": {}, "stages": [], "stageTotals": {}, "effects": [], "omittedStages": 0,
                     "omittedEffects": 0, "writes": 0}

    def __enter__(self):
        self.token = RUN.set(self)
        self.save()
        return self

    def __exit__(self, kind, error, traceback):
        try:
            self.finish("failed" if error else self.data.get("outcome", "complete"), error)
        finally:
            RUN.reset(self.token)

    @staticmethod
    def now():
        return datetime.now(timezone.utc).isoformat()

    def save(self):
        from task_resource_fence import verify_maintenance
        verify_maintenance(self.root, self.fd)
        self.data.update(updatedAt=self.now(), elapsedSeconds=round(time.monotonic() - self.started, 6))
        self.data["writes"] += 1
        validate(self.data)
        self.ledger["sweepProgress"] = self.data
        self.retention.persist(self.fd, self.ledger)
        self.last_saved = time.monotonic()

    def tick(self):
        # At most one intermediate write per second, including resource-free scans.
        if time.monotonic() - self.last_saved >= 1:
            self.save()

    def stage(self, name, resource=None):
        now = time.monotonic()
        seconds = round(now - self.stage_started, 6)
        previous = self.data["stage"]
        key = previous if previous in STAGES else "other"
        total = self.data["stageTotals"].setdefault(key, {"count": 0, "seconds": 0})
        total["count"] += 1
        total["seconds"] = round(total["seconds"] + seconds, 6)
        self.data["stages"].append({"stage": previous, "seconds": seconds})
        if len(self.data["stages"]) > 32:
            self.data["stages"].pop(0)
            self.data["omittedStages"] += 1
        self.stage_started = now
        self.data["stage"] = name[:80]
        self.data["resource"] = str(resource or "")[:512]
        self.save()

    def planned(self, row):
        kind = row.get("resource", "scratch")
        counts = self.data["counts"].setdefault(kind, {})
        counts["discovered"] = counts.get("discovered", 0) + 1
        counts["planned"] = counts.get("planned", 0) + 1
        if row["state"] != "eligible":
            counts["deferred"] = counts.get("deferred", 0) + 1

    def effect(self, row, started=False):
        kind = row.get("resource", "scratch")
        counts = self.data["counts"].setdefault(kind, {})
        state = "attempted" if started else ("completed" if row["state"] == "deleted" else row["state"])
        counts[state] = counts.get(state, 0) + 1
        target = row.get("target", "")
        if kind == "scratch" and row.get("task"):
            task = self.root / row["task"]
            target = str(self.root / "tmp" / task.parent.name[:5] / task.name[:5])
        self.data["effects"].append({"resource": kind, "task": row.get("task"),
                                     "state": "uncertain" if started else row["state"],
                                     "target": str(target)[:512]})
        if len(self.data["effects"]) > 16:
            self.data["effects"].pop(0)
            self.data["omittedEffects"] += 1
        self.save()

    def finish(self, state, error=None):
        self.data.update(state=state, finishedAt=self.now())
        if error is not None:
            self.data["error"] = str(error)[:500]
        self.stage("finished")
