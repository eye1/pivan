from __future__ import annotations

import json
import time
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import urlencode

import kanban_writer as writer
import pr_change_size_record as merge_records
from git_mutation_lock import BACKGROUND, COMMAND, kanban_writer
from pr_ci_time_rules import (
    CiTimeError, branch_runs, collection, entries, exact_entry, pr_state, previous_close, run_attempt, timestamp,
)
from task_resource_fence import admission, invalidate

KEY = "ciTime"
BUDGET_SECONDS = 60.0


def api(gh, endpoint, *, paginate=False):
    flags = ["--paginate", "--slurp"] if paginate else []
    return json.loads(gh(["api", "--hostname", "github.com", *flags, endpoint], None))


def measure(gh, repository, pr):
    head = pr["head"]
    head_repo = head["repo"]["full_name"]
    owner = head_repo.split("/")[0]
    query = urlencode({"state": "closed", "head": f"{owner}:{head['ref']}", "per_page": 100})
    closed = api(gh, f"repos/{repository}/pulls?{query}", paginate=True)
    if not closed or not all(isinstance(page, list) for page in closed):
        raise CiTimeError("GitHub returned an unreadable closed PR listing")
    after = previous_close(pr, (pull for page in closed for pull in page))
    bound = after.isoformat().replace("+00:00", "Z") if after is not None else None
    created = f"{bound}..{pr['merged_at']}" if bound else f"<={pr['merged_at']}"
    query = urlencode({"branch": head["ref"], "created": created, "per_page": 100})
    actions = f"repos/{head_repo}/actions/runs"
    runs = collection(api(gh, f"{actions}?{query}", paginate=True), "workflow_runs")
    if len(runs) >= 1000:
        raise CiTimeError("GitHub's workflow search limit may hide runs")
    measured = []
    for run in branch_runs(pr, runs, after):
        if run["status"] != "completed" or not run["conclusion"]:
            raise CiTimeError(f"workflow run {run['id']} is not complete")
        path = f"{actions}/{run['id']}"
        attempts = [api(gh, f"{path}/attempts/{number}") for number in range(1, run["run_attempt"] + 1)]
        if not attempts:
            raise CiTimeError(f"workflow run {run['id']} has no attempts")
        jobs = ()
        if any(attempt["conclusion"] != "skipped" for attempt in attempts):
            jobs = collection(api(gh, f"{path}/jobs?filter=all&per_page=100", paginate=True), "jobs")
        for number, attempt in enumerate(attempts, start=1):
            row = run_attempt(run, attempt, number, jobs)
            if row is not None:
                measured.append(row)
    measured.sort(key=lambda row: (timestamp(row["requestedAt"]), row["runId"], row["attempt"]))
    return {"headRepository": head_repo, "runs": measured}


def read_entries(task):
    return entries(json.loads((task / "kanban.json").read_text()))


def write_record(task, repository, number, record, *, wait, recheck):
    workspace = writer.find_harness_workspace(task)
    path = task / "kanban.json"
    with admission(workspace), kanban_writer(task, wait=wait):
        if recheck is not None:
            recheck()
        metadata = writer.read_metadata(path)
        entry = exact_entry(entries(metadata), repository, number)
        if entry is None:
            raise CiTimeError("task PR record changed before writing")
        if (entry.get(KEY) or {}).get("mergeCommit") == record["mergeCommit"]:
            return "already-recorded"
        entry[KEY] = record
        invalidate(workspace, task)
        writer.write_metadata(path, metadata)
    return "recorded"


def record_merge(task: Path | str | None, *, repository, number, merge_commit=None, gh=None, deadline=None,
                 wait=COMMAND, recheck=None):
    if task is None:
        return {"record": "no-entry", "warnings": []}
    if deadline is None:
        deadline = time.monotonic() + BUDGET_SECONDS
    if gh is None:
        def gh(args, stdin=None):
            return merge_records.default_gh(args, stdin, deadline)
    try:
        task = Path(task).resolve()
        entry = exact_entry(read_entries(task), repository, number)
        if entry is None:
            if merge_commit is not None:
                raise CiTimeError("no matching task PR record")
            return {"record": "no-entry", "warnings": []}
        current = entry.get(KEY)
        if isinstance(current, dict) and (merge_commit is None or current.get("mergeCommit") == merge_commit):
            return {"record": "already-recorded", "warnings": []}
        pr = api(gh, f"repos/{repository}/pulls/{number}")
        if pr["number"] != number:
            raise CiTimeError("GitHub returned a different PR")
        if not pr["merged"] and merge_commit is None and pr_state(entry) != "MERGED":
            return {"record": "not-merged", "warnings": []}
        commit = pr["merge_commit_sha"]
        if not pr["merged"] or not merge_records.SHA.fullmatch(commit or "") or (merge_commit is not None and commit != merge_commit):
            raise CiTimeError("GitHub did not confirm the expected merge commit")
        record = {"mergeCommit": commit, **measure(gh, repository, pr),
                  "measuredAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")}
        outcome = write_record(task, repository, number, record, wait=wait, recheck=recheck)
        return {"record": outcome, "warnings": []}
    except (Exception, SystemExit) as exc:
        return {"record": "failed", "warnings": [f"PR #{number} CI time not recorded: {str(exc)[:240]}"]}


def backstop(task, *, recheck):
    deadline = time.monotonic() + BUDGET_SECONDS
    for repository, number, entry in read_entries(task):
        if pr_state(entry) == "MERGED" and not isinstance(entry.get(KEY), dict):
            yield record_merge(task, repository=repository, number=number, deadline=deadline, recheck=recheck)


def sweep(workspace, *, budget_seconds, rotation=None):
    deadline = time.monotonic() + budget_seconds
    candidates = []
    for task in merge_records.open_task_dirs(workspace):
        try:
            candidates.extend((task, repository, number) for repository, number, entry in read_entries(task)
                              if pr_state(entry) != "CLOSED" and not isinstance(entry.get(KEY), dict))
        except (OSError, ValueError, TypeError, AttributeError):
            continue
    if not candidates or time.monotonic() + 5 > deadline:
        return
    index = int(time.time() // 180) if rotation is None else rotation
    task, repository, number = candidates[index % len(candidates)]
    yield record_merge(task, repository=repository, number=number, deadline=deadline, wait=BACKGROUND)
