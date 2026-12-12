from __future__ import annotations

from collections.abc import Callable
from dataclasses import dataclass
from datetime import datetime
import json
import re
import shlex
from typing import Any

PR_URL_RE = re.compile(r"^https://github\.com/[^/\s?#]+/[^/\s?#]+/pull/([0-9]+)$")


def normalize_single_line(value: str | None) -> str:
    return " ".join((value or "").split())


def format_lane(value: str | None) -> str:
    return {"Coding": "Implementation", "QA": "Validation", "Review/PR": "Delivery", "Integrate": "Delivery"}.get(value, value or "Implementation")


def normalize_pull_request(raw: Any) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("pull-request JSON must be an object")
    expected = {"number", "url", "state", "ci", "taskLink"}
    if not expected <= set(raw):
        raise SystemExit(f"pull-request JSON requires keys {sorted(expected)}")
    number = raw["number"]
    if number is not None and (not isinstance(number, int) or number < 1):
        raise SystemExit("pull-request number must be a positive integer or null")
    url = raw["url"]
    if url is not None and (not isinstance(url, str) or not PR_URL_RE.fullmatch(url)):
        raise SystemExit("pull-request URL must be a canonical GitHub PR URL or null")
    return dict(raw)


def repository_machine_value(value: Any, field: str) -> Any:
    sentinels = {"", "none", "n/a", "na", "pending", "not applicable", "unknown"}
    if value is not None and (not isinstance(value, str) or value.strip().lower() in sentinels):
        raise SystemExit(f"repository {field} must be an identifier or JSON null, not a prose sentinel")
    return value


def normalize_repository(raw: Any, *, new_values: bool = False) -> dict[str, Any]:
    if not isinstance(raw, dict):
        raise SystemExit("repository JSON must be an object")
    expected = {"name", "baseBranch", "featureBranch", "deployTarget", "pullRequests"}
    if not expected <= set(raw):
        raise SystemExit(f"repository JSON requires keys {sorted(expected)}")
    if not isinstance(raw["name"], str) or not raw["name"].strip():
        raise SystemExit("repository name must be non-empty")
    if not isinstance(raw["pullRequests"], list):
        raise SystemExit("repository pullRequests must be an array")
    if new_values:
        for field in ("baseBranch", "featureBranch", "deployTarget"):
            repository_machine_value(raw[field], field)
    return {
        **raw,
        "pullRequests": [normalize_pull_request(item) for item in raw["pullRequests"]],
    }


def omit_legacy_scheduler_deadline(metadata: dict[str, Any]) -> None:
    scheduler = metadata.get("scheduler")
    if isinstance(scheduler, dict):
        current_scheduler = dict(scheduler)
        current_scheduler.pop("deadline", None)
        metadata["scheduler"] = current_scheduler


def normalize_metadata(raw: Any, *, validate: Callable[..., None], profile: str = "strict", bookkeeping: bool = False) -> dict[str, Any]:
    if not isinstance(raw, dict) or raw.get("schemaVersion") != 1:
        raise SystemExit(
            "kanban.json is malformed or not schemaVersion 1; "
            "run pivan-harness kanban-json-validate for diagnostics"
        )
    try:
        validate(raw, profile=profile)
    except (ValueError, TypeError) as error:
        raise SystemExit(f"kanban.json schema validation failed: {error}") from error
    metadata = dict(raw)
    if not bookkeeping:
        omit_legacy_scheduler_deadline(metadata)
    return metadata


def pull_request_identity(pull_request: dict[str, Any]) -> tuple[int, str | None]:
    number, url = pull_request.get("number"), pull_request.get("url")
    if number is not None and (type(number) is not int or number < 1):
        raise SystemExit("pull-request identity number must be a positive integer")
    url_match = PR_URL_RE.fullmatch(url) if isinstance(url, str) else None
    if url is not None and (url_match is None or int(url_match.group(1)) < 1):
        raise SystemExit("pull-request identity URL must be a canonical GitHub PR URL with a positive number")
    url_number = int(url_match.group(1)) if url_match else None
    if number is None and url_number is None:
        raise SystemExit("pull-request identity required: supply --pr-number or --pr-url (number or url in JSON)")
    if number is not None and url_number is not None and number != url_number:
        raise SystemExit("conflicting pull-request identity: number does not agree with URL")
    return number if number is not None else url_number, url


def matching_pull_request_indexes(repository: dict[str, Any], pull_request: dict[str, Any]) -> list[int]:
    number, url = pull_request_identity(pull_request)
    matches = []
    for index, existing in enumerate(repository["pullRequests"]):
        existing_url = existing.get("url")
        url_match = PR_URL_RE.fullmatch(existing_url) if isinstance(existing_url, str) else None
        if (existing.get("number") == number or (url is not None and existing_url == url)
                or (url_match is not None and int(url_match.group(1)) == number)):
            existing_number, _ = pull_request_identity(existing)
            if existing_number != number or (url is not None and existing_url is not None and url != existing_url):
                raise SystemExit("conflicting pull-request identity: supplied identity contradicts the existing PR")
            matches.append(index)
    if len(matches) > 1:
        raise SystemExit("ambiguous pull-request identity: multiple matching PR records in the selected repository")
    return matches


def upsert_pull_request(repository: dict[str, Any], pull_request: dict[str, Any]) -> dict[str, Any]:
    matches = matching_pull_request_indexes(repository, pull_request)
    if matches:
        index = matches[0]
        merged = {**repository["pullRequests"][index], **pull_request}
        repository["pullRequests"][index] = merged
        return merged
    complete = {**dict.fromkeys(("number", "url", "state", "ci", "taskLink")), **pull_request}
    repository["pullRequests"].append(complete)
    return complete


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
OPERATIONAL_PHASES = {"needs-operator", "runner-merge-pending", "ci-failed", "validation-failed", "blocked", "done"}
TIMESTAMP_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:Z|[+-]\d{2}:\d{2})$")


class TransitionRefusal(RuntimeError):
    pass


@dataclass(frozen=True)
class Transition:
    lane: str
    substate: str
    run_state: str | None


@dataclass(frozen=True)
class TransitionRequest:
    next_action: str
    evidence: str
    timestamp: str
    bookkeeping: bool = False
    phase: str | None = None
    lane: str | None = None
    substate: str | None = None
    run_state: str | None = None
    last_outcome: str | None = None
    repos: tuple[str, ...] = ()
    repository_json: tuple[str, ...] = ()
    base_branch: str | None = None
    feature_branch: str | None = None
    deploy_target: str | None = None
    pr_number: int | None = None
    pr_url: str | None = None
    pr_state: str | None = None
    pr_ci: str | None = None
    pr_task_link: str | None = None
    pull_request_json: tuple[str, ...] = ()
    resume_prompt: str | None = None
    transition_note: str | None = None


def select_transition(request: TransitionRequest) -> Transition | None:
    if request.bookkeeping:
        return None
    if request.phase:
        lane, substate, run_state = PHASE_DEFAULTS[request.phase]
    else:
        lane, substate, run_state = request.lane, request.substate, request.run_state
    missing = [name for name, value in (("lane", lane), ("substate", substate), ("run-state", run_state)) if not value]
    if missing:
        raise TransitionRefusal(f"missing required transition field(s): {', '.join(missing)}; "
                         "execution requires --phase or --lane, --substate and --run-state; "
                         "use --bookkeeping only for descriptive same-lane reaffirmation")
    return Transition(lane=lane, substate=substate, run_state=run_state)


def canonical_timestamp(value: str) -> str:
    if TIMESTAMP_RE.fullmatch(value):
        return value
    if re.fullmatch(r"\d{4}-\d{2}-\d{2} \d{2}:\d{2}", value):
        return value.replace(" ", "T") + ":00Z"
    raise TransitionRefusal(f"timestamp must be ISO-8601 with timezone, got {value!r}")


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
        raise TransitionRefusal(f"{flag} requires valid JSON: {error}") from error


def ensure_repository(metadata: dict[str, Any], name: str, branch: str | None = None) -> dict[str, Any]:
    rows = [row for row in metadata["repositories"] if row["name"] == name]
    matches = [row for row in rows if branch is None or row.get("featureBranch") == branch]
    if not matches and len(rows) == 1 and rows[0].get("featureBranch") is None:
        matches = rows
    if branch is not None and len(matches) > 1:
        raise TransitionRefusal("ambiguous repository allocation; reconcile duplicate name/branch rows")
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


def implementation_instant(value):
    if not isinstance(value, str) or not TIMESTAMP_RE.fullmatch(value):
        raise TransitionRefusal("implementationStartedAt requires a timestamp with timezone")
    try:
        return datetime.fromisoformat(value.replace("Z", "+00:00"))
    except ValueError as error:
        raise TransitionRefusal("implementationStartedAt requires a valid calendar instant") from error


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
                raise TransitionRefusal("Contradictory legacy implementation evidence; review before proceeding")
            if implementation_instant(entry.get("at")) > launch:
                raise TransitionRefusal("Legacy implementation start is after this launch")
            candidates.append(entry["at"])
        first = min(candidates, key=implementation_instant)
        for entry in metadata["transitions"]:
            if entry.get("toLane") == "Done" or entry.get("fromLane") == "Done":
                first_at = implementation_instant(first)
                boundary = implementation_instant(entry.get("at"))
                if first_at > boundary or (entry.get("fromLane") == "Done" and entry.get("toLane") != "Done" and first_at == boundary):
                    raise TransitionRefusal("Legacy reopened history does not establish an original implementation start before completion")
    if implementation_instant(first) > launch:
        raise TransitionRefusal("Preserved implementation start is after this launch")
    return first


def resolve_transition(metadata: dict[str, Any], request: TransitionRequest,
                       transition: Transition | None) -> tuple[Transition, str]:
    previous_lane = metadata["currentLane"]
    if request.phase in OPERATIONAL_PHASES:
        transition = Transition(previous_lane, transition.substate, transition.run_state)
    at = canonical_timestamp(request.timestamp)
    if request.bookkeeping:
        if (request.lane is not None and request.lane != previous_lane) or (
                request.substate is not None and request.substate != metadata["substate"]):
            raise TransitionRefusal("--bookkeeping must reaffirm the existing lane/substate; use an explicit execution transition for movement")
        if previous_lane != "Done" and (previous_lane == "Cancelled" or metadata["substate"] in {"Complete", "Done evidence pending"}):
            raise TransitionRefusal("--bookkeeping cannot reaffirm terminalization; use the canonical terminal verifier/finalizer")
        transition = Transition(previous_lane, metadata["substate"], None)
    return transition, at


def update_repositories(metadata: dict[str, Any], request: TransitionRequest) -> None:
    for name in request.repos:
        ensure_repository(metadata, name)
    for raw in request.repository_json:
        repository = normalize_repository(parse_json_option(raw, "--repository-json"), new_values=True)
        if (repository.get("featureBranch") is None
                and sum(row["name"] == repository["name"] for row in metadata["repositories"]) > 1):
            raise TransitionRefusal("multiple repository allocations; repository JSON requires featureBranch")
        current = ensure_repository(metadata, repository["name"], repository.get("featureBranch"))
        retained = {"pullRequests": list(current["pullRequests"])}
        replacement = []
        seen = set()
        for incoming in repository["pullRequests"]:
            number, _ = pull_request_identity(incoming)
            if number in seen:
                raise TransitionRefusal("ambiguous pull-request identity: duplicate PR in replacement repository list")
            seen.add(number)
            replacement.append(upsert_pull_request(retained, incoming))
        repository["pullRequests"] = replacement
        current.update(repository)

    for field, value in (("baseBranch", request.base_branch), ("featureBranch", request.feature_branch), ("deployTarget", request.deploy_target)):
        if value is not None:
            repository_machine_value(value, field)
    scalar_repo_fields = any(value is not None for value in (request.base_branch, request.feature_branch, request.deploy_target))
    scalar_pr_fields = any(value is not None for value in (request.pr_number, request.pr_url, request.pr_state, request.pr_ci, request.pr_task_link))
    target_name = request.repos[0] if request.repos and len(request.repos) == 1 else None
    if (scalar_repo_fields or scalar_pr_fields) and target_name is None and len(metadata["repositories"]) == 1:
        target_name = metadata["repositories"][0]["name"]
    if scalar_repo_fields or scalar_pr_fields:
        if target_name is None:
            raise TransitionRefusal("scalar branch/PR flags require exactly one --repo target")
        if not request.feature_branch and sum(row["name"] == target_name for row in metadata["repositories"]) > 1:
            raise TransitionRefusal("multiple repository allocations; scalar branch/PR updates require --feature-branch <literal-branch>")
        target = ensure_repository(metadata, target_name, request.feature_branch)
        if request.base_branch:
            target["baseBranch"] = request.base_branch
        if request.feature_branch:
            target["featureBranch"] = request.feature_branch
        if request.deploy_target:
            target["deployTarget"] = request.deploy_target
        if scalar_pr_fields:
            patch = {key: value for key, value in (
                ("number", request.pr_number), ("url", request.pr_url), ("state", request.pr_state),
                ("ci", request.pr_ci), ("taskLink", request.pr_task_link),
            ) if value is not None}
            number, _ = pull_request_identity(patch)
            patch.setdefault("number", number)
            upsert_pull_request(target, patch)

    for raw in request.pull_request_json:
        value = parse_json_option(raw, "--pull-request-json")
        if not isinstance(value, dict) or "repository" not in value:
            raise TransitionRefusal("pull-request JSON requires a repository field")
        repository_name = value.pop("repository")
        if not isinstance(repository_name, str) or not repository_name:
            raise TransitionRefusal("pull-request repository must be non-empty")
        branch = value.pop("featureBranch", None)
        if branch is None and sum(row["name"] == repository_name for row in metadata["repositories"]) > 1:
            raise TransitionRefusal("multiple repository allocations; pull-request JSON requires featureBranch")
        if branch is not None:
            repository_machine_value(branch, "featureBranch")
        upsert_pull_request(ensure_repository(metadata, repository_name, branch), normalize_pull_request(value))


def update_transition_fields(metadata: dict[str, Any], request: TransitionRequest,
                             transition: Transition, at: str) -> None:
    previous_lane = metadata["currentLane"]
    if request.phase in {"implementation", "coding"}:
        implementation_instant(request.timestamp)
        metadata["implementationStartedAt"] = first_implementation_start(metadata, at)
    outcome = normalize_single_line(request.last_outcome or request.evidence)

    metadata["lastUpdated"] = at
    metadata["currentLane"] = transition.lane
    metadata["substate"] = transition.substate
    if not request.bookkeeping:
        scheduler = metadata["scheduler"] if isinstance(metadata["scheduler"], dict) else empty_scheduler()
        scheduler["runState"] = transition.run_state
        scheduler["lastHeartbeat"] = at
        scheduler["lastOutcome"] = outcome
        metadata["scheduler"] = scheduler
    metadata["handoffNextAction"] = request.next_action
    if request.bookkeeping and previous_lane == "Done" and metadata["handoffEvidence"]:
        metadata["handoffEvidence"] += "\n" + request.evidence
    else:
        metadata["handoffEvidence"] = request.evidence
    if request.resume_prompt:
        metadata["handoffResumePrompt"] = request.resume_prompt

    update_repositories(metadata, request)

    if not request.bookkeeping and transition.substate == "Runner merge pending":
        mark_runner_merge_pending_requests(metadata)

    note = normalize_single_line(request.transition_note or outcome)
    if request.bookkeeping and previous_lane == "Done":
        note = "bookkeeping — " + note
    metadata["transitions"].append({
        "at": at,
        "phase": request.phase,
        "fromLane": previous_lane,
        "toLane": transition.lane,
        "reason": note,
    })
