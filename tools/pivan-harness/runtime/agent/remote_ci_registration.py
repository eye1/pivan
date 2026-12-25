from __future__ import annotations

from collections.abc import Iterator
from contextlib import contextmanager
import importlib.util
import json
import os
from pathlib import Path
import sys
import time
from typing import Any

import kanban_schema
from kanban_schema import kanban_requires_hosted_ci_gate
from kanban_schema_runtime import validate as validate_schema, validator_for
import remote_ci_attempts as attempts
import remote_ci_observation as observation
import remote_ci_receipt_compat as records
from remote_ci_receipt_compat import (
    first_nonempty, receipt_is_adverse, repository_equal, request_target_branch, required_check_failed,
    retired_request_identity, run_terminal_success, workflow_equal,
)
from task_scratch import WORKSPACE_SCRATCH_DIR

_VALIDATOR_CACHE = None


def selected_validator():
    global _VALIDATOR_CACHE
    own_root = Path(__file__).resolve().parents[1]
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", own_root)).resolve()
    module_path = (runtime_root / "agent" / "kanban_schema.py").resolve()
    if runtime_root == own_root and module_path == Path(kanban_schema.__file__).resolve():
        _VALIDATOR_CACHE = None
        return validate_schema
    identity = runtime_root, module_path
    if _VALIDATOR_CACHE is not None and _VALIDATOR_CACHE[0] == identity:
        return _VALIDATOR_CACHE[1]
    _VALIDATOR_CACHE = None
    spec = importlib.util.spec_from_file_location("selected_kanban_schema_for_remote_ci", module_path)
    if spec is None or spec.loader is None:
        raise records.RecordRefusal(f"could not load validator at {module_path}")
    module = importlib.util.module_from_spec(spec)
    previous = sys.modules.get(spec.name)
    sys.modules[spec.name] = module
    try:
        spec.loader.exec_module(module)
        validate = validator_for(module)
    except BaseException:
        if previous is None:
            sys.modules.pop(spec.name, None)
        else:
            sys.modules[spec.name] = previous
        raise
    _VALIDATOR_CACHE = identity, validate
    return validate


def resolve_kanban(path: Path) -> Path:
    if path.is_file():
        if path.name != "kanban.json":
            raise records.RecordRefusal(f"expected kanban.json or task directory, got {path}")
        return path
    candidate = path / "kanban.json"
    if candidate.is_file():
        return candidate
    raise records.RecordRefusal(f"missing existing kanban.json under {path}; remote CI enrollment is Kanban-only")


def atomic_write_if_changed(path: Path, original_text: str, metadata: dict[str, Any], *, observation_only: bool = False,
                            expected_identity: tuple[int, int] | None = None) -> bool:
    import task_completion
    identity = path.parent.stat(follow_symlinks=False)
    identity = expected_identity or (identity.st_dev, identity.st_ino)
    from git_mutation_lock import COMMAND, kanban_writer
    with kanban_writer(path.parent, wait=COMMAND):
        task_completion.unchanged(path.parent, {}, identity=identity)
        current_bytes = task_completion.read_regular(path)
        current_text = current_bytes.decode("utf-8")
        if current_text != original_text:
            original, current = json.loads(original_text), json.loads(current_text)
            if (not observation_only or not task_completion.close_delta_only(original, current)
                    or {k: v for k, v in metadata.items() if k != "remoteCi"}
                    != {k: v for k, v in original.items() if k != "remoteCi"}):
                raise records.RecordRefusal(f"refusing to overwrite concurrently changed kanban.json: {path}")
            metadata = {**current, "remoteCi": metadata["remoteCi"]}
        rendered = json.dumps(metadata, indent=2, ensure_ascii=False) + "\n"
        task_completion.unchanged(path.parent, {}, identity=identity)
        try:
            return task_completion.replace(path, current_bytes, rendered)
        except ValueError as error:
            raise records.RecordRefusal(f"refusing to overwrite concurrently changed kanban.json: {path}") from error


def enrollment_workflow(left: dict[str, Any], right: dict[str, Any], repository: dict[str, Any]) -> dict[str, Any] | None:
    merged, needs_provider = records.merge_workflow_identity(left, right)
    if not needs_provider:
        return merged
    try:
        raw = observation.gh_json(["api", f"repos/{repository['owner']}/{repository['name']}/actions/workflows?per_page=100&page=1"])
        return merged if records.provider_binds_workflow_identity(raw, left, right) else None
    except (RuntimeError, KeyError, TypeError, ValueError):
        return None


def enroll_base_request(active: list[dict[str, Any]], request: dict[str, Any], *,
                        canonical_identity: tuple[str, str, str, str] | None = None) -> dict[str, Any]:
    if request.get("kind") != "base":
        return records.feature_enrollment(active, request)
    for existing in records.base_enrollment_candidates(active, request, canonical_identity):
        workflow = enrollment_workflow(existing["workflow"], request["workflow"], request["repository"])
        if workflow is None:
            continue
        records.merge_base_enrollment(existing, request, workflow)
        return existing
    active.append(request)
    return request


def enroll_request(metadata: dict[str, Any], request: dict[str, Any], *, kanban_path: Path | None = None) -> tuple[dict[str, Any], bool]:
    remote = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    active = remote["activeRequests"]
    canonical_identity = records.task_identity(kanban_path) if kanban_path is not None else None
    count = len(active)
    chosen = enroll_base_request(active, request, canonical_identity=canonical_identity)
    if len(active) > count:
        retired_id = retired_request_id(chosen, remote["runHistory"], metadata)
        if retired_id is not None:
            active.pop()
            return {**chosen, "requestId": retired_id}, True
    return chosen, False


def retired_request_id(request: dict[str, Any], history: list[dict[str, Any]],
                       metadata: dict[str, Any]) -> str | None:
    for index, entry in enumerate(history):
        if not isinstance(entry, dict) or entry.get("status") != "completed" or entry.get("conclusion") != "success":
            continue
        if (entry.get("epicId") != request.get("epicId") or entry.get("taskId") != request.get("taskId")
            or not repository_equal(entry.get("repository"), request.get("repository"))):
            continue
        identity = retired_request_identity(request, entry, history, enrollment_workflow)
        if identity is None or not workflow_equal(identity.get("workflow"), entry.get("workflow")):
            continue
        rid = identity["requestId"]
        if request.get("kind") == "feature" and entry.get("branch") != request_target_branch(request):
            if success_history_supersedes_feature(metadata, identity, history):
                return rid
            continue
        if entry.get("branch") != request_target_branch(request):
            continue
        failures = [(i, item) for i, item in enumerate(history) if rid in (item.get("requestIds") or [])
                    and receipt_is_adverse(item)]
        failures = scoped_retained_failures(request, entry, failures)
        if any(i >= index or not history_success_covers_failure(item, entry, {rid},
                   {request_target_branch(request)}, request.get("requiredChecks") or [],
                   witnesses=[item for _, item in failures]) for i, item in failures):
            continue
        try:
            if entry.get("headSha") == request.get("requiredSha") and observation.alarm_outcome_passed(
                request, entry, entry.get("checks") or [], [item for _, item in failures]
            )[0]:
                return rid
            if not failures:
                identity["requestId"] = rid
                action, _, proof = observation.observe_request(identity)
                receipts = proof if isinstance(proof, list) else [proof]
                if action == "success-cleared" and any(isinstance(item, dict) and item.get("runId") == entry.get("runId") for item in receipts):
                    return rid
            elif observation.alarm_outcome_passed(request, entry, entry.get("checks") or [], [item for _, item in failures])[0]:
                return rid
        except (RuntimeError, KeyError, TypeError, ValueError):
            continue
    return None


def upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    with operation_lock(kanban_path):
        return _upsert_request(kanban_path, request)


@observation.provider_cached
def _upsert_request(kanban_path: Path, request: dict[str, Any]) -> dict[str, Any]:
    target = kanban_path.parent.stat(follow_symlinks=False)
    target_identity = target.st_dev, target.st_ino
    original_text = kanban_path.read_text()
    metadata = json.loads(original_text)
    selected_validator()(metadata, profile="active")
    remote_ci = metadata.setdefault("remoteCi", {"activeRequests": [], "runHistory": []})
    if not {"activeRequests", "runHistory"} <= set(remote_ci):
        raise records.RecordRefusal("existing remoteCi domain is malformed; run kanban-json-validate for diagnostics")
    active = remote_ci["activeRequests"]
    if not isinstance(active, list):
        raise records.RecordRefusal("remoteCi.activeRequests must be an array")
    request, retired = enroll_request(metadata, request, kanban_path=kanban_path)
    if retired:
        current_target = kanban_path.parent.stat(follow_symlinks=False)
        if (current_target.st_dev, current_target.st_ino) != target_identity:
            raise records.RecordRefusal("refusing retired enrollment receipt: task directory changed during registration")
        if kanban_path.read_text() != original_text:
            raise records.RecordRefusal(f"refusing to overwrite concurrently changed kanban.json: {kanban_path}")
        return {"changed": False, "requestId": request["requestId"], "kanban": str(kanban_path), "resolved": True}
    if request.get("kind") == "base":
        active[:], _ = remove_superseded_feature_requests(metadata, active, remote_ci["runHistory"])
    active.sort(key=lambda item: item.get("requestId", "") if isinstance(item, dict) else "")
    selected_validator()(metadata, profile="active")
    with operation_lock(kanban_path, name="remote-ci-control.lock"):
        changed = atomic_write_if_changed(kanban_path, original_text, metadata, expected_identity=target_identity)
    return {"changed": changed, "requestId": request["requestId"], "kanban": str(kanban_path)}


def register(*, task: Path, repository: str, kind: str, repo_label: str | None,
             workflow: dict[str, str | None], required_checks: list[str], target_branch: str | None,
             target_ref: str, required_sha: str, pr_number: int | None, pr_url: str | None,
             registered_at: str, state: str) -> dict[str, Any]:
    kanban_path = resolve_kanban(task).resolve()
    records.task_identity(kanban_path)
    if not required_sha.strip():
        raise records.RecordRefusal("required SHA is missing; refusing to invent revision attribution")
    metadata = json.loads(kanban_path.read_text())
    selected_validator()(metadata, profile="active")
    request = None
    if kanban_requires_hosted_ci_gate(metadata):
        owner, name = records.split_repository(repository)
        request = records.build_request(
            kanban_path=kanban_path, owner=owner, name=name, repo_label=repo_label, kind=kind,
            workflow=workflow, required_checks=required_checks, target_branch=target_branch,
            target_ref=target_ref, required_sha=required_sha,
            pull_request={"number": pr_number, "url": pr_url} if pr_number is not None or pr_url is not None else None,
            registered_at=registered_at, state=state,
        )
    import branch_health
    association = {"taskPath": str(kanban_path.parent), "pr": pr_number,
                   "prUrl": pr_url, "base": request_target_branch({"targetBranch": target_branch, "targetRef": target_ref}),
                   "revision": required_sha if kind == "base" else None,
                   "kind": "delivery" if pr_number else "requested-revision"}
    result = branch_health.register(kanban_path.parents[3], repository, association)
    if request is not None:
        result = upsert_request(kanban_path, request)
    return {**result, "kanban": str(kanban_path)}


def pr_items(path: Path) -> list[dict[str, Any]]:
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    return [item for item in items if isinstance(item, dict)]


def workflow_from_repo(repo_path: Path | None, workflow_name: str | None = None) -> dict[str, str | None]:
    if repo_path is None:
        return {"name": None, "path": None, "id": None}
    workflow_root = repo_path / ".github" / "workflows"
    if not workflow_root.is_dir():
        return {"name": None, "path": None, "id": None}
    candidates = []
    for workflow_path in sorted([*workflow_root.glob("*.yml"), *workflow_root.glob("*.yaml")]):
        name = None
        try:
            for line in workflow_path.read_text(encoding="utf-8").splitlines():
                stripped = line.strip()
                if stripped.startswith("name:"):
                    name = stripped.split(":", 1)[1].strip().strip('"\'') or None
                    break
        except OSError:
            pass
        if workflow_name is None or name == workflow_name:
            candidates.append({"name": name, "path": str(workflow_path.relative_to(repo_path)), "id": None})
    if len(candidates) == 1:
        return candidates[0]
    return {"name": workflow_name, "path": None, "id": None}


def workflow_from_pr(item: dict[str, Any], repo_path: Path | None) -> dict[str, str | None]:
    name = records.workflow_name_from_pr(item)
    workflow = workflow_from_repo(repo_path, name)
    if name:
        workflow["name"] = name
    return workflow


def enrolled_workflow_requests(kanban_path: Path, owner: str, name: str) -> Iterator[dict[str, Any]]:
    metadata = json.loads(kanban_path.read_text())
    remote_ci = metadata.get("remoteCi") if isinstance(metadata, dict) else None
    active = remote_ci.get("activeRequests") if isinstance(remote_ci, dict) else None
    for request in active if isinstance(active, list) else []:
        repository = request.get("repository") if isinstance(request, dict) else None
        workflow = request.get("workflow") if isinstance(request, dict) else None
        if (
            isinstance(repository, dict)
            and repository.get("owner") == owner
            and repository.get("name") == name
            and isinstance(workflow, dict)
            and any(workflow.get(key) for key in ("name", "path", "id"))
        ):
            yield request


def has_enrolled_workflow(kanban_path: Path, owner: str, name: str) -> bool:
    return any(enrolled_workflow_requests(kanban_path, owner, name))


def enrolled_pr_contract(
    kanban_path: Path,
    owner: str,
    name: str,
    *, pull_request: dict[str, Any],
) -> tuple[dict[str, str | None], list[str]] | None:
    contracts = []
    for request in enrolled_workflow_requests(kanban_path, owner, name):
        if records.pull_request_equal(request.get("pullRequest"), pull_request):
            checks = request.get("requiredChecks")
            contracts.append((dict(request["workflow"]), list(checks) if isinstance(checks, list) else []))
    if not contracts:
        return None
    workflow, checks = contracts[0]
    for candidate, required in contracts[1:]:
        merged = enrollment_workflow(workflow, candidate, {"owner": owner, "name": name})
        if merged is None:
            raise records.RecordRefusal("ambiguous enrolled PR workflows; supply explicit per-workflow enrollment")
        workflow, checks = merged, sorted(set(checks) | set(required))
    return workflow, checks


def success_history_supersedes_feature(metadata: dict[str, Any], feature: dict[str, Any], history: list[dict[str, Any]]) -> bool:
    proof_inputs = records.successful_receipt_candidate(metadata, feature, history)
    if proof_inputs is None:
        return False
    base_branch, failed_history = proof_inputs
    for success_index, entry in enumerate(history):
        if not records.successful_feature_receipt(entry, feature, base_branch):
            continue
        if not observation.alarm_outcome_passed(feature, entry, entry.get("checks") or [],
                                   [failed for _, failed in failed_history])[0]:
            continue
        if failed_history and not all(index < success_index and history_success_covers_failure(
            failed, entry, {feature["requestId"]}, {base_branch}, feature.get("requiredChecks") or [],
            witnesses=[failed for _, failed in failed_history]
        ) for index, failed in failed_history):
            continue
        return True
    return False


def history_success_covers_failure(failed: dict[str, Any], success: dict[str, Any], contracts: set[str],
                                  branches: set[str], checks: list[str], *,
                                  witnesses: list[dict[str, Any]] | None = None) -> bool:
    return (records.can_order_receipts(failed, success)
            and (success.get("runId") != failed.get("runId") or same_run_history_order(failed, success))
            and records.success_matches_contract(failed, success, contracts, branches)
            and observation.alarm_outcome_passed(
                {"repository": success.get("repository"), "workflow": success.get("workflow"),
                 "requiredChecks": checks, "targetBranch": success.get("branch"),
                 "kind": "base" if failed.get("branch") == success.get("branch") else "feature",
                 "requiredSha": failed.get("headSha")}, success, success.get("checks") or [],
                witnesses if witnesses is not None else [failed])[0]
            and not required_check_failed(success.get("checks") or []))


def same_run_history_order(failed: dict[str, Any], success: dict[str, Any]) -> bool:
    if attempts.attempt(success) is None:
        return False
    try:
        raw = attempts.provider_run(observation.gh_json, success["repository"], success)
        current = attempts.manifest(raw)
        if not attempts.same_jobs(success.get("checks") or [], attempts.jobs(observation.gh_json, success["repository"], raw)):
            return False
        original = attempts.associate(observation.gh_json, success["repository"], failed, current)
        return attempts.precedes(original, current)
    except (RuntimeError, KeyError, TypeError, ValueError):
        return False


def scoped_retained_failures(request: dict[str, Any], success: dict[str, Any],
                             failures: list[tuple[int, dict[str, Any]]]) -> list[tuple[int, dict[str, Any]]]:
    if not records.can_scope_retained_failures(request, success):
        return failures
    try:
        runs = observation.candidate_runs(request)
        provider = observation.retained_provider_run(request, success, runs)
        if provider is None or not run_terminal_success(provider):
            return failures
        scoped = []
        for index, failed in failures:
            witness = observation.retained_provider_run(request, failed, runs)
            if records.unrelated_retained_failure(request, failed, witness, provider, same_run_precedes=attempts.precedes):
                continue
            scoped.append((index, failed))
        return scoped
    except (RuntimeError, KeyError, TypeError, ValueError):
        return failures


def remove_superseded_feature_requests(
    metadata: dict[str, Any], active: list[Any], history: list[dict[str, Any]] | None = None
) -> tuple[list[Any], int]:
    base_requests = [request for request in active if isinstance(request, dict) and request.get("kind") == "base"]
    filtered: list[Any] = []
    removed = 0
    for request in active:
        if isinstance(request, dict) and request.get("kind") == "feature":
            if history is not None and success_history_supersedes_feature(metadata, request, history):
                removed += 1
                continue
            if records.feature_superseded_by_enrollment(request, base_requests):
                removed += 1
                continue
        filtered.append(request)
    return filtered, removed


def register_pr_json(*, task: Path, pr_json: Path, kind: str, repo_label: str | None,
                     repo_path: str | Path | None, registered_at: str | None, state: str) -> dict[str, Any] | list[dict[str, Any]]:
    kanban_path = resolve_kanban(task)
    repo_path = Path(repo_path).resolve() if repo_path else None
    outputs = []
    for item in pr_items(pr_json):
        owner, name = records.repository_from_pr_url(item.get("url"))
        import branch_health
        metadata = json.loads(kanban_path.read_text())
        selected_validator()(metadata, profile="active")
        association = {"taskPath": str(kanban_path.parent.resolve()), "pr": item.get("number"),
                       "prUrl": item.get("url"), "base": item.get("baseRefName"),
                       "revision": records.merge_commit_sha(item) if kind == "base" else None, "kind": "delivery"}
        enrollment = branch_health.register(kanban_path.resolve().parents[3], f"{owner}/{name}", association)
        if not kanban_requires_hosted_ci_gate(metadata):
            outputs.append({**enrollment, "kanban": str(kanban_path)})
            continue
        number = item.get("number") if isinstance(item.get("number"), int) else None
        if kind == "feature":
            target_branch = first_nonempty(item.get("headRefName"))
            required_sha = first_nonempty(item.get("headRefOid"), item.get("headSha"))
        else:
            target_branch = first_nonempty(item.get("baseRefName"))
            required_sha = records.merge_commit_sha(item)
        if not target_branch:
            raise records.RecordRefusal(f"missing {kind} branch in PR metadata for {item.get('url')}")
        workflow = workflow_from_pr(item, repo_path)
        required_checks = records.required_checks_from_pr(item)
        if not any(workflow.values()):
            existing_contract = enrolled_pr_contract(kanban_path, owner, name,
                pull_request={"number": number, "url": item.get("url")})
            if existing_contract is None:
                raise records.RecordRefusal("Repository monitoring enrolled; explicit hosted-CI gate still requires a provider-bound workflow contract")
            workflow, existing_checks = existing_contract
            if not required_checks:
                required_checks = existing_checks
        request = records.build_request(
            kanban_path=kanban_path,
            owner=owner,
            name=name,
            repo_label=repo_label,
            kind=kind,
            workflow=workflow,
            required_checks=required_checks,
            target_branch=target_branch,
            target_ref=f"refs/heads/{target_branch}",
            required_sha=required_sha or "",
            pull_request={"number": number, "url": item.get("url")},
            registered_at=registered_at or observation.now_iso(),
            state=state,
        )
        outputs.append(upsert_request(kanban_path, request))
    return outputs if len(outputs) != 1 else outputs[0]


class RemoteCiBusy(RuntimeError):

    def __init__(self, path: Path, name: str):
        super().__init__("remote CI operation already in progress; retry observation before mutation")
        self.path = path
        self.name = name

    def diagnostic(self) -> dict[str, str]:
        return {"outcome": "busy", "reason": "remote-ci-lock-held",
                "kanban": str(self.path), "lock": self.name}


@contextmanager
def operation_lock(path: Path, *, name: str = "remote-ci-operation.lock"):
    path = path.resolve()
    epic_id, _, task_id, _ = records.task_identity(path)
    from task_resource_fence import admission
    from task_scratch import no_symlink_components
    root = path.parents[3]
    with admission(root):
        scratch = root / WORKSPACE_SCRATCH_DIR / epic_id / task_id
        no_symlink_components(scratch, root)
        scratch.mkdir(parents=True, exist_ok=True)
        no_symlink_components(scratch, root)
        from git_mutation_lock import exclusive_lease
        with exclusive_lease(scratch / name, busy=lambda: RemoteCiBusy(path, name)):
            yield


def observe_workspace_result(root: Path, *, refresh_metadata: bool = False) -> dict[str, Any]:
    import branch_health
    started = time.monotonic()
    result = branch_health.observe(root, refresh_metadata=refresh_metadata)
    record_merged_change_sizes(root, budget_seconds=min(60.0, 165.0 - (time.monotonic() - started)))
    record_merged_ci_times(root, budget_seconds=min(60.0, 165.0 - (time.monotonic() - started)))
    return result


def record_merged_change_sizes(root: Path, budget_seconds: float = 60.0) -> None:
    if budget_seconds < 10:
        return
    try:
        import pr_change_size_record
        for outcome in pr_change_size_record.sweep_merged(root, budget_seconds=budget_seconds):
            pr_change_size_record.warn(outcome)
    except Exception as exc:
        print(f"WARNING: change-size sweep failed: {str(exc)[:200]}", file=sys.stderr)


def record_merged_ci_times(root: Path, *, budget_seconds: float) -> None:
    if budget_seconds < 10:
        return
    try:
        import pr_ci_time_record
        for outcome in pr_ci_time_record.sweep(root, budget_seconds=budget_seconds):
            for warning in outcome["warnings"]:
                print(f"WARNING: {warning}", file=sys.stderr)
    except (Exception, SystemExit) as exc:
        print(f"WARNING: PR CI time sweep failed: {str(exc)[:200]}", file=sys.stderr)
