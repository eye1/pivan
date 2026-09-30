#!/usr/bin/env python3
"""Settle a stale failed gate only after source delivery is independently verified."""
from __future__ import annotations

import argparse
import hashlib
import importlib.util
import json
import os
import subprocess
import sys
import time
from pathlib import Path
from typing import Any


AGENT_DIR = Path(__file__).resolve().parent


def load_terminal_module():
    spec = importlib.util.spec_from_file_location(
        "rh_kanban_terminal_state", AGENT_DIR / "rh-kanban-terminal-state.py"
    )
    module = importlib.util.module_from_spec(spec)
    sys.modules.setdefault(spec.name, module)
    spec.loader.exec_module(module)  # type: ignore[union-attr]
    return module


terminal = load_terminal_module()


def now_iso() -> str:
    return time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())


def digest_json(value: Any) -> str:
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def run_git(worktree: Path, *args: str) -> str:
    result = subprocess.run(
        ["git", "-C", str(worktree), *args],
        text=True,
        capture_output=True,
        timeout=30,
        env={k: v for k, v in os.environ.items() if k not in {"GIT_DIR", "GIT_WORK_TREE"}},
    )
    if result.returncode != 0:
        detail = (result.stderr or result.stdout).strip() or "git command failed"
        raise ValueError(detail)
    return result.stdout.strip()


def clean_delivered_source(worktree: Path) -> tuple[str, str]:
    root = worktree.resolve(strict=True)
    if run_git(root, "status", "--porcelain", "--untracked-files=normal"):
        raise ValueError("source worktree is dirty or has untracked files")
    head = run_git(root, "rev-parse", "HEAD")
    origin_main = run_git(root, "rev-parse", "origin/main")
    run_git(root, "merge-base", "--is-ancestor", head, "origin/main")
    return head, origin_main


def selected_hitl(metadata: dict[str, Any]) -> list[str]:
    gates = metadata.get("hitlGates") if isinstance(metadata.get("hitlGates"), dict) else {}
    return [name for name in ("qaManualSmoke", "reviewPr", "deployRelease") if gates.get(name)]


def failed_guardrails(metadata: dict[str, Any]) -> list[str]:
    failed = []
    for guardrail in metadata.get("guardrails") if isinstance(metadata.get("guardrails"), list) else []:
        if not isinstance(guardrail, dict):
            continue
        if str(guardrail.get("status") or "").lower() in {"failed", "needs-operator"}:
            failed.append(str(guardrail.get("label") or guardrail.get("status") or "guardrail"))
    return failed


def current_failed_remote_ci(metadata: dict[str, Any]) -> bool:
    remote = metadata.get("remoteCi") if isinstance(metadata.get("remoteCi"), dict) else {}
    for request in remote.get("activeRequests") if isinstance(remote.get("activeRequests"), list) else []:
        if isinstance(request, dict) and str(request.get("state") or "").lower() in {"failed", "failure", "error"}:
            return True
    return False


def flatten_prs(pr_json: Path) -> list[Any]:
    raw = json.loads(pr_json.read_text())
    items = raw if isinstance(raw, list) else [raw]
    return [terminal.parse_pr_item(item) for item in items if isinstance(item, dict)]


def pick_pr(prs: list[Any], number: str | None) -> Any:
    if number is not None:
        for pr in prs:
            if pr.number == str(number):
                return pr
        raise ValueError(f"PR #{number} not found in --pr-json")
    merged = [pr for pr in prs if pr.merged is True]
    if len(merged) != 1:
        raise ValueError("expected exactly one merged PR in --pr-json or pass --pr-number")
    return merged[0]


def require_delivery_text(validation: str, smoke: str, release_note: str) -> None:
    combined = f"{validation}\n{smoke}\n{release_note}"
    if not terminal.contains_local_ci_sufficient_pass(combined):
        raise ValueError("validation evidence must record a passing final local validation/build")
    if not terminal.contains_smoke_pass(combined):
        raise ValueError("smoke evidence must record a passing final smoke or explicit nonvisual pass")
    if not terminal.contains_release_note_decision(combined):
        raise ValueError("release-note evidence must record a release-note fragment or not-required decision")
    if terminal.contains_validation_failure(combined) or terminal.contains_ci_failure(combined):
        raise ValueError("current validation/smoke/CI failure evidence cannot be superseded")


def ensure_task_state_allows(metadata: dict[str, Any], checklist: str) -> None:
    status = terminal.parse_checklist_status_from_text(checklist) if hasattr(terminal, "parse_checklist_status_from_text") else None
    if status is None:
        for line in checklist.splitlines():
            if line.startswith("## Status:"):
                status = line[len("## Status:") :].strip()
                break
    if status and not status.startswith("🟡 In progress"):
        raise ValueError("delivered-source recovery requires an unfinished In progress task")
    if metadata.get("modeType") != "Dispatcher-managed" or metadata.get("autonomyLevel") != "A3":
        raise ValueError("delivered-source recovery requires dispatcher-managed A3 metadata")
    scheduler = metadata.get("scheduler") if isinstance(metadata.get("scheduler"), dict) else {}
    if scheduler.get("stopRequested") not in (None, False) or scheduler.get("pauseRequested") not in (None, False):
        raise ValueError("Stop/pause remains a gate")
    gates = selected_hitl(metadata)
    if gates:
        raise ValueError("selected human gates remain: " + ", ".join(gates))
    guards = failed_guardrails(metadata)
    if guards:
        raise ValueError("failed/unresolved guardrails remain: " + ", ".join(guards))


def current_pr_check_summary(pr: Any) -> str:
    if pr.checks_pending:
        return "registered async hygiene"
    return "successful/skipped"


def pr_number_value(pr: Any) -> int | str | None:
    if pr.number is None:
        return None
    return int(pr.number) if str(pr.number).isdigit() else pr.number


def repository_snapshot(metadata: dict[str, Any], repo_name: str, pr: Any, recovery_id: str) -> list[dict[str, Any]]:
    repositories = json.loads(json.dumps(metadata.get("repositories") or []))
    matched = False
    for repository in repositories:
        if not isinstance(repository, dict) or repository.get("name") != repo_name:
            continue
        for item in repository.get("pullRequests") if isinstance(repository.get("pullRequests"), list) else []:
            if not isinstance(item, dict):
                continue
            same_number = pr.number is not None and str(item.get("number")) == str(pr.number)
            same_url = pr.url and str(item.get("url") or "") == pr.url
            if same_number or same_url:
                item["number"] = pr_number_value(pr)
                item["state"] = "MERGED"
                item["ci"] = f"passed — delivered-source recovery {recovery_id} verified current PR checks or registered async hygiene"
                item["taskLink"] = item.get("taskLink") or "PR body backlink present"
                matched = True
    if not matched:
        repositories.append(
            {
                "name": repo_name,
                "baseBranch": "main",
                "featureBranch": pr.head_ref_name or "delivered-source",
                "deployTarget": None,
                "pullRequests": [
                    {
                        "number": pr_number_value(pr),
                        "url": pr.url,
                        "state": "MERGED",
                        "ci": f"passed — delivered-source recovery {recovery_id} verified current PR checks or registered async hygiene",
                        "taskLink": "PR body backlink present",
                    }
                ],
            }
        )
    return repositories


def build_recovery(
    *,
    task: Path,
    metadata: dict[str, Any],
    repo_name: str,
    source_revision: str,
    origin_main: str,
    pr: Any,
    validation_evidence: str,
    smoke_evidence: str,
    release_note_evidence: str,
) -> dict[str, Any]:
    recovery_id = hashlib.sha256(
        f"{task}\0{repo_name}\0{pr.number}\0{origin_main}\0{time.time_ns()}".encode()
    ).hexdigest()[:16]
    stale = {
        "currentLane": metadata.get("currentLane"),
        "substate": metadata.get("substate"),
        "handoffEvidence": metadata.get("handoffEvidence"),
        "handoffNextAction": metadata.get("handoffNextAction"),
        "scheduler": {
            "runState": (metadata.get("scheduler") or {}).get("runState"),
            "lastOutcome": (metadata.get("scheduler") or {}).get("lastOutcome"),
            "stopReason": (metadata.get("scheduler") or {}).get("stopReason"),
        },
        "remoteCi": metadata.get("remoteCi"),
        "repositories": metadata.get("repositories"),
    }
    record = {
        "schemaVersion": 1,
        "id": recovery_id,
        "at": now_iso(),
        "taskPath": str(task),
        "staleFailureDigest": digest_json(stale),
        "repository": repo_name,
        "sourceRevision": source_revision,
        "deliveredRevision": origin_main,
        "originMain": origin_main,
        "pr": {
            "number": pr_number_value(pr),
            "url": pr.url,
            "state": "MERGED",
            "headRefName": pr.head_ref_name,
            "headRefOid": pr.head_ref_oid,
            "mergeCommit": None,
            "checks": current_pr_check_summary(pr),
        },
        "validationEvidence": validation_evidence,
        "smokeEvidence": smoke_evidence,
        "releaseNoteEvidence": release_note_evidence,
        "provenance": "source-helper assessment",
        "remainingGates": {
            "hitl": "clear",
            "guardrails": "clear",
            "stopPause": "clear",
            "pr": "merged",
            "ci": "clear — current PR checks successful/skipped or registered async hygiene; stale projection archived",
            "validationSmoke": "current final validation and smoke evidence recorded",
        },
        "historicalFields": list(stale.keys()),
    }
    return record


def validate_record(record: dict[str, Any], task: Path) -> None:
    required = {
        "schemaVersion", "id", "at", "taskPath", "staleFailureDigest", "repository",
        "sourceRevision", "deliveredRevision", "originMain", "pr", "validationEvidence",
        "smokeEvidence", "releaseNoteEvidence", "provenance", "remainingGates", "historicalFields",
    }
    if not isinstance(record, dict) or set(record) != required:
        actual = set(record) if isinstance(record, dict) else set()
        raise ValueError(f"delivered-source recovery schema drift: missing={sorted(required-actual)}, extra={sorted(actual-required)}")
    if record["schemaVersion"] != 1 or record["taskPath"] != str(task):
        raise ValueError("delivered-source recovery does not match this task/runtime")
    if not isinstance(record["id"], str) or not record["id"] or not isinstance(record["staleFailureDigest"], str):
        raise ValueError("delivered-source recovery identity is invalid")
    if set(record["remainingGates"].values()) & {"failed", "needs-operator", "blocked"}:
        raise ValueError("delivered-source recovery records uncleared gates")


def apply(task: Path, args: argparse.Namespace) -> dict[str, Any]:
    task = task.resolve()
    kanban_path = task / "kanban.json"
    checklist_path = task / "checklist.md"
    original_bytes = kanban_path.read_bytes()
    metadata = json.loads(original_bytes)
    checklist = checklist_path.read_text()
    ensure_task_state_allows(metadata, checklist)
    require_delivery_text(args.validation_evidence, args.smoke_evidence, args.release_note_evidence)

    prs = flatten_prs(args.pr_json)
    pr = pick_pr(prs, args.pr_number)
    if pr.open_unmerged:
        raise ValueError("PR is open/unmerged; ordinary merge or Review/PR gate remains")
    if pr.approval_required:
        raise ValueError("PR requires review/merge approval or is draft")
    if pr.checks_failed:
        raise ValueError("current PR checks are failed: " + ", ".join(pr.checks_failed))
    if pr.checks_pending and pr.merged is not True:
        raise ValueError("unmerged PR checks are pending: " + ", ".join(pr.checks_pending))

    source_worktree = args.source_worktree
    if source_worktree is None:
        source_worktree = task.parents[2] / "tmp" / task.parent.name[:5] / task.name[:5] / "source-worktrees" / args.repo
    source_revision, origin_main = clean_delivered_source(source_worktree)

    stale_failure_present = (
        str((metadata.get("scheduler") or {}).get("runState") or "").lower() == "failed"
        or terminal.contains_validation_failure("\n".join(str(metadata.get(k) or "") for k in ("substate", "handoffEvidence")))
        or terminal.contains_ci_failure("\n".join(str(metadata.get(k) or "") for k in ("substate", "handoffEvidence")))
        or current_failed_remote_ci(metadata)
        or any(
            terminal.contains_ci_failure(str(pr_item.get("ci") or ""))
            for repo in metadata.get("repositories") if isinstance(metadata.get("repositories"), list)
            for pr_item in (repo.get("pullRequests") if isinstance(repo, dict) and isinstance(repo.get("pullRequests"), list) else [])
            if isinstance(pr_item, dict)
        )
    )
    if not stale_failure_present:
        raise ValueError("no stale failed local/CI projection found to supersede")

    record = build_recovery(
        task=task,
        metadata=metadata,
        repo_name=args.repo,
        source_revision=source_revision,
        origin_main=origin_main,
        pr=pr,
        validation_evidence=args.validation_evidence,
        smoke_evidence=args.smoke_evidence,
        release_note_evidence=args.release_note_evidence,
    )
    validate_record(record, task)

    updated = json.loads(json.dumps(metadata))
    history = updated.setdefault("historicalExecutionEvidence", [])
    if not isinstance(history, list):
        raise ValueError("historicalExecutionEvidence must be an array")
    for field in ["currentLane", "substate", "handoffEvidence", "handoffNextAction", "pushback", "remoteCi", "repositories"]:
        history.append({"field": field, "value": metadata.get(field), "reason": f"Delivered-source recovery {record['id']} archived stale field"})
    history.append({"field": "scheduler", "value": metadata.get("scheduler"), "reason": f"Delivered-source recovery {record['id']} archived stale scheduler projection"})
    history.append({"field": "deliveredSourceRecovery", "value": record, "reason": "Verified delivered source supersedes stale failed local/CI projection; failure history retained"})

    updated["currentLane"] = "Review/PR"
    updated["substate"] = "Done evidence pending"
    updated["handoffEvidence"] = (
        f"Delivered-source recovery {record['id']} verified PR #{pr.number} merged at origin/main {origin_main[:12]}; "
        f"{args.validation_evidence}; {args.smoke_evidence}; {args.release_note_evidence}; "
        "stale failed local/CI projection archived, no guardrail/HITL/PR/check gate remains."
    )
    updated["handoffNextAction"] = args.next_action
    updated["handoffResumePrompt"] = None
    updated["pushback"] = None
    updated["repositories"] = repository_snapshot(metadata, args.repo, pr, record["id"])
    if isinstance(updated.get("remoteCi"), dict):
        updated["remoteCi"]["activeRequests"] = []
    scheduler = updated.setdefault("scheduler", {})
    scheduler["runState"] = "succeeded"
    scheduler["lastOutcome"] = f"Delivered-source recovery {record['id']} verified delivered source; run terminal verifier then finalizer."
    scheduler["stopReason"] = None
    updated["lastUpdated"] = record["at"]
    updated.setdefault("transitions", []).append(
        {
            "at": record["at"],
            "phase": "review-pr",
            "fromLane": metadata.get("currentLane"),
            "toLane": "Review/PR",
            "reason": "Delivered-source recovery settled stale failed local/CI projection",
            "evidence": updated["handoffEvidence"],
            "nextAction": args.next_action,
        }
    )

    if args.dry_run:
        return {"status": "dry-run", "recovery": record, "taskPath": str(task)}
    if hashlib.sha256(kanban_path.read_bytes()).digest() != hashlib.sha256(original_bytes).digest():
        raise ValueError("kanban.json changed concurrently; reread before retrying")
    tmp = kanban_path.with_name(f".kanban.{record['id']}.tmp")
    tmp.write_text(json.dumps(updated, indent=2) + "\n")
    os.replace(tmp, kanban_path)
    return {"status": "applied", "recovery": record, "taskPath": str(task)}


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("task", type=Path)
    parser.add_argument("--repo", required=True)
    parser.add_argument("--source-worktree", type=Path)
    parser.add_argument("--pr-json", type=Path, required=True)
    parser.add_argument("--pr-number")
    parser.add_argument("--validation-evidence", required=True)
    parser.add_argument("--smoke-evidence", required=True)
    parser.add_argument("--release-note-evidence", required=True)
    parser.add_argument(
        "--next-action",
        default="Run pivan-harness kanban-terminal-state --soft-exit, then task-finalize --close-authorized if close-eligible.",
    )
    parser.add_argument("--dry-run", action="store_true")
    args = parser.parse_args(argv)
    try:
        result = apply(args.task, args)
    except (ValueError, OSError, json.JSONDecodeError, subprocess.SubprocessError) as error:
        result = {"status": "rejected", "message": str(error)}
    print(json.dumps(result, indent=2, sort_keys=True))
    return 0 if result.get("status") in {"applied", "dry-run"} else 1


if __name__ == "__main__":
    sys.exit(main())
