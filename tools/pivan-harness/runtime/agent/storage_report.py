from __future__ import annotations

from datetime import datetime, timezone
import os
from pathlib import Path
import subprocess
import time
from types import SimpleNamespace

from storage_classification_rules import BUILD_NAMES, INTERNAL_SCRATCH, Refusal, protected_descendant
from storage_classify import Classifier, bulk_directory, run
from storage_measure import Budget, measure
from storage_report_rules import classification_failure, closed_untracked, incomplete_rows, measured_item, summarize
from storage_roots import CATEGORY_LABELS, CATEGORY_ORDER, EPIC_CONTAINER, TASK_SCRATCH, WORKSPACE_TOOLS_DIR, \
    checkout_marker, physical_directory, resolve_roots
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
            item = classification_failure(path, category, "protected", str(exc))
        except (OSError, ValueError, subprocess.SubprocessError) as exc:
            item = classification_failure(path, category, "unknown", f"classification failed: {exc}"[:300])
        protected = protected_descendant(item.get("kind"), worktree_links=measurement.worktree_links,
                                         repositories=measurement.repositories)
        item = measured_item(item, measurement, category, nested, protected)
        self.items.append(item)
        return item

    def measure(self, path, split=None):
        child = self.budget.child(ITEM_SECONDS, ITEM_ENTRIES)
        result, nested = measure(path, child, split=split)
        self.budget.entries -= result.entries
        return result, nested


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


def shared_tools(report, roots):
    for entry in entries(roots.workspace / WORKSPACE_TOOLS_DIR):
        report.add(entry, report.measure(entry)[0], "artifacts")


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


def build(workspace, *, top=DEFAULT_TOP, now=None, policy=None, classifier=None, scheduler=True):
    from task_cleanup_configuration import load
    started = time.monotonic()
    now = now or datetime.now(timezone.utc)
    policy = policy or load()
    roots = resolve_roots(workspace)
    classifier = classifier or Classifier(roots, now, policy)
    report = Report(classifier, Budget(TOTAL_SECONDS, TOTAL_ENTRIES))
    for collect in (main_repos, worktrees, artifacts, shared_tools, scratch):
        try:
            collect(report, roots)
        except OSError as exc:
            report.notes.append(f"{collect.__name__}: {exc}"[:300])
    tracked = None
    if scheduler:
        try:
            tracked = scheduler_worktrees(roots.workspace, now, policy)
        except (OSError, ValueError, RuntimeError, KeyError, TypeError, subprocess.SubprocessError) as exc:
            report.notes.append(f"scheduler worktree retention view unavailable: {exc}"[:300])
    categories = summarize(report.items, top, CATEGORY_ORDER, CATEGORY_LABELS)
    if classifier.processes.error:
        report.notes.append(f"process use unknown: {classifier.processes.error}; candidates needing it are kept")
    incomplete = incomplete_rows(report.items)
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
