#!/usr/bin/env python3
import json
import os
from pathlib import Path
import sys

from kanban_schema import kanban_requires_hosted_ci_gate
from kanban_writer import PR_RECORD_FAILURE, PullRequestRecordError, record_task_pull_request
from remote_ci_receipt_compat import RecordRefusal, repository_equal, repository_from_pr_url
from remote_ci_registration import has_enrolled_workflow, workflow_from_pr
from task_pr_evidence import save_snapshot
from task_pr_identity import pr_url, repository_url, require, validate_pr


NON_ENROLLED_REASON = "workflow identity unavailable and repository is not enrolled"


def select_open(items, repo, head, base):
    require(isinstance(items, list), "PR list must be an array")
    require(len(items) < 100, "PR history query is truncated; inspect matching PRs before retrying")
    prs = [validate_pr(item, repo, head, base) for item in items]
    opened = [item for item in prs if item["state"] == "OPEN"]
    require(len(opened) <= 1, "multiple matching OPEN PRs; inspect before retrying")
    if opened:
        return opened[0]
    require(not any(item["state"] == "CLOSED" for item in prs),
            "CLOSED-unmerged PR history requires explicit review; not reopening or creating")
    return None


def registration_result(output, pr, task, repo_path):
    results = output if isinstance(output, list) else [output]
    require(len(results) == 1 and isinstance(results[0], dict), "expected one registration result")
    result = results[0]
    require("error" not in result and type(result.get("changed")) is bool,
            "invalid or failed registration result")
    kanban = task if task.name == "kanban.json" else task / "kanban.json"
    require(isinstance(result.get("kanban"), str) and Path(result["kanban"]).resolve() == kanban.resolve(),
            "registration task mismatch")
    metadata = json.loads(kanban.read_text())
    require(isinstance(metadata, dict), "invalid Kanban metadata")
    owner, name = repository_from_pr_url(pr["url"])
    if result.get("monitoring") == "protected-branches":
        from branch_health_store import Store
        require(result.get("schemaVersion") == 1 and result.get("repository") == f"{owner}/{name}".lower(),
                "unsupported branch-health enrollment receipt")
        state = Store(kanban.resolve().parents[3]).load()
        association = state["tasks"].get(result.get("associationId"))
        require(isinstance(association, dict) and association.get("taskPath") == str(kanban.parent.resolve())
                and association.get("pr") == pr["number"] and association.get("prUrl") == pr["url"]
                and association.get("base") == pr["baseRefName"]
                and association.get("repository") == f"{owner}/{name}".lower(),
                "missing or mismatched durable repository enrollment")
        return None
    if result.get("skipped") is True:
        require(result.get("reason") == NON_ENROLLED_REASON and result.get("changed") is False
                and result.get("repository") == f"{owner}/{name}" and "requestId" not in result,
                "unknown or mismatched registration skip")
        require(not kanban_requires_hosted_ci_gate(metadata),
                "explicit hosted-CI gate requires enrollment")
        require(not has_enrolled_workflow(kanban, owner, name)
                and not any(workflow_from_pr(pr, repo_path).values()),
                "repository has an enrollment/workflow contract; skip is not eligible")
        return f"WARNING: PR operation succeeded; remote CI not enrolled/unavailable: {NON_ENROLLED_REASON}."
    require("skipped" not in result or result["skipped"] is False, "invalid registration skip flag")
    request_id = result.get("requestId")
    require(isinstance(request_id, str) and bool(request_id), "missing registration requestId")
    remote_ci = metadata.get("remoteCi")
    require(isinstance(remote_ci, dict) and isinstance(remote_ci.get("activeRequests"), list),
            "missing persisted enrollment evidence")
    requests = [request for request in remote_ci["activeRequests"]
                if isinstance(request, dict) and request.get("requestId") == request_id]
    require(len(requests) == 1, "missing or ambiguous persisted registration request")
    request = requests[0]
    require(request.get("kind") == "feature"
            and repository_equal(request.get("repository"), {"owner": owner, "name": name})
            and request.get("targetBranch") == pr["headRefName"]
            and request.get("requiredSha") == pr.get("headRefOid")
            and request.get("pullRequest") == {"number": pr["number"], "url": pr["url"]}
            and isinstance(request.get("workflow"), dict)
            and any(request["workflow"].get(key) for key in ("name", "path", "id")),
            "persisted registration does not match the authoritative PR")
    return None


def main():
    mode, *args = sys.argv[1:]
    if mode == "repository":
        print(repository_url(sys.stdin.read().strip()))
        return
    if mode == "created-url":
        value = sys.stdin.read().strip()
        pr_url(value, args[0])
        print(value)
        return
    payload = json.load(sys.stdin)
    if mode == "registration":
        warning = registration_result(payload, json.loads(args[0]), Path(args[1]), Path(args[2]))
        if warning:
            print(warning, file=sys.stderr)
        return
    if mode == "record":
        record_task_pull_request(args[0], payload, default_ci="pending")
        return
    repo, head, base = args[:3]
    if mode == "select":
        item = select_open(payload, repo, head, base)
        if item:
            print(json.dumps(item))
    elif mode == "view":
        number, task = args[3:]
        item = validate_pr(payload, repo, head, base, number=int(number) if number else None)
        encoded = json.dumps(item)
        fact = f"PR #{item['number']} {item['state']} head={item.get('headRefOid') or 'unknown'} base={item.get('baseRefName') or 'unknown'}"
        if item["state"] == "MERGED":
            commit = item.get("mergeCommit")
            oid = commit.get("oid") if isinstance(commit, dict) else None
            fact += f" merge={oid or 'unknown'} mergedAt={item.get('mergedAt') or 'unknown'}"
        print(encoded)
        print(fact)
        if task:
            path = save_snapshot(task, os.environ.get("PIVAN_WORKSPACE_ROOT"), item, encoded + "\n")
            print(f"Saved PR evidence: {path}")
    elif mode == "created":
        item = validate_pr(payload, repo, head, base)
        require(item["state"] == "OPEN" and item["url"] == args[3],
                "created PR query did not return the expected OPEN PR")
        print(json.dumps(item))
    else:
        raise ValueError("unknown task-pr outcome operation")


if __name__ == "__main__":
    try:
        main()
    except PullRequestRecordError as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(PR_RECORD_FAILURE)
    except RecordRefusal as error:
        sys.exit(str(error))
    except (ValueError, TypeError, KeyError, OSError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
