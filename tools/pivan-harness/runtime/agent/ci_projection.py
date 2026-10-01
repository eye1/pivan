"""Provider fact normalization and effective coverage projection, not action authority.

Observation and delivery use remote_ci_evidence's one supersession policy.
Raw PR/history facts remain unchanged; prose and scheduler outcomes are absent.
"""
from __future__ import annotations
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any
import re
from remote_ci_evidence import effective_history, supersedes, failed as history_failed, PENDING

SUCCESSFUL_CHECK_CONCLUSIONS = {"success", "skipped", "neutral"}
PENDING_CHECK_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress", "expected"}
ACTIONS_RUN_RE = re.compile(r"/actions/runs/(\d+)(?:[/?#]|$)")

@dataclass(frozen=True)
class CheckRunRef:
    name: str
    run_id: str | None = None
    attempt: int | None = None


@dataclass
class PrState:
    number: str | None = None
    state: str | None = None
    merged: bool | None = None
    draft: bool = False
    review_decision: str | None = None
    body: str = ""
    url: str = ""
    head_ref_name: str | None = None
    head_ref_oid: str | None = None
    base_ref_name: str | None = None
    merge_commit: Any = None
    checks_failed: list[str] = field(default_factory=list)
    checks_pending: list[str] = field(default_factory=list)
    failed_check_runs: list[CheckRunRef] = field(default_factory=list)
    pending_check_runs: list[CheckRunRef] = field(default_factory=list)
    raw_item: dict[str, Any] = field(default_factory=dict)

    @property
    def open_unmerged(self) -> bool:
        state = (self.state or "").lower()
        if self.merged is True:
            return False
        if state == "open":
            return True
        if self.merged is False and state in {"closed", "merged"}:
            return True
        return False

    @property
    def approval_required(self) -> bool:
        decision = (self.review_decision or "").upper()
        return self.draft or decision in {"REVIEW_REQUIRED", "CHANGES_REQUESTED"}


def parse_actions_run_id(value: Any) -> str | None:
    match = ACTIONS_RUN_RE.search(str(value or ""))
    return match.group(1) if match else None


def normalize_check_conclusion(value: Any) -> str:
    return str(value or "").strip().lower()


def task_identity_from_path(path: Path) -> tuple[str | None, str | None]:
    task_dir = path.parent if path.name == "kanban.json" else path
    task_match = re.match(r"^(T(?!0000)[0-9]{4})-", task_dir.name)
    epic_match = re.match(r"^(E\d{4})-", task_dir.parent.name)
    return (epic_match.group(1) if epic_match else None, task_match.group(1) if task_match else None)


def repository_from_url(value: str) -> tuple[str | None, str | None]:
    match = re.search(r"github\.com/([^/]+)/([^/]+)/", value or "")
    if not match:
        return None, None
    return match.group(1), match.group(2).removesuffix(".git")


def expected_repository_for_pr(kanban_raw: dict[str, Any], pr: PrState) -> tuple[str | None, str | None]:
    owner, name = repository_from_url(pr.url)
    if name:
        return owner, name
    repositories = kanban_raw.get("repositories") if isinstance(kanban_raw.get("repositories"), list) else []
    matched: dict[str, Any] | None = None
    for repository in repositories:
        if not isinstance(repository, dict) or not isinstance(repository.get("pullRequests"), list):
            continue
        for item in repository["pullRequests"]:
            if not isinstance(item, dict):
                continue
            if pr.number is not None and str(item.get("number")) == pr.number:
                matched = repository
                break
        if matched is not None:
            break
    if matched is None and len(repositories) == 1 and isinstance(repositories[0], dict):
        matched = repositories[0]
    if matched is None:
        return None, None
    repo_name = str(matched.get("name") or "").strip() or None
    repo_owner = str(matched.get("owner") or "").strip() or None
    return repo_owner, repo_name


def expected_branch_for_pr(kanban_raw: dict[str, Any], pr: PrState) -> str | None:
    if pr.head_ref_name:
        return pr.head_ref_name
    repositories = kanban_raw.get("repositories") if isinstance(kanban_raw.get("repositories"), list) else []
    for repository in repositories:
        if not isinstance(repository, dict) or not isinstance(repository.get("pullRequests"), list):
            continue
        for item in repository["pullRequests"]:
            if pr.number is not None and str(item.get("number")) == pr.number:
                branch = str(repository.get("featureBranch") or "").strip()
                return branch or None
    return None


def history_has_task_provenance(history: dict[str, Any], epic_id: str | None, task_id: str | None) -> bool:
    return bool(epic_id and task_id and history.get("epicId") == epic_id and history.get("taskId") == task_id)


def history_matches_pr_provenance(
    history: dict[str, Any],
    *,
    epic_id: str | None,
    task_id: str | None,
    expected_owner: str | None,
    expected_repo: str | None,
    expected_branch: str | None,
    expected_head_sha: str | None,
) -> bool:
    if not history_has_task_provenance(history, epic_id, task_id):
        return False
    repository = history.get("repository") if isinstance(history.get("repository"), dict) else {}
    history_repo = str(repository.get("name") or "").strip()
    history_owner = str(repository.get("owner") or "").strip()
    if expected_repo and history_repo and history_repo != expected_repo:
        return False
    if expected_repo and not history_repo:
        return False
    if expected_owner and history_owner != expected_owner:
        return False
    if expected_branch:
        history_branch = str(history.get("branch") or "").strip()
        if history_branch and history_branch != expected_branch:
            return False
        if not history_branch:
            return False
    if expected_head_sha:
        history_head = str(history.get("headSha") or "").strip()
        if history_head and history_head != expected_head_sha:
            return False
        if not history_head:
            return False
    return True


def pr_history(kanban_raw: dict[str, Any], pr: PrState) -> list[dict[str, Any]]:
    """A merge-coverage receipt must belong to this exact PR, not just a SHA.

    The generic observer owns supersession across requests. A consumer of one
    PR additionally binds cross-branch coverage to that PR's merge identity.
    Unrelated/malformed receipts remain in raw history but cannot erase facts.
    """
    merge_commit = pr.merge_commit
    merge_sha = (merge_commit.get("oid") or merge_commit.get("sha")) if isinstance(merge_commit, dict) else merge_commit
    def belongs(row):
        receipt = (row.get("coverage") or {}).get("merge")
        if receipt is None:
            return True
        return (pr.state and pr.state.upper() == "MERGED" and merge_sha
                and receipt.get("prUrl") == pr.url
                and receipt.get("featureSha") == pr.head_ref_oid
                and receipt.get("featureBranch") == pr.head_ref_name
                and receipt.get("mergeSha") == merge_sha
                and row.get("branch") == pr.base_ref_name
                and (row.get("coverage") or {}).get("requiredSha") == merge_sha)
    return [row for row in (kanban_raw.get("remoteCi") or {}).get("runHistory", []) if belongs(row)]


def effective_pr_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> PrState:
    """Reconcile rollup lag only with scoped, provider-observed coverage receipts.

    Keep input/raw history untouched. This projects CI facts only, never worker
    lifecycle, local evidence, close eligibility or native launch authority.
    """
    history = pr_history(kanban_raw, pr)
    current = effective_history(history)
    epic, task = task_identity_from_path(kanban_path)
    owner, repo = expected_repository_for_pr(kanban_raw, pr)
    branch = expected_branch_for_pr(kanban_raw, pr)
    if not owner or not repo or not branch:
        return pr
    failed_names = list(pr.checks_failed)
    pending_names = list(pr.checks_pending)
    failed_refs = list(pr.failed_check_runs)
    pending_refs = list(pr.pending_check_runs)
    for ref in pr.failed_check_runs + pr.pending_check_runs:
        originals = [old for old in history if str(old.get("runId")) == ref.run_id
                     and (ref.attempt is None or ref.attempt == old.get("attempt"))
                     and history_matches_pr_provenance(old, epic_id=epic, task_id=task,
                         expected_owner=owner, expected_repo=repo, expected_branch=branch,
                         expected_head_sha=pr.head_ref_oid)]
        replacement = next((new for new in current if not history_failed(new)
                            and any(supersedes(new, old)
                                    and (new.get("runId") != old.get("runId") or ref.attempt == old.get("attempt"))
                                    for old in originals)), None)
        if replacement is None:
            continue
        check = next((c for c in replacement.get("checks", []) if c.get("name") == ref.name), None)
        if check is None:
            continue
        pending = str(replacement.get("status")).lower() in PENDING or str(check.get("status")).lower() in PENDING
        passed = (str(replacement.get("status")).lower() == "completed"
                  and str(replacement.get("conclusion")).lower() in SUCCESSFUL_CHECK_CONCLUSIONS
                  and str(check.get("conclusion")).lower() in SUCCESSFUL_CHECK_CONCLUSIONS)
        if not pending and not passed:
            continue
        if ref.name in failed_names:
            failed_names.remove(ref.name)
        if ref in failed_refs:
            failed_refs.remove(ref)
        if ref.name in pending_names:
            pending_names.remove(ref.name)
        if ref in pending_refs:
            pending_refs.remove(ref)
        if pending:
            pending_names.append(ref.name)
            pending_refs.append(CheckRunRef(ref.name, str(replacement["runId"]), replacement.get("attempt")))
    return replace(pr, checks_failed=failed_names, checks_pending=pending_names,
                   failed_check_runs=failed_refs, pending_check_runs=pending_refs)


def kanban_requires_hosted_ci_gate(raw: dict[str, Any]) -> bool:
    """Return true when structured Kanban policy explicitly opts into hosted CI gating."""
    stop_conditions = raw.get("stopConditions")
    if isinstance(stop_conditions, list):
        for condition in stop_conditions:
            normalized = str(condition or "").strip().lower()
            if normalized in {"hosted-ci", "hosted-ci-gate", "hosted ci", "hosted ci gate"}:
                return True
    for guardrail in raw.get("guardrails") if isinstance(raw.get("guardrails"), list) else []:
        if not isinstance(guardrail, dict):
            continue
        label = str(guardrail.get("label") or "").strip().lower()
        status = str(guardrail.get("status") or "").strip().lower()
        if label in {"hosted-ci", "hosted-ci-gate", "hosted ci", "hosted ci gate"} and status not in {"not-required", "skipped"}:
            return True
    return False


def validate_checks(item: dict[str, Any]) -> None:
    """A missing/malformed provider snapshot is not proof of successful checks."""
    if "statusCheckRollup" not in item and "checks" not in item:
        raise ValueError("PR provider check snapshot missing")
    checks = item.get("statusCheckRollup", item.get("checks"))
    if checks is None:
        return  # Provider explicitly reports no check contexts.
    if isinstance(checks, dict):
        if set(checks) != {"nodes"}:
            raise ValueError("Invalid provider check connection")
        checks = checks["nodes"]
    if not isinstance(checks, list) or any(not isinstance(c, dict) for c in checks):
        raise ValueError("Invalid provider checks")
    for check in checks:
        for key in ("name", "context", "workflowName", "status", "state", "conclusion", "detailsUrl", "detailsURL", "url", "targetUrl"):
            if key in check and check[key] is not None and not isinstance(check[key], str):
                raise ValueError("Invalid provider check field: " + key)


def parse_pr_item(item: dict[str, Any]) -> PrState:
    # Parser stays useful for historical display; the action owner validates inputs.
    pr = PrState(
        raw_item=dict(item),
        number=str(item.get("number")) if item.get("number") is not None else None,
        state=str(item.get("state")) if item.get("state") is not None else None,
        merged=item.get("merged") if isinstance(item.get("merged"), bool) else None,
        draft=bool(item.get("isDraft") or item.get("draft")),
        review_decision=str(item.get("reviewDecision")) if item.get("reviewDecision") is not None else None,
        body=str(item.get("body") or ""),
        url=str(item.get("url") or ""),
        head_ref_name=str(item.get("headRefName")) if item.get("headRefName") is not None else None,
        head_ref_oid=str(item.get("headRefOid")) if item.get("headRefOid") is not None else None,
        base_ref_name=str(item.get("baseRefName")) if item.get("baseRefName") is not None else None,
        merge_commit=item.get("mergeCommit") or item.get("mergeCommitOid") or item.get("mergeCommitSha"),
    )
    if pr.merged is None:
        merged_at = item.get("mergedAt") or item.get("mergeCommit") or item.get("mergeCommitOid")
        if merged_at:
            pr.merged = True
        elif str(item.get("state", "")).upper() == "OPEN":
            pr.merged = False

    checks = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(checks, dict):
        checks = checks.get("nodes", [])
    for check in checks if isinstance(checks, list) else []:
        if not isinstance(check, dict):
            continue
        name = str(check.get("name") or check.get("context") or check.get("workflowName") or "check")
        conclusion = check.get("conclusion")
        status = check.get("status") or check.get("state")
        conclusion_norm = str(conclusion).lower() if conclusion is not None else ""
        status_norm = str(status).lower() if status is not None else ""
        if not conclusion_norm and status_norm in SUCCESSFUL_CHECK_CONCLUSIONS | {"failure", "failed", "error", "cancelled", "timed_out", "action_required"}:
            conclusion_norm = status_norm  # GitHub StatusContext uses state, not conclusion.
        details = check.get("detailsUrl") or check.get("detailsURL") or check.get("url") or check.get("targetUrl")
        prefix = pr.url.split("/pull/")[0] + "/actions/runs/"
        run_id = parse_actions_run_id(details) if str(details or "").startswith(prefix) else None
        attempt_match = re.search(r"/attempts/([1-9][0-9]*)(?:[/?#]|$)", str(details or ""))
        ref = CheckRunRef(name=name, run_id=run_id,
                          attempt=int(attempt_match.group(1)) if attempt_match else None)
        if conclusion_norm and conclusion_norm not in SUCCESSFUL_CHECK_CONCLUSIONS:
            pr.checks_failed.append(name)
            pr.failed_check_runs.append(ref)
        elif status_norm in PENDING_CHECK_STATUSES or (status_norm and status_norm != "completed" and not conclusion_norm):
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(ref)
        elif not conclusion_norm:
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(ref)
    return pr
