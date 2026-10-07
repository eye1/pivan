"""Explicit mode admission and canonical read-only declaration assessment.

Evidence remains session-reported, never operation authority. Provider/CI owners
and the finalizer retain their effects; legacy narrative has no role in this mode.
"""
from dataclasses import dataclass, field
import fcntl
import json
import os
import subprocess
from pathlib import Path
import uuid

import terminal_evidence as evidence
import terminal_gate_facts as gates
from task_resource_fence import admission, invalidate
from task_scratch import task_workspace

SELECTOR = "terminal-readiness.json"
CAPABILITY = evidence.CAPABILITIES["consumerCapability"]
CONSUMERS = CAPABILITY["consumers"]
HOSTED_GATES = {"hosted-ci", "hosted-ci-gate", "hosted ci", "hosted ci gate"}


@dataclass
class Assessment:
    mode: str = "structured"
    version: int = 1
    findings: list = field(default_factory=list)
    omissions: list = field(default_factory=list)
    payload: dict = field(default_factory=dict)

    @property
    def sufficient(self):
        return not self.findings

    @property
    def local_evidence_sufficient(self):
        # Only the provider-aware verifier can recognize/reconcile CI-only
        # scheduler failure. It still checks every independent finding.
        return not any(item["category"] != "scheduler-failure" for item in self.findings)


def selected(task):
    """Missing selector alone selects legacy; damaged/unknown selector never does."""
    try:
        data = evidence.confined_bytes(task, SELECTOR, evidence.MAX_JSON)
    except FileNotFoundError:
        return False
    raw = evidence.parse(data)
    evidence.keys(raw, {"protocol", "version", "consumers", "mode", "workspace", "task"}, SELECTOR)
    workspace = task.parents[2]
    evidence.require(all(raw.get(key) == value for key, value in CAPABILITY.items())
                     and type(raw["version"]) is int and raw["mode"] == "structured"
                     and raw["workspace"] == str(workspace) and raw["task"] == str(task.relative_to(workspace)),
                     "capability", SELECTOR, "Use the supported, same-task structured consumer contract; no legacy fallback.")
    return True


def check_policy(raw):
    # These pre-existing policy representations do not have a finite supported
    # mapping. Refuse rather than pretending narrative can be executable policy.
    for name in ("allowedActions", "forbiddenActions"):
        evidence.require(not raw.get(name), "unsupported-policy", "kanban." + name,
                         "This custom policy is not supported in structured mode; retain legacy mode or obtain a supported policy owner.")
    evidence.require(all(str(value).strip().lower() in HOSTED_GATES for value in raw.get("stopConditions", [])),
                     "unsupported-policy", "kanban.stopConditions", "Only the existing hosted-CI policy tokens are supported; do not ignore custom policy.")


def assess(task, snapshots=None):
    """One result for verifier, finalizer and delegated local readiness; no writes."""
    result = Assessment()
    try:
        workspace = task.parents[2]
        task_workspace(task, workspace)
        payload = evidence.parse(evidence.confined_bytes(task, evidence.FILENAME, evidence.MAX_JSON))
        evidence.require(isinstance(payload, dict) and isinstance(payload.get("sources"), list)
                         and all(isinstance(source, dict) and isinstance(source.get("name"), str)
                                 and isinstance(source.get("root"), str) for source in payload["sources"]),
                         "source", "sources", "Supply complete selected source identities.")
        if snapshots is None:
            snapshots = evidence.source_snapshots([source["name"] + "=" + source["root"] for source in payload["sources"]], allow_empty=True)
        # Validate retained reports independently of conservative draft owner
        # diagnostics; live authority/references are checked explicitly below.
        pending = evidence.validate_payload(payload, workspace, task, snapshots, stored=True, live_operational=False)
        evidence.require("operational" in payload, "missing", "operational", "Explicit activation requires complete gate-facts/1 declarations, including PR applicability.")
        extension = payload["operational"]
        declarations = evidence.indexed(payload["declarations"], "declarations")
        scoped = gates.check_authorities(extension["authorities"], declarations, task, payload["task"])
        raw = gates.metadata(task) if (task / "kanban.json").exists() else None
        gates.check_references(extension, raw, snapshots, task)
        if raw is None:
            evidence.require(not extension["hosted"] and all(item["applicability"] == "not-applicable" for item in extension["pullRequests"]),
                             "unsupported-owner", "operational", "Non-Kanban structured mode supports explicit no-PR scope only; no canonical PR/CI owner is available.")
        else:
            check_policy(raw)
            scheduler = raw.get("scheduler") or {}
            if scheduler.get("runState") == "failed":
                result.findings.append(gates.diagnostic("kanban.scheduler.runState", "Provider-aware verification must establish exact CI-only reconciliation; declarations cannot clear scheduler failure.", "scheduler-failure"))
            if scheduler.get("runState") in {"blocked", "needs-operator", "cancelled", "timeout", "pausing", "stopping"}:
                result.findings.append(gates.diagnostic("kanban.scheduler.runState", "Resolve the canonical scheduler gate through its existing owner.", "session"))
            for name in ("pauseRequested", "stopRequested"):
                if scheduler.get(name):
                    result.findings.append(gates.diagnostic("kanban.scheduler." + name, "Honor the saved Stop/Pause control.", "human"))
            for name, enabled in raw["hitlGates"].items():
                if enabled:
                    result.findings.append(gates.diagnostic("kanban.hitlGates." + name, "Resolve the selected human gate through its existing owner.", "human"))
            for index, guard in enumerate(raw["guardrails"]):
                if guard.get("status") not in {"passed", "not-required", "skipped"}:
                    result.findings.append(gates.diagnostic(f"kanban.guardrails[{index}]", "Resolve the independent guardrail.", "guardrail"))
        # Omission is scoped to skipped smoke only, never a pass/fact clearance.
        result.omissions = sorted(scoped)
        result.findings.extend(item for item in pending if not (item["field"] in scoped and item["category"] in {"skipped", "authorized-omission"}))
        for name in snapshots:
            for kind in sorted(evidence.KINDS):
                finals = [item for item in declarations.values() if item["source"] == name and item["kind"] == kind and item["role"] == "final"]
                if not finals or not all(item["result"] in {"passed", "not-applicable"} or item["id"] in scoped for item in finals):
                    result.findings.append(gates.diagnostic(name + "." + kind, "Supply sufficient final evidence for this category.", "incomplete"))
        result.payload = payload
    except evidence.Invalid as error:
        result.findings.append(error.diagnostic)
    except (OSError, ValueError, KeyError, TypeError, subprocess.TimeoutExpired) as error:
        result.findings.append(gates.diagnostic("task/source/receipt", "Restore inspectable supported inputs: " + str(error), "access"))
    return result


def provider_bindings(assessment, prs, *, single=False):
    """PR identity/current head come from provider DTOs, never saved state prose."""
    findings = []
    if not any(item["applicability"] == "required" for item in assessment.payload["operational"]["pullRequests"]):
        return ["provider-binding: no declared PR scope"] if single or prs else []
    raw = gates.metadata(Path(assessment.payload["workspace"]) / assessment.payload["task"])
    for scope in assessment.payload["operational"]["pullRequests"]:
        if scope["applicability"] != "required":
            continue
        source = next(item for item in assessment.payload["sources"] if item["name"] == scope["source"])
        repository = next(item for item in raw["repositories"] if item["name"] == scope["source"])
        for saved in repository["pullRequests"]:
            matches = [pr for pr in prs if str(pr.number) == str(saved["number"]) and pr.url == saved["url"]]
            if single and not matches:
                continue
            if len(matches) != 1 or matches[0].head_ref_oid != source["revision"]:
                findings.append(f"provider-binding: {scope['source']} PR #{saved['number']}: supply current matching provider identity/head metadata")
            elif matches[0].merged is None:
                findings.append(f"provider-state: PR #{saved['number']}: provider merge state is unknown")
    if not single:
        for pr in prs:
            if not any(str(pr.number) == str(saved["number"]) and pr.url == saved["url"]
                       for repo in raw["repositories"] for saved in repo["pullRequests"]):
                findings.append("provider-binding: undeclared/foreign provider PR metadata")
    if single and not any(str(pr.number) == str(saved["number"]) and pr.url == saved["url"]
                          for repo in raw["repositories"] for saved in repo["pullRequests"] for pr in prs):
        findings.append("provider-binding: delegated PR is not a declared canonical PR")
    return findings


def activate(workspace, task, snapshots, expected, capability, *, allow_unchanged=False):
    """Explicit compatible-runtime handshake and CAS; refusals preserve all bytes."""
    task_workspace(task, workspace)
    evidence.require(isinstance(capability, dict) and type(capability.get("version")) is int and capability == CAPABILITY, "capability", "--capabilities", "Supply the exact supported consumer capability report from the runtime selected for this task. Old/unknown consumers cannot activate.")
    with admission(workspace), evidence.directory(workspace, task.relative_to(workspace).parts) as fd:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise evidence.Invalid("conflict", SELECTOR, "Another evidence writer is active; reconcile after it completes.") from error
        before = evidence.current_bytes(fd)
        evidence.require(before is not None and expected == evidence.digest(before), "conflict", "--expect", "Revalidate the exact current evidence bytes before activation.")
        try:
            controls_before = evidence.read_at(fd, "kanban.json", evidence.MAX_JSON)
        except FileNotFoundError:
            controls_before = None
        already_selected = False
        try:
            evidence.read_at(fd, SELECTOR, evidence.MAX_JSON)
        except FileNotFoundError:
            pass
        else:
            selected(task)  # Malformed existing selection must not be overwritten.
            evidence.require(allow_unchanged, "conflict", SELECTOR, "Task is already selected; assessment never reactivates or changes mode.")
            already_selected = True
        assessment = assess(task, snapshots)
        evidence.require(assessment.sufficient, "activation-refused", evidence.FILENAME,
                         "Resolve complete declarations and independent controls before activation: " + json.dumps(assessment.findings, sort_keys=True))
        evidence.require(evidence.current_bytes(fd) == before, "conflict", evidence.FILENAME, "Evidence changed during activation; reconcile.")
        try:
            controls_after = evidence.read_at(fd, "kanban.json", evidence.MAX_JSON)
        except FileNotFoundError:
            controls_after = None
        evidence.require(controls_before == controls_after, "conflict", "kanban.json", "Saved controls changed during admission; reassess without overwriting them.")
        payload = {**CAPABILITY, "mode": "structured", "workspace": str(workspace), "task": str(task.relative_to(workspace))}
        if already_selected:
            return payload
        data = (json.dumps(payload, indent=2) + "\n").encode()
        invalidate(workspace, task)
        temporary = ".terminal-readiness-" + uuid.uuid4().hex
        output = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        try:
            with os.fdopen(output, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, SELECTOR, src_dir_fd=fd, dst_dir_fd=fd)
            os.fsync(fd)
        finally:
            try:
                os.unlink(temporary, dir_fd=fd)
            except FileNotFoundError:
                pass
        return payload
