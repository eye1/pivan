#!/usr/bin/env python3
"""Read-only structural inspection of task lifecycle state.

Completion is a caller-attributed judgment, not an evidence certificate. Legacy
RESULT names remain CLI-compatible: close-eligible means the saved lifecycle
handoff has a supported shape, never approval or proof of tests/merge/settlement.
Optional reports and supplied provider observations are not admission controls.
"""
from __future__ import annotations

import argparse
from dataclasses import dataclass, field
import json
from pathlib import Path
import re
import sys
from typing import Any

from terminal_gate_facts import owner

OPEN_TASK_STATUSES = {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed"}
SUCCESSFUL_CHECK_CONCLUSIONS = {"success", "skipped", "neutral"}
PENDING_CHECK_STATUSES = {"queued", "requested", "waiting", "pending", "in_progress", "in progress"}
ACTIONS_RUN_RE = re.compile(r"/actions/runs/(\d+)(?:/|$)")


@dataclass
class Finding:
    severity: str
    message: str


@dataclass
class Result:
    outcome: str
    findings: list[Finding] = field(default_factory=list)
    mode: str = "attributed"
    version: int = 1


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


def parse_actions_run_id(value):
    match = ACTIONS_RUN_RE.search(str(value or ""))
    return match.group(1) if match else None


def parse_pr_item(item: dict[str, Any]) -> PrState:
    pr = PrState(
        number=str(item.get("number")) if item.get("number") is not None else None,
        state=str(item.get("state")) if item.get("state") is not None else None,
        merged=item.get("merged") if isinstance(item.get("merged"), bool) else None,
        draft=bool(item.get("isDraft") or item.get("draft")),
        review_decision=item.get("reviewDecision"), body=str(item.get("body") or ""),
        url=str(item.get("url") or ""), head_ref_name=item.get("headRefName"),
        head_ref_oid=item.get("headRefOid"), base_ref_name=item.get("baseRefName"),
        merge_oid=(item.get("mergeCommit") or {}).get("oid") if isinstance(item.get("mergeCommit"), dict) else item.get("mergeCommitOid"),
    )
    if pr.merged is None:
        if item.get("mergedAt") or item.get("mergeCommit") or item.get("mergeCommitOid") or pr.state == "MERGED":
            pr.merged = True
        elif pr.state == "OPEN":
            pr.merged = False
    checks = item.get("statusCheckRollup") or item.get("checks") or []
    if isinstance(checks, dict):
        checks = checks.get("nodes", [])
    for check in checks if isinstance(checks, list) else []:
        if not isinstance(check, dict):
            continue
        name = str(check.get("name") or check.get("context") or check.get("workflowName") or "check")
        conclusion = str(check.get("conclusion") or "").lower()
        status = str(check.get("status") or check.get("state") or "").lower()
        run_id = parse_actions_run_id(check.get("detailsUrl") or check.get("detailsURL") or check.get("url"))
        if conclusion and conclusion not in SUCCESSFUL_CHECK_CONCLUSIONS:
            pr.checks_failed.append(name)
            pr.failed_check_runs.append(CheckRunRef(name, run_id, conclusion))
        elif status in PENDING_CHECK_STATUSES or not conclusion:
            pr.checks_pending.append(name)
            pr.pending_check_runs.append(CheckRunRef(name, run_id))
    return pr


def load_pr_metadata(path: Path | None) -> list[PrState]:
    if path is None:
        return []
    raw = json.loads(path.read_text())
    items = raw if isinstance(raw, list) else [raw]
    if not all(isinstance(item, dict) for item in items):
        raise ValueError("PR observation input must contain objects")
    return [parse_pr_item(item) for item in items]


def parse_checklist_status(path: Path) -> str | None:
    if not path.is_file():
        return None
    for line in path.read_text().splitlines():
        for prefix in ("## Status:", "**Status:**"):
            if line.startswith(prefix):
                return line[len(prefix):].strip()
    return None


def resolve_paths(path: Path) -> tuple[Path, Path]:
    path = path.absolute()
    if path.is_file():
        if path.name not in {"kanban.json", "checklist.md"}:
            raise ValueError("Expected task directory, kanban.json or checklist.md")
        path = path.parent
    return path / "kanban.json", path / "checklist.md"


def verify(kanban_path: Path, checklist_path: Path, pr_states: list[PrState] | None = None) -> Result:
    """Inspect only supported state; never fetch providers or read optional evidence."""
    findings = []
    try:
        if kanban_path.parent != checklist_path.parent or kanban_path.name != "kanban.json" or checklist_path.name != "checklist.md":
            raise ValueError("Lifecycle files must identify the same canonical task")
        for path in (kanban_path, checklist_path):
            if path.is_symlink():
                raise ValueError(f"Redirected lifecycle input: {path.name}")
        raw = json.loads(kanban_path.read_text())
        owner("rh-kanban-json-validate").validate(raw, profile="active")
        errors = owner("rh-checklist").verify(checklist_path)
        if errors:
            raise ValueError("; ".join(errors))
    except (OSError, ValueError, TypeError, KeyError) as error:
        return Result("failed", [Finding("failed", str(error))])
    status = parse_checklist_status(checklist_path)
    completed = status == "✅ Done"
    if (raw["currentLane"] == "Done") != completed:
        findings.append(Finding("warn", "Checklist and Kanban lifecycle differ; reconcile the partial lifecycle write. This is not a test/provider result."))
    scheduler = raw.get("scheduler") or {}
    findings.append(Finding("warn", f"Worker observation: {scheduler.get('runState') or 'unknown'}; unchanged by lifecycle inspection."))
    for pr in pr_states or []:
        findings.append(Finding("warn", f"PR #{pr.number}: state={pr.state or 'unknown'}, merged={pr.merged}, failed={pr.checks_failed}, pending={pr.checks_pending}; independent observations, not lifecycle permission."))
    pending = str(raw.get("substate") or "").lower() == "done evidence pending"
    return Result("close-eligible" if completed or pending else "safe-to-continue", findings)


def kanban_requires_hosted_ci_gate(raw: dict[str, Any]) -> bool:
    """Existing merge-action contract, not lifecycle authority; retained until S2."""
    tokens = {"hosted-ci", "hosted-ci-gate", "hosted ci", "hosted ci gate"}
    if any(str(value or "").strip().lower() in tokens for value in raw.get("stopConditions") or []):
        return True
    return any(isinstance(guard, dict) and str(guard.get("label") or "").strip().lower() in tokens
               and str(guard.get("status") or "").lower() not in {"not-required", "skipped"}
               for guard in raw.get("guardrails") or [])


def canonical_plan_smoke_omission(task_dir: Path, checklist_text: str) -> str | None:
    """Compatibility validation of an optional historical report, never admission.

    Retain its own wire semantics without allowing report validation to authorize
    or veto lifecycle/merge/launch. No completion consumer calls this predicate.
    """
    match = re.match(r"^(T[0-9]{4})-", task_dir.name)
    if not match or not re.search(r"^# Task " + match[1] + r"\s+[—–-]\s", checklist_text, re.MULTILINE):
        return None
    plan = task_dir / "plan.md"
    if plan.is_symlink() or not plan.is_file():
        return None
    text = plan.read_text()
    section = re.search(r"^## Constraints and explicit operator override\s*$([\s\S]*?)(?=^## |\Z)", text, re.MULTILINE)
    if not section:
        return None
    body = section.group(1)
    if any(identity != match[1] for identity in re.findall(r"\bT[0-9]{4}\b", body)):
        return None
    approval = re.search(r'(?:^|\n|[.!?]\s+)The operator explicitly says [“"](?P<reason>[^”"\n]+)[”"]; this ticket records that scoped Pivan-process override:', body, re.IGNORECASE)
    if not approval:
        return None
    reason = approval["reason"]
    if re.search(r"\b(if|unless|maybe|might|not|never|whether)\b|\?", reason, re.IGNORECASE):
        return None
    return reason if re.search(r"(?:^|[,;.]\s*)skip smoke(?:[.;]|$)", reason, re.IGNORECASE) else None


@dataclass(frozen=True)
class ScanScope:
    epic_dir: Path
    task_ids: frozenset[str] | None


def resolve_scan_scope(root: Path, scope_values: list[str] | None) -> list[ScanScope] | None:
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
            if len(matches) != 1:
                raise ValueError(f"No epic/task path matches --scope {raw!r}")
            resolved = matches[0].resolve()
        try:
            relative = resolved.relative_to(epics_dir)
        except ValueError as error:
            raise ValueError(f"--scope path must be under epics/: {resolved}") from error
        if not relative.parts or not re.match(r"^E\d{4}-", relative.parts[0]):
            raise ValueError(f"--scope path must name an epic/task under epics/: {resolved}")
        epic = epics_dir / relative.parts[0]
        identity = relative.parts[1].split("-", 1)[0] if len(relative.parts) >= 2 and re.match(r"^T(?!0000)[0-9]{4}-", relative.parts[1]) else None
        if identity is None:
            scoped[epic] = None
        elif epic not in scoped or scoped[epic] is not None:
            scoped[epic] = frozenset(set(scoped.get(epic) or []) | {identity})
    return [ScanScope(epic, ids) for epic, ids in sorted(scoped.items())]


def iter_open_kanban_tasks(root: Path, scope_values: list[str] | None = None):
    scopes = resolve_scan_scope(root, scope_values)
    roots = list((root / "epics").glob("E[0-9][0-9][0-9][0-9]-*/T*-*")) if scopes is None else []
    for scope in scopes or []:
        if scope.task_ids is None:
            roots.extend(scope.epic_dir.glob("T*-*"))
        else:
            for identity in scope.task_ids:
                roots.extend(scope.epic_dir.glob(f"{identity}-*"))
    result = []
    for task in sorted(set(roots)):
        status = parse_checklist_status(task / "checklist.md")
        if status in OPEN_TASK_STATUSES and (task / "kanban.json").is_file():
            result.append((task / "kanban.json", task / "checklist.md", status))
    return result


def scan_open_tasks(root: Path, scope_values: list[str] | None = None) -> Result:
    findings = []
    for kanban, checklist, status in iter_open_kanban_tasks(root, scope_values):
        result = verify(kanban, checklist)
        print(f"{kanban.parent.relative_to(root)}: {result.outcome} ({status})")
        findings.extend(Finding(item.severity, f"{kanban.parent.name}: {item.message}") for item in result.findings if item.severity == "failed")
    return Result("failed" if findings else "safe-to-continue", findings)


def print_result(result):
    print(f"RESULT: {result.outcome}")
    print("Lifecycle inspection: attributed/1; evidence certification: none; authority: none")
    for finding in result.findings:
        print(f"- {finding.severity}: {finding.message}")


def exit_code(outcome):
    return 0 if outcome in {"safe-to-continue", "close-eligible"} else 3


def main(argv=None):
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-terminal-state", description=__doc__)
    parser.add_argument("path", nargs="?", default=".")
    parser.add_argument("--pr-json", type=Path, help="optional provider observations to display, never lifecycle permission")
    parser.add_argument("--scan-open", action="store_true")
    parser.add_argument("--scope", nargs="*")
    parser.add_argument("--soft-exit", "--report-only", action="store_true")
    args = parser.parse_args(argv)
    try:
        result = (scan_open_tasks(Path(args.path).resolve(), args.scope) if args.scan_open else
                  verify(*resolve_paths(Path(args.path)), load_pr_metadata(args.pr_json)))
    except (OSError, ValueError, TypeError, KeyError) as error:
        result = Result("failed", [Finding("failed", str(error))])
    print_result(result)
    return 0 if args.soft_exit else exit_code(result.outcome)


if __name__ == "__main__":
    sys.exit(main())
