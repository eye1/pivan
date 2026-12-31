from __future__ import annotations

import json
from pathlib import PurePath
import re
from typing import Any

class StubError(RuntimeError):
    pass


class ReservationError(ValueError):
    pass


INDEX_ROW_RE = re.compile(r"^\|\s*(T(?!0000)[0-9]{4})\s*\|")


SLUG_RE = re.compile(r"^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$")


def _task_number(task_id: str) -> int:
    return int(task_id[1:])


def validate_slug(slug: str) -> str:
    if not SLUG_RE.match(slug):
        raise ReservationError(
            "Invalid slug: use lowercase letters, numbers, and hyphens; "
            "do not start or end with a hyphen"
        )
    if "--" in slug:
        raise ReservationError("Invalid slug: consecutive hyphens are not allowed")
    return slug


def format_duplicate_error(
    epic_dir: PurePath,
    folder_duplicates: dict[str, list[PurePath]],
    index_duplicates: dict[str, list[int]],
) -> str:
    parts = [f"Duplicate task IDs found in {epic_dir}"]
    if folder_duplicates:
        details = []
        for task_id, paths in sorted(folder_duplicates.items()):
            details.append(f"{task_id}: " + ", ".join(str(path) for path in paths))
        parts.append("filesystem folders: " + "; ".join(details))
    if index_duplicates:
        details = []
        for task_id, rows in sorted(index_duplicates.items()):
            details.append(f"{task_id}: INDEX.md lines " + ", ".join(str(row) for row in rows))
        parts.append("INDEX.md rows: " + "; ".join(details))
    return " | ".join(parts)


def index_rows_by_id(text: str) -> dict[str, list[int]]:
    ids: dict[str, list[int]] = {}
    for line_no, line in enumerate(text.splitlines(), 1):
        match = INDEX_ROW_RE.match(line.strip())
        if match:
            ids.setdefault(match.group(1), []).append(line_no)
    return ids


def duplicate_ids(occurrences: dict[str, list]) -> dict[str, list]:
    return {task_id: entries for task_id, entries in occurrences.items() if len(entries) > 1}


def next_task_id(ids: set[str]) -> str:
    next_number = max((_task_number(task_id) for task_id in ids), default=0) + 1
    if next_number > 9999:
        raise ReservationError("Task ID namespace exhausted: T9999 is the final ID; no task was created")
    return f"T{next_number:04d}"


def require_publication_status(status: str) -> None:
    if status != "not-started":
        raise StubError("--status must be not-started; new Proposed publication is retired")


def is_reservation_lock_path(path: str, scratch_dir: str) -> bool:
    return path.startswith(f"{scratch_dir}/task-id-reservation-locks/")


def is_target_task_path(path: str, epic_rel: str, slug: str) -> bool:
    prefix = f"{epic_rel}/"
    if not path.startswith(prefix):
        return False
    rest = path[len(prefix):]
    return bool(re.match(rf"^T(?!0000)[0-9]{{4}}-{re.escape(slug)}(?:/.*)?$", rest))


def status_paths(line: str) -> list[str]:

    raw = line[3:] if len(line) > 3 else line
    if " -> " in raw:
        return raw.split(" -> ")
    return [raw]


def summary_diff_is_reconcilable(path: str, readme: str, diff: list[str]) -> bool:
    allowed_prefixes = ("|",) if path == readme or path.endswith("/INDEX.md") else ("**Status:**",)
    allow_blank = path.endswith("/epic.md")
    for line in diff:
        if not line or line.startswith(("diff --git ", "index ", "@@ ", "--- ", "+++ ")):
            continue
        if line[0] not in "+-":
            continue
        content = line[1:].strip()
        if allow_blank and not content:
            continue
        if not any(content.startswith(prefix) for prefix in allowed_prefixes):
            return False
    return True


def generated_summary_status_is_reconcilable(status: str) -> bool:
    if "U" in status:
        return False
    if "D" in status:
        return False
    return True


def classify_stub_worktree(line: str, generated_paths: set[str], epic_rel: str, slug: str,
                           *, scratch_dir: str) -> tuple[str | None, list[str]]:
    paths = status_paths(line)
    if all(is_reservation_lock_path(path, scratch_dir) for path in paths):
        return None, []
    status = line[:2]
    dirty_generated = [path for path in paths if path in generated_paths]
    if dirty_generated:
        if generated_summary_status_is_reconcilable(status):
            return "generated", dirty_generated
        return "blocking", []
    if status == "??":
        return ("blocking" if is_target_task_path(paths[-1], epic_rel, slug) else "untracked"), []
    return "tracked", []


def status_only_diff(diff: str) -> bool:
    changed = [line[1:] for line in diff.splitlines()
               if line.startswith(("+", "-")) and not line.startswith(("+++ ", "--- "))]
    return bool(changed) and all(not line.strip() or line.startswith("**Status:**") for line in changed)


def escape_md(text: str) -> str:
    return text.replace("|", "\\|").strip()


def require_classification(issue: str | None) -> None:
    if issue:
        raise StubError(f"{issue}; supply both --work-type and --area for a new task")


def after_unlanded_push(*, allow_pending: bool, conflict: bool, attempt: int, max_retries: int,
                        remote_moved: bool) -> str:
    if allow_pending and (not conflict or attempt >= max_retries):
        return "pending"
    if not remote_moved or attempt >= max_retries:
        return "stop"
    return "retry"


ATTEMPT_FIELDS = {"schemaVersion", "type", "attemptId", "workspaceRoot", "origin", "reservation",
                  "base", "admitted", "creator", "createdAt"}


PENDING_FIELDS = {"schemaVersion", "type", "requestId", "origin", "workspaceRoot", "taskIdentity", "result", "failure"}


PENDING_RESULT_FIELDS = {"task_id", "task_dir", "version", "version_dir", "commit", "push_status", "base_sha", "attempts"}


def is_object_id(value) -> bool:
    return isinstance(value, str) and re.fullmatch(r"[0-9a-f]{40}|[0-9a-f]{64}", value) is not None


def attempt_record_matches(request: dict[str, Any], name: str, origin: str | None, workspace: str) -> bool:
    return (set(request) == ATTEMPT_FIELDS and request["schemaVersion"] == 1
            and request["type"] == "task-creation-attempt"
            and re.fullmatch(r"[0-9a-f]{32}", str(request["attemptId"])) is not None
            and name == f"attempt-{request['attemptId']}.json"
            and request["origin"] == origin and request["workspaceRoot"] == workspace)


def root_reservation(reservation) -> bool:
    return (isinstance(reservation, dict) and set(reservation) == {"task_id", "task_dir", "version", "version_dir"}
            and reservation["version"] is None and reservation["version_dir"] == reservation["task_dir"])


def artifact_proof_ok(artifacts: dict[str, Any]) -> bool:
    proof = artifacts.get("artifacts")
    return (set(artifacts) == {"artifacts"} and isinstance(proof, dict)
            and {"checklist.md", "plan.md", "trace.md", "kanban.json"} <= set(proof)
            and all(re.fullmatch(r"[a-z-]+\.json|[a-z-]+\.md", name) and re.fullmatch(r"[0-9a-f]{64}", str(digest))
                    for name, digest in proof.items()))


def pending_request_issue(request: dict[str, Any], name: str, workspace: str) -> str | None:
    if set(request) != PENDING_FIELDS:
        return "unsupported pending publication record"
    commit = request["requestId"]
    if (request["schemaVersion"] != 1 or request["type"] != "task-publication-pending"
            or not is_object_id(commit) or name != f"pending-{commit}.json" or request["workspaceRoot"] != workspace):
        return "pending publication identity mismatch"
    return None


def pending_request(reservation, commit, base, attempts, origin, workspace, identity, failure) -> dict[str, Any]:
    result = {**reservation, "commit": commit, "push_status": "pending", "base_sha": base, "attempts": attempts}
    return {"schemaVersion": 1, "type": "task-publication-pending", "requestId": commit,
            "origin": origin, "workspaceRoot": workspace, "taskIdentity": list(identity), "result": result,
            "failure": failure.strip()[:2000]}


def pending_result_issue(result, commit: str) -> str | None:
    if (not isinstance(result, dict) or set(result) != PENDING_RESULT_FIELDS
            or result.get("commit") != commit or not is_object_id(result.get("base_sha"))):
        return "pending publication commit/result mismatch"
    if result["version"] is not None or result["version_dir"] != result["task_dir"]:
        return "pending publication requires canonical root task state"
    return None


def same_task_identity(saved, current) -> bool:
    return (all(isinstance(value, (list, tuple)) and len(value) == 2
                and all(type(item) is int and item >= 0 for item in value) for value in (saved, current))
            and saved[1] == current[1])


def render_stub_files(
    task_id: str,
    title: str,
    slug: str,
    creator: str,
    created_at: str,
    epic_slug: str,
    epic_index_link: str,
    plan_checklist_path: str,
    state_path: str,
    checklist_path: str,
    *,
    classification: dict[str, str],
    brief: str | None = None,
    created_with_pivan_version: str | None = None,
    planner_model: str | None = None,
    planner_session_path: str | None = None,
) -> dict[str, str]:
    safe_title = escape_md(title)
    safe_creator = escape_md(creator)
    safe_created_at = escape_md(created_at)

    plan = f"""← [checklist](checklist.md)

# Plan — {safe_title}

## Stub notice

This is a locally created Pivan task stub for `{task_id}`. Publication is a separate helper result: only verified publication makes this identity visible on `origin/main`. Safe preparation may continue while publication is pending; implementation Start remains separate.

## Goal

Expand this stub into the full task plan before any execution starts.

## Required expansion

1. Replace this stub notice with the durable task contract, sized to the change: problem, desired outcome, scope/non-goals, acceptance criteria, decisions and their reasons, constraints and risks.
2. Update `checklist.md` so `## Phases` contains the current granular execution checklist; phase names may align with the plan, but checklist action items should not be repeated as plan steps.
3. Preserve `**Created by:** {safe_creator}` and `**Created at:** {safe_created_at}` in the checklist metadata block.
4. Set `**Task creation state:** finalized` in `checklist.md` only after the full plan/checklist/trace expansion is complete.
5. Run `pivan-harness checklist verify {plan_checklist_path}`.
6. Run `pivan-harness plan-checklist-lint {state_path}`.
7. Run `pivan-harness sync-progress {epic_slug} {task_id}` after expansion.

## Risk notes

- Do not execute implementation work from this stub; expand the plan/checklist first.
- Keep status `🟡 Not started` unless the operator explicitly activates the task.
"""

    if brief is None:
        goal = (f"Task stub for `{slug}`. Expand this section with the real task goal before work begins; "
                "local creation is not publication or Start authority.")
    else:
        goal = escape_md(brief)
        if goal.startswith("#"):
            goal = "\\" + goal

    checklist = f"""# Task {task_id} — {safe_title}
← [{epic_slug}]({epic_index_link})
→ [plan](plan.md) · [trace](trace.md)

## Status: 🟡 Not started
**Epic:** {epic_slug}
**Created by:** {safe_creator}
**Created at:** {safe_created_at}
**Task creation state:** creating

## Goal

{goal}

## Phases

### Phase 1 — Expand stub

- [ ] Replace `plan.md` with the durable contract and high-level implementation strategy, not a copied execution checklist.
- [ ] Replace this checklist with task-specific phases and granular actionable steps.
- [ ] Set `**Task creation state:** finalized` in the expanded checklist.
- [ ] Run `pivan-harness checklist verify {checklist_path}`.
- [ ] Run `pivan-harness plan-checklist-lint {state_path}`.
- [ ] Run `pivan-harness sync-progress {epic_slug} {task_id}`.

## Notes

Created by `pivan-harness create-task-stub`; `**Created by:**` is canonical task creator metadata from workspace `git config user.name`, `**Created at:**` is the canonical RFC3339 UTC creation timestamp, and task creation state is `creating` until full ticket expansion sets it to `finalized`.
"""

    trace = f"""← [checklist](checklist.md)

# Trace — {safe_title}
"""

    metadata = {
        "schemaVersion": 1, "classification": classification,
        "modeType": "Dispatcher-managed", "autonomyLevel": "A3",
        "ownerSession": None, "lastUpdated": created_at,
        "allowedActions": [], "forbiddenActions": [], "timeBudget": None,
        "stopConditions": [], "lanePersona": None,
        "hitlGates": {"qaManualSmoke": False, "reviewPr": False, "deployRelease": False},
        "currentLane": "Intake", "substate": "Ready", "returnCount": 0,
        "targetReturnLane": None, "repositories": [], "guardrails": [],
        "handoffNextAction": None, "handoffResumePrompt": None, "handoffEvidence": None,
        "transitions": [], "pushback": None, "scheduler": None, "warnings": [],
        "historicalExecutionEvidence": [], "createdWithPivanVersion": created_with_pivan_version,
        "plannerModel": planner_model,
    }
    if planner_session_path is not None:
        metadata["plannerSessionPath"] = planner_session_path
    return {"plan.md": plan, "checklist.md": checklist, "trace.md": trace,
            "kanban.json": json.dumps(metadata, indent=2) + "\n"}


def generated_summary_paths(readme: str, index: str, epic: str) -> set[str]:
    return {readme, index, epic}


def owned_publication_paths(summaries: set[str], task: str) -> list[str]:
    return sorted(summaries) + [task]


def publication_path_kind(path: str) -> str:
    parts = path.split("/")
    if path == "README.md":
        return "operational"
    if len(parts) < 3 or parts[0] != "epics" or not parts[1].startswith("E"):
        return "unsafe"
    if len(parts) == 3:
        return {"INDEX.md": "operational", "decisions.md": "operational", "epic.md": "status-diff"}.get(parts[2], "unsafe")
    if len(parts) == 4 and parts[2] == "briefs" and len(parts[1]) > 1 and len(parts[3]) > 3 and parts[3].endswith(".md"):
        return "operational"
    if len(parts) == 4 and parts[2].startswith("T") and parts[3] in {
        "checklist.md", "plan.md", "trace.md", "kanban.json", "friction.md", "tech-spec.md", "review.md", ".lock"
    }:
        return "operational"
    return "unsafe"


def owns_path(path: str, roots: list[str]) -> bool:
    return any(path == root or path.startswith(root + "/") for root in roots)


def unique_task_listing(listing: list[str], task_id: str, directory: str) -> bool:
    return [name for name in listing if name.startswith(task_id + "-")] == [directory]


def require_retained_checklist(original: str, current: str, task_id: str, *, remote: bool = True) -> None:
    for field in ("**Created by:**", "**Created at:**"):
        before = [line for line in original.splitlines() if line.startswith(field)]
        after = [line for line in current.splitlines() if line.startswith(field)]
        if len(before) != 1 or after != before:
            raise StubError("remote task identity changed" if remote else "local task creation identity changed")
    if not current.startswith(f"# Task {task_id} — "):
        raise StubError("remote task ID changed" if remote else "local task ID changed")


def has_unique_index_row(index: str, task_directory: str) -> bool:
    return sum(line.startswith("|") and f"({task_directory}/checklist.md)" in line
               for line in index.splitlines()) == 1


def changed_inputs(labels, original, current) -> list[str]:
    return [name for name, before, after in zip(labels, original, current) if before != after]


def version_provenance(version: str) -> str | None:
    version = version.strip()
    return version if version and version.lower() != "unknown" else None


def planner_model_from_history(raw: bytes, workspace: str) -> str | None:
    lines = raw.splitlines()
    if len(lines) > 50000:
        raise ValueError("history capacity")
    entries = [json.loads(line) for line in lines]
    if (not entries or any(not isinstance(entry, dict) for entry in entries)
            or entries[0].get("type") != "session"
            or entries[0].get("cwd") != workspace):
        raise ValueError("foreign history")
    index = {}
    for entry in entries[1:]:
        identity = entry.get("id")
        if not isinstance(identity, str) or not identity or identity in index:
            raise ValueError("invalid history identity")
        index[identity] = entry
    branch, visited = [], set()
    entry = entries[-1]
    while entry.get("type") != "session":
        identity = entry["id"]
        if identity in visited:
            raise ValueError("cyclic history")
        visited.add(identity)
        branch.append(entry)
        parent = entry.get("parentId")
        if parent is None:
            break
        entry = index[parent]
    model = None
    has_assistant = False
    for entry in reversed(branch):
        if entry.get("type") == "model_change":
            provider, model_id = entry.get("provider"), entry.get("modelId")
        elif entry.get("type") == "message" and entry.get("message", {}).get("role") == "assistant":
            has_assistant = True
            provider, model_id = entry["message"].get("provider"), entry["message"].get("model")
        else:
            continue
        model = (f"{provider}/{model_id}" if isinstance(provider, str) and isinstance(model_id, str)
                 and re.fullmatch(r"[^\s/]+", provider, flags=re.ASCII)
                 and re.fullmatch(r"[^\s]+", model_id, flags=re.ASCII)
                 and all(33 <= ord(c) <= 126 for c in provider + model_id) else None)
    return model if has_assistant else None


def safe_commit_acquisition_trace(text: str, stderr: str, *, contention: bool) -> bool:
    if not contention:
        return False
    try:
        events = [json.loads(line) for line in text.splitlines()]
        sessions: dict[str, list[dict]] = {}
        for event in events:
            sessions.setdefault(event["sid"], []).append(event)
        commits = []
        for events in sessions.values():
            names = [e.get("name") for e in events if e.get("event") == "cmd_name"]
            if names == ["version"]:
                if any(e.get("event") not in {
                    "version", "start", "cmd_ancestry", "cmd_name", "exit", "atexit"
                } for e in events) or events[-1].get("code") != 0:
                    return False
                continue
            if names != ["commit"]:
                return False
            commits.append(events)
        if len(commits) != 1:
            return False
        events = commits[0]
        if [e.get("event") for e in events[:2]] != ["version", "start"]:
            return False
        if [e.get("event") for e in events[-3:]] != ["error", "exit", "atexit"]:
            return False
        if any(e.get("code") != 128 for e in events[-2:]):
            return False
        if "fatal: " + events[-3].get("msg", "") != stderr.strip():
            return False
        read_finished = False
        for event in events[:-3]:
            kind = event.get("event")
            if event.get("thread") != "main":
                return False
            if kind in {"region_enter", "region_leave"}:
                if (event.get("category"), event.get("label")) not in {
                    ("index", "do_read_index"), ("cache_tree", "read")
                }:
                    return False
                read_finished |= kind == "region_leave" and event.get("label") == "do_read_index"
            elif kind == "data":
                if event.get("category") != "index" or event.get("key") not in {
                    "read/version", "read/cache_nr"
                }:
                    return False
            elif kind not in {"version", "start", "cmd_ancestry", "def_repo", "cmd_name"}:
                return False
        return read_finished
    except (ValueError, KeyError, TypeError, AttributeError):
        return False
