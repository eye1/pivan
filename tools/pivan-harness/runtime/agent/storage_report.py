from __future__ import annotations

from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import time
from types import SimpleNamespace

from storage_classify import (BUILD_NAMES, INTERNAL_SCRATCH, Classifier, Refusal, bulk_directory,
                              run)
from storage_measure import SKIP, Budget, measure
from storage_roots import CATEGORY_LABELS, CATEGORY_ORDER, EPIC_CONTAINER, TASK_SCRATCH, checkout_marker, \
    physical_directory, resolve_roots
from task_retention_policy import iso
from task_scratch import WORKSPACE_SCRATCH_DIR

SCHEMA_VERSION = 1
DEFAULT_TOP = 5
MAX_TOP = 50
TOTAL_SECONDS = 240
TOTAL_ENTRIES = 6_000_000
ITEM_SECONDS = 60
ITEM_ENTRIES = 1_500_000
REPO_ENTRY_LIMIT = 400
NOTE = ("Allocated bytes are not reclaimable bytes: APFS clones, snapshots and hard links outside the "
        "report can keep space in use. Removal reports the measured df change.")


class Report:
    def __init__(self, classifier, budget):
        self.classifier = classifier
        self.budget = budget
        self.items = []
        self.notes = []

    def add(self, path, measurement, category=None, *, nested=()):
        if measurement.reasons == ["absent"]:
            return None
        try:
            item = self.classifier.classify(path)
        except Refusal as exc:
            item = {"path": str(path), "category": category, "kind": "protected", "verdict": "kept",
                    "reasons": [str(exc)], "owner": None, "unowned": None, "inUse": []}
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            item = {"path": str(path), "category": category, "kind": "unknown", "verdict": "kept",
                    "reasons": [f"classification failed: {exc}"[:300]], "owner": None, "unowned": None, "inUse": []}
        if category:
            item["category"] = category
        item.update(allocatedBytes=measurement.allocated, complete=measurement.complete,
                    shared=measurement.shared)
        if not measurement.complete:
            item["incompleteReasons"] = measurement.reasons[:5]
        if nested:
            item["excludesNested"] = len(nested)
        protected = protected_descendant(item.get("kind"), measurement)
        if protected and item["verdict"] == "candidate":
            item.update(verdict="kept", reasons=[protected])
        self.items.append(item)
        return item

    def measure(self, path, split=None):
        child = self.budget.child(ITEM_SECONDS, ITEM_ENTRIES)
        result, nested = measure(path, child, split=split)
        self.budget.entries -= result.entries
        return result, nested


def protected_descendant(kind, measurement):
    if kind == "worktree":
        return None
    if measurement.worktree_links:
        return "contains a linked Git worktree (.git file); never removed here"
    if measurement.repositories and kind not in ("task-scratch", "scratch-bulk"):
        return "contains a Git repository (.git directory); never removed here"
    return None


def main_repos(report, roots):
    for checkout in entries(roots.repositories):
        if not physical_directory(checkout) or not checkout_marker(checkout):
            continue
        try:
            listed = run(["git", "-C", str(checkout), "ls-files", "--others", "--ignored", "--exclude-standard",
                          "--directory", "-z"])
        except (OSError, subprocess.SubprocessError) as exc:
            report.notes.append(f"{checkout}: ignored-file listing failed: {exc}"[:300])
            continue
        if listed.returncode:
            report.notes.append(f"{checkout}: ignored-file listing failed")
            continue
        paths = []
        for raw in listed.stdout.split("\0"):
            relative = raw.rstrip("/")
            if relative and Path(relative).name in BUILD_NAMES and raw.endswith("/"):
                paths.append(checkout / relative)
        if len(paths) > REPO_ENTRY_LIMIT:
            report.notes.append(f"{checkout}: only the first {REPO_ENTRY_LIMIT} build-output directories were measured")
        for path in paths[:REPO_ENTRY_LIMIT]:
            item = report.add(path, report.measure(path)[0], "mainRepos")
            if item and path.name == "target" and item["verdict"] == "kept" and item["inUse"]:
                report.items.remove(item)
                for child in entries(path):
                    report.add(child, report.measure(child)[0], "mainRepos")


def worktrees(report, roots):
    for namespace in entries(roots.worktrees):
        if not physical_directory(namespace):
            if namespace.name != ".metadata_never_index":
                report.add(namespace, report.measure(namespace)[0], "worktrees")
            continue
        for checkout in entries(namespace):
            report.add(checkout, report.measure(checkout)[0], "worktrees")


def artifacts(report, roots):
    root = roots.workspace / "artifacts"
    listed = report.classifier.listed_artifacts
    for entry in entries(root):
        expand = physical_directory(entry) and (
            EPIC_CONTAINER.fullmatch(entry.name) or any(entry in item.parents for item in listed))
        for path in (entries(entry) if expand else [entry]):
            report.add(path, report.measure(path)[0], "artifacts")


def scratch(report, roots):
    root = roots.workspace / WORKSPACE_SCRATCH_DIR
    for entry in entries(root):
        if entry.name in INTERNAL_SCRATCH:
            continue
        if EPIC_CONTAINER.fullmatch(entry.name) and physical_directory(entry):
            for child in entries(entry):
                if TASK_SCRATCH.fullmatch(child.name) and physical_directory(child):
                    task_scratch(report, child)
                else:
                    report.add(child, report.measure(child)[0], "otherScratch")
        else:
            report.add(entry, report.measure(entry)[0], "otherScratch")


def task_scratch(report, root):
    disposable = root / "disposable"

    def split(path):
        if path == disposable:
            return "disposable"
        return "bulk" if bulk_directory(path) else None

    result, nested = report.measure(root, split)
    report.add(root, result, "otherScratch", nested=nested)
    for path, kind in nested:
        category = "disposableScratch" if path == disposable or disposable in path.parents else "otherScratch"
        if kind == "disposable":
            inner, deeper = report.measure(path, lambda candidate: "bulk" if bulk_directory(candidate) else None)
            report.add(path, inner, category, nested=deeper)
            for bulk, _ in deeper:
                report.add(bulk, report.measure(bulk)[0], category)
        else:
            report.add(path, report.measure(path)[0], category)


def entries(path):
    try:
        with os.scandir(path) as iterator:
            return sorted(Path(entry.path) for entry in iterator)
    except (FileNotFoundError, NotADirectoryError):
        return []


def scheduler_worktrees(root, now, policy):
    from task_resource_fence import admission
    import task_retention as retention
    import task_retention_scheduled as scheduled
    from task_retention_worktrees import PlanningClaims
    with admission(root):
        ledger = retention.read_ledger(root)
        tasks = PlanningClaims(root, retention.canonical_tasks(root), reader=retention.read_task)
        namespace = SimpleNamespace(**vars(retention), policy=policy, claims=tasks)
        rows, _ = scheduled.inspect(root, now, ledger, namespace, tasks=tasks)
    return {row["target"]: row for row in rows if row.get("target")}


def closed_untracked(items, tracked):
    result = []
    for item in items:
        owner = item.get("owner") or {}
        if item.get("kind") != "worktree" or owner.get("status") not in ("✅ Done", "❌ Cancelled"):
            continue
        row = tracked.get(item["path"]) if tracked is not None else None
        if tracked is None:
            reason = "scheduler retention view unavailable"
        elif row is None:
            reason = "scheduler retention does not track this worktree"
        elif row.get("state") in ("skipped", "failed"):
            reason = f"scheduler retention will not remove it: {row.get('reason', 'unknown reason')}"
        else:
            continue
        result.append({"path": item["path"], "owner": owner, "allocatedBytes": item["allocatedBytes"],
                       "verdict": item["verdict"], "reason": reason[:400]})
    return sorted(result, key=lambda value: -value["allocatedBytes"])


def reclaimable(item):
    return item["verdict"] == "candidate" and item["category"] != "artifacts"


def summarize(items, top):
    seen = {key for item in items if not reclaimable(item) for key in item["shared"]}
    categories = {}
    for category in CATEGORY_ORDER:
        rows = [item for item in items if item["category"] == category]
        gain = 0
        for item in sorted(rows, key=lambda value: -value["allocatedBytes"]):
            if not reclaimable(item):
                continue
            duplicate = sum(blocks for key, blocks in item["shared"].items() if key in seen)
            seen.update(item["shared"])
            gain += item["allocatedBytes"] - duplicate
        candidates = sorted((item for item in rows if item["verdict"] == "candidate"),
                            key=lambda value: -value["allocatedBytes"])
        kept_rows = sorted((item for item in rows if item["verdict"] == "kept"),
                           key=lambda value: -value["allocatedBytes"])
        categories[category] = {
            "label": CATEGORY_LABELS[category],
            "items": len(rows), "candidateCount": len(candidates), "keptCount": len(kept_rows),
            "allocatedBytes": sum(item["allocatedBytes"] for item in rows),
            "candidates": [public(item) for item in candidates[:top]],
            "keptLarge": [public(item) for item in kept_rows[:top]],
            "gainBytes": gain,
            "gainComplete": all(item["complete"] for item in candidates),
        }
    return categories


def public(item):
    return {key: value for key, value in item.items() if key != "shared"}


def build(workspace, *, top=DEFAULT_TOP, now=None, policy=None, classifier=None, scheduler=True):
    from task_cleanup_configuration import load
    started = time.monotonic()
    now = now or datetime.now(timezone.utc)
    policy = policy or load()
    roots = resolve_roots(workspace)
    classifier = classifier or Classifier(roots, now, policy)
    report = Report(classifier, Budget(TOTAL_SECONDS, TOTAL_ENTRIES))
    for collect in (main_repos, worktrees, artifacts, scratch):
        try:
            collect(report, roots)
        except OSError as exc:
            report.notes.append(f"{collect.__name__}: {exc}"[:300])
    legacy = roots.workspace / "tmp"
    if physical_directory(legacy):
        report.notes.append(f"{legacy} is a legacy scratch root outside {WORKSPACE_SCRATCH_DIR}/; "
                            "it is not measured or reported here")
    tracked = None
    if scheduler:
        try:
            tracked = scheduler_worktrees(roots.workspace, now, policy)
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            report.notes.append(f"scheduler worktree retention view unavailable: {exc}"[:300])
    categories = summarize(report.items, top)
    if classifier.processes.error:
        report.notes.append(f"process use unknown: {classifier.processes.error}; candidates needing it are kept")
    incomplete = [{"path": item["path"], "category": item["category"], "allocatedBytes": item["allocatedBytes"],
                   "reasons": item.get("incompleteReasons", [])}
                  for item in report.items if not item["complete"]]
    return {
        "schemaVersion": SCHEMA_VERSION,
        "generatedAt": iso(now),
        "elapsedSeconds": round(time.monotonic() - started, 1),
        "roots": roots.as_dict(),
        "effectivePolicy": policy.as_dict(),
        "top": top,
        "categories": categories,
        "gainBytes": sum(category["gainBytes"] for category in categories.values()),
        "closedUntrackedWorktrees": closed_untracked(report.items, tracked),
        "incomplete": incomplete,
        "notes": report.notes,
        "allocatedBytesNote": NOTE,
        "excluded": "Task files (epics/) are excluded from measurement, reporting and removal.",
    }


def human_bytes(value):
    size = float(value)
    for unit in ("B", "KB", "MB", "GB", "TB"):
        if size < 1024 or unit == "TB":
            return f"{size:.0f} {unit}" if unit == "B" else f"{size:.1f} {unit}"
        size /= 1024
    return f"{value} B"


def age(seconds):
    if seconds is None:
        return "-"
    days, hours = divmod(seconds // 3600, 24)
    return f"{days}d{hours}h" if days else f"{hours}h"


def row(item):
    owner = item.get("owner") or {}
    label = owner.get("task", "")[:5] or (f"unowned:{item['unowned']}" if item.get("unowned") else "-")
    size = human_bytes(item["allocatedBytes"]) + ("" if item["complete"] else "+")
    status = (owner.get("status") or "").split(" ")[-1]
    reason = "; ".join(item.get("reasons", []))[:90]
    return f"  {size:>10}  {label:<14} {status:<11} {age(owner.get('ageSeconds')):>7}  {item['verdict']:<9} {item['path']}\n" \
           f"  {'':>10}  {reason}"


def render(result):
    lines = [f"Storage report {result['generatedAt']} ({result['elapsedSeconds']} s)",
             f"Potential gain: {human_bytes(result['gainBytes'])} (artifacts excluded; each inode counted once)", ""]
    for category in result["categories"].values():
        complete = "" if category["gainComplete"] else " (lower bound)"
        lines.append(f"{category['label']}: {human_bytes(category['allocatedBytes'])} in {category['items']} items, "
                     f"{category['candidateCount']} candidates, gain {human_bytes(category['gainBytes'])}{complete}")
        for title, rows in (("Candidates", category["candidates"]), ("Large kept", category["keptLarge"])):
            if rows:
                lines.append(f" {title}:")
                lines.extend(row(item) for item in rows)
        lines.append("")
    if result["closedUntrackedWorktrees"]:
        lines.append("Closed but untracked worktrees:")
        for item in result["closedUntrackedWorktrees"]:
            lines.append(f"  {human_bytes(item['allocatedBytes']):>10}  {item['owner'].get('task', '')[:5]:<6} "
                         f"{item['path']}\n  {'':>10}  {item['reason'][:120]}")
        lines.append("")
    if result["incomplete"]:
        lines.append(f"Incomplete measurements: {len(result['incomplete'])} (sizes marked + are lower bounds)")
    for note in result["notes"]:
        lines.append(f"Note: {note}")
    lines.append(result["allocatedBytesNote"])
    lines.append(result["excluded"])
    return "\n".join(lines)
