from __future__ import annotations

import json

def context_key(context):
    return json.dumps([context[key] for key in ("workflowId", "event", "ref", "pr")], separators=(",", ":"))


def protected_event(repo, context):
    branch = repo["branches"].get(context.get("ref"))
    return bool(isinstance(context.get("event"), str)
                and (context["event"] != "push" or branch and branch.get("current") is False)
                and not context["event"].startswith("pull_request") and context.get("pr") is None and branch and not branch.get("detached")
                and branch["state"] != "not-configured")


def current_contexts(repo):
    return [row for row in repo["branches"].values()
            if row.get("current", True) and not row.get("detached") and row["state"] != "not-configured"] + [
            row for row in repo.get("contexts", {}).values()
            if row.get("current", True) and protected_event(repo, row["context"])]


def monitored(repo):
    rows = list(repo["branches"].values())
    return bool(repo.get("error") or repo.get("eventError") or current_contexts(repo)
                or (not rows and not repo.get("discoveredAt")))
