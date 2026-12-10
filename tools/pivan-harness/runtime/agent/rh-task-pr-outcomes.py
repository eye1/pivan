#!/usr/bin/env python3
import importlib.util
import json
import sys
from pathlib import Path
from urllib.parse import urlparse

from kanban_transition import PR_RECORD_FAILURE, PullRequestRecordError, record_task_pull_request


NON_ENROLLED_REASON = "workflow identity unavailable and repository is not enrolled"


def load_sibling(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[name] = module
    spec.loader.exec_module(module)
    return module


def require(condition, message):
    if not condition:
        raise ValueError(message)


def repository_url(value):
    parsed = urlparse(value)
    require(parsed.scheme == "https" and parsed.netloc and not parsed.query and not parsed.fragment,
            "invalid repository URL")
    require(len(parsed.path.strip("/").split("/")) == 2 and not value.endswith("/"),
            "invalid repository owner/name")
    return value


def pr_url(value, repo):
    require(isinstance(value, str) and value.startswith(repo + "/pull/"), "PR repository mismatch")
    number = value[len(repo + "/pull/"):]
    require(number.isdigit() and int(number) > 0, "invalid PR URL")
    return int(number)


def validate_pr(item, repo, head, base):
    require(isinstance(item, dict), "PR metadata must be an object")
    number = pr_url(item.get("url"), repo)
    require(type(item.get("number")) is int and item["number"] == number, "PR number mismatch")
    require(item.get("headRefName") == head and item.get("baseRefName") == base,
            "PR head/base mismatch")
    require(item.get("state") in {"OPEN", "MERGED", "CLOSED"}, "unknown PR state")
    return item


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
    registrar = load_sibling("rh-kanban-remote-ci")
    owner, name = registrar.repository_from_pr_url(pr["url"])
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
        policy = load_sibling("rh-kanban-terminal-state")
        require(not policy.kanban_requires_hosted_ci_gate(metadata),
                "explicit hosted-CI gate requires enrollment")
        require(not registrar.has_enrolled_workflow(kanban, owner, name)
                and not any(registrar.workflow_from_pr(pr, repo_path).values()),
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
            and registrar.repository_equal(request.get("repository"), {"owner": owner, "name": name})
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
    elif mode in {"view", "created"}:
        item = validate_pr(payload, repo, head, base)
        if mode == "created":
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
    except (ValueError, TypeError, KeyError, OSError) as error:
        print(f"ERROR: {error}", file=sys.stderr)
        sys.exit(1)
