"""Finite draft operational reports and references; no lifecycle or authority writes.

Canonical owners are read afresh. A session report can add an adverse fact, never
subtract an owner gate. Unsupported authority is unavailable, not inferred.
"""
from functools import lru_cache
import importlib.util
import json
from pathlib import Path
import sys

import terminal_evidence as evidence

FAILURES = {"local-validation", "smoke", "runtime"}
GATES = {"credentials", "network", "session", "ownership", "question", "human",
         "scope", "protection", "deploy", "release"}
KINDS = FAILURES | GATES | {"protected-action-incident"}
FACT_KEYS = {"id", "kind", "source", "requirementRef", "reason", "receipt", "disposition", "resolution"}


@lru_cache(maxsize=None)
def owner(name):
    # Only fixed packaged modules are callers, never declaration paths.
    spec = importlib.util.spec_from_file_location("gate_facts_" + name, Path(__file__).with_name(name + ".py"))
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module
    spec.loader.exec_module(module)
    return module


def object_digest(value):
    return evidence.digest(json.dumps(value, sort_keys=True, separators=(",", ":"), ensure_ascii=False).encode())


def diagnostic(field, action, category="operational-gate"):
    return {"category": category, "field": field, "nextAction": action}


def original_receipts(payload):
    """Only adverse facts may retain receipts from an earlier source revision."""
    extension = payload.get("operational", {})
    evidence.require(isinstance(extension, dict), "schema", "operational", "Supply the finite operational object.")
    facts = evidence.indexed(extension.get("facts", []), "operational.facts")
    result = set()
    for fact in facts.values():
        evidence.keys(fact, FACT_KEYS, "operational.facts[]")
        evidence.identifier(fact["receipt"], "fact.receipt")
        result.add(fact["receipt"])
    return result


def metadata(task):
    raw = evidence.parse(evidence.confined_bytes(task, "kanban.json", evidence.MAX_JSON))
    validator = owner("rh-kanban-json-validate")
    try:
        validator.validate(raw, profile="active")
    except ValueError as error:
        raise evidence.Invalid("canonical-owner", "kanban.json", "Repair malformed canonical state through its owner: " + str(error)) from error
    return raw


def owner_gates(raw):
    """Observe saved controls, never reimplement their clearance/CI reconciliation."""
    findings = []
    scheduler = raw.get("scheduler") or {}
    if scheduler.get("runState") in {"failed", "blocked", "needs-operator", "cancelled"}:
        findings.append(diagnostic("kanban.scheduler.runState", "The canonical scheduler owns this unresolved state; draft success cannot clear it."))
    for field in ("stopRequested", "pauseRequested"):
        if scheduler.get(field):
            findings.append(diagnostic("kanban.scheduler." + field, "Honor the saved control through its existing owner."))
    for name, selected in raw["hitlGates"].items():
        if selected:
            findings.append(diagnostic("kanban.hitlGates." + name, "Use the existing human-gate mechanism; this draft grants no approval."))
    for index, guard in enumerate(raw["guardrails"]):
        if guard.get("status") not in {"passed", "not-required", "skipped"}:
            findings.append(diagnostic(f"kanban.guardrails[{index}]", "Resolve the saved guardrail through its owner."))
    for field in ("stopConditions", "forbiddenActions"):
        if raw[field]:
            findings.append(diagnostic("kanban." + field, "Saved policy remains binding; structured policy interpretation is unavailable in this draft."))
    remote = raw.get("remoteCi") or {}
    if remote.get("activeRequests") or remote.get("runHistory"):
        findings.append(diagnostic("kanban.remoteCi", "Retain canonical request/history/provider facts; only the existing CI owner evaluates coverage and asynchronous obligations.", "owner-evaluation-required"))
    return findings


def check_facts(values, receipts, declarations, snapshots, task):
    facts = evidence.indexed(values, "operational.facts")
    unresolved, used = [], set()
    for fid, fact in facts.items():
        evidence.keys(fact, FACT_KEYS, fid)
        kind, source = fact["kind"], fact["source"]
        evidence.require(isinstance(kind, str) and kind in KINDS, "kind", fid, "Use a supported adverse kind; unknown kinds cannot clear a gate.")
        evidence.require(isinstance(source, str) and source in snapshots, "source", fid, "Bind the fact to a selected source.")
        evidence.text(fact["reason"], fid + ".reason")
        evidence.text(fact["requirementRef"], fid + ".requirementRef")
        evidence.confined_bytes(task, fact["requirementRef"].split("#", 1)[0], evidence.MAX_JSON)
        rid = fact["receipt"]
        evidence.require(isinstance(rid, str) and rid in receipts and receipts[rid]["source"] == source
                         and receipts[rid]["localSmoke"] is None,
                         "receipt", fid, "Reference a textual original adverse receipt for this task/source.")
        used.add(rid)
        evidence.require(fact["disposition"] in ("unknown", "unresolved", "resolved"), "disposition", fid, "Declare unknown, unresolved or a supported referenced resolution.")
        resolution = fact["resolution"]
        if fact["disposition"] != "resolved":
            evidence.require(resolution is None, "resolution", fid, "Unresolved/unknown facts must not claim resolution.")
            unresolved.append(diagnostic(fid, "Resolve this specific adverse fact with relevant later proof or its canonical owner.", kind))
            continue
        evidence.require(kind in FAILURES, "resolution", fid, "Session resolution is unavailable for incidents and operational/human/protection gates.")
        evidence.keys(resolution, {"fact", "declaration", "receipt"}, fid + ".resolution")
        did, later_id = resolution["declaration"], resolution["receipt"]
        evidence.require(resolution["fact"] == fid and isinstance(did, str) and did in declarations
                         and isinstance(later_id, str) and later_id in receipts,
                         "resolution", fid, "Reference this original fact and a specific later declaration/receipt.")
        later, declaration = receipts[later_id], declarations[did]
        required_kind = "smoke" if kind == "smoke" else "validation"
        evidence.require(declaration["source"] == source and declaration["kind"] == required_kind
                         and declaration["requirementRef"] == fact["requirementRef"]
                         and declaration["result"] == "passed" and declaration["role"] == "final"
                         and declaration["applicability"] == "required" and later_id in declaration["receipts"]
                         and later["revision"] == snapshots[source]["revision"]
                         and evidence.timestamp(later["observedAt"], later_id) > evidence.timestamp(receipts[rid]["observedAt"], rid),
                         "resolution", fid, "Supply a later current-source final pass for the exact original requirement; arbitrary success/omission cannot resolve it.")
    for did, declaration in declarations.items():
        if declaration["result"] != "failed":
            continue
        expected_kind = "smoke" if declaration["kind"] == "smoke" else "local-validation"
        evidence.require(any(fact["source"] == declaration["source"] and fact["kind"] == expected_kind
                             and fact["requirementRef"] == declaration["requirementRef"]
                             and fact["receipt"] in declaration["receipts"] for fact in facts.values()),
                         "missing-fact", did, "Represent this genuine reported failure as an explicit adverse fact, so a later pass cannot erase its provenance.")
    return unresolved, used


def check_authorities(values, declarations, task, task_relative, *, live=True):
    authorities = evidence.indexed(values, "operational.authorities")
    scoped = set()
    for aid, authority in authorities.items():
        evidence.keys(authority, {"id", "kind", "task", "declaration", "requirementRef", "source",
                                  "quote", "grant", "established", "producer", "reason"}, aid)
        evidence.require(authority["kind"] == "smoke-omission", "authority-unavailable", aid,
                         "Only existing canonical-plan smoke omission provenance is supported. Hosted exceptions and other approval sources need a separately supported scoped owner; no prose inference.")
        evidence.require(authority["task"] == task_relative, "authority-scope", aid, "Use authority already recorded for this exact task.")
        evidence.require(authority["grant"] == "unconditional" and authority["established"] is True,
                         "authority-unavailable", aid, "Conditional, ambiguous or unestablished permission is unavailable.")
        evidence.keys(authority["producer"], {"kind", "id"}, aid + ".producer")
        evidence.require(authority["producer"]["kind"] == "session-report", "provenance", aid,
                         "Report the existing grant truthfully; this is not native/provider-authenticated approval.")
        evidence.text(authority["producer"]["id"], aid + ".producer.id")
        evidence.text(authority["reason"], aid + ".reason")
        did = authority["declaration"]
        evidence.require(isinstance(did, str) and did in declarations and did not in scoped,
                         "authority-scope", aid, "Bind one grant to one distinct smoke declaration.")
        scoped.add(did)
        declaration = declarations[did]
        evidence.require(declaration["kind"] == "smoke" and declaration["result"] == "skipped"
                         and declaration["applicability"] == "required" and declaration["role"] == "final"
                         and authority["requirementRef"] == declaration["requirementRef"],
                         "authority-scope", aid, "Reference the exact required skipped smoke; never a pass, failure, validation, human or deployment waiver.")
        reference = authority["source"]
        evidence.keys(reference, {"path", "sha256"}, aid + ".source")
        evidence.require(reference["path"] == "plan.md", "authority-unavailable", aid, "Use the canonical same-task plan, not arbitrary documents/PRs or quoted hypotheticals.")
        check_hash(reference["sha256"], aid)
        evidence.text(authority["quote"], aid + ".quote")
        if not live:
            continue  # Retained input structure only, never current authority.
        plan = evidence.confined_bytes(task, "plan.md", evidence.MAX_JSON)
        evidence.require(reference["sha256"] == evidence.digest(plan), "authority-stale", aid, "Reassess changed/revoked canonical grant provenance; do not reuse a stale reference.")
        legacy = owner("rh-kanban-terminal-state")
        checklist = evidence.confined_bytes(task, "checklist.md", evidence.MAX_JSON).decode("utf-8")
        reason = legacy.canonical_plan_smoke_omission(task, checklist)
        evidence.require(reason is not None and authority["quote"] == reason, "authority-unavailable", aid,
                         "The existing finite canonical-plan owner must recognize this exact unconditional same-task grant; a pointer alone is not consent.")
    return scoped


def check_hash(value, field):
    evidence.require(isinstance(value, str) and len(value) == 64 and all(c in "0123456789abcdef" for c in value),
                     "reference", field, "Supply the exact lowercase SHA-256 of the canonical source/object.")


def check_references(extension, raw, snapshots, task):
    prs = extension["pullRequests"]
    evidence.require(isinstance(prs, list) and len(prs) == len(snapshots), "pr-applicability", "pullRequests", "Declare PR applicability once per selected source.")
    seen, findings = set(), []
    for item in prs:
        evidence.keys(item, {"source", "applicability", "reason", "references"}, "pullRequests[]")
        source = item["source"]
        evidence.require(isinstance(source, str) and source in snapshots and source not in seen, "source", "pullRequests", "Use each selected source once.")
        seen.add(source)
        evidence.text(item["reason"], "pullRequests.reason")
        repositories = [repo for repo in raw["repositories"] if repo["name"] == source] if raw is not None else []
        evidence.require(len(repositories) <= 1, "canonical-owner", source, "Resolve ambiguous canonical repository identity.")
        actual = repositories[0]["pullRequests"] if repositories else []
        refs = item["references"]
        evidence.require(isinstance(refs, list) and len(refs) <= 128, "pr-applicability", source, "Supply bounded canonical PR references.")
        if item["applicability"] == "not-applicable":
            evidence.require(not refs and not actual, "contradiction", source, "Existing canonical PRs cannot be declared inapplicable.")
            continue
        evidence.require(item["applicability"] == "required" and bool(refs) and (raw is None or len(refs) == len(actual)),
                         "pr-applicability", source, "Reference all canonical PR identities; unknown or missing applicability is unresolved.")
        numbers = set()
        for ref in refs:
            evidence.keys(ref, {"number", "sha256"}, source + ".pullRequest")
            evidence.require(type(ref["number"]) is int and ref["number"] > 0 and ref["number"] not in numbers,
                             "identity", source, "Use distinct positive PR numbers.")
            numbers.add(ref["number"])
            check_hash(ref["sha256"], source)
            if raw is None:
                continue
            matches = [pr for pr in actual if pr["number"] == ref["number"]]
            evidence.require(len(matches) == 1 and object_digest(matches[0]) == ref["sha256"], "reference-stale", source, "Refresh the exact canonical PR reference without copying a green state.")
            pr = matches[0]
            remote = owner("rh-kanban-remote-ci")
            url_match = remote.PR_URL_RE.fullmatch(pr["url"])
            evidence.require(url_match is not None and repository_matches(snapshots[source]["repository"], url_match[1], url_match[2]),
                             "source", source, "Canonical PR repository must match the selected Git origin.")
            findings.append(diagnostic(source + ".pr." + str(ref["number"]), "Actual merge, review, protection and checks require canonical provider evaluation; the reference supplies no approval.", "owner-evaluation-required"))
    hosted = evidence.indexed(extension["hosted"], "operational.hosted")
    requests = ((raw.get("remoteCi") or {}).get("activeRequests") or []) if raw is not None else []
    remote = owner("rh-kanban-remote-ci")
    for hid, ref in hosted.items():
        evidence.keys(ref, {"id", "source", "requestId", "sha256"}, hid)
        source = ref["source"]
        evidence.require(isinstance(source, str) and source in snapshots, "source", hid, "Select the enrolled source.")
        evidence.text(ref["requestId"], hid + ".requestId")
        check_hash(ref["sha256"], hid)
        if raw is None:
            continue
        matches = [request for request in requests if request["requestId"] == ref["requestId"]]
        evidence.require(len(matches) == 1 and object_digest(matches[0]) == ref["sha256"], "reference-stale", hid, "Reference a current canonical hosted enrollment, not an unrelated or historical green claim.")
        request = matches[0]
        epic_id, epic_path, task_id, task_path = remote.task_identity(task / "kanban.json")
        evidence.require(all(request[key] == value for key, value in {"epicId": epic_id, "epicPath": epic_path, "taskId": task_id, "taskPath": task_path}.items())
                         and request["requestId"] == remote.deterministic_request_id(request)
                         and request["requiredSha"] == snapshots[source]["revision"]
                         and repository_matches(snapshots[source]["repository"], request["repository"]["owner"], request["repository"]["name"]),
                         "source", hid, "Match canonical task/repository/workflow/head/check enrollment; provider coverage remains separately owned.")
    return findings


def repository_matches(origin, owner_name, name):
    return origin in {f"https://github.com/{owner_name}/{name}", f"https://github.com/{owner_name}/{name}.git",
                      f"git@github.com:{owner_name}/{name}.git", f"ssh://git@github.com/{owner_name}/{name}.git"}


def validate(payload, receipts, snapshots, task, *, live=True):
    extension = payload["operational"]
    evidence.keys(extension, {"version", "facts", "authorities", "pullRequests", "hosted"}, "operational")
    evidence.require(type(extension["version"]) is int and extension["version"] == 1, "version", "operational.version", "Use gate-facts extension v1; unsupported versions never fall back.")
    declarations = evidence.indexed(payload["declarations"], "declarations")
    findings, used = check_facts(extension["facts"], receipts, declarations, snapshots, task)
    scoped = check_authorities(extension["authorities"], declarations, task, payload["task"], live=live)
    # Grants describe omitted work only; no fact (including failure) is removed.
    for did in scoped:
        findings.append(diagnostic(did, "Supported scope/provenance only: smoke remains skipped, never passed; all independent gates remain.", "authorized-omission"))
    raw = metadata(task) if live and (task / "kanban.json").exists() else None
    if raw is not None:
        findings.extend(owner_gates(raw))
    if live and raw is None:
        evidence.require(not extension["hosted"] and all(item.get("applicability") == "not-applicable" for item in extension["pullRequests"]),
                         "unsupported-owner", "operational", "Non-Kanban scope requires explicit no-PR applicability; no canonical PR/CI owner exists.")
    findings.extend(check_references(extension, raw, snapshots, task))
    return findings, used


def preserve_facts(old, candidate):
    """Retain original adverse provenance, not an unbounded event journal."""
    old_sources = {source["name"]: source for source in old["sources"]}
    sources = {source["name"]: source for source in candidate["sources"]}

    def same_origin(source):
        evidence.require(source in sources and all(sources[source][key] == old_sources[source][key]
                                                   for key in ("root", "repository")),
                         "source", source, "Keep the original adverse source root/repository identity; a different repository cannot resolve its facts.")

    if "operational" not in old:
        if "operational" in candidate:
            receipts = evidence.indexed(candidate["receipts"], "receipts")
            originals = evidence.indexed(old["receipts"], "receipts")
            for declaration in old["declarations"]:
                if declaration["result"] == "failed":
                    same_origin(declaration["source"])
                    evidence.require(any(fact["source"] == declaration["source"]
                                         and fact["requirementRef"] == declaration["requirementRef"]
                                         and fact["receipt"] in declaration["receipts"]
                                         and receipts.get(fact["receipt"]) == originals[fact["receipt"]]
                                         for fact in candidate["operational"]["facts"]),
                                     "conflict", declaration["id"], "Explicit adoption must retain a legacy failed declaration as an original adverse fact; never silently upgrade/erase it.")
        return
    evidence.require("operational" in candidate, "conflict", "operational", "Do not drop the operational contract on update.")
    previous = evidence.indexed(old["operational"]["facts"], "facts")
    current = evidence.indexed(candidate["operational"]["facts"], "facts")
    old_receipts = evidence.indexed(old["receipts"], "receipts")
    receipts = evidence.indexed(candidate["receipts"], "receipts")
    for fid, fact in previous.items():
        same_origin(fact["source"])
        immutable = {key: value for key, value in fact.items() if key not in {"disposition", "resolution"}}
        evidence.require(fid in current and all(current[fid][key] == value for key, value in immutable.items())
                         and receipts.get(fact["receipt"]) == old_receipts[fact["receipt"]],
                         "conflict", fid, "Retain the original adverse fact and receipt unchanged; add a scoped resolution instead of deleting history.")
