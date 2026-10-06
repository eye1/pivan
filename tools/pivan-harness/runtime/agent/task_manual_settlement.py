"""Explicit worktree-only settlement proof. Never an automatic clock or writer API.

Return original metadata alongside committed interpretation evidence so every
confirmation and last pre-effect check binds the original supported metadata.
"""
from __future__ import annotations

from datetime import datetime, timezone
import hashlib
import json
import re

import task_retention as retention
from task_resource_fence import revisions
from task_retention_policy import instant, terminal_generation
from task_retention_processes import file_use
from task_retention_provenance import committed_file, git, snapshot
from task_scratch import no_symlink_components, path_identity, task_workspace

RECOVERY_REASON = "T0969 reviewed historical start recovery (checklist-created)"
RECOVERY_0994 = "T0994 reviewed historical start recovery — checklist-created"
STATUS = r"^(?:## Status:|\*\*Status:\*\*)\s*(.+)$"


def protected(task, metadata):
    """Archive labels are not liveness; current locks/claims/CI still protect.

    The caller MUST independently check current target/task file and cwd use.
    This predicate alone is never removal permission.
    """
    if metadata:
        scheduler = metadata.get("scheduler") or {}
        if (metadata.get("stopConditions") or metadata.get("pushback")
                or metadata.get("targetReturnLane")
                or scheduler.get("stopRequested") or scheduler.get("pauseRequested")):
            return "unresolved Stop/Pause/return/pushback"
    return retention.protected(task, metadata)


def current_use(task):
    """Independent present-use proof for an unrelated historical null claimant."""
    return file_use(retention.command, [task], own_pins=[task])


def recovery_prefix(root, task, checklist, metadata, provenance):
    """Recognize one exact appended recovery fact using immutable Git evidence.

    No timestamp sorting, generic trailing-entry discard or reason-only trust.
    Prove it was added after an already committed terminal prefix, and bind the
    source document digest/line/time at that commit. Later genuine reopens fail.
    """
    transitions = metadata.get("transitions", [])
    if not transitions or transitions[-1].get("reason") not in (RECOVERY_REASON, RECOVERY_0994):
        return metadata, None
    if provenance["shallow"]:
        raise ValueError("historical recovery needs complete committed provenance")
    suffix = transitions[-1]
    historical_0994 = suffix["reason"] == RECOVERY_0994
    fields = {"at", "fromLane", "toLane", "reason", "evidence", "nextAction"}
    if not historical_0994:
        fields.add("phase")
    if (set(suffix) != fields or (not historical_0994 and suffix["phase"] != "implementation")
            or suffix["fromLane"] is not None or suffix["toLane"] != (None if historical_0994 else "Coding")
            or suffix["nextAction"] is not None or metadata.get("implementationStartedAt") != suffix["at"]):
        raise ValueError("unrecognized historical start recovery")
    prefix = {**metadata, "transitions": transitions[:-1]}
    generation = terminal_generation(checklist, prefix, None)
    if not generation or not generation["terminalAt"] or instant(suffix["at"]) >= instant(generation["terminalAt"]):
        raise ValueError("historical start recovery lacks an earlier terminal prefix")
    relative = str(task.relative_to(root))
    path = relative + "/kanban.json"
    commits = git(root, "log", "--format=%H", "--max-count=129", "--", path).splitlines()
    if len(commits) > 128:
        raise ValueError("historical recovery provenance exceeds safety bound")
    introduction = None
    for revision in commits:
        raw = committed_file(root, revision, path)
        value = json.loads(raw) if raw else None
        if not value or suffix not in value.get("transitions", []):
            break
        if value.get("transitions") != transitions:
            raise ValueError("contradictory committed recovery history")
        introduction = revision
    if introduction is None:
        raise ValueError("missing committed historical recovery introduction")
    before_raw = committed_file(root, introduction + "^", path)
    before_text = committed_file(root, introduction + "^", relative + "/checklist.md")
    source = committed_file(root, introduction, relative + "/checklist.md")
    before = json.loads(before_raw) if before_raw else None
    if (not before or not before_text or not source or before.get("transitions") != transitions[:-1]
            or re.findall(STATUS, source, re.M) != re.findall(STATUS, checklist, re.M)):
        raise ValueError("recovery was not appended to independently committed settlement")
    retention.kanban_validator().validate(before, profile="active")
    if terminal_generation(before_text, before, introduction + "^") is None:
        raise ValueError("historical recovery predecessor was not terminal")
    try:
        evidence = json.loads(suffix["evidence"])
        if not isinstance(evidence, list) or len(evidence) != 1:
            raise ValueError("expected one source fact")
        fact = evidence[0]
        expected_fields = {"identity", "sha256", "source"}
        if not historical_0994:
            expected_fields.add("at")
        expected_source = str(task / "checklist.md") if historical_0994 else "checklist.md"
        if set(fact) != expected_fields or fact["source"] != expected_source:
            raise ValueError("unknown or foreign source fact")
        match = re.fullmatch(r"Created at line:([1-9][0-9]*)", fact["identity"])
        lines = source.splitlines()
        line = lines[int(match[1]) - 1] if match else ""
        created = re.fullmatch(r"\*\*Created at:\*\* (.+)", line)
        current_created = re.findall(r"^\*\*Created at:\*\* (.+)$", checklist, re.M)
        if (not created or created[1] != suffix["at"] or current_created != [suffix["at"]]
                or (not historical_0994 and fact["at"] != suffix["at"])
                or hashlib.sha256(source.encode()).hexdigest() != fact["sha256"]):
            raise ValueError("source digest/creation fact mismatch")
    except (TypeError, KeyError, IndexError, ValueError) as exc:
        raise ValueError("historical start recovery evidence unavailable: " + str(exc)) from exc
    return prefix, {"introduction": introduction, "sourceDigest": fact["sha256"], "fact": fact}


def read_task(root, task):
    """Manual settled-state assessment; returns raw documents and bound proof."""
    task_workspace(task, root)
    checklist = (task / "checklist.md").read_text()
    path = task / "kanban.json"
    no_symlink_components(path, root)
    metadata = json.loads(path.read_text()) if path.exists() else None
    validator = retention.kanban_validator()
    interpreted = metadata
    if interpreted is not None:
        validator.validate(interpreted, profile="active")
    provenance = snapshot(root, [task])
    relative = str(task.relative_to(root))
    if relative in provenance["dirty"]:
        raise ValueError("uncommitted task state; manual settlement is uncertain")
    history = provenance["histories"].get(relative, [])
    if not history:
        raise ValueError("missing committed lifecycle provenance")
    recovery = None
    if metadata:
        interpreted, recovery = recovery_prefix(root, task, checklist, metadata, provenance)
    generation = terminal_generation(checklist, interpreted, history[0])
    if generation is None:
        raise ValueError("task is not terminal; preserve its worktree")
    now = datetime.now(timezone.utc)
    if metadata and any(instant(item["at"]) > now for item in metadata.get("transitions", []) if item.get("at")):
        raise ValueError("future terminal history")
    admitted = revisions(root, task, scoped=True)
    if any(instant(entry["value"]["at"]) > now for entry in admitted):
        raise ValueError("future resource admission generation; current scope is uncertain")
    task_admitted = [entry["value"] for entry in admitted if entry["scope"] == "task"]
    if task_admitted and (not generation["terminalAt"]
            or any(instant(entry["at"]) > instant(generation["terminalAt"]) for entry in task_admitted)):
        raise ValueError("resource admission after retained settlement; current inactivity is uncertain")
    reason = protected(task, metadata)
    if reason:
        raise ValueError(reason)
    # Assessment is not authority to mutate the raw metadata or scheduler.
    return checklist, metadata, [path_identity(task), history[0], admitted,
                                 {"settlement": generation, "recovery": recovery}]
