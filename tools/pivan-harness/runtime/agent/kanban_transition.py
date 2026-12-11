#!/usr/bin/env python3
from __future__ import annotations

import argparse
import json
import os
import re
import shlex
import subprocess
import sys
from contextlib import nullcontext
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from atomic_write import write_atomic
import kanban_schema_runtime
from kanban_schema_runtime import CURRENT_LANES, SCHEDULER_STATES, checklist_status, lifecycle_profile
from kanban_transition_rules import (
    PR_URL_RE as PR_URL_RE,
    format_lane as format_lane,
    matching_pull_request_indexes as matching_pull_request_indexes,
    normalize_metadata as normalize_record,
    normalize_pull_request as normalize_pull_request,
    normalize_repository as normalize_repository,
    normalize_single_line as normalize_single_line,
    omit_legacy_scheduler_deadline as omit_legacy_scheduler_deadline,
    pull_request_identity as pull_request_identity,
    repository_machine_value as repository_machine_value,
    upsert_pull_request as upsert_pull_request,
)

PHASE_DEFAULTS = {
    "implementation": ("Coding", "Running", "running"),
    "coding": ("Coding", "Running", "running"),
    "qa": ("QA", "Running", "running"),
    "validation": ("QA", "Running", "running"),
    "review-pr": ("Review/PR", "PR open", "running"),
    "delivery": ("Review/PR", "Delivering", "running"),
    "needs-operator": ("Review/PR", "Needs operator", "needs-operator"),
    "runner-merge-pending": ("Review/PR", "Runner merge pending", "running"),
    "ci-failed": ("Review/PR", "CI failed", "failed"),
    "validation-failed": ("Review/PR", "Validation failed", "failed"),
    "blocked": ("Review/PR", "Blocked", "blocked"),
    "done": ("Review/PR", "Done evidence pending", "succeeded"),
}
REMINDER_EVENTS = {phase: "delivery" for phase in ("qa", "validation", "review-pr", "delivery")} | {"done": "close"}
OPERATIONAL_PHASES = {"needs-operator", "runner-merge-pending", "ci-failed", "validation-failed", "blocked", "done"}
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
PR_RECORD_FAILURE = 3


class PullRequestRecordError(RuntimeError):
    def __init__(self, message, reason=None):
        super().__init__(message)
        self.reason = reason or message


@dataclass(frozen=True)
class Transition:
    lane: str
    substate: str
    run_state: str | None


def timestamp() -> str:
    return datetime.now().astimezone().isoformat(timespec="seconds")


def canonical_timestamp(value: str) -> str:
    if TIMESTAMP_RE.fullmatch(value):
        return value
    if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}", value):
        return value.replace(" ", "T") + ":00Z"
    raise SystemExit(f"timestamp must be ISO-8601 with timezone, got {value!r}")


def empty_scheduler() -> dict[str, Any]:
    return {
        "runState": None,
        "runId": None,
        "attempt": None,
        "controller": None,
        "taskPath": None,
        "version": None,
        "piSession": None,
        "piSessionName": None,
        "piSessionPath": None,
        "continuationOf": None,
        "executionModel": None,
        "sessionCostUsd": None,
        "started": None,
        "lastHeartbeat": None,
        "pauseRequested": None,
        "stopRequested": None,
        "stopReason": None,
        "lastOutcome": None,
    }


def parse_json_option(raw: str, flag: str) -> Any:
    try:
        return json.loads(raw)
    except json.JSONDecodeError as error:
        raise SystemExit(f"{flag} requires valid JSON: {error}") from error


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


def parse_transition(args: argparse.Namespace) -> Transition | None:
    if args.bookkeeping:
        execution_fields = (
            "phase", "run_state", "last_outcome", "repos", "repository_json", "base_branch",
            "feature_branch", "deploy_target", "pr_number", "pr_url", "pr_state", "pr_ci",
            "pr_task_link", "pull_request_json", "resume_prompt",
        )
        conflicts = ["--repo" if name == "repos" else "--" + name.replace("_", "-")
                     for name in execution_fields if getattr(args, name) not in (None, [])]
        if conflicts:
            raise SystemExit("--bookkeeping cannot combine with execution/metadata controls: " + ", ".join(conflicts))
        return None
    if args.phase:
        lane, substate, run_state = PHASE_DEFAULTS[args.phase]
    else:
        lane, substate, run_state = args.lane, args.substate, args.run_state
    missing = [name for name, value in (("lane", lane), ("substate", substate), ("run-state", run_state)) if not value]
    if missing:
        raise SystemExit(f"missing required transition field(s): {', '.join(missing)}; "
                         "execution requires --phase or --lane, --substate and --run-state; "
                         "use --bookkeeping only for descriptive same-lane reaffirmation")
    return Transition(lane=lane, substate=substate, run_state=run_state)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="pivan-harness kanban-transition", formatter_class=argparse.RawDescriptionHelpFormatter,
        description="Update a task's kanban.json (the only supported writer) and append a transition.\n\n"
                    "  Stage move:  pivan-harness kanban-transition <task> --phase implementation \\\n"
                    "                   --next-action \"...\" --evidence \"...\"\n"
                    "  Note only:   pivan-harness kanban-transition <task> --bookkeeping \\\n"
                    "                   --next-action \"...\" --evidence \"...\"\n\n"
                    "Stages: implementation, validation, delivery (aliases: coding, qa, review-pr).\n"
                    "Operational states keep the stage: needs-operator, blocked, ci-failed,\n"
                    "validation-failed, runner-merge-pending, done (done is not lifecycle close).\n"
                    "A lane move grants no start, merge or close authority.")
    parser.add_argument("path", type=Path, help="task directory or its kanban.json")
    parser.add_argument("--bookkeeping", action="store_true", help="descriptive reaffirmation, including agreeing already-Done/Complete tasks; preserve scheduler/attribution; no execution controls")
    parser.add_argument("--phase", choices=sorted(PHASE_DEFAULTS), metavar="PHASE",
                        help="stage or operational state (see above)")
    parser.add_argument("--lane", choices=sorted(CURRENT_LANES))
    parser.add_argument("--substate", help="manual mode: substate text (with --lane and --run-state)")
    parser.add_argument("--run-state", choices=sorted(state for state in SCHEDULER_STATES if state is not None),
                        help="required with manual --lane/--substate execution; incompatible with --bookkeeping")
    parser.add_argument("--next-action", required=True, help="what happens next and who owns it")
    parser.add_argument("--evidence", required=True, help="short factual basis for this update")
    parser.add_argument("--last-outcome", help="scheduler last-outcome text")
    parser.add_argument("--repo", dest="repos", action="append", help="ensure one repository record; repeatable")
    parser.add_argument("--repository-json", action="append", default=[], help="upsert one complete repository JSON object")
    parser.add_argument("--base-branch", help="with --repo: base branch, e.g. main")
    parser.add_argument("--feature-branch", help="with --repo: task feature branch")
    parser.add_argument("--deploy-target", help="with --repo: deploy target, if any")
    parser.add_argument("--pr-number", type=int, help="explicit positive PR identity; omitted scalar fields are preserved")
    parser.add_argument("--pr-url", help="explicit canonical GitHub PR identity; must agree with --pr-number")
    parser.add_argument("--pr-state", help="PR state, e.g. OPEN or MERGED")
    parser.add_argument("--pr-ci", help="short CI summary, e.g. pending, success, failed")
    parser.add_argument("--pr-task-link", help="task path linked from the PR")
    parser.add_argument("--pull-request-json", action="append", default=[], help="upsert JSON with repository plus canonical PR fields")
    parser.add_argument("--resume-prompt", help="handoff text for resuming the task")
    parser.add_argument("--transition-note", help="reason recorded on the transition entry")
    parser.add_argument("--timestamp", default=timestamp(), help="zoned ISO time to record (default: now)")
    return parser


def ensure_repository(metadata: dict[str, Any], name: str, branch: str | None = None) -> dict[str, Any]:
    rows = [row for row in metadata["repositories"] if row["name"] == name]
    matches = [row for row in rows if branch is None or row.get("featureBranch") == branch]
    if not matches and len(rows) == 1 and rows[0].get("featureBranch") is None:
        matches = rows
    if branch is not None and len(matches) > 1:
        raise SystemExit("ambiguous repository allocation; reconcile duplicate name/branch rows")
    if matches:
        return matches[0]
    repository = {
        "name": name,
        "baseBranch": None,
        "featureBranch": branch,
        "deployTarget": None,
        "pullRequests": [],
    }
    metadata["repositories"].append(repository)
    return repository


def repository_for_pull_request(metadata, pr, *, repo=None, branch=None):
    rows = metadata["repositories"]
    if repo is not None or branch is not None:
        matches = [row for row in rows
                   if (repo is None or row["name"] == repo) and (branch is None or row["featureBranch"] == branch)]
    else:
        head = pr.get("headRefName")
        name = pr["url"].rsplit("/", 3)[1].lower()

        def named(candidates):
            return [row for row in candidates if row["name"].rsplit("/", 1)[-1].lower() == name]

        matches = [row for row in rows if head and row["featureBranch"] == head]
        if len(matches) > 1:
            # Repositories of one task share a feature branch; the PR URL's repository tells them apart.
            matches = named(matches) or matches
        matches = matches or named(rows) or rows
    if len(matches) != 1:
        raise ValueError("no recorded repository allocation" if not matches else
                         "ambiguous repository allocation; reconcile repository names and feature branches")
    row = matches[0]
    return ensure_repository(metadata, row["name"], row["featureBranch"])


def pull_request_recovery(task, pr, row, ci):
    args = ["pivan-harness", "kanban-pr-record", str(task), "--pr-url", pr["url"]]
    if pr.get("state") is not None:
        args.extend(["--pr-state", pr["state"]])
    if ci is not None:
        args.extend(["--pr-ci", ci])
    if row is None:
        return ("Recovery after the cause is fixed (records only this PR's metadata): " + shlex.join(args)
                + "; add --repo <exact repository name> (and --feature-branch <branch>) when the repository row is ambiguous or unknown.")
    args.extend(["--repo", row["name"]])
    if row["featureBranch"]:
        args.extend(["--feature-branch", row["featureBranch"]])
    return "Recovery after the cause is fixed (records only this PR's metadata): " + shlex.join(args)


def record_task_pull_request(task, pr, *, ci=None, default_ci=None, repo=None, branch=None,
                             require_kanban=False):
    from task_completion import kanban_writer, read_regular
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
        with kanban_writer(task):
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


def mark_runner_merge_pending_requests(metadata: dict[str, Any]) -> None:
    remote_ci = metadata.get("remoteCi")
    if not isinstance(remote_ci, dict):
        return
    active = remote_ci.get("activeRequests")
    if not isinstance(active, list):
        return
    for request in active:
        if isinstance(request, dict) and request.get("kind") == "feature" and request.get("state") == "pending":
            request["state"] = "merge-pending"


def main(selected_workspace: str | None = None) -> int:
    args = build_parser().parse_args()
    parse_transition(args)
    kanban_path = resolve_kanban_path(args.path).absolute()
    root_bookkeeping = args.bookkeeping and re.fullmatch(r"T\d{4}-.+", kanban_path.parent.name)
    if not root_bookkeeping:
        kanban_path = kanban_path.resolve()
    from task_resource_fence import admission, invalidate
    workspace = find_harness_workspace(kanban_path)
    if selected_workspace and workspace != Path(selected_workspace).resolve():
        raise SystemExit("kanban-transition: target is outside the selected workspace; pass the matching --workspace")
    for root in kanban_path.parents:
        if root.resolve() == workspace:
            kanban_path = workspace / kanban_path.relative_to(root)
            break

    def before_write():
        invalidate(workspace, kanban_path.parent if (kanban_path.parent / "checklist.md").is_file() else None)

    from task_completion import kanban_writer, task_writer
    task = kanban_path.parent
    canonical_task = (task.parent.parent == workspace / "epics"
                      and re.fullmatch(r"E\d{4}-.+", task.parent.name)
                      and re.fullmatch(r"T\d{4}-.+", task.name))
    try:
        with admission(workspace), kanban_writer(task) if canonical_task else nullcontext():
            if root_bookkeeping:
                with task_writer(task, workspace) as writer_state:
                    return apply_transition(args, kanban_path, before_write=before_write, writer_state=writer_state)
            return apply_transition(args, kanban_path, before_write=before_write)
    except (ValueError, OSError) as error:
        raise SystemExit(f"kanban-transition: {error}") from error


def implementation_instant(value):
    if not isinstance(value, str) or not TIMESTAMP_RE.fullmatch(value):
        raise SystemExit("implementationStartedAt requires a timestamp with timezone")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise SystemExit("implementationStartedAt requires a valid calendar instant") from error


def first_implementation_start(metadata, at):
    launch = implementation_instant(at)
    if metadata.get("implementationStartedAt") is not None:
        first = metadata["implementationStartedAt"]
    else:
        candidates = [at]
        for entry in metadata["transitions"]:
            phase = (entry.get("phase") or "").strip().lower()
            explicit = phase in {"implementation", "coding"}
            lane = entry.get("toLane") == "Coding" and entry.get("fromLane") not in {None, "Coding"}
            if not explicit and not lane:
                continue
            if (explicit and entry.get("toLane") not in {None, "Coding"}) or (lane and phase and not explicit):
                raise SystemExit("Contradictory legacy implementation evidence; review before proceeding")
            if implementation_instant(entry.get("at")) > launch:
                raise SystemExit("Legacy implementation start is after this launch")
            candidates.append(entry["at"])
        first = min(candidates, key=implementation_instant)
        for entry in metadata["transitions"]:
            if entry.get("toLane") == "Done" or entry.get("fromLane") == "Done":
                first_at = implementation_instant(first)
                boundary = implementation_instant(entry.get("at"))
                if first_at > boundary or (entry.get("fromLane") == "Done" and entry.get("toLane") != "Done" and first_at == boundary):
                    raise SystemExit("Legacy reopened history does not establish an original implementation start before completion")
    if implementation_instant(first) > launch:
        raise SystemExit("Preserved implementation start is after this launch")
    return first


def apply_transition(args, kanban_path, before_write=None, *, writer_state=None) -> int:
    transition = parse_transition(args)
    metadata = read_metadata(kanban_path, bookkeeping=args.bookkeeping)
    previous_lane = metadata["currentLane"]
    if args.phase in OPERATIONAL_PHASES:
        transition = Transition(previous_lane, transition.substate, transition.run_state)
    at = canonical_timestamp(args.timestamp)
    if args.bookkeeping:
        if (args.lane is not None and args.lane != previous_lane) or (
                args.substate is not None and args.substate != metadata["substate"]):
            raise SystemExit("--bookkeeping must reaffirm the existing lane/substate; use an explicit execution transition for movement")
        if previous_lane == "Done":
            from task_scratch import task_workspace
            task_workspace(kanban_path.parent)
            if metadata["substate"] != "Complete" or checklist_status(kanban_path) != "✅ Done":
                raise SystemExit("--bookkeeping requires agreeing already-Done/Complete Kanban and root checklist; no lifecycle repair")
        elif previous_lane == "Cancelled" or metadata["substate"] in {"Complete", "Done evidence pending"}:
            raise SystemExit("--bookkeeping cannot reaffirm terminalization; use the canonical terminal verifier/finalizer")
        transition = Transition(previous_lane, metadata["substate"], None)
    if args.phase in {"implementation", "coding"}:
        implementation_instant(args.timestamp)
        metadata["implementationStartedAt"] = first_implementation_start(metadata, at)
    outcome = normalize_single_line(args.last_outcome or args.evidence)

    metadata["lastUpdated"] = at
    metadata["currentLane"] = transition.lane
    metadata["substate"] = transition.substate
    if not args.bookkeeping:
        scheduler = metadata["scheduler"] if isinstance(metadata["scheduler"], dict) else empty_scheduler()
        scheduler["runState"] = transition.run_state
        scheduler["lastHeartbeat"] = at
        scheduler["lastOutcome"] = outcome
        metadata["scheduler"] = scheduler
    metadata["handoffNextAction"] = args.next_action
    if args.bookkeeping and previous_lane == "Done" and metadata["handoffEvidence"]:
        metadata["handoffEvidence"] += "\n" + args.evidence
    else:
        metadata["handoffEvidence"] = args.evidence
    if args.resume_prompt:
        metadata["handoffResumePrompt"] = args.resume_prompt

    for name in args.repos or []:
        ensure_repository(metadata, name)
    for raw in args.repository_json:
        repository = normalize_repository(parse_json_option(raw, "--repository-json"), new_values=True)
        if (repository.get("featureBranch") is None
                and sum(row["name"] == repository["name"] for row in metadata["repositories"]) > 1):
            raise SystemExit("multiple repository allocations; repository JSON requires featureBranch")
        current = ensure_repository(metadata, repository["name"], repository.get("featureBranch"))
        retained = {"pullRequests": list(current["pullRequests"])}
        replacement = []
        seen = set()
        for incoming in repository["pullRequests"]:
            number, _ = pull_request_identity(incoming)
            if number in seen:
                raise SystemExit("ambiguous pull-request identity: duplicate PR in replacement repository list")
            seen.add(number)
            replacement.append(upsert_pull_request(retained, incoming))
        repository["pullRequests"] = replacement
        current.update(repository)

    for field, value in (("baseBranch", args.base_branch), ("featureBranch", args.feature_branch), ("deployTarget", args.deploy_target)):
        if value is not None:
            repository_machine_value(value, field)
    scalar_repo_fields = any(value is not None for value in (args.base_branch, args.feature_branch, args.deploy_target))
    scalar_pr_fields = any(value is not None for value in (args.pr_number, args.pr_url, args.pr_state, args.pr_ci, args.pr_task_link))
    target_name = args.repos[0] if args.repos and len(args.repos) == 1 else None
    if (scalar_repo_fields or scalar_pr_fields) and target_name is None and len(metadata["repositories"]) == 1:
        target_name = metadata["repositories"][0]["name"]
    if scalar_repo_fields or scalar_pr_fields:
        if target_name is None:
            raise SystemExit("scalar branch/PR flags require exactly one --repo target")
        if not args.feature_branch and sum(row["name"] == target_name for row in metadata["repositories"]) > 1:
            raise SystemExit("multiple repository allocations; scalar branch/PR updates require --feature-branch <literal-branch>")
        target = ensure_repository(metadata, target_name, args.feature_branch)
        if args.base_branch:
            target["baseBranch"] = args.base_branch
        if args.feature_branch:
            target["featureBranch"] = args.feature_branch
        if args.deploy_target:
            target["deployTarget"] = args.deploy_target
        if scalar_pr_fields:
            patch = {key: value for key, value in (
                ("number", args.pr_number), ("url", args.pr_url), ("state", args.pr_state),
                ("ci", args.pr_ci), ("taskLink", args.pr_task_link),
            ) if value is not None}
            number, _ = pull_request_identity(patch)
            patch.setdefault("number", number)
            upsert_pull_request(target, patch)

    for raw in args.pull_request_json:
        value = parse_json_option(raw, "--pull-request-json")
        if not isinstance(value, dict) or "repository" not in value:
            raise SystemExit("pull-request JSON requires a repository field")
        repository_name = value.pop("repository")
        if not isinstance(repository_name, str) or not repository_name:
            raise SystemExit("pull-request repository must be non-empty")
        branch = value.pop("featureBranch", None)
        if branch is None and sum(row["name"] == repository_name for row in metadata["repositories"]) > 1:
            raise SystemExit("multiple repository allocations; pull-request JSON requires featureBranch")
        if branch is not None:
            repository_machine_value(branch, "featureBranch")
        upsert_pull_request(ensure_repository(metadata, repository_name, branch), normalize_pull_request(value))

    if not args.bookkeeping and transition.substate == "Runner merge pending":
        mark_runner_merge_pending_requests(metadata)

    note = normalize_single_line(args.transition_note or outcome)
    if args.bookkeeping and previous_lane == "Done":
        note = "bookkeeping — " + note
    metadata["transitions"].append({
        "at": at,
        "phase": args.phase,
        "fromLane": previous_lane,
        "toLane": transition.lane,
        "reason": note,
    })
    normalize_metadata(metadata, profile=lifecycle_profile(kanban_path), bookkeeping=args.bookkeeping)
    expected = None
    if writer_state is not None:
        from task_completion import unchanged
        snapshot, identity = writer_state
        unchanged(kanban_path.parent, snapshot, identity=identity)
        expected = snapshot["kanban.json"]
    if before_write is not None:
        before_write()
    write_metadata(kanban_path, metadata, bookkeeping=args.bookkeeping, expected=expected)
    if not args.bookkeeping and transition.lane == "Done" and transition.substate == "Complete":
        sync_index_row_on_done(kanban_path)
    print(
        f"updated {kanban_path}: {format_lane(previous_lane)} -> "
        f"{format_lane(transition.lane)} / {transition.substate} "
        f"({'bookkeeping; scheduler preserved' if args.bookkeeping else transition.run_state})"
    )
    import checklist_reminder
    checklist_reminder.emit(kanban_path.parent, REMINDER_EVENTS.get(args.phase))
    return 0


if __name__ == "__main__":
    raise SystemExit(main(os.environ.get("PIVAN_WORKSPACE_ROOT")))
