#!/usr/bin/env python3
"""Task-triggered protected-branch monitoring and narrow legacy adapters.

Ordinary registration/observation use the durable workspace branch-health owner;
no historical task alarm sweep, retrospective repair or lifecycle mutation runs.
Explicit saved hosted-coverage enrollment retains its schema-v1 proof adapter.
Historical merge records are inert.
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

from remote_ci_receipt_compat import RecordRefusal
import remote_ci_registration as registration


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="pivan-harness kanban-remote-ci", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    reg = sub.add_parser("register")
    reg.add_argument("--task", type=Path, required=True)
    reg.add_argument("--kind", choices=["feature", "base"], required=True)
    reg.add_argument("--repo-label")
    reg.add_argument("--repository", required=True, help="GitHub owner/name")
    reg.add_argument("--workflow-name")
    reg.add_argument("--workflow-path")
    reg.add_argument("--workflow-id")
    reg.add_argument("--required-check", action="append", default=[])
    reg.add_argument("--target-branch")
    reg.add_argument("--target-ref", required=True)
    reg.add_argument("--required-sha", required=True)
    reg.add_argument("--pr-number", type=int)
    reg.add_argument("--pr-url")
    reg.add_argument("--registered-at", required=True)
    reg.add_argument("--state", choices=["pending", "merge-pending", "failed", "unavailable"], default="pending")

    pr = sub.add_parser("register-pr-json")
    pr.add_argument("--task", type=Path, required=True)
    pr.add_argument("--pr-json", type=Path, required=True)
    pr.add_argument("--kind", choices=["feature", "base"], required=True)
    pr.add_argument("--repo-label")
    pr.add_argument("--repo-path")
    pr.add_argument("--registered-at")
    pr.add_argument("--state", choices=["pending", "merge-pending", "failed", "unavailable"], default="pending")

    obs = sub.add_parser("observe")
    obs.add_argument("--workspace", type=Path, required=True)
    obs.add_argument("--refresh-metadata", action="store_true", help="Refresh bounded monitoring scope within ordinary single-flight admission")
    return parser


def main(argv: list[str] | None = None) -> int:
    args = build_parser().parse_args(argv)
    try:
        if args.command == "register":
            result = registration.register(
                task=args.task, repository=args.repository, kind=args.kind, repo_label=args.repo_label,
                workflow={"name": args.workflow_name, "path": args.workflow_path, "id": args.workflow_id},
                required_checks=args.required_check, target_branch=args.target_branch, target_ref=args.target_ref,
                required_sha=args.required_sha, pr_number=args.pr_number, pr_url=args.pr_url,
                registered_at=args.registered_at, state=args.state,
            )
        elif args.command == "register-pr-json":
            result = registration.register_pr_json(task=args.task, pr_json=args.pr_json, kind=args.kind,
                repo_label=args.repo_label, repo_path=args.repo_path, registered_at=args.registered_at, state=args.state)
        else:
            result = registration.observe_workspace_result(args.workspace, refresh_metadata=args.refresh_metadata)
    except RecordRefusal as exc:
        raise SystemExit(str(exc)) from exc
    except registration.RemoteCiBusy as exc:
        if args.command not in {"register", "register-pr-json"}:
            raise
        print(json.dumps(exc.diagnostic(), sort_keys=True))
        return 2
    print(json.dumps(result, sort_keys=True))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
