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
import importlib.util
import json
import os
import re
import subprocess
import sys
from dataclasses import dataclass, field, replace
from pathlib import Path
from typing import Any

import terminal_readiness

_local_spec = importlib.util.spec_from_file_location("local_smoke_evidence", Path(__file__).with_name("local_smoke_evidence.py"))
local_smoke = importlib.util.module_from_spec(_local_spec)
_local_spec.loader.exec_module(local_smoke)

_remote_spec = importlib.util.spec_from_file_location("terminal_remote_ci_coverage", Path(__file__).with_name("rh-kanban-remote-ci.py"))
remote_ci_coverage = importlib.util.module_from_spec(_remote_spec)
_remote_spec.loader.exec_module(remote_ci_coverage)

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
    mode: str = "legacy"
    version: int = 1
    hosted_ci_override_used: bool = False
    ci_only_reconciliation: bool = False


@dataclass(frozen=True)
class CheckRunRef:
    name: str
    run_id: str | None = None
    conclusion: str | None = None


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
    merge_oid: str | None = None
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


# Commas belong to these recorded lists, not arbitrary negated prose.
# Other boundaries still prevent a prohibition from consuming a real assertion.
PROHIBITION_BOUNDARY = re.compile(r"(\n|[.;]|\b(?:and|but|however|yet)\b)", re.IGNORECASE)
BENIGN_COMPOUND_PROHIBITIONS = (
    # Complete task-specific safety list, not proof that any operation occurred.
    # Mask the protected subject too: unrelated "no bypass" prose on the same
    # line must not combine with this exempted prohibition into a new assertion.
    re.compile(r"\s*(?:[-*]\s+)?no\s+live\s+T\d+\s+mutation,\s*manual\s+release\s*/\s*install\s*/\s*deploy,\s*(?P<protection>protected)\s+(?P<push>push)\s+or\s+(?P<failure>failed)-guardrail\s+(?P<action>bypass)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release\s*/\s*deploy\s*/\s*install\s*/\s*restart,\s*protected\s+(?P<push>push)\s*/\s*(?P<action>bypass),\s*secret\s+capture,\s*historical\s+rewrite\s+or\s+runtime\s+redesign\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+live\s+bulk\s+mutation,\s*session\s+termination,\s*worktree\s+deletion,\s*app\s+restart\s*/\s*install\s*/\s*release,\s*protected\s+direct\s+(?P<push>push)\s+or\s+(?P<failure>failed)-guardrail\s+(?P<action>bypass)\s+authorized\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release\s*/\s*install\s*/\s*restart,\s*direct\s+protected\s+(?P<push>pushes)\s+or\s+(?P<failure>failed)-guardrail\s+(?P<action>bypass)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release/deploy,\s*protected-branch\s+or\s+(?P<failure>failed)-check\s+(?P<action>bypasses)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+manual\s+release/install,\s*protected\s+(?P<push>push)\s+or\s+guardrail\s+(?P<action>bypass)\s*", re.IGNORECASE),
)
BENIGN_BYPASS_ASSERTIONS = (
    re.compile(r"\s*(?:[-*]\s+)?(?:no|without|not\s+a)\s+(?:protected[- ]branch|admin)\s+(?P<action>bypass(?:es)?)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?ordinary\s+PR\s+merge\s+completed\s+without\s+protected-branch\s+(?P<action>bypass)\s*", re.IGNORECASE),
    re.compile(r"\s*(?:[-*]\s+)?no\s+(?P<action>direct\s+push)\s+to\s+(?:main|base|(?:a\s+)?protected[- ]branch)\s*", re.IGNORECASE),
)


# These finite lists contain their own comma/and separators. Full matching is
# still mandatory: qualifications or appended actions cannot inherit an exemption.
RECORDED_LIST_BOUNDARY = re.compile(r"(\n|[.;]|\b(?:but|however|yet)\b)", re.IGNORECASE)
BENIGN_RECORDED_REQUIREMENTS = (
    re.compile(r"\s*(?:[-*]\s+)?explicit\s+hosted\s*/\s*remote-coverage\s+requirements,\s*(?P<failure>failed)\s+local\s+checks\s*/\s*smoke,\s*independent\s+guardrails,\s*Stop\s*/\s*Pause,\s*session\s*/\s*consent\s+and\s+protection\s*/\s*human\s*/\s*production\s+gates\s+remain\s+binding\s*", re.IGNORECASE),
)
RECORDED_COMBINED_SUCCESS = re.compile(
    r"\s*(?:[-*]\s+)?validation\s*/\s*smoke\s+and\s+release\s+note\s+passed\s*", re.IGNORECASE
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
    text = mask_assertion_words(text, BENIGN_RECORDED_REQUIREMENTS, RECORDED_LIST_BOUNDARY)
    return mask_assertion_words(text, BENIGN_FAILURE_ASSERTIONS, ASSERTION_BOUNDARY)


def contains_recorded_combined_success(text: str) -> bool:
    return not contains_validation_failure(text) and any(
        RECORDED_COMBINED_SUCCESS.fullmatch(assertion)
        for assertion in RECORDED_LIST_BOUNDARY.split(text)[::2]
    )


def contains_smoke_pass(evidence_text: str) -> bool:
    if contains_recorded_combined_success(evidence_text):
        return True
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
    return text_has(r"\b(validation|smoke)\b[^\n]{0,80}\b(fail(?:ed|ure|ing)?|error)\b|\b(fail(?:ed|ure|ing)?)\b[^\n]{0,80}\b(validation|smoke)\b|\bruntime\s+error\b", text)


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
    text = mask_assertion_words(text, BENIGN_BYPASS_ASSERTIONS, ASSERTION_BOUNDARY)
    for raw_line in text.splitlines():
        line = raw_line.lower()
        if "bypass" in line and ("protected" in line or "admin" in line):
            return True
        if re.search(r"\bdirect\s+protected\s+push(?:es)?\b", line):
            return True
        if "direct push" in line and ("protected" in line or " main" in line or " base" in line):
            return True
    return False


def contains_operator_gate(text: str) -> bool:
    return text_has(r"\b(needs operator|operator approval|approval required|merge approval required|human merge approval|missing credentials|missing network|blocked|unsafe branch|PR\s*#?\d+\s+is\s+open|PR open)\b", text)


def contains_local_screenshot_path(text: str) -> bool:
    return text_has(r"(?:^|[\s`(])(?:[\w./-]*/)?tmp/(?:E[0-9]{4}/T[0-9]{4}/)?screenshots?/[^\s`)]+|Local smoke evidence:|local-only|local artifact|not committed", text)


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


def registered_async_remote_ci_covers_pending_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState) -> bool:
    return (
        kanban_has_async_remote_ci_request(kanban_raw)
        or pending_history_covers_pending_checks(kanban_path, kanban_raw, pr)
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


def contains_local_ci_sufficient_pass(text: str) -> bool:
    if contains_recorded_combined_success(text):
        return True
    for assertion in ASSERTION_BOUNDARY.split(text)[::2]:
        if text_has(r"\b(no|not|never|without|if|whether)\b|\?", assertion) or contains_validation_failure(assertion):
            continue
        if text_has(
            r"\b(ci:local-full|local[- ]full|local ci|local validation|local build|npm\s+run\s+validate|build|validation)\b[^\n.;]{0,140}\b(pass(?:ed)?|succeed(?:ed)?|green|successful)\b|\b(pass(?:ed)?|succeed(?:ed)?|green|successful)\b[^\n.;]{0,140}\b(ci:local-full|local[- ]full|local ci|local validation|local build|npm\s+run\s+validate|build|validation)\b",
            assertion,
        ):
            return True
    return False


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
    if successful_history_covers_check_refs(kanban_path, kanban_raw, pr, pr.pending_check_runs):
        return True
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


def proven_pending_cancellations(kanban_path: Path, raw: dict[str, Any]) -> list[dict[str, Any]]:
    """Bounded read-only re-verification, never a polling/recovery responsibility.

    V1 stores no provider creation/attempt order. Reuse the observer's proof on
    at most its 20-run query per relevant request rather than trust a pending
    badge, history attribution or prose as supersession authority.
    """
    remote = raw.get("remoteCi") or {}
    history = remote.get("runHistory") or []
    cancellations = [item for item in history if isinstance(item, dict) and item.get("conclusion") == "cancelled"]
    if not cancellations:
        return []
    spec = importlib.util.spec_from_file_location("terminal_remote_ci_proof", Path(__file__).with_name("rh-kanban-remote-ci.py"))
    observer = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(observer)
    epic_id, task_id = task_identity_from_path(kanban_path)
    proven = []
    for request in remote.get("activeRequests") or []:
        if not isinstance(request, dict) or request.get("state") != "pending":
            continue
        if request.get("epicId") != epic_id or request.get("taskId") != task_id:
            continue
        candidates = [item for item in cancellations if request.get("requestId") in (item.get("requestIds") or [])
                      and item.get("repository") == request.get("repository")
                      and item.get("workflow") == request.get("workflow")
                      and item.get("epicId") == epic_id and item.get("taskId") == task_id]
        if not candidates:
            continue
        try:
            _, updated, entries = observer.observe_request(request)
        except (RuntimeError, KeyError, ValueError):
            continue  # Unavailable identity/order/coverage evidence retains the gate.
        if not updated or updated.get("state") != "pending":
            continue
        if (updated.get("lastObservation") or {}).get("runId") != (request.get("lastObservation") or {}).get("runId"):
            continue
        for item in candidates:
            for entry in entries if isinstance(entries, list) else []:
                keys = ("runId", "headSha", "branch", "repository", "workflow", "epicId", "taskId", "status", "conclusion")
                if all(item.get(key) == entry.get(key) for key in keys) and not any(
                    str(check.get("conclusion") or "").lower() in observer.FAILURE_CONCLUSIONS - {"cancelled"}
                    for check in item.get("checks") or []
                ):
                    proven.append(item)
                    break
    return proven


def effective_pr_ci(pr: PrState, proven: list[dict[str, Any]], kanban_path: Path, raw: dict[str, Any]) -> PrState:
    if len(pr.failed_check_runs) != len(pr.checks_failed):
        return pr  # Missing per-check identity must not discard independent failures.
    epic_id, task_id = task_identity_from_path(kanban_path)
    owner, repo = expected_repository_for_pr(raw, pr)
    branch = expected_branch_for_pr(raw, pr)
    replaced = []
    for ref in pr.failed_check_runs:
        if ref.conclusion != "cancelled" or not ref.run_id:
            continue
        if any(str(item.get("runId")) == ref.run_id and history_matches_pr_provenance(
            item, epic_id=epic_id, task_id=task_id, expected_owner=owner,
            expected_repo=repo, expected_branch=branch, expected_head_sha=pr.head_ref_oid,
        ) for item in proven):
            replaced.append(ref)
    if not replaced:
        return pr
    failed_refs = [ref for ref in pr.failed_check_runs if ref not in replaced]
    # Replaced cancellation is pending, not passed; explicit hosted gates still wait.
    return replace(pr, checks_failed=[ref.name for ref in failed_refs], failed_check_runs=failed_refs,
                   checks_pending=pr.checks_pending + [ref.name for ref in replaced],
                   pending_check_runs=pr.pending_check_runs + replaced)


def matching_failed_history_checks(kanban_path: Path, kanban_raw: dict[str, Any], pr: PrState,
                                   proven: list[dict[str, Any]] | None = None) -> list[str]:
    if not pr.pending_check_runs:
        return []
    remote_ci = kanban_raw.get("remoteCi") if isinstance(kanban_raw.get("remoteCi"), dict) else {}
    history_items = remote_ci.get("runHistory") if isinstance(remote_ci.get("runHistory"), list) else []
    epic_id, task_id = task_identity_from_path(kanban_path)
    expected_owner, expected_repo = expected_repository_for_pr(kanban_raw, pr)
    expected_branch = expected_branch_for_pr(kanban_raw, pr)
    if not expected_repo or not expected_branch:
        return []
    failed: list[str] = []
    for check_ref in pr.pending_check_runs:
        if not check_ref.run_id:
            continue
        for history in history_items:
            if not isinstance(history, dict) or str(history.get("runId")) != str(check_ref.run_id):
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
            if history in (proven or []) or successful_history_covers_check_refs(kanban_path, kanban_raw, pr, [check_ref]):
                continue
            conclusion = normalize_check_conclusion(history.get("conclusion"))
            if (
                str(history.get("status") or "").strip().lower() == "completed"
                and conclusion
                and conclusion not in SUCCESSFUL_CHECK_CONCLUSIONS
            ):
                failed.append(check_ref.name)
                break
    return failed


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


def scoped_smoke_omission(kanban_path: Path | None, evidence_text: str, checklist_text: str) -> str | None:
    """Verify the finite, already-recorded canonical plan override; never grant consent.

    Evidence merely points to authority. PR bodies, trace and arbitrary documents
    cannot supply it. Unknown/foreign/conditional forms fail closed.
    """
    if kanban_path is None or not text_has(
        r"(?m)^\s*(?:[-*]\s+)?Smoke:\s*skipped\s*[—–-]\s*explicit operator override in plan\.md[^\S\n]*(?:[.;]|$)",
        evidence_text,
    ):
        return None
    return canonical_plan_smoke_omission(kanban_path.parent, checklist_text)


def canonical_plan_smoke_omission(task_dir: Path, checklist_text: str) -> str | None:
    """Existing finite grant owner, independent of an evidence prose pointer."""
    task_match = re.match(r"^(T[0-9]{4})-", task_dir.name)
    if not task_match or not re.search(r"^# Task " + task_match[1] + r"\s+[—–-]\s", checklist_text, re.MULTILINE):
        return None
    plan = task_dir / "plan.md"
    if plan.is_symlink() or not plan.is_file():
        return None
    section = extract_section(plan.read_text(), r"^## Constraints and explicit operator override\s*$")
    if any(task_id != task_match[1] for task_id in re.findall(r"\bT[0-9]{4}\b", section)):
        return None
    # Same complete sentence as the captured T1186 plan. The quoted instruction
    # and task-scoping clause must be adjacent, not assembled from unrelated prose.
    approval = re.search(
        r'(?:^|\n|[.!?]\s+)The operator explicitly says [“"](?P<reason>[^”"\n]+)[”"]; '
        r'this ticket records that scoped Pivan-process override:',
        section,
        re.IGNORECASE,
    )
    if not approval:
        return None
    reason = approval["reason"]
    if text_has(r"\b(if|unless|maybe|might|not|never|whether)\b|\?", reason):
        return None
    if not re.search(r"(?:^|[,;.]\s*)skip smoke(?:[.;]|$)", reason, re.IGNORECASE):
        return None
    return reason


def local_ci_sufficient_close_evidence(
    kanban_raw: dict[str, Any],
    evidence_text: str,
    checklist_text: str,
    *,
    ignore_hosted_ci_gate: bool = False,
    allow_registered_hosted_failure: bool = False,
    kanban_path: Path | None = None,
    structured_assessment=None,
) -> bool:
    if structured_assessment is None and kanban_path is not None and terminal_readiness.selected(kanban_path.parent):
        structured_assessment = terminal_readiness.assess(kanban_path.parent)
    if structured_assessment is not None and not (structured_assessment.local_evidence_sufficient
            if allow_registered_hosted_failure else structured_assessment.sufficient):
        return False
    if not ignore_hosted_ci_gate and kanban_requires_hosted_ci_gate(kanban_raw):
        return False
    if kanban_has_selected_hitl_gate(kanban_raw):
        return False
    if kanban_has_failed_remote_ci_request(kanban_raw) and not allow_registered_hosted_failure:
        return False
    if structured_assessment is not None:
        return True
    text = f"{evidence_text}\n{checklist_text}"
    if (contains_validation_failure(text) or contains_protected_branch_bypass_signal(text)
            or text_has(r"\blocal (?:ci|build)\b[^\n.;]{0,100}\b(failed|failure|red)\b", text)):
        return False
    omission = scoped_smoke_omission(kanban_path, evidence_text, checklist_text)
    if omission and (contains_validation_failure(text) or contains_ci_failure(text)
                     or contains_protected_branch_bypass_signal(text)):
        return False
    return (
        contains_local_ci_sufficient_pass(text)
        and (contains_smoke_pass(text) or omission is not None)
        and contains_release_note_decision(text)
    )


def registered_failure_requests(kanban_path: Path, raw: dict[str, Any], pr: PrState) -> list[dict[str, Any]]:
    """Canonical enrollment owns hosted failures; unrelated requests confer no exemption."""
    if not pr.merged or pr.approval_required:
        return []
    spec = importlib.util.spec_from_file_location("async_ci_owner", Path(__file__).with_name("rh-kanban-remote-ci.py"))
    owner = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(owner)
    epic_id, task_id = task_identity_from_path(kanban_path)
    repo_owner, repo_name = repository_from_url(pr.url)
    if not epic_id or not task_id or not repo_owner or not repo_name:
        return []
    requests = (raw.get("remoteCi") or {}).get("activeRequests") or []
    matched = []
    for request in requests:
        if not isinstance(request, dict):
            continue
        try:
            repository = request["repository"]
            pull_request = request["pullRequest"] or {}
            if (request["epicId"] != epic_id or request["taskId"] != task_id
                or Path(request["taskPath"]).resolve() != kanban_path.parent.resolve()
                or repository.get("owner") != repo_owner or repository.get("name") != repo_name
                or str(pull_request.get("number")) != str(pr.number) or pull_request.get("url") != pr.url
                or request["requestId"] != owner.deterministic_request_id(request)
                or not any(request["workflow"].values()) or not request["requiredSha"]
                or request["state"] not in {"pending", "failed", "unavailable"}):
                continue
            if request["kind"] == "feature":
                if request["targetBranch"] != expected_branch_for_pr(raw, pr):
                    continue
                if pr.head_ref_oid and request["requiredSha"] != pr.head_ref_oid:
                    continue
            elif request["kind"] == "base":
                if request["targetBranch"] != (pr.base_ref_name or owner.request_base_branch(raw, request)):
                    continue
                if pr.merge_oid and request["requiredSha"] != pr.merge_oid:
                    continue
            else:
                continue
            matched.append(request)
        except (KeyError, TypeError, ValueError):
            continue
    return matched


def registered_async_failure_covers_pr(kanban_path: Path, raw: dict[str, Any], pr: PrState) -> bool:
    if successful_history_covers_failed_checks(kanban_path, raw, pr):
        return True
    requests = registered_failure_requests(kanban_path, raw, pr)
    history_failures = matching_failed_history_checks(kanban_path, raw, pr)
    references = pr.failed_check_runs + [ref for ref in pr.pending_check_runs if ref.name in history_failures]
    if (not requests or not references
        or len(pr.failed_check_runs) != len(pr.checks_failed)
        or not all(ref.run_id for ref in references)):
        return False
    history = (raw.get("remoteCi") or {}).get("runHistory") or []
    for check in references:
        covered = False
        for request in requests:
            if request["requiredChecks"] and check.name not in request["requiredChecks"]:
                continue
            observations = [request.get("lastObservation") or {}] + [
                item for item in history if isinstance(item, dict)
                and request["requestId"] in (item.get("requestIds") or [])
                and item.get("epicId") == request["epicId"] and item.get("taskId") == request["taskId"]
                and item.get("repository") == request["repository"] and item.get("workflow") == request["workflow"]
            ]
            if any(str(item.get("runId")) == check.run_id
                   and item.get("branch") == request["targetBranch"]
                   and item.get("headSha") == request["requiredSha"]
                   and (bool(request["requiredChecks"]) or any(job.get("name") == check.name for job in item.get("checks") or []))
                   for item in observations):
                covered = True
                break
        if not covered:
            return False
    return True


def successful_history_covers_failed_checks(kanban_path: Path, raw: dict[str, Any], pr: PrState) -> bool:
    """Ordered observer receipts relate proven replacement to the original contract.

    Success receipts are appended only after provider identity/order/inclusion and
    required jobs pass. A later failure cannot borrow an earlier success receipt.
    """
    if not failed_checks_are_hosted_ci(pr):
        return False
    return successful_history_covers_check_refs(kanban_path, raw, pr, pr.failed_check_runs)


def successful_history_covers_check_refs(kanban_path: Path, raw: dict[str, Any], pr: PrState,
                                       references: list[CheckRunRef]) -> bool:
    """Shared replacement facts for stale failed and pending provider rollups."""
    if not pr.merged or not references or not all(ref.run_id for ref in references):
        return False
    history = (raw.get("remoteCi") or {}).get("runHistory") or []
    epic_id, task_id = task_identity_from_path(kanban_path)
    owner, repo = repository_from_url(pr.url)
    if not epic_id or not task_id or not owner or not repo or not pr.head_ref_oid:
        return False
    for check in references:
        covered = False
        for index, failed in enumerate(history):
            if (not isinstance(failed, dict) or str(failed.get("runId")) != check.run_id
                or not history_matches_pr_provenance(failed, epic_id=epic_id, task_id=task_id,
                    expected_owner=owner, expected_repo=repo, expected_branch=pr.head_ref_name,
                    expected_head_sha=pr.head_ref_oid)
                or failed.get("status") != "completed"
                or normalize_check_conclusion(failed.get("conclusion")) not in FAILED_REMOTE_CI_STATES | {"cancelled", "timed_out", "action_required"}
                or not failed.get("workflow") or not failed.get("requestIds")
                or not any(job.get("name") == check.name and normalize_check_conclusion(job.get("conclusion"))
                           in {"failure", "cancelled", "timed_out", "action_required", "error"}
                           for job in failed.get("checks") or [])):
                continue
            prefix = rf"{re.escape(epic_id)}-{re.escape(task_id)}-{re.escape(owner)}-{re.escape(repo)}-feature-[a-f0-9]{{16}}"
            contracts = {value for value in failed["requestIds"] if re.fullmatch(prefix, str(value))}
            if not contracts:
                continue
            for success in history[index + 1:]:
                if isinstance(success, dict) and remote_ci_coverage.history_success_covers_failure(
                    failed, success, contracts, {pr.head_ref_name, pr.base_ref_name or "main"}, [check.name]
                ):
                    covered = True
                    break
            if covered:
                break
        if not covered:
            return False
    return True


def local_ci_sufficient_async_pending_allowed(
    kanban_path: Path,
    kanban_raw: dict[str, Any],
    evidence_text: str,
    checklist_text: str,
) -> bool:
    return kanban_has_async_remote_ci_request(kanban_raw) and local_ci_sufficient_close_evidence(
        kanban_raw,
        evidence_text,
        checklist_text,
        kanban_path=kanban_path,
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
                    checks_failed=["recorded CI"] if ci_failed else [],
                    checks_pending=["recorded CI"] if ci_pending else [],
                )
            )
    return states


def current_pr_metadata(saved: PrState) -> PrState:
    """One read-only provider DTO acquisition; no synthetic identity or polling."""
    owner, repo = repository_from_url(saved.url)
    if not owner or not repo or not saved.number:
        raise RuntimeError("saved PR lacks an exact GitHub repository/number identity")
    try:
        completed = subprocess.run(
            ["gh", "pr", "view", saved.number, "--repo", f"{owner}/{repo}", "--json",
             "number,url,state,isDraft,reviewDecision,headRefName,headRefOid,baseRefName,mergeCommit,mergedAt,statusCheckRollup"],
            capture_output=True, text=True, timeout=30,
            env={**os.environ, "GIT_TERMINAL_PROMPT": "0", "GCM_INTERACTIVE": "never"},
        )
        if completed.returncode:
            raise RuntimeError("provider PR query unavailable; supply current --pr-json or restore GitHub access")
        item = json.loads(completed.stdout)
        if not isinstance(item, dict):
            raise ValueError("expected provider PR object")
        rollup = item.get("statusCheckRollup")
        if rollup is not None and (not isinstance(rollup, list) or not all(isinstance(check, dict) for check in rollup)):
            raise ValueError("malformed provider check rollup")
        if (saved.checks_failed or saved.checks_pending) and not rollup:
            raise ValueError("provider checks unavailable for recorded CI alarm")
        pr = parse_pr_item(item)
        if pr.number != saved.number or pr.url != saved.url or not pr.head_ref_oid or not pr.head_ref_name or pr.merged is None:
            raise ValueError("provider PR identity/head/state does not match saved PR")
        return pr
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        raise RuntimeError("provider PR identity unavailable; supply current matching --pr-json: " + str(error)) from error


def acquire_missing_pr_metadata(path: Path, saved: list[PrState], structured, findings: list[Finding]) -> list[PrState]:
    """Only terminal structured scopes or stale summaries with retained success need I/O.

    Full-workspace active-task scans retain the cheap saved-state path. Receipts
    select a possible reconciliation, never supply current provider identity.
    """
    raw = json.loads(path.read_text())
    history = (raw.get("remoteCi") or {}).get("runHistory") or []
    terminal_scope = str(raw.get("substate") or "").lower() in {"done evidence pending", "complete", "ci failed"}
    scoped_sources = set()
    if structured is not None and structured.payload and structured.local_evidence_sufficient:
        scoped_sources = {item["source"] for item in structured.payload["operational"]["pullRequests"]
                          if item["applicability"] == "required"}
    selected_urls = {item["url"] for repo in raw.get("repositories") or [] if repo.get("name") in scoped_sources
                     for item in repo.get("pullRequests") or []}
    result = []
    for pr in saved:
        owner, repo = repository_from_url(pr.url)
        epic_id, task_id = task_identity_from_path(path)
        possible_success = any(
            isinstance(entry, dict) and entry.get("status") == "completed" and entry.get("conclusion") == "success"
            and entry.get("epicId") == epic_id and entry.get("taskId") == task_id
            and (entry.get("repository") or {}).get("owner") == owner
            and (entry.get("repository") or {}).get("name") == repo and entry.get("requestIds")
            for entry in history
        )
        if pr.url in selected_urls or (structured is None and terminal_scope and pr.merged
                                       and (pr.checks_failed or pr.checks_pending) and possible_success):
            try:
                pr = current_pr_metadata(pr)
            except RuntimeError as error:
                findings.append(Finding("failed", f"PR #{pr.number}: {error}"))
        result.append(pr)
    return result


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
        base_ref_name=item.get("baseRefName"),
        merge_oid=(item.get("mergeCommit") or {}).get("oid") if isinstance(item.get("mergeCommit"), dict) else item.get("mergeCommitOid"),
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
        run_id = parse_actions_run_id(check.get("detailsUrl") or check.get("detailsURL") or check.get("url"))
        if conclusion_norm and conclusion_norm not in SUCCESSFUL_CHECK_CONCLUSIONS:
            pr.checks_failed.append(name)
            pr.failed_check_runs.append(CheckRunRef(name=name, run_id=run_id, conclusion=conclusion_norm))
        elif status_norm in PENDING_CHECK_STATUSES or (status_norm and status_norm != "completed" and not conclusion_norm):
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(CheckRunRef(name=name, run_id=run_id))
        elif not conclusion_norm and not status_norm:
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(CheckRunRef(name=name, run_id=run_id))
    return pr


def add_if(condition: bool, findings: list[Finding], severity: str, message: str) -> None:
    if condition:
        findings.append(Finding(severity, message))


def verify(kanban_path: Path, checklist_path: Path, pr_states: list[PrState] | None = None) -> Result:
    supplied_pr_states = bool(pr_states)
    pr_states = pr_states or []
    findings: list[Finding] = []
    structured = None
    try:
        if terminal_readiness.selected(checklist_path.parent):
            structured = terminal_readiness.assess(checklist_path.parent)
    except (OSError, ValueError) as error:
        return Result("failed", [Finding("failed", str(error))], mode="structured")
    if structured is not None:
        findings.extend(Finding("needs-operator" if item["category"] in terminal_readiness.gates.GATES else "failed",
                                f'{item["category"]}: {item["field"]}: {item["nextAction"]}') for item in structured.findings if item["category"] != "scheduler-failure")

    if not kanban_path.is_file():
        findings.append(Finding("failed", f"missing kanban.json at {kanban_path}"))
        return Result("failed", findings)
    if not checklist_path.is_file():
        findings.append(Finding("failed", f"missing checklist.md at {checklist_path}"))
        return Result("failed", findings)
    if not supplied_pr_states:
        saved = load_kanban_pr_metadata(kanban_path)
        acquired = acquire_missing_pr_metadata(kanban_path, saved, structured, findings)
        # Structured scopes still require actual provider identity, not saved prose.
        pr_states = acquired if structured is None else [pr for pr in acquired if pr.head_ref_oid]
    if structured is not None and structured.payload:
        findings.extend(Finding("failed", message) for message in terminal_readiness.provider_bindings(structured, pr_states))

    fields, kanban_text = parse_kanban_fields(kanban_path)
    kanban_raw = json.loads(kanban_text) if kanban_text.strip() else {}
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
    validation_failed = (not structured.local_evidence_sufficient if structured is not None else any(contains_validation_failure(field) for field in failure_fields))
    ci_failed = False if structured is not None else any(contains_ci_failure(field) for field in failure_fields)
    kanban_obj = kanban_raw if isinstance(kanban_raw, dict) else {}
    def local_sufficient(**options):
        return local_ci_sufficient_close_evidence(kanban_obj, evidence_text, checklist_text,
            kanban_path=kanban_path, structured_assessment=structured, **options)

    async_pending_checks_allowed = (kanban_has_async_remote_ci_request(kanban_obj) and local_sufficient())
    # Requirements belong to execution work and scheduler state, not retired
    # summaries or historical Notes. Independent gate/failure matching below
    # deliberately retains the full checklist text.
    phase_text = extract_section(checklist_text, r"^##\s+Phases?\b")
    active_requirement_text = f"{scheduler_text}\n{phase_text}"
    override_state_text = f"{evidence_text}\n{checklist_text}"
    local_override_evidence_sufficient = (local_sufficient(ignore_hosted_ci_gate=True) if structured is not None else
        local_ci_sufficient_close_evidence(kanban_obj, evidence_text, checklist_text, ignore_hosted_ci_gate=True))
    hosted_ci_override_recorded = structured is None and contains_hosted_ci_override_approval(override_state_text)
    protected_branch_bypass_recorded = structured is None and contains_protected_branch_bypass_signal(
        "\n".join((*failure_fields, checklist_text))
    )
    hosted_ci_override_covers_failed_pr = (
        bool(pr_states)
        and hosted_ci_override_recorded
        and local_override_evidence_sufficient
        and not protected_branch_bypass_recorded
        and any(pr.merged is True and failed_checks_are_hosted_ci(pr) for pr in pr_states)
    )
    async_failure_by_pr = [
        local_sufficient(allow_registered_hosted_failure=True)
        and not any(str(item.get("status") or "").lower() in {"failed", "blocked"}
                    for item in kanban_obj.get("guardrails") or [] if isinstance(item, dict))
        and (registered_async_failure_covers_pr(kanban_path, kanban_obj, pr)
             or (not pr.checks_failed and any(request.get("state") == "failed"
                 for request in registered_failure_requests(kanban_path, kanban_obj, pr))))
        for pr in pr_states
    ]
    proven_success_by_pr = [
        local_sufficient(ignore_hosted_ci_gate=True, allow_registered_hosted_failure=True)
        and (successful_history_covers_failed_checks(kanban_path, kanban_obj, pr)
             or successful_history_covers_check_refs(kanban_path, kanban_obj, pr, pr.pending_check_runs))
        for pr in pr_states
    ]
    effective_failure_by_pr = [asynchronous or success for asynchronous, success in zip(async_failure_by_pr, proven_success_by_pr)]
    owned_requests = [request for pr in pr_states
                      for request in registered_failure_requests(kanban_path, kanban_obj, pr)]
    failed_requests = [request for request in (kanban_obj.get("remoteCi") or {}).get("activeRequests") or []
                       if isinstance(request, dict) and request.get("state") in FAILED_REMOTE_CI_STATES]
    async_failed_requests = bool(failed_requests) and all(request in owned_requests for request in failed_requests)
    ci_only_reconciliation = (
        run_state_norm == "failed" and lane_norm in REVIEW_LANES and substate_norm == "ci failed"
        and bool(pr_states) and all(pr.merged and not pr.approval_required for pr in pr_states)
        and any(effective_failure_by_pr) and all(not pr.checks_failed or allowed for pr, allowed in zip(pr_states, effective_failure_by_pr))
        and (not failed_requests or async_failed_requests) and not validation_failed
        and (structured is not None or (
            not text_has(r"\b(?:rpc|session|owner|ownership|history|credential|network|local)\b[^\n.;]{0,100}\b(failed|failure|error|unknown|busy|foreign)\b",
                         f"{last_outcome}\n{stop_reason}\n{evidence}")
            and not text_has(r"\b(?:question|approval)\b[^\n.;]{0,80}\b(pending|waiting|unanswered|required)\b", stop_reason)))
    )
    async_ci_failure_allowed = any(effective_failure_by_pr) and (not failed_requests or async_failed_requests)
    if any(asynchronous and not success for asynchronous, success in zip(async_failure_by_pr, proven_success_by_pr)):
        findings.append(Finding("warn", "Registered hosted CI failure remains an asynchronous runner-owned obligation; hosted results are not green."))
    if ci_only_reconciliation:
        findings.append(Finding("warn", "CI-only scheduler failure is eligible for authorized canonical finalizer reconciliation; history is retained."))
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

    scheduler_control = kanban_obj.get("scheduler") or {}
    add_if(
        any(str(item.get("status") or "").lower() in {"failed", "blocked"}
            for item in kanban_obj.get("guardrails") or [] if isinstance(item, dict)),
        findings, "failed", "independent saved guardrail failure remains a lifecycle gate",
    )
    add_if(
        scheduler_control.get("pauseRequested") is True or scheduler_control.get("stopRequested") is True,
        findings,
        "needs-operator",
        "scheduler Stop/Pause request remains active; CI replacement does not authorize lifecycle close",
    )
    add_if(
        run_state_norm == "failed" and not ci_only_reconciliation,
        findings,
        "failed",
        "scheduler runState is failed; passing prose does not resolve the structured failure",
    )
    add_if(
        kanban_has_failed_remote_ci_request(kanban_obj) and not (async_failed_requests and any(async_failure_by_pr)),
        findings,
        "failed",
        "active remote CI request records failure; passing prose does not resolve the structured failure",
    )
    add_if(
        validation_failed and not (run_state_norm == "failed" and "validation failed" in substate_norm),
        findings,
        "failed",
        "validation/smoke failure is recorded but Kanban is not `failed` with `Validation failed` substate",
    )
    add_if(
        ci_failed
        and not hosted_ci_override_covers_failed_pr
        and not async_ci_failure_allowed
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

    local_close_evidence_sufficient = local_sufficient()
    smoke_omission = (", ".join(structured.omissions) if structured is not None else scoped_smoke_omission(kanban_path, evidence_text, checklist_text))
    if smoke_omission:
        findings.append(Finding("warn", f"Smoke: skipped — task-scoped operator override in plan.md: {smoke_omission}; omission is not a smoke pass"))
        add_if(structured is None and contains_validation_failure(checklist_text), findings, "failed",
               "checklist records validation/smoke failure; scoped omission cannot waive it")
    effective_pending_by_pr: list[list[str]] = []
    blocking_failed_by_pr: list[list[str]] = []
    failed_history_by_pr: list[list[str]] = []
    async_pending_allowed_by_pr: list[bool] = []
    proven_cancellations = proven_pending_cancellations(kanban_path, kanban_obj) if any(
        pr.pending_check_runs or any(ref.conclusion == "cancelled" for ref in pr.failed_check_runs)
        for pr in pr_states
    ) else []
    for index, raw_pr in enumerate(pr_states):
        pr = effective_pr_ci(raw_pr, proven_cancellations, kanban_path, kanban_obj)
        label = f"PR #{pr.number}" if pr.number else "PR"
        history_failed_checks = matching_failed_history_checks(
            kanban_path,
            kanban_obj,
            pr,
            proven_cancellations,
        )
        async_pending_checks_allowed_for_pr = (
            local_close_evidence_sufficient
            and not pr.checks_failed
            and (not history_failed_checks or async_failure_by_pr[index])
            and (structured_pending_enrollment(kanban_path, kanban_obj, pr) if structured is not None
                 else registered_async_remote_ci_covers_pending_checks(kanban_path, kanban_obj, pr))
        )
        stale_pending_checks_allowed = (
            (local_close_evidence_sufficient or (
                local_sufficient(ignore_hosted_ci_gate=True, allow_registered_hosted_failure=True)
                and successful_history_covers_check_refs(kanban_path, kanban_obj, pr, pr.pending_check_runs)
            ))
            and not pr.checks_failed
            and not history_failed_checks
            and successful_history_covers_pending_checks(
                kanban_path,
                kanban_obj,
                pr,
            )
        )
        hosted_ci_override_allowed_for_pr = (
            pr.merged is True
            and bool(pr.checks_failed)
            and failed_checks_are_hosted_ci(pr)
            and hosted_ci_override_recorded
            and local_override_evidence_sufficient
            and not protected_branch_bypass_recorded
        )
        async_failure_allowed = effective_failure_by_pr[index]
        if proven_success_by_pr[index]:
            findings.append(Finding("warn", f"{label} stale hosted checks have provider-verified successful replacement; raw history retained."))
        blocking_failed_checks = [] if hosted_ci_override_allowed_for_pr or async_failure_allowed else pr.checks_failed
        if async_failure_allowed:
            history_failed_checks = []  # Raw request/history is retained, not rewritten green.
        if hosted_ci_override_allowed_for_pr:
            findings.append(
                Finding(
                    "warn",
                    f"{label} has failing hosted CI checks accepted by recorded operator-approved hosted-CI override: {', '.join(pr.checks_failed)}",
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
        if pr.body and structured is None:
            body_has_local_screenshot = contains_local_screenshot_path(pr.body)
            body_has_renderable_screenshot = contains_renderable_screenshot_image(pr.body)
            body_has_concrete_fallback = contains_concrete_screenshot_fallback(pr.body)
            body_has_generic_fallback = contains_generic_screenshot_fallback(pr.body)
            task_dir = checklist_path.parent
            task_relative = f"epics/{task_dir.parent.name}/{task_dir.name}"
            local_records = local_smoke.records(pr.body)
            body_has_local_evidence = local_smoke.accepted(pr.body, task_relative)
            body_assertions = "\n".join(line for line in pr.body.splitlines() if not line.startswith(local_smoke.PREFIX))
            contradictory_analysis = any(isinstance(record, dict) and contains_validation_failure(str(record.get("analysis", ""))) for record in local_records)
            add_if(contains_validation_failure(body_assertions) or contradictory_analysis, findings, "failed",
                   f"{label} PR body records validation/smoke failure; local evidence cannot waive it")
            add_if(local_records and not body_has_local_evidence, findings, "failed",
                   f"{label} PR body has malformed, foreign-task or unsuccessful local smoke evidence")
            add_if(
                body_has_local_screenshot
                and not body_has_renderable_screenshot
                and not body_has_local_evidence
                and (body_has_generic_fallback or not body_has_concrete_fallback),
                findings,
                "failed",
                f"{label} PR body records local smoke screenshot evidence without inspected task-confined local evidence, a legacy renderable image or concrete helper/technical fallback reason",
            )

    pr_ref_present = bool(pr_states) or (structured is None and contains_pr_ref(all_text))
    pr_open_unmerged = any(pr.open_unmerged for pr in pr_states) and not runner_merge_pending
    pr_pending = any(effective_pending_by_pr) or (
        structured is None and contains_ci_pending(scheduler_text)
        and not (remote_pending_registered or async_pending_checks_allowed or any(async_pending_allowed_by_pr)
                 or (any(proven_success_by_pr) and not any(effective_pending_by_pr)
                     and not any(blocking_failed_by_pr) and not any(failed_history_by_pr)))
    )
    pr_failed = any(blocking_failed_by_pr) or any(failed_history_by_pr) or (
        ci_failed and not hosted_ci_override_covers_failed_pr and not async_ci_failure_allowed
    )
    # Supplied PR metadata is authoritative for the live PR state. Scheduler
    # evidence may still mention a now-merged PR as previously open; do not
    # preserve that stale wording as a human gate after metadata proves merge.
    approval_required = any(pr.approval_required for pr in pr_states) or (
        structured is None and not pr_states and contains_operator_gate(scheduler_text)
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
        is_done and pr_ref_present and not ((structured is None and pr_merged_in_text(evidence_text)) or any(pr.merged for pr in pr_states)),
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
        structured is None and (is_done or done_evidence_pending) and contains_required_smoke_signal(active_requirement_text)
        and not contains_smoke_pass(evidence_text) and not (smoke_omission and local_close_evidence_sufficient),
        findings,
        "failed",
        "required/final smoke is referenced but no passing smoke evidence or sufficient task-scoped omission is recorded in Kanban Evidence/Last outcome",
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

    failed_truth = validation_failed or pr_failed
    if any(f.severity == "failed" for f in findings):
        outcome = "failed"
    elif needs_operator_truth or any(f.severity == "needs-operator" for f in findings):
        outcome = "needs-operator"
    elif (
        (is_done and lane_norm == "done" and run_state_norm == "succeeded" and (substate_norm in DONE_SUBSTATES or substate_norm.startswith("done")))
        or ci_only_reconciliation
        or (done_evidence_pending and run_state_norm == "succeeded" and lane_norm != "coding")
    ):
        outcome = "close-eligible"
    elif failed_truth:
        outcome = "failed"
    else:
        outcome = "safe-to-continue"

    return Result(outcome, findings, mode="structured" if structured is not None else "legacy",
                  hosted_ci_override_used=hosted_ci_override_covers_failed_pr, ci_only_reconciliation=ci_only_reconciliation)


def structured_pending_enrollment(path, raw, pr):
    requests = registered_failure_requests(path, raw, pr)
    return (bool(requests) and all(any(not request["requiredChecks"] or check in request["requiredChecks"]
                                     for request in requests) for check in pr.checks_pending)) or pending_history_covers_pending_checks(path, raw, pr)


def print_result(result: Result) -> None:
    print(f"RESULT: {result.outcome}")
    if result.mode == "structured":
        print(f"Readiness mode: structured/{result.version}; authority: none")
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
