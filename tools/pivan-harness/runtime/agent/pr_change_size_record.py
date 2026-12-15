from __future__ import annotations

import json
import os
import re
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

import pr_change_size as engine
from git_mutation_lock import BACKGROUND, COMMAND, kanban_writer

RECORD_KEY = "changeSize"
GH_TIMEOUT_SECONDS = 60
FETCH_TIMEOUT_SECONDS = 180
PR_URL = re.compile(r"^https://github\.com/([^/]+/[^/]+)/pull/([1-9][0-9]*)$")
SHA = re.compile(r"[0-9a-f]{40}")


class RecordError(RuntimeError):
    pass


Gh = Callable[[list[str], str | None], str]


def seconds_left(deadline: float | None, cap: float) -> float:
    if deadline is None:
        return cap
    left = deadline - time.monotonic()
    if left < 5:
        raise RecordError("time budget exhausted; the next event retries")
    return min(cap, left)


def default_gh(args: list[str], stdin: str | None = None, deadline: float | None = None) -> str:
    try:
        done = subprocess.run(["gh", *args], input=stdin, capture_output=True, text=True,
                              timeout=seconds_left(deadline, GH_TIMEOUT_SECONDS), check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RecordError(f"gh unavailable or timed out: {exc.__class__.__name__}") from exc
    if done.returncode:
        raise RecordError((done.stderr or done.stdout).strip()[:300] or "gh failed")
    return done.stdout




def _git(checkout: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    with tempfile.TemporaryDirectory(prefix="pivan-change-size-home-") as home:
        env = engine.git_env(home)
        return engine.run_git(checkout, list(args), env, check=check)


def origin_matches(checkout: Path, repository: str) -> bool:
    try:
        url = _git(checkout, "remote", "get-url", "origin").stdout.strip()
    except engine.MeasureError:
        return False
    match = re.search(r"github\.com[:/]([^/]+/[^/]+?)(?:\.git)?/?$", url)
    return bool(match) and match.group(1).lower() == repository.lower()


def find_checkout(task: Path, repository: str, explicit: Path | None) -> Path | None:
    candidates: list[Path] = [explicit] if explicit else []
    name = repository.split("/")[1]
    workspace = task.parents[2]
    scratch = workspace / "scratch.noindex" / task.parent.name[:5] / task.name[:5]
    candidates += [scratch / "source-worktrees" / name, scratch / "source-worktree"]
    root = os.environ.get("PIVAN_REPOSITORIES_ROOT")
    if root:
        candidates.append(Path(root) / name)
    for candidate in candidates:
        if candidate.is_dir() and (candidate / ".git").exists() and origin_matches(candidate, repository):
            return candidate
    return None


def ensure_commit(checkout: Path, commit: str, deadline: float | None = None) -> None:
    if _git(checkout, "cat-file", "-e", commit + "^{commit}", check=False).returncode == 0:
        return
    env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
    env["GIT_TERMINAL_PROMPT"] = "0"
    try:
        subprocess.run(["git", "-C", str(checkout), "fetch", "--no-tags", "--no-recurse-submodules",
                        "--no-write-fetch-head", "origin", commit],
                       env=env, capture_output=True, timeout=seconds_left(deadline, FETCH_TIMEOUT_SECONDS), check=False)
    except (OSError, subprocess.TimeoutExpired) as exc:
        raise RecordError(f"could not fetch {commit[:12]}: {exc.__class__.__name__}") from exc
    if _git(checkout, "cat-file", "-e", commit + "^{commit}", check=False).returncode:
        raise RecordError(f"merge commit {commit[:12]} is not available locally and could not be fetched")


def pr_headlines(gh: Gh, repository: str, number: int) -> list[str]:
    raw = gh(["pr", "view", str(number), "--repo", repository, "--json", "commits"], None)
    try:
        commits = json.loads(raw)["commits"]
        return [str(item["messageHeadline"]) for item in commits]
    except (ValueError, KeyError, TypeError) as exc:
        raise RecordError("provider PR commit list is unreadable") from exc


def base_commit_for(checkout: Path, merge_commit: str, headlines: Callable[[], list[str]],
                    strategy: str | None) -> str:
    parents = _git(checkout, "rev-list", "--parents", "-n", "1", merge_commit).stdout.split()[1:]
    if not parents:
        raise RecordError("merge commit has no parent; nothing to compare against")
    if len(parents) > 1 or strategy in ("squash", "merge"):
        return parents[0]
    replayed = headlines()
    if len(replayed) <= 1:
        return parents[0]
    if strategy != "rebase":
        chain = _git(checkout, "log", "--first-parent", "--format=%s", "-n", str(len(replayed)),
                     merge_commit).stdout.splitlines()
        if list(reversed(chain)) != replayed:
            return parents[0]
    return _git(checkout, "rev-parse", "--verify", f"{merge_commit}~{len(replayed)}").stdout.strip()




def kanban_path(task: Path) -> Path:
    return task / "kanban.json"


def find_entries(metadata: dict[str, Any], number: int) -> list[dict[str, Any]]:
    found = []
    for repository in metadata.get("repositories", []):
        for entry in repository.get("pullRequests", []):
            url = PR_URL.match(entry.get("url") or "")
            if entry.get("number") == number or (url and int(url.group(2)) == number):
                found.append(entry)
    return found


def existing_record(task: Path, number: int) -> dict[str, Any] | None:
    try:
        metadata = json.loads(kanban_path(task).read_text())
    except (OSError, ValueError):
        return None
    for entry in find_entries(metadata, number):
        if isinstance(entry.get(RECORD_KEY), dict):
            return entry[RECORD_KEY]
    return None


def same_pair(record: dict[str, Any], base: str, merge: str) -> bool:
    return record.get("baseCommit") == base and record.get("mergeCommit") == merge


def write_record(task: Path, number: int, record: dict[str, Any], *, wait=COMMAND, recheck=None) -> str:
    if not kanban_path(task).is_file():
        return "no-entry"
    import kanban_writer as writer
    from task_resource_fence import admission, invalidate
    workspace = writer.find_harness_workspace(task)
    path = kanban_path(task)
    with admission(workspace), kanban_writer(task, wait=wait):
        if recheck is not None:
            recheck()
        metadata = writer.read_metadata(path)
        entries = find_entries(metadata, number)
        if len(entries) != 1:
            return "no-entry" if not entries else "ambiguous-entry"
        current = entries[0].get(RECORD_KEY)
        if isinstance(current, dict) and same_pair(current, record["baseCommit"], record["mergeCommit"]):
            return "already-recorded"
        entries[0][RECORD_KEY] = record
        invalidate(workspace, task)
        writer.write_metadata(path, metadata)
    return "recorded"




def sync_comment(gh: Gh, repository: str, number: int, body: str) -> str:
    listing = gh(["api", "--paginate", f"repos/{repository}/issues/{number}/comments",
                  "--jq", f'.[] | select(.body | contains("{engine.COMMENT_MARKER}")) | .id'], None)
    ids = [line.strip() for line in listing.splitlines() if line.strip().isdigit()]
    payload = json.dumps({"body": body})
    if ids:
        current = gh(["api", f"repos/{repository}/issues/comments/{ids[0]}", "--jq", ".body"], None)
        if current.rstrip("\n") == body.rstrip("\n"):
            return "unchanged"
        gh(["api", "-X", "PATCH", f"repos/{repository}/issues/comments/{ids[0]}", "--input", "-"], payload)
        return "updated"
    gh(["api", "-X", "POST", f"repos/{repository}/issues/{number}/comments", "--input", "-"], payload)
    return "created"




def record_merge(task: Path | str | None, *, repository: str, number: int, merge_commit: str,
                 checkout: Path | None = None, strategy: str | None = None, gh: Gh | None = None,
                 comment: bool = True, deadline: float | None = None, wait=COMMAND, recheck=None) -> dict[str, Any]:
    if gh is None:
        def gh(args, stdin=None):
            return default_gh(args, stdin, deadline)
    result: dict[str, Any] = {"record": "failed", "comment": "skipped", "warnings": []}
    try:
        if not SHA.fullmatch(merge_commit or ""):
            raise RecordError("merge commit is not a full SHA")
        task_path = Path(task).resolve() if task else None
        record = existing_record(task_path, number) if task_path else None
        if record is not None and record.get("mergeCommit") != merge_commit:
            record = None
        if record is None:
            local = checkout or (find_checkout(task_path, repository, None) if task_path else None)
            if local is None or not origin_matches(local, repository):
                raise RecordError("no local checkout of the repository is available to measure the merge")
            ensure_commit(local, merge_commit, deadline)
            base = base_commit_for(local, merge_commit, lambda: pr_headlines(gh, repository, number), strategy)
            measured = engine.measure_commits(local, base, merge_commit)
            record = {**measured, "measuredAt": datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")}
            outcome = write_record(task_path, number, record, wait=wait, recheck=recheck) if task_path else "no-entry"
            result["record"] = outcome
            if outcome in ("no-entry", "ambiguous-entry"):
                result["warnings"].append(f"change-size record not stored: {outcome} for PR #{number}")
        else:
            result["record"] = "already-recorded"
        if comment and not (recheck is not None and result["record"] == "already-recorded"):
            if recheck is not None:
                recheck()
            try:
                result["comment"] = sync_comment(gh, repository, number, engine.render_markdown(record))
            except RecordError as exc:
                result["comment"] = "failed"
                result["warnings"].append(f"change-size comment not posted: {exc}")
    except (RecordError, engine.MeasureError, OSError, ValueError, KeyError, TypeError, SystemExit) as exc:
        result["warnings"].append(f"change-size measurement failed: {str(exc)[:300]}")
    return result


def warn(result: dict[str, Any]) -> None:
    for line in result.get("warnings", []):
        print(f"WARNING: {line}", file=sys.stderr)


def merged_entries_without_record(task: Path) -> list[tuple[str, int, str | None]]:
    try:
        metadata = json.loads(kanban_path(task).read_text())
    except (OSError, ValueError):
        return []
    missing = []
    for repository in metadata.get("repositories", []):
        for entry in repository.get("pullRequests", []):
            match = PR_URL.match(entry.get("url") or "")
            if match and str(entry.get("state") or "").upper() == "MERGED" and not isinstance(entry.get(RECORD_KEY), dict):
                missing.append((match.group(1), int(match.group(2)), None))
    return missing


def merge_commit_from_provider(gh: Gh, repository: str, number: int) -> str:
    raw = gh(["pr", "view", str(number), "--repo", repository, "--json", "state,mergeCommit"], None)
    try:
        data = json.loads(raw)
        commit = data["mergeCommit"]["oid"] if data.get("state") == "MERGED" else None
    except (ValueError, KeyError, TypeError) as exc:
        raise RecordError("provider merge facts are unreadable") from exc
    if not isinstance(commit, str) or not SHA.fullmatch(commit):
        raise RecordError(f"PR #{number} is not provider-confirmed merged")
    return commit


def backfill_missing(task: Path | str, *, gh: Gh | None = None, recheck=None) -> list[dict[str, Any]]:
    gh = gh or default_gh
    outcomes = []
    task_path = Path(task).resolve()
    for repository, number, _ in merged_entries_without_record(task_path):
        try:
            commit = merge_commit_from_provider(gh, repository, number)
        except RecordError as exc:
            outcomes.append({"record": "failed", "comment": "skipped",
                             "warnings": [f"change-size backstop skipped PR #{number}: {exc}"]})
            continue
        outcomes.append(record_merge(task_path, repository=repository, number=number, merge_commit=commit, gh=gh,
                                     wait=COMMAND, recheck=recheck))
    return outcomes


def open_task_dirs(workspace: Path) -> list[Path]:
    tasks = []
    for path in sorted((workspace / "epics").glob("E*/T*/kanban.json")):
        try:
            lane = json.loads(path.read_text()).get("currentLane")
        except (OSError, ValueError):
            continue
        if lane not in ("Done", "Cancelled", "Intake"):
            tasks.append(path.parent)
    return tasks


def sweep_merged(workspace: Path | str, *, gh: Gh | None = None, limit: int = 1,
                 rotation: int | None = None, budget_seconds: float = 60.0) -> list[dict[str, Any]]:
    deadline = time.monotonic() + budget_seconds
    if gh is None:
        def gh(args, stdin=None):
            return default_gh(args, stdin, deadline)
    outcomes: list[dict[str, Any]] = []
    try:
        candidates = []
        for task in open_task_dirs(Path(workspace)):
            metadata = json.loads(kanban_path(task).read_text())
            for repository in metadata.get("repositories", []):
                for entry in repository.get("pullRequests", []):
                    match = PR_URL.match(entry.get("url") or "")
                    if (match and not isinstance(entry.get(RECORD_KEY), dict)
                            and str(entry.get("state") or "").upper() != "CLOSED"):
                        candidates.append((task, match.group(1), int(match.group(2))))
        if not candidates:
            return outcomes
        start = (int(time.time() // 180) if rotation is None else rotation) % len(candidates)
        for task, repository, number in (candidates[start:] + candidates[:start])[:limit]:
            try:
                commit = merge_commit_from_provider(gh, repository, number)
            except RecordError:
                continue
            outcomes.append(record_merge(task, repository=repository, number=number, merge_commit=commit, gh=gh,
                                         deadline=deadline, wait=BACKGROUND))
    except (OSError, ValueError, TypeError, AttributeError, SystemExit):
        pass
    return outcomes
