#!/usr/bin/env python3
"""Verify Kanban terminal-state consistency for Pivan task runs.

Read-only verifier. It inspects a task version's kanban.json/checklist.md and,
optionally, PR metadata exported from GitHub (for example `gh pr view --json ...`).
By default, the CLI exits nonzero for gated/failed outcomes so CI and enforcement
callers can fail fast. Use `--soft-exit`/`--report-only` for interactive
terminalization flows that route by the printed `RESULT:` instead of the process
exit status. It is a terminal-state verifier, not a safe-auto-merge decision
engine: when policy allows an ordinary checked PR merge, merge first and then
run this verifier with merged PR evidence. It reports one routing result:

- safe-to-continue: non-terminal/in-progress state has no terminalization drift
- needs-operator: a truthful operator/PR/approval gate is present
- failed: failed validation/smoke/CI or inconsistent terminal state is present
- close-eligible: Kanban/evidence agree lifecycle is ready for or already at deterministic finalization
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent))
from remote_ci_evidence import effective_history, supersedes, failed as history_failed, PENDING
from operator_overrides import accepted_effects, validate_overrides

TERMINAL_RUN_STATES = {"succeeded", "needs-operator", "failed", "blocked"}
DONE_SUBSTATES = {"done evidence pending", "complete", "closed", "done"}
REVIEW_LANES = {"review/pr", "review", "pr"}
SUCCESSFUL_CHECK_CONCLUSIONS = {"success", "skipped", "neutral"}
PENDING_CHECK_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}
ASYNC_REMOTE_CI_STATES = {"pending", "unavailable", "merge-pending"}
FAILED_REMOTE_CI_STATES = {"failed", "failure", "error"}
OPEN_TASK_STATUSES = {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed"}
ACTIONS_RUN_RE = re.compile(r"/actions/runs/(\d+)(?:/|$)")


@dataclass
class Finding:
    severity: str  # failed | needs-operator | warn
    message: str


@dataclass
class Result:
    outcome: str
    findings: list[Finding] = field(default_factory=list)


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


@dataclass(frozen=True)
class ScanScope:
    epic_dir: Path
    task_ids: frozenset[str] | None


def parse_kanban_fields(path: Path) -> tuple[dict[str, str], str]:
    fields: dict[str, str] = {}
    if not path.is_file():
        return fields, ""
    text = path.read_text()
    raw = json.loads(text)
    if not isinstance(raw, dict):
        return fields, text

    scheduler = raw.get("scheduler") if isinstance(raw.get("scheduler"), dict) else {}
    mapping = {
        "current lane": raw.get("currentLane"),
        "substate": raw.get("substate"),
        "evidence": raw.get("handoffEvidence"),
        "run state": scheduler.get("runState"),
        "last outcome": scheduler.get("lastOutcome"),
        "stop reason": scheduler.get("stopReason"),
    }
    for key, value in mapping.items():
        if value is not None:
            fields[key] = str(value)
    return fields, text


def parse_checklist_status(path: Path) -> str | None:
    if not path.is_file():
        return None
    for line in path.read_text().splitlines():
        if line.startswith("## Status:"):
            return line[len("## Status:") :].strip()
        if line.startswith("**Status:**"):
            return line[len("**Status:**") :].strip()
    return None


def extract_section(text: str, heading_re: str) -> str:
    """Return one markdown ## section body, excluding later historical sections."""
    lines = text.splitlines()
    selected: list[str] = []
    in_section = False
    for line in lines:
        if re.match(heading_re, line):
            in_section = True
            selected.append(line)
            continue
        if in_section and re.match(r"^##\s+", line):
            break
        if in_section:
            selected.append(line)
    return "\n".join(selected)


def resolve_paths(path: Path) -> tuple[Path, Path]:
    path = path.resolve()
    if path.is_file():
        if path.name == "kanban.json":
            return path, path.with_name("checklist.md")
        if path.name == "checklist.md":
            return path.with_name("kanban.json"), path
        raise ValueError(f"expected kanban.json, checklist.md, or a task directory: {path}")

    if (path / "kanban.json").is_file() or (path / "checklist.md").is_file():
        return path / "kanban.json", path / "checklist.md"

    raise ValueError(f"could not find root checklist.md or kanban.json under {path}")


def text_has(pattern: str, text: str) -> bool:
    return re.search(pattern, text, re.IGNORECASE) is not None


def contains_required_smoke_signal(all_text: str) -> bool:
    return text_has(r"\b(required|final|canonical|dev-app)\b[^\n]{0,80}\bsmoke\b|\bsmoke\b[^\n]{0,80}\b(required|final|canonical|dev-app)\b", all_text)


# Separators are retained so classification cannot join words or evidence fields.
ASSERTION_BOUNDARY = re.compile(r"(\n|[.;,]|\b(?:and|but|however|yet)\b)", re.IGNORECASE)
BENIGN_FAILURE_ASSERTIONS = (
    re.compile(r"\s*(?:[-*]\s+)?no\s+(?:known\s+)?(?P<failure>failed)\s+(?:hosted\s+)?checks?\s*(?:in\s+handoff\s*)?", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?(?:no\s+(?:known|observed)|(?:hosted\s+checks\s+pending\s+)?without\s+known)\s+(?P<failure>failure)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?(?:final\s+)?(?:offline\s+|healthy/)?(?P<failure>failure)(?:-scenario)?\s+smoke\s+passed\s*", re.IGNORECASE),
    # Recorded UI scenario list, not arbitrary prose after 'passed:'. Only the
    # final error label is masked; subjects and adjacent failure claims survive.
    re.compile(r"\s*(?:[-*]\s+)?(?:final\s+)?smoke\s+passed:\s*(?:isolated\s+Tauri\s+)?normal(?:/narrow)?(?:/wrapped)?/(?P<failure>error)\s*", re.IGNORECASE),
)


# Commas belong to these two recorded lists, not arbitrary negated prose.
# Other boundaries still prevent a prohibition from consuming a real assertion.
PROHIBITION_BOUNDARY = re.compile(r"(\n|[.;]|\b(?:and|but|however|yet)\b)", re.IGNORECASE)
BENIGN_COMPOUND_PROHIBITIONS = (
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release/deploy,\s*protected-branch\s+or\s+(?P<failure>failed)-check\s+(?P<action>bypasses)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release/install,\s*protected\s+(?P<push>push)\s+or\s+guardrail\s+(?P<action>bypass)\s*", re.IGNORECASE),
)
BENIGN_BYPASS_ASSERTIONS = (
    re.compile(r"\s*(?:[-*]\s+)?(?:no|without|not\s+a)\s+(?:protected[- ]branch|admin)\s+(?P<action>bypass(?:es)?)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?ordinary\s+PR\s+merge\s+completed\s+without\s+protected-branch\s+(?P<action>bypass)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+(?P<action>direct\s+push)\s+to\s+(?:main|base|(?:a\s+)?protected[- ]branch)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?(?:this\s+ticket\s+)?does\s+not\s+authorize[^.;\n]{0,180}(?:protected[- ]branch|admin)\s+(?P<action>bypass)(?:es)?(?:[\s,].*)?", re.IGNORECASE),
)


def mask_assertion_words(text: str, patterns: tuple[re.Pattern, ...], boundary: re.Pattern) -> str:
    """Mask named words of a complete finite assertion; preserve all other bytes."""
    parts = boundary.split(text)
    for index in range(0, len(parts), 2):
        for pattern in patterns:
            match = pattern.fullmatch(parts[index])
            if match:
                for name in pattern.groupindex:
                    start, end = match.span(name)
                    parts[index] = parts[index][:start] + " " * (end - start) + parts[index][end:]
                break
    return "".join(parts)


def mask_benign_failure_words(text: str) -> str:
    """Exempt only finite, complete assertions, never a whole successful line.

    Keep subjects and all other words: a later 'smoke failed', or even a
    contradictory 'but failed', must remain visible to the failure detectors.
    Unsupported qualifications (e.g. 'not passed' or 'passed?') are not exempt.
    """
    text = mask_assertion_words(text, BENIGN_COMPOUND_PROHIBITIONS, PROHIBITION_BOUNDARY)
    return mask_assertion_words(text, BENIGN_FAILURE_ASSERTIONS, ASSERTION_BOUNDARY)


def contains_smoke_pass(evidence_text: str) -> bool:
    for assertion in ASSERTION_BOUNDARY.split(evidence_text)[::2]:
        # A negated/uncertain success is not positive evidence. Another explicit
        # passing assertion can still supply evidence, but cannot erase failure.
        if text_has(r"\b(no|not|never|without|if|whether)\b|\?", assertion) or contains_validation_failure(assertion):
            continue
        if text_has(r"\b(smoke|dev-app)[^\n.;]{0,120}\b(pass(?:ed)?|succeed(?:ed)?)\b|\b(pass(?:ed)?|succeed(?:ed)?)[^\n.;]{0,80}\b(smoke|dev-app)\b", assertion):
            return True
    return False


def contains_validation_failure(text: str) -> bool:
    text = mask_benign_failure_words(text)
    return text_has(r"\b(validation|smoke)\b[^\n]{0,80}\b(fail(?:ed|ure|ing)?|error)\b|\b(fail(?:ed|ure|ing)?)\b[^\n]{0,80}\b(validation|smoke)\b", text)


def contains_ci_failure(text: str) -> bool:
    text = mask_benign_failure_words(text)
    return text_has(r"\b(ci|checks?)\s*(?:(?:is|are)\s+)?(fail(?:ed|ing|ure)?|red)\b|\b(failed|failing)\s+(ci|checks?)\b|\b(ci|checks?)\b[^.;\n]{0,40}\b(status|conclusion)\s*[:=]\s*(failure|failed|red)\b|\bchecks?\s+did\s+not\s+fail\b", text)


def contains_ci_pending(text: str) -> bool:
    return text_has(r"\b(ci|check)s?\b[^\n]{0,80}\b(pending|queued|running|in progress|waiting)\b", text)


def contains_hosted_ci_override_approval(text: str) -> bool:
    has_operator_approval = text_has(
        r"\boperator(?:-approved|\s+approved|\s+explicitly\s+approved)\b|\bexplicit\s+operator\s+approval\b|\boperator\s+approval\s+recorded\b",
        text,
    )
    has_hosted_ci_override = text_has(
        r"\b(ignore|ignoring|override|overrode|waiv(?:e|ed|er)|bypass(?:ed)?|skip(?:ped)?)\b[^\n.;]{0,140}\b(hosted|github|remote)\b[^\n.;]{0,100}\b(ci|checks?|validate)\b|\b(hosted|github|remote)\b[^\n.;]{0,100}\b(ci|checks?|validate)\b[^\n.;]{0,140}\b(ignore|override|waiv(?:e|ed|er)|bypass(?:ed)?|skip(?:ped)?)\b",
        text,
    )
    return has_operator_approval and has_hosted_ci_override


def contains_protected_branch_bypass_signal(text: str) -> bool:
    text = mask_assertion_words(text, BENIGN_COMPOUND_PROHIBITIONS, PROHIBITION_BOUNDARY)
    text = mask_assertion_words(text, BENIGN_BYPASS_ASSERTIONS, PROHIBITION_BOUNDARY)
    for raw_line in text.splitlines():
        line = raw_line.lower()
        if "bypass" in line and ("protected" in line or "admin" in line):
            return True
        if "direct push" in line and ("protected" in line or " main" in line or " base" in line):
            return True
    return False


def contains_operator_gate(text: str) -> bool:
    return text_has(r"\b(needs operator|operator approval|approval required|merge approval required|human merge approval|missing credentials|missing network|blocked|unsafe branch|PR\s*#?\d+\s+is\s+open|PR open)\b", text)


def contains_local_screenshot_path(text: str) -> bool:
    return text_has(r"(?:^|[\s`(])(?:[\w./-]*/)?tmp/screenshots?/[^\s`)]+|local-only|local artifact|not committed", text)


def contains_renderable_screenshot_image(text: str) -> bool:
    return text_has(
        r"!\[[^\]]*(?:smoke|screenshot|visual|image)[^\]]*\]\((?:https://raw\.githubusercontent\.com/|https://github\.com/[^)]+\?raw=1|[^)]*\.github/pr-assets/)[^)]+\)",
        text,
    )


def contains_concrete_screenshot_fallback(text: str) -> bool:
    return text_has(
        r"(pr_smoke_assets\.sh|helper (?:failed|error|diagnostic)|source branch context (?:unavailable|missing)|pr context (?:unavailable|missing)|no captured screenshot|screenshot (?:was )?not captured|non-visual|no visual surface|operator-approved fallback|operator approved fallback|verified technical limitation|permission (?:denied|blocked)|not authorized)",
        text,
    )


def contains_generic_screenshot_fallback(text: str) -> bool:
    return text_has(r"no (?:upload|uploadable|linking) (?:target|mechanism|step)|not url-addressable|not github-renderable|local-only", text)


def contains_pr_ref(text: str) -> bool:
    return text_has(r"\bPR\s*#?\d+|pull/\d+|pull request", text)


def pr_merged_in_text(text: str) -> bool:
    return text_has(r"\bPR\s*#?\d+[^\n]{0,120}\bmerged\b|\bmerged\b[^\n]{0,120}\bPR\s*#?\d+|pull/\d+[^\n]{0,120}\bmerged\b", text)


def load_pr_metadata(path: Path | None) -> list[PrState]:
    if path is None:
        return []
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    return [parse_pr_item(item) for item in items]


def kanban_has_active_remote_ci_state(raw: dict[str, Any], states: set[str]) -> bool:
    remote_ci = raw.get("remoteCi")
    if not isinstance(remote_ci, dict) or not isinstance(remote_ci.get("activeRequests"), list):
        return False
    for request in remote_ci["activeRequests"]:
        if not isinstance(request, dict):
            continue
        state = str(request.get("state") or "").strip().lower()
        if state in states:
            return True
    return False


def kanban_has_active_remote_ci_pending(raw: dict[str, Any]) -> bool:
    return kanban_has_active_remote_ci_state(raw, {"pending"})


def kanban_has_async_remote_ci_request(raw: dict[str, Any]) -> bool:
    return kanban_has_active_remote_ci_state(raw, ASYNC_REMOTE_CI_STATES)


def kanban_has_failed_remote_ci_request(raw: dict[str, Any]) -> bool:
    return kanban_has_active_remote_ci_state(raw, FAILED_REMOTE_CI_STATES)


def remote_ci_registration_texts(raw: dict[str, Any]) -> list[str]:
    parts: list[str] = []
    for key in ("handoffEvidence", "handoffNextAction"):
        value = raw.get(key)
        if value is not None:
            parts.append(str(value))
    scheduler = raw.get("scheduler") if isinstance(raw.get("scheduler"), dict) else {}
    for key in ("lastOutcome", "stopReason"):
        value = scheduler.get(key)
        if value is not None:
            parts.append(str(value))
    for transition in raw.get("transitions") if isinstance(raw.get("transitions"), list) else []:
        if not isinstance(transition, dict):
            continue
        for key in ("reason", "evidence", "nextAction"):
            value = transition.get(key)
            if value is not None:
                parts.append(str(value))
    return parts


def text_mentions_pr(text: str, pr: PrState) -> bool:
    if pr.number is None:
        return True
    number = re.escape(str(pr.number))
    return text_has(rf"\bPR\s*#?{number}\b|/pull/{number}\b", text)


def text_mentions_pr_head(text: str, pr: PrState) -> bool:
    if not pr.head_ref_oid:
        return False
    head = re.escape(pr.head_ref_oid)
    short_head = re.escape(pr.head_ref_oid[:7])
    return text_has(rf"(?<![A-Fa-f0-9])(?:{head}|{short_head})(?![A-Fa-f0-9])", text)


def transition_registration_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if not pr.merged or not pr.checks_pending:
        return False
    epic_id, task_id = task_identity_from_path(kanban_path)
    if not epic_id or not task_id:
        return False
    expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return False
    branch_re = rf"(?<![A-Za-z0-9_-]){re.escape(expected_branch)}(?![A-Za-z0-9_-])"
    for text in remote_ci_registration_texts(kanban_raw):
        if not text_has(
            r"\btask-pr\s+registered\b[^\n]{0,160}\bremote\s+CI\s+request\b|\bremote\s+CI\s+request\b[^\n]{0,160}\bregistered\b",
            text,
        ):
            continue
        if epic_id not in text or task_id not in text:
            continue
        if not text_mentions_pr(text, pr):
            continue
        if expected_repo not in text:
            continue
        if expected_owner and expected_owner not in text:
            continue
        if not (text_has(branch_re, text) or text_mentions_pr_head(text, pr)):
            continue
        return True
    return False


def task_link_mentions_task(task_link: str, epic_id: str | None, task_id: str | None) -> bool:
    if not task_id:
        return False
    if epic_id and epic_id in task_link and task_id in task_link:
        return True
    task_id_re = re.escape(task_id)
    return text_has(rf"(?<![A-Za-z0-9]){task_id_re}(?![A-Za-z0-9])", task_link)


def task_link_mentions_pr_body_backlink(task_link: str) -> bool:
    """Return true for retained Kanban shorthand saying the PR body carries the task backlink."""
    return text_has(
        r"\b(?:pr|pull request)\s+body\b[^\n]{0,80}\b(?:backlink|task\s+link|included|present)\b|\b(?:backlink|task\s+link|included|present)\b[^\n]{0,80}\b(?:pr|pull request)\s+body\b",
        task_link,
    )


def task_link_is_terminal_provenance(task_link: str, epic_id: str | None, task_id: str | None) -> bool:
    return task_link_mentions_task(task_link, epic_id, task_id) or task_link_mentions_pr_body_backlink(task_link)


def pr_record_matches(item: dict[str, Any], pr: PrState) -> bool:
    if pr.number is not None and str(item.get("number")) == str(pr.number):
        return True
    item_url = str(item.get("url") or "")
    return bool(pr.url and item_url and item_url == pr.url)


def repository_pr_ci_text_is_registered_async(ci_text: str) -> bool:
    return bool(
        contains_ci_pending(ci_text)
        and text_has(r"\b(registered|task-linked|task-pr)\b", ci_text)
        and text_has(r"\b(remote\s+CI|async(?:hronous)?|hygiene)\b", ci_text)
    )


def transition_task_backlink_async_hygiene_covers_pending_checks(
    kanban_raw: dict[str, Any],
    pr: PrState,
) -> bool:
    for text in remote_ci_registration_texts(kanban_raw):
        if not text_mentions_pr(text, pr):
            continue
        if not text_has(r"\btask\s+(?:backlink|link)\b", text):
            continue
        if not text_has(r"\b(hosted|remote)\b[^\n]{0,80}\bCI\b|\bCI\b[^\n]{0,80}\b(hosted|remote)\b", text):
            continue
        if not text_has(
            r"\bregistered\b[^\n]{0,160}\btask-linked\b[^\n]{0,160}\b(async(?:hronous)?|hygiene)\b|\btask-linked\b[^\n]{0,160}\b(async(?:hronous)?|hygiene)\b[^\n]{0,160}\bregistered\b",
            text,
        ):
            continue
        return True
    return False


def repository_pr_metadata_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if not pr.merged or not pr.checks_pending:
        return False
    epic_id, task_id = task_identity_from_path(kanban_path)
    if not epic_id or not task_id:
        return False
    _expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return False
    repositories = kanban_raw.get("repositories") if isinstance(kanban_raw.get("repositories"), list) else []
    for repository in repositories:
        if not isinstance(repository, dict):
            continue
        if str(repository.get("name") or "").strip() != expected_repo:
            continue
        if str(repository.get("featureBranch") or "").strip() != expected_branch:
            continue
        pull_requests = repository.get("pullRequests") if isinstance(repository.get("pullRequests"), list) else []
        for item in pull_requests:
            if not isinstance(item, dict) or not pr_record_matches(item, pr):
                continue
            if "merged" not in str(item.get("state") or "").lower():
                continue
            task_link = str(item.get("taskLink") or "")
            has_task_provenance = task_link_is_terminal_provenance(task_link, epic_id, task_id)
            has_task_link_present = task_link.strip().lower() == "present"
            has_task_local_async_provenance = (
                has_task_link_present
                and transition_task_backlink_async_hygiene_covers_pending_checks(
                    kanban_raw,
                    pr,
                )
            )
            if not (has_task_provenance or has_task_local_async_provenance):
                continue
            ci_text = str(item.get("ci") or "")
            has_async_ci_text = contains_ci_pending(ci_text) and text_has(
                r"\b(remote\s+CI|async(?:hronous)?|hygiene)\b",
                ci_text,
            )
            if not (
                repository_pr_ci_text_is_registered_async(ci_text)
                or (has_task_local_async_provenance and has_async_ci_text)
            ):
                continue
            return True
    return False


def pending_history_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if not pr.merged or not pr.checks_pending:
        return False
    if len(pr.pending_check_runs) != len(pr.checks_pending):
        return False
    pending_run_ids = {check.run_id for check in pr.pending_check_runs}
    if not pending_run_ids or any(run_id is None for run_id in pending_run_ids):
        return False
    remote_ci = kanban_raw.get("remoteCi") if isinstance(kanban_raw.get("remoteCi"), dict) else {}
    history_items = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    epic_id, task_id = task_identity_from_path(kanban_path)
    expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return False
    for run_id in pending_run_ids:
        matched_pending = False
        for history in history_items:
            if not isinstance(history, dict) or str(history.get("runId")) != str(run_id):
                continue
            if not history_matches_pr_provenance(
                history,
                epic_id=epic_id,
                task_id=task_id,
                expected_owner=expected_owner,
                expected_repo=expected_repo,
                expected_branch=expected_branch,
                expected_head_sha=pr.head_ref_oid,
            ):
                continue
            status = str(history.get("status") or "").strip().lower()
            conclusion = normalize_check_conclusion(history.get("conclusion"))
            if status in PENDING_CHECK_STATUSES and not conclusion:
                matched_pending = True
                break
        if not matched_pending:
            return False
    return True


def pending_history_without_run_ids_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if not pr.merged or not pr.checks_pending:
        return False
    if any(check.run_id for check in pr.pending_check_runs):
        return False
    for history in matching_remote_ci_history_items(kanban_path, kanban_raw, pr):
        status = str(history.get("status") or "").strip().lower()
        conclusion = normalize_check_conclusion(history.get("conclusion"))
        if status in PENDING_CHECK_STATUSES and not conclusion:
            return True
    return False


def registered_async_remote_ci_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    return (
        kanban_has_async_remote_ci_request(kanban_raw)
        or pending_history_covers_pending_checks(kanban_path, kanban_raw, pr)
        or pending_history_without_run_ids_covers_pending_checks(kanban_path, kanban_raw, pr)
        or transition_registration_covers_pending_checks(kanban_path, kanban_raw, pr)
        or repository_pr_metadata_covers_pending_checks(kanban_path, kanban_raw, pr)
    )


def kanban_has_selected_hitl_gate(raw: dict[str, Any]) -> bool:
    gates = raw.get("hitlGates")
    if not isinstance(gates, dict):
        return False
    return any(bool(gates.get(name)) for name in ("qaManualSmoke", "reviewPr", "deployRelease"))


def failed_checks_are_hosted_ci(pr: PrState) -> bool:
    return bool(pr.checks_failed) and len(pr.failed_check_runs) == len(pr.checks_failed) and all(
        check.run_id for check in pr.failed_check_runs
    )


def structured_hosted_ci_override_allowed(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if pr.merged is not True or not pr.checks_failed or not failed_checks_are_hosted_ci(pr):
        return False
    _owner, repo = expected_repository_for_pr(kanban_raw, pr)
    if not repo or pr.number is None:
        return False
    target = {"taskPath": str(kanban_path.parent), "repository": repo, "pr": int(pr.number)}
    try:
        return "allow-terminal-close" in accepted_effects(kanban_raw, "hosted-ci.failed", target)
    except ValueError:
        return False


def contains_local_ci_sufficient_pass(text: str) -> bool:
    return text_has(
        r"\b(ci:local-full|local[- ]full|local ci|local validation|local build|npm\s+run\s+validate|build|validation)\b[^\n.;]{0,140}\b(pass(?:ed)?|succeed(?:ed)?|green|successful)\b|\b(pass(?:ed)?|succeed(?:ed)?|green|successful)\b[^\n.;]{0,140}\b(ci:local-full|local[- ]full|local ci|local validation|local build|npm\s+run\s+validate|build|validation)\b",
        text,
    )


def contains_release_note_decision(text: str) -> bool:
    return text_has(
        r"\brelease[- ]note(?:s)?\b[^\n]{0,160}\b(fragment|decision|not required|required|added|present|recorded|validated|check(?:s)? passed)\b|\b(release[- ]notes?/unreleased/|Release notes:)\b",
        text,
    )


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
    if epic_id and task_id and history.get("epicId") == epic_id and history.get("taskId") == task_id:
        return True
    request_ids = history.get("requestIds") if isinstance(history.get("requestIds"), list) else []
    if epic_id and task_id:
        return any(epic_id in str(request_id) and task_id in str(request_id) for request_id in request_ids)
    return False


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
    if expected_owner and history_owner and history_owner != expected_owner:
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


def successful_history_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    if not pr.merged or not pr.checks_pending:
        return False
    if len(pr.pending_check_runs) != len(pr.checks_pending):
        return False
    pending_run_ids = {check.run_id for check in pr.pending_check_runs}
    if not pending_run_ids or any(run_id is None for run_id in pending_run_ids):
        return False
    remote_ci = kanban_raw.get("remoteCi") if isinstance(kanban_raw.get("remoteCi"), dict) else {}
    history_items = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    epic_id, task_id = task_identity_from_path(kanban_path)
    expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return False
    for run_id in pending_run_ids:
        matched_success = False
        for history in history_items:
            if not isinstance(history, dict) or str(history.get("runId")) != str(run_id):
                continue
            if not history_matches_pr_provenance(
                history,
                epic_id=epic_id,
                task_id=task_id,
                expected_owner=expected_owner,
                expected_repo=expected_repo,
                expected_branch=expected_branch,
                expected_head_sha=pr.head_ref_oid,
            ):
                continue
            if (
                str(history.get("status") or "").strip().lower() == "completed"
                and normalize_check_conclusion(history.get("conclusion")) in SUCCESSFUL_CHECK_CONCLUSIONS
            ):
                matched_success = True
                break
        if not matched_success:
            return False
    return True


def effective_pr_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> PrState:
    """Reconcile rollup lag only with scoped, provider-observed coverage receipts.

    Keep the input/raw history untouched. A failed scheduler still needs native
    acknowledgment; this projection never restores execution or weakens local gates.
    """
    raw = kanban_raw.get("remoteCi") or {}
    history = raw.get("runHistory") or []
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


def matching_remote_ci_history_items(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> list[dict[str, Any]]:
    remote_ci = kanban_raw.get("remoteCi") if isinstance(kanban_raw.get("remoteCi"), dict) else {}
    history_items = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    epic_id, task_id = task_identity_from_path(kanban_path)
    expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return []
    return [
        history
        for history in effective_history(history_items)
        if isinstance(history, dict)
        and history_matches_pr_provenance(
            history,
            epic_id=epic_id,
            task_id=task_id,
            expected_owner=expected_owner,
            expected_repo=expected_repo,
            expected_branch=expected_branch,
            expected_head_sha=pr.head_ref_oid,
        )
    ]


def matching_failed_history_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> list[str]:
    if not pr.checks_pending:
        return []
    history_items = matching_remote_ci_history_items(kanban_path, kanban_raw, pr)
    failed: list[str] = []
    for check_ref in pr.pending_check_runs:
        if not check_ref.run_id:
            continue
        for history in history_items:
            if str(history.get("runId")) != str(check_ref.run_id):
                continue
            conclusion = normalize_check_conclusion(history.get("conclusion"))
            if (
                str(history.get("status") or "").strip().lower() == "completed"
                and conclusion
                and conclusion not in SUCCESSFUL_CHECK_CONCLUSIONS
            ):
                failed.append(check_ref.name)
                break
    if failed:
        return failed
    if not any(check.run_id for check in pr.pending_check_runs):
        for history in history_items:
            if history_failed(history):
                return list(pr.checks_pending)
    return []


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


def registered_pr_release_note_evidence(
    kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState,
) -> str:
    """A linked PR may supply its release decision, never local passes or consent."""
    if not pr.merged or not pr.url or not pr.head_ref_name or not pr.head_ref_oid:
        return ""
    backlink = str(kanban_path.parent / "checklist.md")
    if not re.search(re.escape(backlink) + r"(?=$|[\s`)\]])", pr.body):
        return ""
    owner, name = repository_from_url(pr.url)
    epic_id, task_id = task_identity_from_path(kanban_path)
    if not all((owner, name, epic_id, task_id)):
        return ""
    remote_ci = kanban_raw.get("remoteCi")
    if not isinstance(remote_ci, dict):
        return ""
    # Do not extend the legacy generic-active-request exemption with PR prose.
    # This additional decision needs the exact originating task/source contract.
    scope = (epic_id, task_id, owner, name, pr.head_ref_name, pr.head_ref_oid)
    merge_sha = pr.merge_commit.get("oid") if isinstance(pr.merge_commit, dict) else pr.merge_commit
    base_scope = (epic_id, task_id, owner, name, pr.base_ref_name, merge_sha)
    has_exact_source = False
    for field, branch_key, sha_key in (
        ("activeRequests", "targetBranch", "requiredSha"),
        ("runHistory", "branch", "headSha"),
    ):
        items = remote_ci.get(field)
        for item in items if isinstance(items, list) else []:
            if not isinstance(item, dict) or not isinstance(item.get("repository"), dict):
                continue
            repository = item["repository"]
            item_scope = (
                item.get("epicId"), item.get("taskId"), repository.get("owner"),
                repository.get("name"), item.get(branch_key), item.get(sha_key),
            )
            if field == "activeRequests" and item.get("taskPath") != str(kanban_path.parent):
                continue
            # Finalizer preflight retires feature requests when enrolling base CI.
            # Only its exact merged-PR/base-SHA linkage carries this decision forward.
            pull_request = item.get("pullRequest")
            linked_base = (
                field == "activeRequests" and item.get("kind") == "base"
                and bool(merge_sha) and item_scope == base_scope
                and isinstance(pull_request, dict) and pull_request.get("url") == pr.url
                and str(pull_request.get("number")) == pr.number
            )
            if item_scope == scope or linked_base:
                has_exact_source = True
    if not has_exact_source:
        return ""
    repositories = kanban_raw.get("repositories")
    for repository in repositories if isinstance(repositories, list) else []:
        if not isinstance(repository, dict):
            continue
        if repository.get("name") != name or repository.get("featureBranch") != pr.head_ref_name:
            continue
        if repository.get("baseBranch") != pr.base_ref_name:
            continue
        pull_requests = repository.get("pullRequests")
        for item in pull_requests if isinstance(pull_requests, list) else []:
            if not isinstance(item, dict):
                continue
            if str(item.get("number")) != pr.number or item.get("url") != pr.url:
                continue
            section = extract_section(pr.body, r"(?i)^##\s+release[- ]notes?\s*$")
            return section if contains_release_note_decision(section) else ""
    return ""


def local_ci_sufficient_close_evidence(
    kanban_raw: dict[str, Any],
    evidence_text: str,
    checklist_text: str,
    *,
    ignore_hosted_ci_gate: bool = False,
    release_note_evidence: str = "",
) -> bool:
    if not ignore_hosted_ci_gate and kanban_requires_hosted_ci_gate(kanban_raw):
        return False
    if kanban_has_selected_hitl_gate(kanban_raw):
        return False
    if kanban_has_failed_remote_ci_request(kanban_raw):
        return False
    text = f"{evidence_text}\n{checklist_text}"
    return (
        contains_local_ci_sufficient_pass(text)
        and contains_smoke_pass(text)
        and contains_release_note_decision(f"{text}\n{release_note_evidence}")
    )


def local_ci_sufficient_async_pending_allowed(
    kanban_path: Path,
    kanban_raw: dict[str, Any],
    evidence_text: str,
    checklist_text: str,
) -> bool:
    del kanban_path
    return kanban_has_async_remote_ci_request(kanban_raw) and local_ci_sufficient_close_evidence(
        kanban_raw,
        evidence_text,
        checklist_text,
    )


def load_kanban_pr_metadata(path: Path) -> list[PrState]:
    raw = json.loads(path.read_text())
    if not isinstance(raw, dict) or not isinstance(raw.get("repositories"), list):
        return []
    remote_pending_registered = kanban_has_async_remote_ci_request(raw)
    states: list[PrState] = []
    for repository in raw["repositories"]:
        if not isinstance(repository, dict) or not isinstance(repository.get("pullRequests"), list):
            continue
        for item in repository["pullRequests"]:
            if not isinstance(item, dict):
                continue
            state_text = str(item.get("state") or "")
            state_norm = state_text.lower()
            if re.search(r"\bmerged\b", state_norm):
                merged: bool | None = True
                state = "CLOSED"
            elif re.search(r"\bopen\b", state_norm):
                merged = False
                state = "OPEN"
            elif re.search(r"\bclosed\b", state_norm):
                merged = False
                state = "CLOSED"
            else:
                merged = None
                state = state_text or None
            ci_text = str(item.get("ci") or "")
            ci_norm = ci_text.strip().lower()
            ci_failed = ci_norm in {"failed", "failing", "failure", "red"} or contains_ci_failure(ci_text)
            ci_pending = ci_norm in {"pending", "queued", "running", "in progress", "waiting"} or contains_ci_pending(ci_text)
            if remote_pending_registered and not ci_failed:
                ci_pending = False
            states.append(
                PrState(
                    number=str(item.get("number")) if item.get("number") is not None else None,
                    state=state,
                    merged=merged,
                    review_decision=(
                        "REVIEW_REQUIRED"
                        if text_has(r"approval required|review required|changes requested", state_text)
                        else None
                    ),
                    url=str(item.get("url") or ""),
                    head_ref_name=str(repository.get("featureBranch")) if repository.get("featureBranch") is not None else None,
                    head_ref_oid=str(item.get("headRefOid") or item.get("headSha") or "") or None,
                    base_ref_name=str(item.get("baseRefName") or repository.get("baseBranch") or "") or None,
                    merge_commit=item.get("mergeCommit") or item.get("mergeCommitSha"),
                    checks_failed=["recorded CI"] if ci_failed else [],
                    checks_pending=["recorded CI"] if ci_pending else [],
                )
            )
    return states


def parse_pr_item(item: dict[str, Any]) -> PrState:
    pr = PrState(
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
        details = check.get("detailsUrl") or check.get("detailsURL") or check.get("url")
        run_id = parse_actions_run_id(details)
        attempt_match = re.search(r"/attempts/([1-9][0-9]*)(?:[/?#]|$)", str(details or ""))
        ref = CheckRunRef(name=name, run_id=run_id,
                          attempt=int(attempt_match.group(1)) if attempt_match else None)
        if conclusion_norm and conclusion_norm not in SUCCESSFUL_CHECK_CONCLUSIONS:
            pr.checks_failed.append(name)
            pr.failed_check_runs.append(ref)
        elif status_norm in PENDING_CHECK_STATUSES or (status_norm and status_norm != "completed" and not conclusion_norm):
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(ref)
        elif not conclusion_norm and not status_norm:
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(ref)
    return pr


def add_if(condition: bool, findings: list[Finding], severity: str, message: str) -> None:
    if condition:
        findings.append(Finding(severity, message))


def local_validation_pr_metadata(pr: PrState) -> dict[str, Any]:
    item: dict[str, Any] = {
        "number": pr.number,
        "state": pr.state,
        "merged": pr.merged,
        "url": pr.url,
        "headRefName": pr.head_ref_name,
        "headRefOid": pr.head_ref_oid,
        "baseRefName": pr.base_ref_name,
        "mergeCommit": pr.merge_commit,
    }
    return {key: value for key, value in item.items() if value is not None and value != ""}


def delivered_source_recovery_records(kanban_raw: dict[str, Any]) -> list[dict[str, Any]]:
    records: list[dict[str, Any]] = []
    for item in kanban_raw.get("historicalExecutionEvidence") if isinstance(kanban_raw.get("historicalExecutionEvidence"), list) else []:
        if not isinstance(item, dict) or item.get("field") != "deliveredSourceRecovery":
            continue
        value = item.get("value")
        if isinstance(value, dict):
            records.append(value)
    return records


def delivered_source_recovery_covers_pr(record: dict[str, Any], pr: PrState) -> bool:
    proof = record.get("pr") if isinstance(record, dict) else None
    if not isinstance(proof, dict) or pr.merged is not True:
        return False
    same_number = pr.number is not None and str(proof.get("number")) == str(pr.number)
    same_url = bool(pr.url and proof.get("url") == pr.url)
    return same_number or same_url


def delivered_source_recovery_allows_async_pending(record: dict[str, Any], pr: PrState) -> bool:
    proof = record.get("pr") if isinstance(record, dict) else None
    return (
        delivered_source_recovery_covers_pr(record, pr)
        and isinstance(proof, dict)
        and str(proof.get("checks") or "").strip().lower() == "registered async hygiene"
    )


def validate_delivered_source_recovery(record: dict[str, Any], task_dir: Path) -> str | None:
    required = {
        "schemaVersion", "id", "at", "taskPath", "staleFailureDigest", "repository",
        "sourceRevision", "deliveredRevision", "originMain", "pr", "validationEvidence",
        "smokeEvidence", "releaseNoteEvidence", "provenance", "remainingGates", "historicalFields",
    }
    actual = set(record) if isinstance(record, dict) else set()
    if actual != required:
        return f"delivered-source recovery schema drift: missing={sorted(required-actual)}, extra={sorted(actual-required)}"
    if record.get("schemaVersion") != 1:
        return "delivered-source recovery uses unsupported schema version"
    if record.get("taskPath") != str(task_dir):
        return "delivered-source recovery belongs to another task"
    if not text_has(r"^[0-9a-f]{16,64}$", str(record.get("id") or "")):
        return "delivered-source recovery id is invalid"
    if not text_has(r"^[0-9a-f]{64}$", str(record.get("staleFailureDigest") or "")):
        return "delivered-source recovery stale failure reference is invalid"
    for key in ("sourceRevision", "deliveredRevision", "originMain"):
        if not text_has(r"^[0-9a-f]{40}$", str(record.get(key) or "")):
            return f"delivered-source recovery {key} is not a full commit id"
    pr = record.get("pr")
    if not isinstance(pr, dict) or set(pr) != {"number", "url", "state", "headRefName", "headRefOid", "mergeCommit", "checks"}:
        return "delivered-source recovery PR proof is malformed"
    if str(pr.get("state") or "").upper() != "MERGED" or not str(pr.get("url") or "").startswith("https://github.com/"):
        return "delivered-source recovery PR proof is not a merged GitHub PR"
    gates = record.get("remainingGates")
    if not isinstance(gates, dict) or set(gates) != {"hitl", "guardrails", "stopPause", "pr", "ci", "validationSmoke"}:
        return "delivered-source recovery gate assessment is malformed"
    uncleared = [key for key, value in gates.items() if text_has(r"\b(failed|blocked|needs[- ]operator|open|pending)\b", str(value))]
    if uncleared:
        return "delivered-source recovery records uncleared gates: " + ", ".join(sorted(uncleared))
    delivery_text = f"{record.get('validationEvidence')}\n{record.get('smokeEvidence')}\n{record.get('releaseNoteEvidence')}"
    if not local_ci_sufficient_close_evidence({}, delivery_text, "", ignore_hosted_ci_gate=True):
        return "delivered-source recovery lacks current validation, smoke or release-note evidence"
    if contains_validation_failure(delivery_text) or contains_ci_failure(delivery_text):
        return "delivered-source recovery records current failed validation/smoke/CI evidence"
    if record.get("provenance") not in {"source-helper assessment", "native-execution"}:
        return "delivered-source recovery provenance is unsupported"
    return None


def verify(kanban_path: Path, checklist_path: Path, pr_states: list[PrState] | None = None) -> Result:
    pr_states = pr_states or []
    findings: list[Finding] = []

    if not kanban_path.is_file():
        findings.append(Finding("failed", f"missing kanban.json at {kanban_path}"))
        return Result("failed", findings)
    if not checklist_path.is_file():
        findings.append(Finding("failed", f"missing checklist.md at {checklist_path}"))
        return Result("failed", findings)
    if not pr_states:
        pr_states = load_kanban_pr_metadata(kanban_path)

    fields, kanban_text = parse_kanban_fields(kanban_path)
    kanban_raw = json.loads(kanban_text) if kanban_text.strip() else {}
    pr_states = [effective_pr_checks(kanban_path, kanban_raw, pr) for pr in pr_states]
    remote_pending_registered = kanban_has_async_remote_ci_request(kanban_raw) if isinstance(kanban_raw, dict) else False
    checklist_text = checklist_path.read_text()
    all_text = f"{kanban_text}\n{checklist_text}"
    checklist_status = parse_checklist_status(checklist_path) or ""

    lane = fields.get("current lane", "")
    lane_norm = lane.strip().lower()
    substate = fields.get("substate", "")
    substate_norm = substate.strip().lower()
    run_state = fields.get("run state", "")
    run_state_norm = run_state.strip().lower()
    evidence = fields.get("evidence", "")
    last_outcome = fields.get("last outcome", "")
    stop_reason = fields.get("stop reason", "")
    evidence_text = f"{evidence}\n{last_outcome}"
    scheduler_text = f"{run_state}\n{lane}\n{substate}\n{last_outcome}\n{stop_reason}\n{evidence}"
    failure_fields = (lane, substate, last_outcome, stop_reason, evidence)
    validation_failed = any(contains_validation_failure(field) for field in failure_fields)
    ci_failed = any(contains_ci_failure(field) for field in failure_fields)
    kanban_obj = kanban_raw if isinstance(kanban_raw, dict) else {}
    if kanban_obj.get("operatorOverrides"):
        try:
            validate_overrides(kanban_obj)
        except ValueError as error:
            findings.append(Finding("failed", "Operator override invalid: " + str(error)))
    delivered_records = delivered_source_recovery_records(kanban_obj)
    valid_delivered_records: list[dict[str, Any]] = []
    recovery_claimed = text_has(r"\bDelivered-source recovery\b", evidence_text)
    for record in delivered_records:
        error = validate_delivered_source_recovery(record, kanban_path.parent)
        if error:
            findings.append(Finding("failed", error))
        else:
            valid_delivered_records.append(record)
            findings.append(Finding("warn", f"delivered-source recovery {record['id']} preserved stale failed gate history"))
    add_if(
        recovery_claimed and not delivered_records,
        findings,
        "failed",
        "current state claims delivered-source recovery but no append-only recovery record is present",
    )
    delivered_recovery_valid = bool(valid_delivered_records)
    if delivered_recovery_valid:
        validation_failed = False
        ci_failed = False
    local_delivery_reasons = []
    repairing_local_failure = False
    if kanban_obj.get("schemaVersion") == 2 and not delivered_recovery_valid:
        from local_validation import accepted_exceptions, delivery_reasons
        try:
            local_delivery_reasons = delivery_reasons(
                kanban_obj,
                kanban_path.parent,
                scope="merge-close",
                pr_metadata=[local_validation_pr_metadata(pr) for pr in pr_states],
            )
            repairing_local_failure = run_state_norm == "running" and bool(local_delivery_reasons)
            for reason in local_delivery_reasons:
                findings.append(Finding("warn" if repairing_local_failure else "failed", "Local delivery gate: " + reason))
            for item in accepted_exceptions(kanban_obj, scope="merge-close"):
                exception = item["exception"]
                findings.append(Finding("warn", "Local final validation exception: "
                                        f"{exception['repository']}/{exception['requirementId']} "
                                        "is operator-approved excepted, not passed"))
        except ValueError as error:
            findings.append(Finding("failed", "Local evidence invalid: " + str(error)))
    async_pending_checks_allowed = local_ci_sufficient_async_pending_allowed(
        kanban_path,
        kanban_obj,
        evidence_text,
        checklist_text,
    )
    whats_left_text = extract_section(checklist_text, r"^##\s+👉?\s*What'?s?\s+left")
    active_requirement_text = f"{scheduler_text}\n{whats_left_text}"
    override_state_text = f"{evidence_text}\n{checklist_text}"
    local_override_evidence_sufficient = local_ci_sufficient_close_evidence(
        kanban_obj,
        evidence_text,
        checklist_text,
        ignore_hosted_ci_gate=True,
    )
    hosted_ci_override_recorded = contains_hosted_ci_override_approval(override_state_text)
    protected_branch_bypass_recorded = contains_protected_branch_bypass_signal(
        "\n".join((*failure_fields, checklist_text))
    )
    structured_hosted_ci_override_covers_failed_pr = any(
        structured_hosted_ci_override_allowed(kanban_path, kanban_obj, pr) for pr in pr_states
    )
    hosted_ci_override_covers_failed_pr = (
        bool(pr_states)
        and (hosted_ci_override_recorded or structured_hosted_ci_override_covers_failed_pr)
        and local_override_evidence_sufficient
        and not protected_branch_bypass_recorded
        and any(pr.merged is True and failed_checks_are_hosted_ci(pr) for pr in pr_states)
    )
    runner_merge_pending = (
        async_pending_checks_allowed
        and lane_norm in REVIEW_LANES
        and "runner merge pending" in substate_norm
        and run_state_norm == "running"
    )
    add_if(
        run_state_norm in TERMINAL_RUN_STATES and lane_norm == "coding",
        findings,
        "failed",
        f"terminal scheduler state `{run_state}` is still in Implementation lane; move Kanban to Review/PR, Done, or a blocker lane",
    )

    add_if(
        run_state_norm == "failed",
        findings,
        "failed",
        "scheduler runState is failed; passing prose does not resolve the structured failure",
    )
    add_if(
        kanban_has_failed_remote_ci_request(kanban_obj),
        findings,
        "failed",
        "active remote CI request records failure; passing prose does not resolve the structured failure",
    )
    add_if(
        validation_failed and not repairing_local_failure and not (run_state_norm == "failed" and "validation failed" in substate_norm),
        findings,
        "failed",
        "validation/smoke failure is recorded but Kanban is not `failed` with `Validation failed` substate",
    )
    add_if(
        ci_failed
        and not hosted_ci_override_covers_failed_pr
        and not (run_state_norm == "failed" and "ci failed" in substate_norm),
        findings,
        "failed",
        "CI failure is recorded but Kanban is not `failed` with `CI failed` substate",
    )
    add_if(
        protected_branch_bypass_recorded,
        findings,
        "failed",
        "protected-branch/admin bypass or direct protected-branch push is recorded; terminal close cannot treat this as a hosted-CI override",
    )

    local_close_evidence_sufficient = local_ci_sufficient_close_evidence(
        kanban_obj,
        evidence_text,
        checklist_text,
    )
    effective_pending_by_pr: list[list[str]] = []
    blocking_failed_by_pr: list[list[str]] = []
    failed_history_by_pr: list[list[str]] = []
    async_pending_allowed_by_pr: list[bool] = []
    for pr in pr_states:
        label = f"PR #{pr.number}" if pr.number else "PR"
        history_failed_checks = matching_failed_history_checks(
            kanban_path,
            kanban_obj,
            pr,
        )
        pr_local_close_evidence_sufficient = local_close_evidence_sufficient or local_ci_sufficient_close_evidence(
            kanban_obj,
            evidence_text,
            checklist_text,
            release_note_evidence=registered_pr_release_note_evidence(kanban_path, kanban_obj, pr),
        )
        async_pending_checks_allowed_for_pr = (
            pr_local_close_evidence_sufficient
            and not pr.checks_failed
            and not history_failed_checks
            and registered_async_remote_ci_covers_pending_checks(
                kanban_path,
                kanban_obj,
                pr,
            )
        ) or (
            bool(valid_delivered_records)
            and not pr.checks_failed
            and not history_failed_checks
            and any(delivered_source_recovery_allows_async_pending(record, pr) for record in valid_delivered_records)
        )
        stale_pending_checks_allowed = (
            pr_local_close_evidence_sufficient
            and not pr.checks_failed
            and not history_failed_checks
            and successful_history_covers_pending_checks(
                kanban_path,
                kanban_obj,
                pr,
            )
        )
        structured_hosted_ci_override_allowed_for_pr = structured_hosted_ci_override_allowed(kanban_path, kanban_obj, pr)
        hosted_ci_override_allowed_for_pr = (
            pr.merged is True
            and bool(pr.checks_failed)
            and failed_checks_are_hosted_ci(pr)
            and (hosted_ci_override_recorded or structured_hosted_ci_override_allowed_for_pr)
            and local_override_evidence_sufficient
            and not protected_branch_bypass_recorded
        )
        blocking_failed_checks = [] if hosted_ci_override_allowed_for_pr else pr.checks_failed
        if hosted_ci_override_allowed_for_pr:
            findings.append(
                Finding(
                    "warn",
                    f"{label} has failing hosted CI checks accepted by recorded operator-approved hosted-CI override/exception: {', '.join(pr.checks_failed)}",
                )
            )
        add_if(
            blocking_failed_checks,
            findings,
            "failed",
            f"{label} has failing checks: {', '.join(blocking_failed_checks)}",
        )
        add_if(
            history_failed_checks,
            findings,
            "failed",
            f"{label} has failing remote CI history for stale pending checks: {', '.join(history_failed_checks)}",
        )
        pending_checks = [] if (async_pending_checks_allowed_for_pr or stale_pending_checks_allowed) and not blocking_failed_checks and not history_failed_checks else pr.checks_pending
        effective_pending_by_pr.append(pending_checks)
        blocking_failed_by_pr.append(blocking_failed_checks)
        failed_history_by_pr.append(history_failed_checks)
        async_pending_allowed_by_pr.append(async_pending_checks_allowed_for_pr)
        add_if(
            pending_checks,
            findings,
            "needs-operator",
            f"{label} has pending checks: {', '.join(pending_checks)}",
        )
        add_if(
            pr.open_unmerged and not runner_merge_pending,
            findings,
            "needs-operator",
            f"{label} is open/unmerged; terminal close is unavailable until it is merged or routed to a runner-owned or Review/PR gate. Evaluate any allowed safe auto-merge before terminal verification.",
        )
        add_if(
            pr.approval_required,
            findings,
            "needs-operator",
            f"{label} requires review/merge approval or is draft",
        )
        if pr.body:
            body_has_local_screenshot = contains_local_screenshot_path(pr.body)
            body_has_renderable_screenshot = contains_renderable_screenshot_image(pr.body)
            body_has_concrete_fallback = contains_concrete_screenshot_fallback(pr.body)
            body_has_generic_fallback = contains_generic_screenshot_fallback(pr.body)
            add_if(
                body_has_local_screenshot
                and not body_has_renderable_screenshot
                and (body_has_generic_fallback or not body_has_concrete_fallback),
                findings,
                "failed",
                f"{label} PR body records local smoke screenshot evidence without a GitHub-renderable image or concrete helper/technical fallback reason",
            )

    pr_ref_present = contains_pr_ref(all_text) or bool(pr_states)
    pr_open_unmerged = any(pr.open_unmerged for pr in pr_states) and not runner_merge_pending
    pr_pending = any(effective_pending_by_pr) or (
        contains_ci_pending(scheduler_text)
        and not (remote_pending_registered or async_pending_checks_allowed or any(async_pending_allowed_by_pr))
    )
    pr_failed = any(blocking_failed_by_pr) or any(failed_history_by_pr) or (
        ci_failed and not hosted_ci_override_covers_failed_pr
    )
    # Supplied PR metadata is authoritative for the live PR state. Scheduler
    # evidence may still mention a now-merged PR as previously open; do not
    # preserve that stale wording as a human gate after metadata proves merge.
    approval_required = any(pr.approval_required for pr in pr_states) or (
        not pr_states and contains_operator_gate(scheduler_text)
    )

    is_done = checklist_status.startswith("✅ Done")
    done_evidence_pending = "done evidence pending" in substate_norm

    add_if(
        lane_norm == "done" and not is_done,
        findings,
        "failed",
        f"kanban {kanban_path} currentLane is Done but checklist {checklist_path} has status `{checklist_status or 'missing'}`; expected ✅ Done",
    )

    add_if(
        is_done and pr_ref_present and not (pr_merged_in_text(evidence_text) or any(pr.merged for pr in pr_states)),
        findings,
        "needs-operator",
        "checklist is ✅ Done but referenced PR is not evidenced as merged",
    )
    add_if(
        is_done and (pr_pending or pr_failed),
        findings,
        "failed" if pr_failed else "needs-operator",
        "checklist is ✅ Done while PR/CI checks are pending or failed",
    )
    add_if(
        done_evidence_pending and (pr_pending or pr_failed),
        findings,
        "failed" if pr_failed else "needs-operator",
        "Lane Substate is Done evidence pending while CI/checks are pending or failed",
    )
    add_if(
        (is_done or done_evidence_pending) and contains_required_smoke_signal(active_requirement_text) and not contains_smoke_pass(evidence_text),
        findings,
        "failed",
        "required/final smoke is referenced but no passing smoke evidence is recorded in Kanban Evidence/Last outcome",
    )
    add_if(
        is_done and lane_norm != "done",
        findings,
        "failed",
        f"checklist is ✅ Done but Current lane is `{lane or 'missing'}` instead of Done",
    )
    add_if(
        is_done and run_state_norm != "succeeded",
        findings,
        "failed",
        f"checklist is ✅ Done but Scheduler Run state is `{run_state or 'missing'}` instead of succeeded",
    )

    needs_operator_truth = pr_open_unmerged or approval_required
    add_if(
        needs_operator_truth
        and not (
            run_state_norm == "needs-operator"
            and lane_norm in REVIEW_LANES
            and ("pr open" in substate_norm or "approval" in substate_norm or "needs operator" in substate_norm or "blocked" in substate_norm)
        ),
        findings,
        "needs-operator",
        "operator/open-PR gate exists but Kanban is not `needs-operator` in Review/PR with a matching gate substate",
    )

    failed_truth = (validation_failed and not repairing_local_failure) or pr_failed
    if any(f.severity == "failed" for f in findings):
        outcome = "failed"
    elif needs_operator_truth or any(f.severity == "needs-operator" for f in findings):
        outcome = "needs-operator"
    elif (
        (is_done and lane_norm == "done" and run_state_norm == "succeeded" and (substate_norm in DONE_SUBSTATES or substate_norm.startswith("done")))
        or (done_evidence_pending and run_state_norm == "succeeded" and lane_norm != "coding")
    ):
        outcome = "close-eligible"
    elif failed_truth:
        outcome = "failed"
    else:
        outcome = "safe-to-continue"

    return Result(outcome, findings)


def print_result(result: Result) -> None:
    print(f"RESULT: {result.outcome}")
    if not result.findings:
        print("Findings: none")
        return
    print("Findings:")
    for finding in result.findings:
        print(f"- {finding.severity}: {finding.message}")


def exit_code(outcome: str) -> int:
    return {
        "safe-to-continue": 0,
        "close-eligible": 0,
        "needs-operator": 2,
        "failed": 3,
    }.get(outcome, 1)


def resolve_scan_scope(root: Path, scope_values: list[str] | None) -> list[ScanScope] | None:
    """Return None for full scan; a possibly-empty list for explicit scoped scans."""
    if scope_values is None:
        return None
    epics_dir = (root / "epics").resolve()
    scoped: dict[Path, frozenset[str] | None] = {}
    for raw in scope_values:
        value = raw.strip()
        if not value:
            continue
        candidate = Path(value)
        candidates = [candidate] if candidate.is_absolute() else [root / candidate, epics_dir / candidate]
        resolved = next((path.resolve() for path in candidates if path.exists()), None)
        if resolved is None:
            matches = sorted(epics_dir.glob(f"{value}*")) if re.match(r"^E\d{4}", value) else []
            if len(matches) == 1:
                resolved = matches[0].resolve()
            else:
                raise ValueError(f"No epic/task path matches --scope {raw!r}")
        try:
            rel = resolved.relative_to(epics_dir)
        except ValueError as exc:
            raise ValueError(f"--scope path must be under epics/: {resolved}") from exc
        if not rel.parts or not re.match(r"^E\d{4}-", rel.parts[0]):
            raise ValueError(f"--scope path must name an epic/task under epics/: {resolved}")
        epic_dir = epics_dir / rel.parts[0]
        task_id = rel.parts[1].split("-", 1)[0] if len(rel.parts) >= 2 and re.match(r"^T(?!0000)[0-9]{4}-", rel.parts[1]) else None
        if task_id is None:
            scoped[epic_dir] = None
            continue
        existing = scoped.get(epic_dir)
        if existing is None and epic_dir in scoped:
            continue
        task_ids = set(existing or [])
        task_ids.add(task_id)
        scoped[epic_dir] = frozenset(task_ids)
    return [ScanScope(epic_dir, task_ids) for epic_dir, task_ids in sorted(scoped.items(), key=lambda item: item[0].name)]


def iter_open_kanban_tasks(root: Path, scope_values: list[str] | None = None) -> list[tuple[Path, Path, str]]:
    epics_dir = root / "epics"
    if not epics_dir.is_dir():
        return []
    scopes = resolve_scan_scope(root, scope_values)
    task_roots: list[Path] = []
    if scopes is None:
        task_roots = sorted(epics_dir.glob("E[0-9][0-9][0-9][0-9]-*/T*-*"))
    else:
        for scope in scopes:
            if scope.task_ids is None:
                task_roots.extend(sorted(scope.epic_dir.glob("T*-*")))
            else:
                for task_id in sorted(scope.task_ids):
                    task_roots.extend(sorted(scope.epic_dir.glob(f"{task_id}-*")))
    tasks: list[tuple[Path, Path, str]] = []
    seen: set[Path] = set()
    for task_dir in task_roots:
        if not task_dir.is_dir() or task_dir in seen:
            continue
        seen.add(task_dir)
        checklist_path = task_dir / "checklist.md"
        kanban_path = task_dir / "kanban.json"
        if not checklist_path.is_file():
            continue
        status = parse_checklist_status(checklist_path) or ""
        if status in OPEN_TASK_STATUSES and kanban_path.is_file():
            tasks.append((kanban_path, checklist_path, status))
    return tasks


def scan_open_tasks(root: Path, scope_values: list[str] | None = None) -> Result:
    findings: list[Finding] = []
    scanned = 0
    acceptable = {"safe-to-continue", "needs-operator", "close-eligible"}
    for kanban_path, checklist_path, status in iter_open_kanban_tasks(root, scope_values):
        scanned += 1
        result = verify(kanban_path, checklist_path)
        rel = kanban_path.parent.relative_to(root) if kanban_path.is_relative_to(root) else kanban_path.parent
        print(f"{rel}: {result.outcome} ({status})")
        for finding in result.findings:
            print(f"  - {finding.severity}: {finding.message}")
        if result.outcome not in acceptable or any(f.severity == "failed" for f in result.findings):
            findings.append(Finding("failed", f"{rel}: {result.outcome}"))
            findings.extend(Finding(f.severity, f"{rel}: {f.message}") for f in result.findings if f.severity == "failed")
    if scanned == 0:
        print("No open Kanban tasks found.")
    if findings:
        return Result("failed", findings)
    return Result("safe-to-continue")


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Verify Pivan Kanban terminal-state consistency (read-only).")
    parser.add_argument("path", nargs="?", default=".", help="task directory, kanban.json, checklist.md, or repo root with --scan-open")
    parser.add_argument("--pr-json", type=Path, help="optional PR metadata JSON from gh pr view/list")
    parser.add_argument("--scan-open", action="store_true", help="scan open tasks with kanban.json; pass unless a failed verifier finding is found")
    parser.add_argument("--scope", nargs="*", help="with --scan-open, limit scan to named epic/task directories; no values means scan nothing")
    parser.add_argument(
        "--soft-exit",
        "--report-only",
        action="store_true",
        help="always exit 0 after printing RESULT/findings; intended for interactive/report-only flows",
    )
    args = parser.parse_args(argv)

    try:
        if args.scan_open:
            result = scan_open_tasks(Path(args.path).resolve(), args.scope)
        else:
            kanban_path, checklist_path = resolve_paths(Path(args.path))
            pr_states = load_pr_metadata(args.pr_json)
            result = verify(kanban_path, checklist_path, pr_states)
    except Exception as exc:  # keep CLI actionable for autonomous sessions
        print("RESULT: failed", file=sys.stderr)
        print(f"Findings:\n- failed: {exc}", file=sys.stderr)
        return 0 if args.soft_exit else 1

    print_result(result)
    return 0 if args.soft_exit else exit_code(result.outcome)


if __name__ == "__main__":
    sys.exit(main())
