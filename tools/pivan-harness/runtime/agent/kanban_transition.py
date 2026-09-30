#!/usr/bin/env python3
"""Update schemaVersion 1 Pivan Kanban state and append a typed transition."""
from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
from dataclasses import dataclass
from datetime import datetime
from pathlib import Path
from typing import Any

from kanban_checkpoint_policy import PHASE_DEFAULTS, CHECKPOINT_PHASES, declare_phase, status_of, validate_declaration, validate_metadata
from task_state_io import atomic_text, task_writer
from pr_metadata import bind_delivery_pr_items, load_pr_items
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")
PR_URL_RE = re.compile(r"^https://github\.com/[^/]+/[^/]+/pull/(\d+)$")


@dataclass(frozen=True)
class Transition:
    lane: str
    substate: str
    run_state: str


def normalize_single_line(value: str | None) -> str:
    return " ".join((value or "").split())


def format_lane(value: str | None) -> str:
    return "Implementation" if value == "Coding" else (value or "Implementation")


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


def empty_metadata() -> dict[str, Any]:
    return {
        "schemaVersion": 1,
        "modeType": None,
        "autonomyLevel": None,
        "ownerSession": None,
        "lastUpdated": None,
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": None,
        "currentLane": "Coding",
        "substate": "Ready",
        "returnCount": None,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": None,
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
        "historicalExecutionEvidence": [],
    }


def normalize_pull_request(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("pull-request JSON must be an object")
    expected = {"number", "url", "state", "ci", "taskLink"}
    if set(raw) != expected:
        raise SystemExit(f"pull-request JSON keys must be {sorted(expected)}")
    number = raw["number"]
    if number is not None and (not isinstance(number, int) or number < 1):
        raise SystemExit("pull-request number must be a positive integer or null")
    url = raw["url"]
    if url is not None and (not isinstance(url, str) or not PR_URL_RE.fullmatch(url)):
        raise SystemExit("pull-request URL must be a canonical GitHub PR URL or null")
    return {key: raw[key] for key in ("number", "url", "state", "ci", "taskLink")}


def repository_machine_value(value: Any, field: str) -> Any:
    # Match frontend writer preflight; never reinterpret a supplied sentinel as
    # permission to clear historical metadata. JSON null is explicit absence.
    sentinels = {"", "none", "n/a", "na", "pending", "not applicable", "unknown"}
    if value is not None and (not isinstance(value, str) or value.strip().lower() in sentinels):
        raise SystemExit(f"repository {field} must be an identifier or JSON null, not a prose sentinel")
    return value


def normalize_repository(raw: Any, *, new_values: bool = False) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("repository JSON must be an object")
    expected = {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}
    if set(raw) != expected:
        raise SystemExit(f"repository JSON keys must be {sorted(expected)}")
    if not isinstance(raw["name"], str) or not raw["name"].strip():
        raise SystemExit("repository name must be non-empty")
    if not isinstance(raw["pullRequests"], list):
        raise SystemExit("repository pullRequests must be an array")
    if new_values:
        for field in ("baseBranch", "featureBranch", "deployTarget"):
            repository_machine_value(raw[field], field)
    return {
        "name": raw["name"],
        "baseBranch": raw["baseBranch"],
        "featureBranch": raw["featureBranch"],
        "deployTarget": raw["deployTarget"],
        "pullRequests": [normalize_pull_request(item) for item in raw["pullRequests"]],
    }


def normalize_metadata(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.get("schemaVersion") not in (1, 2, 3):
        raise SystemExit(
            "kanban.json is malformed or has unsupported schema/evidence/freshness (supported versions: 1, 2, 3); "
            "run pivan-harness kanban-json-validate for diagnostics"
        )
    expected = set(empty_metadata())
    optional = {"planningSessionCostUsd", "remoteCi", "implementationStartedAt", "successor", "localValidation", "phaseDeclaredAt"}
    actual = set(raw)
    missing = expected - actual
    extra = actual - expected - optional
    if missing or extra:
        raise SystemExit(
            f"kanban.json schema drift: missing={sorted(missing)}, extra={sorted(extra)}"
        )
    metadata = dict(raw)
    if metadata["schemaVersion"] in (2, 3):
        from local_validation import validate
        validate(metadata.get("localValidation"))
    elif "localValidation" in metadata:
        raise SystemExit("localValidation requires schemaVersion 2")
    if metadata.get("implementationStartedAt") is not None:
        implementation_instant(metadata["implementationStartedAt"])
    metadata["repositories"] = [normalize_repository(item) for item in raw["repositories"]]
    for key in ("guardrails", "transitions", "warnings", "historicalExecutionEvidence"):
        if not isinstance(metadata[key], list):
            raise SystemExit(f"kanban.json {key} must be an array")
    if metadata["scheduler"] is not None:
        if not isinstance(metadata["scheduler"], dict):
            raise SystemExit("kanban.json scheduler does not match schemaVersion 1")
        metadata["scheduler"] = dict(metadata["scheduler"])
        metadata["scheduler"].pop("deadline", None)  # Inert legacy input; omit on normal writes.
        if set(metadata["scheduler"]) != set(empty_scheduler()):
            raise SystemExit("kanban.json scheduler does not match schemaVersion 1")
    return metadata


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


def read_metadata(path: Path) -> dict[str, Any]:
    try:
        return normalize_metadata(json.loads(path.read_text()))
    except json.JSONDecodeError as error:
        raise SystemExit(f"could not parse {path}: {error}") from error


def write_metadata(path: Path, metadata: dict[str, Any]) -> None:
    normalized = normalize_metadata(metadata)
    atomic_text(path, json.dumps(normalized, indent=2, ensure_ascii=False) + "\n")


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


def parse_transition(args: argparse.Namespace) -> Transition:
    if args.phase:
        lane, substate, run_state = PHASE_DEFAULTS[args.phase]
    else:
        lane, substate, run_state = args.lane, args.substate, args.run_state
    missing = [name for name, value in (("lane", lane), ("substate", substate), ("run-state", run_state)) if not value]
    if missing:
        raise SystemExit(f"missing required transition field(s): {', '.join(missing)}")
    return Transition(lane=lane, substate=substate, run_state=run_state)


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("path", type=Path)
    parser.add_argument("--phase", choices=sorted(PHASE_DEFAULTS))
    parser.add_argument("--condition", choices=("working", "blocked", "needs-operator"), default="working")
    parser.add_argument("--reason")
    parser.add_argument("--lane")
    parser.add_argument("--substate")
    parser.add_argument("--run-state")
    parser.add_argument("--next-action", required=True)
    parser.add_argument("--evidence", required=True)
    parser.add_argument("--last-outcome")
    parser.add_argument("--repo", dest="repos", action="append", help="ensure one repository record; repeatable")
    parser.add_argument("--repository-json", action="append", default=[], help="upsert one complete repository JSON object")
    parser.add_argument("--base-branch")
    parser.add_argument("--feature-branch")
    parser.add_argument("--deploy-target")
    parser.add_argument("--pr-json", type=Path, help="scratch PR object/list for repository-bound source delivery proof; not close authorization")
    parser.add_argument("--pr-number", type=int)
    parser.add_argument("--pr-url")
    parser.add_argument("--pr-state")
    parser.add_argument("--pr-ci")
    parser.add_argument("--pr-task-link")
    parser.add_argument("--pull-request-json", action="append", default=[], help="upsert JSON with repository plus canonical PR fields")
    parser.add_argument("--resume-prompt")
    parser.add_argument("--transition-note")
    parser.add_argument("--timestamp", default=timestamp())
    return parser


def ensure_repository(metadata: dict[str, Any], name: str) -> dict[str, Any]:
    for repository in metadata["repositories"]:
        if repository["name"] == name:
            return repository
    repository = {
        "name": name,
        "baseBranch": None,
        "featureBranch": None,
        "deployTarget": None,
        "pullRequests": [],
    }
    metadata["repositories"].append(repository)
    return repository


def upsert_pull_request(repository: dict[str, Any], pull_request: dict[str, Any]) -> None:
    for index, existing in enumerate(repository["pullRequests"]):
        if (pull_request["url"] and existing["url"] == pull_request["url"]) or (
            pull_request["number"] and existing["number"] == pull_request["number"]
        ):
            repository["pullRequests"][index] = pull_request
            return
    repository["pullRequests"].append(pull_request)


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


def main() -> int:
    args = build_parser().parse_args()
    if not args.phase:
        parse_transition(args)  # Raw legacy tuple syntax, never v3 phase presets.
    try:
        args.pr_metadata = load_pr_items(args.pr_json)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    kanban_path = resolve_kanban_path(args.path).resolve()
    from task_resource_fence import admission, invalidate
    workspace = find_harness_workspace(kanban_path)
    with admission(workspace):
        invalidate(workspace, kanban_path.parent if (kanban_path.parent / "checklist.md").is_file() else None)
        try:
            with task_writer(kanban_path.parent):
                return apply_transition(args, kanban_path)
        except (ValueError, OSError) as error:
            raise SystemExit(str(error)) from error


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


def apply_transition(args, kanban_path) -> int:
    metadata = read_metadata(kanban_path)
    explicit = metadata["schemaVersion"] == 3
    if explicit:
        if not args.phase or any((args.lane, args.substate, args.run_state)):
            raise SystemExit("Schema-v3 requires an explicit phase, never a lane/substate/run-state tuple")
        transition = Transition(metadata["currentLane"], metadata["substate"],
                                (metadata.get("scheduler") or {}).get("runState"))
    else:
        transition = parse_transition(args)
    if metadata["schemaVersion"] == 2 and args.phase == "validation-failed":
        from local_validation import current_observations
        current = current_observations(metadata["localValidation"])
        if not any(o["outcome"] != "passed" for o in current.values()):
            raise SystemExit("Record the actual local outcome through task-check; a phase declaration cannot invent check evidence")
        transition = Transition("QA", "Running", "running")
    guarded_delivery = metadata["schemaVersion"] in (2, 3) and args.phase in {"done", "runner-merge-pending"}
    if guarded_delivery:
        from local_validation import delivery_reasons
        proof = bind_delivery_pr_items(metadata["repositories"], args.pr_metadata) if args.pr_json else None
        reasons = delivery_reasons(metadata, kanban_path.parent, scope="merge-close", pr_metadata=proof)
        if reasons:
            raise SystemExit("Delivery declaration refused: " + "; ".join(reasons))
    previous_lane = metadata["currentLane"]
    previous_state = (previous_lane, metadata["substate"], (metadata.get("scheduler") or {}).get("runState"))
    declaration = (transition.lane, transition.substate, transition.run_state)
    status = status_of(kanban_path.with_name("checklist.md").read_text())
    if not explicit:
        validate_declaration(metadata, declaration, status)
    elif not args.phase:
        raise SystemExit("Schema-v3 writes require explicit --phase, never a lane/substate/run-state tuple")
    at = canonical_timestamp(args.timestamp)
    if not explicit and args.phase in {"implementation", "coding"}:
        # New execution facts may not reinterpret wall-clock input as UTC.
        implementation_instant(args.timestamp)
        metadata["implementationStartedAt"] = first_implementation_start(metadata, at)
    outcome = normalize_single_line(args.last_outcome or args.evidence)

    metadata["lastUpdated"] = at
    if explicit:
        if args.phase in CHECKPOINT_PHASES:
            if args.condition != "working" and not (args.reason and args.reason.strip()):
                raise SystemExit("Blocked/operator condition requires --reason")
            explanation = args.evidence if args.condition == "working" else f"{args.evidence}\nWork condition reason: {args.reason}"
            declare_phase(metadata, args.phase, args.condition, status, at, args.next_action, explanation)
        elif status in {"✅ Done", "❌ Cancelled"}:
            raise SystemExit("Terminal tasks require lifecycle tooling")
        # Legacy lifecycle names are explanation/delivery requests in v3, not
        # phase or process facts. Native owns settlement. T1110 owns close.
    else:
        metadata["currentLane"] = transition.lane
        metadata["substate"] = transition.substate
        scheduler = metadata["scheduler"] if isinstance(metadata["scheduler"], dict) else empty_scheduler()
        scheduler["runState"] = transition.run_state
        scheduler["lastHeartbeat"] = at
        scheduler["lastOutcome"] = outcome
        metadata["scheduler"] = scheduler
    metadata["handoffNextAction"] = args.next_action
    if not (explicit and args.phase in CHECKPOINT_PHASES):
        metadata["handoffEvidence"] = args.evidence
    if args.resume_prompt:
        metadata["handoffResumePrompt"] = args.resume_prompt

    for name in args.repos or []:
        ensure_repository(metadata, name)
    for raw in args.repository_json:
        repository = normalize_repository(json.loads(raw), new_values=True)
        current = ensure_repository(metadata, repository["name"])
        current.update(repository)

    for field, value in (("baseBranch", args.base_branch), ("featureBranch", args.feature_branch), ("deployTarget", args.deploy_target)):
        if value is not None:
            repository_machine_value(value, field)
    scalar_repo_fields = any(value is not None for value in (args.base_branch, args.feature_branch, args.deploy_target))
    scalar_pr_fields = any((args.pr_number, args.pr_url, args.pr_state, args.pr_ci, args.pr_task_link))
    target_name = args.repos[0] if args.repos and len(args.repos) == 1 else None
    if (scalar_repo_fields or scalar_pr_fields) and target_name is None and len(metadata["repositories"]) == 1:
        target_name = metadata["repositories"][0]["name"]
    if scalar_repo_fields or scalar_pr_fields:
        if target_name is None:
            raise SystemExit("scalar branch/PR flags require exactly one --repo target")
        target = ensure_repository(metadata, target_name)
        if args.base_branch:
            target["baseBranch"] = args.base_branch
        if args.feature_branch:
            target["featureBranch"] = args.feature_branch
        if args.deploy_target:
            target["deployTarget"] = args.deploy_target
        if scalar_pr_fields:
            url_number = PR_URL_RE.fullmatch(args.pr_url or "")
            number = args.pr_number or (int(url_number.group(1)) if url_number else None)
            upsert_pull_request(target, normalize_pull_request({
                "number": number,
                "url": args.pr_url,
                "state": args.pr_state,
                "ci": args.pr_ci,
                "taskLink": args.pr_task_link,
            }))

    for raw in args.pull_request_json:
        value = json.loads(raw)
        if not isinstance(value, dict) or "repository" not in value:
            raise SystemExit("pull-request JSON requires a repository field")
        repository_name = value.pop("repository")
        if not isinstance(repository_name, str) or not repository_name:
            raise SystemExit("pull-request repository must be non-empty")
        upsert_pull_request(ensure_repository(metadata, repository_name), normalize_pull_request(value))

    if args.phase == "runner-merge-pending" or transition.substate == "Runner merge pending":
        mark_runner_merge_pending_requests(metadata)

    note = normalize_single_line(args.transition_note or outcome)
    if not explicit and previous_state != declaration:
        metadata["transitions"].append({
            "at": at,
            "phase": args.phase,
            "fromLane": previous_lane,
            "toLane": transition.lane,
            "reason": note,
        })
    # Recheck supplied repository/PR facts as well as the original snapshot.
    if explicit:
        validate_metadata(metadata, status)
    else:
        validate_declaration(metadata, declaration, status_of(kanban_path.with_name("checklist.md").read_text()))
    if guarded_delivery:
        # Scalar/JSON upserts cannot rebind proof after its original assessment.
        proof = bind_delivery_pr_items(metadata["repositories"], args.pr_metadata) if args.pr_json else None
        reasons = delivery_reasons(metadata, kanban_path.parent, scope="merge-close", pr_metadata=proof)
        if reasons:
            raise SystemExit("Delivery declaration refused: " + "; ".join(reasons))
    write_metadata(kanban_path, metadata)
    if transition.lane == "Done" and transition.substate == "Complete":
        sync_index_row_on_done(kanban_path)
    print(
        f"updated {kanban_path}: {format_lane(previous_lane)} -> "
        f"{format_lane(metadata['currentLane'])} / {metadata['substate']} "
        f"({(metadata.get('scheduler') or {}).get('runState')})"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
