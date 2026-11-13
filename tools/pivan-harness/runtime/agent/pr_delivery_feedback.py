"""Pure, recorded-state PR feedback; no provider calls, mutations or authority."""
import json
import re
import sys


def accepted_unmerged(pr):
    disposition = pr.get("deliveryDisposition")
    return (isinstance(disposition, dict) and disposition.get("kind") == "accepted-unmerged"
            and isinstance(disposition.get("reason"), str) and bool(disposition["reason"].strip()))


def advisories(status, metadata):
    done = status == "✅ Done"
    qa = status not in {"✅ Done", "❌ Cancelled"} and metadata["currentLane"] == "QA"
    if not done and not qa:
        return []
    targets = {}
    for repo in metadata["repositories"]:
        for index, pr in enumerate(repo["pullRequests"]):
            if (pr["state"] or "").lower() != "open":
                continue
            url_number = re.search(r"/pull/(\d+)$", pr["url"] or "")
            number = pr["number"] or (url_number.group(1) if url_number else None)
            identity = (f"{repo['name']}/#{number}" if number else pr["url"]
                        or f"{repo['name']}/PR record {index + 1} (identifier unavailable)")
            key = (repo["name"], str(number) if number else pr["url"] or f"record:{index}")
            # A duplicate acknowledgement cannot hide an unresolved duplicate.
            targets[key] = (identity, targets.get(key, (None, True))[1] and accepted_unmerged(pr))
    messages = []
    for key in sorted(targets):
        identity, accepted = targets[key]
        if done and not accepted:
            repo_name, selector = key
            option = f"--pr-number {selector}" if selector.isdigit() else f"--pr-url {selector}"
            messages.append(f"WARN: PR {identity} is recorded open; completion does not imply merge. "
                            "If unfinished delivery is intentional, record it: pivan-harness "
                            f"kanban-pr-disposition <task> --repo {repo_name} {option} --reason \"...\"")
        elif qa:
            messages.append(f"WARN: PR {identity} is recorded open; lane remains QA. "
                            "Consider Review/PR, or explain why QA remains current.")
    if messages:
        reminder = "Reconcile checklist work and lifecycle; keep operational lane and next action in Kanban."
        if done:
            reminder += " For Done, review unchecked items, open PRs and failed/pending validation."
        messages.append("REMINDER: " + reminder)
    return messages


def emit_task_advisories(task, status):
    """Optional diagnostics cannot change an otherwise successful synchronization."""
    path = task / "kanban.json"
    if not path.exists():
        return
    try:
        from kanban_transition import schema_validator
        validator = schema_validator()
        metadata = json.loads(path.read_text(encoding="utf-8"))
        validator.validate(metadata, profile=validator.lifecycle_profile(path))
        for message in advisories(status, metadata):
            print(message)
    except (OSError, ValueError, TypeError) as error:
        print(f"  warning: PR delivery feedback unavailable for {path}: {error}", file=sys.stderr)
