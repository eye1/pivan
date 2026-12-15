from __future__ import annotations

import json
import os
import re
import subprocess
import sys
from collections.abc import Callable
from contextlib import nullcontext
from pathlib import Path
from typing import Any

from atomic_write import write_atomic
import kanban_schema_runtime
from kanban_schema_runtime import checklist_status, lifecycle_profile
from kanban_transition_rules import (
    Transition, TransitionRefusal, TransitionRequest, matching_pull_request_indexes,
    normalize_metadata as normalize_record, pull_request_recovery, repository_for_pull_request,
    resolve_transition, select_transition, update_transition_fields, upsert_pull_request,
)

REMINDER_EVENTS = {phase: "delivery" for phase in ("qa", "validation", "review-pr", "delivery")} | {"done": "close"}
PR_RECORD_FAILURE = 3


class PullRequestRecordError(RuntimeError):
    def __init__(self, message, reason=None):
        super().__init__(message)
        self.reason = reason or message


def schema_validator():
    return kanban_schema_runtime


def normalize_metadata(raw: Any, *, profile: str = "strict", bookkeeping: bool = False) -> dict[str, Any]:
    return normalize_record(raw, validate=kanban_schema_runtime.validate,
                            profile=profile, bookkeeping=bookkeeping)


def resolve_kanban_path(path: Path) -> Path:
    if path.is_file():
        if path.name != "kanban.json":
            raise SystemExit(f"expected kanban.json or task/vN directory, got {path}")
        return path
    if (path / "kanban.json").is_file():
        return path / "kanban.json"
    versions = sorted(
        (candidate for candidate in path.glob("v*") if candidate.is_dir()),
        key=lambda candidate: int(candidate.name[1:]) if candidate.name[1:].isdigit() else -1,
    )
    if not versions:
        raise SystemExit(f"could not find kanban.json or vN directory under {path}")
    return versions[-1] / "kanban.json"


def read_metadata(path: Path, *, bookkeeping: bool = False) -> dict[str, Any]:
    try:
        return normalize_metadata(json.loads(path.read_text()),
                                  profile=lifecycle_profile(path), bookkeeping=bookkeeping)
    except json.JSONDecodeError as error:
        raise SystemExit(f"could not parse {path}: {error}") from error


def write_metadata(path: Path, metadata: dict[str, Any], *, bookkeeping: bool = False,
                   expected: bytes | None = None) -> None:
    normalized = normalize_metadata(metadata, profile=lifecycle_profile(path), bookkeeping=bookkeeping)
    content = json.dumps(normalized, indent=2, ensure_ascii=False) + "\n"
    if expected is not None:
        from task_completion import replace
        replace(path, expected, content)
    else:
        write_atomic(path, content)


def find_harness_workspace(path: Path) -> Path:
    current = path.resolve()
    if current.is_file():
        current = current.parent
    for candidate in [current, *current.parents]:
        if (candidate / "epics").is_dir() and (candidate / "AGENTS.md").is_file() and (candidate / "README.md").is_file():
            return candidate
    raise SystemExit(f"could not find Pivan harness workspace for {path}")


def task_identity_from_kanban(kanban_path: Path) -> tuple[Path, str, str]:
    state_dir = kanban_path.resolve().parent
    if re.match(r"^T\d{3,4}-", state_dir.name):
        task_dir = state_dir
    else:
        task_dir = state_dir.parent
    epic_dir = task_dir.parent
    if not re.match(r"^T\d{3,4}-", task_dir.name) or not re.match(r"^E\d{4}-", epic_dir.name):
        raise SystemExit(f"could not derive task identity from {kanban_path}")
    return find_harness_workspace(epic_dir), epic_dir.name, task_dir.name.split("-", 1)[0]


def sync_index_row_on_done(kanban_path: Path) -> None:
    workspace, epic_slug, task_id = task_identity_from_kanban(kanban_path)
    completed = subprocess.run(
        ["pivan-harness", "--workspace", str(workspace), "sync-progress", epic_slug, task_id],
        cwd=workspace,
        text=True,
        capture_output=True,
        check=False,
    )
    if completed.stdout:
        print(completed.stdout, end="")
    if completed.stderr:
        print(completed.stderr, end="", file=sys.stderr)
    if completed.returncode != 0:
        raise SystemExit(f"INDEX.md row sync failed for {epic_slug}/{task_id}")


def record_task_pull_request(task, pr, *, ci=None, default_ci=None, repo=None, branch=None,
                             require_kanban=False):
    from git_mutation_lock import COMMAND, kanban_writer
    from task_completion import read_regular
    from task_resource_fence import invalidate
    from task_scratch import task_workspace

    task = Path(task).absolute()
    path = task / "kanban.json"
    row = None
    recovery_ci = ci
    try:
        try:
            path.lstat()
        except FileNotFoundError:
            if require_kanban:
                raise ValueError("task has no kanban.json; PR recording applies to Kanban tasks only")
            print(f"WARNING: task path {task} is not eligible: PR recording and remote CI enrollment "
                  "are Kanban-only; the provider PR result remains authoritative.", file=sys.stderr)
            return False
        workspace = find_harness_workspace(task)
        selected = os.environ.get("PIVAN_WORKSPACE_ROOT")
        if selected and Path(selected).resolve() != workspace:
            raise ValueError("task is outside the selected workspace")
        task_workspace(task, workspace)
        with kanban_writer(task, wait=COMMAND):
            expected = read_regular(path)
            if expected is None:
                raise ValueError("Kanban record disappeared; inspect the task before retrying")
            metadata = normalize_metadata(json.loads(expected), profile=lifecycle_profile(path),
                                          bookkeeping=True)
            row = repository_for_pull_request(metadata, pr, repo=repo, branch=branch)
            before = list(row["pullRequests"])
            patch = {"number": pr["number"], "url": pr["url"], "taskLink": str(task)}
            if pr.get("state") is not None:
                patch["state"] = pr["state"]
            elif not matching_pull_request_indexes(row, patch):
                raise ValueError("a new PR record needs a state (--pr-state)")
            if ci is not None:
                patch["ci"] = ci
            record = upsert_pull_request(row, patch)
            if record["ci"] is None and default_ci is not None:
                record["ci"] = recovery_ci = default_ci
            if row["pullRequests"] == before:
                return False
            invalidate(workspace, task)
            write_metadata(path, metadata, bookkeeping=True, expected=expected)
            return True
    except (OSError, RuntimeError, SystemExit, ValueError) as error:
        state = f" is {pr['state']}" if pr.get("state") else ""
        reason = str(error)
        raise PullRequestRecordError(
            f"PR {pr['url']}{state}; Kanban PR recording failed: {reason}. "
            f"The provider result remains authoritative.\n{pull_request_recovery(task, pr, row, recovery_ci)}",
            reason=reason,
        ) from error


def transition_task(path: Path, request: TransitionRequest, *, selected_workspace: str | None,
                    emit_update: Callable[[Path, str, Transition, bool], None]) -> None:
    transition = select_transition(request)
    kanban_path = resolve_kanban_path(path).absolute()
    root_bookkeeping = request.bookkeeping and re.fullmatch(r"T\d{4}-.+", kanban_path.parent.name)
    if not root_bookkeeping:
        kanban_path = kanban_path.resolve()
    from task_resource_fence import admission, invalidate
    workspace = find_harness_workspace(kanban_path)
    if selected_workspace and workspace != Path(selected_workspace).resolve():
        raise TransitionRefusal("kanban-transition: target is outside the selected workspace; pass the matching --workspace")
    for root in kanban_path.parents:
        if root.resolve() == workspace:
            kanban_path = workspace / kanban_path.relative_to(root)
            break

    def before_write():
        invalidate(workspace, kanban_path.parent if (kanban_path.parent / "checklist.md").is_file() else None)

    from git_mutation_lock import COMMAND, kanban_writer
    from task_completion import completion_snapshot
    task = kanban_path.parent
    canonical_task = (task.parent.parent == workspace / "epics"
                      and re.fullmatch(r"E\d{4}-.+", task.parent.name)
                      and re.fullmatch(r"T\d{4}-.+", task.name))
    try:
        with admission(workspace), kanban_writer(task, wait=COMMAND) if canonical_task else nullcontext():
            if root_bookkeeping:
                with completion_snapshot(task, workspace, wait=COMMAND) as writer_state:
                    apply_transition(request, transition, kanban_path, before_write, emit_update, writer_state=writer_state)
            else:
                apply_transition(request, transition, kanban_path, before_write, emit_update)
    except (ValueError, OSError) as error:
        raise TransitionRefusal(f"kanban-transition: {error}") from error


def apply_transition(request: TransitionRequest, transition: Transition | None, kanban_path: Path,
                     before_write: Callable[[], None], emit_update: Callable[[Path, str, Transition, bool], None],
                     *, writer_state=None) -> None:
    metadata = read_metadata(kanban_path, bookkeeping=request.bookkeeping)
    previous_lane = metadata["currentLane"]
    transition, at = resolve_transition(metadata, request, transition)
    if request.bookkeeping and previous_lane == "Done":
        from task_scratch import task_workspace
        task_workspace(kanban_path.parent)
        if metadata["substate"] != "Complete" or checklist_status(kanban_path) != "✅ Done":
            raise TransitionRefusal("--bookkeeping requires agreeing already-Done/Complete Kanban and root checklist; no lifecycle repair")
    update_transition_fields(metadata, request, transition, at)
    normalize_metadata(metadata, profile=lifecycle_profile(kanban_path), bookkeeping=request.bookkeeping)
    expected = None
    if writer_state is not None:
        from task_completion import unchanged
        snapshot, identity = writer_state
        unchanged(kanban_path.parent, snapshot, identity=identity)
        expected = snapshot["kanban.json"]
    before_write()
    write_metadata(kanban_path, metadata, bookkeeping=request.bookkeeping, expected=expected)
    if not request.bookkeeping and transition.lane == "Done" and transition.substate == "Complete":
        sync_index_row_on_done(kanban_path)
    emit_update(kanban_path, previous_lane, transition, request.bookkeeping)
    import checklist_reminder
    checklist_reminder.emit(kanban_path.parent, REMINDER_EVENTS.get(request.phase))
