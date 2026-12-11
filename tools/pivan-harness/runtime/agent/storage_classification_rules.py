from __future__ import annotations

import bisect
import re

BUILD_NAMES = frozenset(("target", "node_modules", ".next", "dist"))
INTERNAL_SCRATCH = frozenset((".pivan-maintenance", ".remote-ci-observer", ".metadata_never_index",
                              "task-id-reservation-locks", "task-scratch-legacy.json"))
ARTIFACT_REFERENCE = re.compile(r"`(artifacts/[^`\s<>*?\[]+)`")


class Refusal(ValueError):
    pass


def verdict(value, *reasons):
    return {"verdict": value, "reasons": [reason for reason in reasons if reason]}


def check_location(category, relative):
    if category is None:
        raise Refusal("outside the workspace, repositories and worktree roots")
    if not relative:
        raise Refusal("a root or category root is never removed")
    if category == "taskFiles":
        raise Refusal("task files (epics/) are excluded")
    if ".git" in relative:
        raise Refusal("Git metadata is never removed")
    if category == "mainRepos" and len(relative) == 1:
        raise Refusal("a Main repos checkout is never removed")


def owner_protection(error, protection):
    if error:
        return verdict("kept", error)
    if protection:
        return verdict("kept", f"owner task protected: {protection}")
    return None


def owner_window(decision):
    if decision["state"] == "nonterminal":
        return verdict("kept", "owner task is not Done or Cancelled"), None
    eligible_at = decision["eligibleAt"]
    if decision["state"] == "retained":
        return verdict("kept", f"inside the retention window until {eligible_at}"), eligible_at
    return None, eligible_at


def users_under(prefix, paths, commands):
    pids = set()
    for value, pid in paths[bisect.bisect_left(paths, (prefix, "")):]:
        if not value.startswith(prefix):
            break
        if value == prefix or value.startswith(prefix + "/"):
            pids.add(pid)
    return [{"pid": int(pid), "command": commands.get(pid, "")} for pid in sorted(pids, key=int)]


def process_verdict(users, error):
    if users is None:
        return verdict("kept", f"process use unknown: {error}"), "unknown"
    if users:
        return verdict("kept", "in use by a running process (open file, cwd or program)"), users
    return None, []


def with_process_use(result, use, users):
    result["inUse"] = users
    if result["verdict"] == "candidate" and use:
        result.update(use)
    return result


def build_output_scope(relative, is_checkout):
    if not is_checkout:
        return "not inside a Git checkout"
    if not any(part in BUILD_NAMES for part in relative):
        return "not a rebuildable build-output subtree"
    return None


def build_output_git_problem(ignored_code, tracked_code, tracked_output):
    if ignored_code == 1:
        return "not ignored by Git"
    if ignored_code != 0 or tracked_code != 0:
        return "Git ignore/tracking evidence unavailable"
    if tracked_output.strip("\0"):
        return "contains tracked files"
    return None


def build_output_verdict(problem):
    decision = verdict("kept", problem) if problem else verdict("candidate", "ignored, untracked rebuildable build output")
    return {"kind": "build-output", **decision}


def worktree_scope(depth, checkout):
    if depth > 2:
        return "only a whole registered worktree checkout is removable"
    if not checkout:
        return "not a task worktree checkout"
    return None


def worktree_receipt_task(facts, workspace):
    if not facts["registered"]:
        return None, "; ".join(facts["errors"]) or "not a registered linked worktree"
    receipt = facts.get("receipt")
    if receipt is None:
        return None, "; ".join(facts["errors"]) or "owner unverified: no ownership receipt"
    if receipt.get("workspace") != workspace or not isinstance(receipt.get("task"), str):
        return None, "worktree is owned by another workspace or has a malformed receipt"
    return receipt["task"], None


def public_worktree_facts(facts):
    return {key: facts[key] for key in ("registered", "branch", "head", "clean", "upstream", "pushed", "merged")}


def merged_proof(value):
    return isinstance(value, str) and (value.startswith("merged PR") or value == "base contains HEAD")


def worktree_verdict(blocked, eligible_at, facts):
    extra = {"eligibleAt": eligible_at} if eligible_at else {}
    if blocked:
        return {**blocked, **extra}
    if facts["clean"] is not True:
        return {**verdict("kept", "uncommitted or untracked changes" if facts["clean"] is False
                          else "Git status unavailable"), **extra}
    merged = facts["merged"]
    if not merged_proof(merged):
        if facts["pushed"]:
            return {**verdict("kept", "pushed but not proven merged; worktree-only removal needs merged proof"), **extra}
        return {**verdict("kept", f"no pushed or merged proof ({merged or 'no evidence'})"), **extra}
    return {**verdict("candidate", f"closed owner past the worktree window; clean; {merged}"), **extra}


def listed_artifacts(workspace, text):
    return {workspace / match.rstrip("/") for match in ARTIFACT_REFERENCE.findall(text)}


def artifact_verdict(path, root, listed):
    if path == root / "README.md":
        return verdict("kept", "artifacts/README.md is never removed")
    for entry in listed:
        if path == entry or entry in path.parents:
            return verdict("kept", "shared resource listed in artifacts/README.md")
        if path in entry.parents:
            return verdict("kept", "contains a shared resource listed in artifacts/README.md")
    return verdict("candidate", "artifact: removable only when named exactly; never counted in gain")


def shared_tool_verdict():
    return {"kind": "shared-tool", **verdict("kept", "shared tool environment in .tools/")}


def check_scratch_container(relative, known_epic):
    if known_epic and len(relative) == 1:
        raise Refusal("an epic scratch container is never removed; name its task scratch items")


def internal_scratch_verdict():
    return {"kind": "unowned-scratch", **verdict("kept", "Pivan internal state")}


def unowned_reason(known_epic):
    return "no-task" if known_epic else "no-epic"


def unowned_scratch_verdict(known_epic):
    reason = unowned_reason(known_epic)
    return {"kind": "unowned-scratch", "unowned": reason,
            **verdict("candidate", f"unowned scratch ({reason}) with no process use")}


def scratch_retention(inner, bulk, policy):
    if bulk:
        return "scratch-bulk", 0, "rebuildable bulk of a closed task"
    if inner and inner[0] == "disposable":
        return "task-scratch", policy.disposableScratchSeconds, "disposable scratch past its expiry"
    return "task-scratch", policy.evidenceScratchSeconds, "task scratch past its expiry"


def protected_descendant(kind, *, worktree_links, repositories):
    if kind == "worktree":
        return None
    if worktree_links:
        return "contains a linked Git worktree (.git file); never removed here"
    if repositories and kind not in ("task-scratch", "scratch-bulk"):
        return "contains a Git repository (.git directory); never removed here"
    return None
