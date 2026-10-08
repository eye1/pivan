"""Draft terminal declarations: structure/binding checks, never readiness or consent.

Session reports are not observations by this helper. The writer observes only
local receipt bytes and Git identity; it never runs the declared check command.
"""
from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timezone
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import uuid

import local_smoke_evidence
from task_resource_fence import admission, invalidate
from task_scratch import task_workspace, task_scratch_path

FILENAME = "terminal-evidence.json"
MAX_JSON = 1024 * 1024
MAX_RECEIPT = 16 * 1024 * 1024
# Historical optional report/selector format only. This is not a task-operation
# capability and is never a prerequisite for creation, launch, merge or completion.
CAPABILITY = {
    "protocol": "pivan-terminal-readiness", "version": 1,
    "consumers": ["terminal-verifier/1", "task-finalizer/1", "delegated-merge/1", "app-handoff/1"],
}
CAPABILITIES = {"protocol": "pivan-terminal-evidence", "versions": [1],
                "storage": FILENAME, "modes": ["draft"], "readiness": False,
                "extensions": ["gate-facts/1"],
                "consumerCapability": CAPABILITY}
ENVELOPE = {"schemaVersion", "mode", "workspace", "task", "declarationId", "revision",
            "sources", "declarations", "receipts"}
KINDS = {"validation", "smoke", "release-notes"}
RESULTS = {"passed", "failed", "incomplete", "unknown", "skipped", "not-applicable"}


class Invalid(ValueError):
    def __init__(self, category, field, action):
        self.diagnostic = {"category": category, "field": field, "nextAction": action}
        super().__init__(f"{category}: {field}: {action}")


def require(condition, category, field, action):
    if not condition:
        raise Invalid(category, field, action)


def keys(value, expected, field):
    require(isinstance(value, dict) and set(value) == expected, "schema", field,
            "Supply exactly these fields: " + ", ".join(sorted(expected)))


def text(value, field):
    require(isinstance(value, str) and bool(value.strip()) and len(value) <= 8192,
            "schema", field, "Supply a nonempty string of at most 8192 characters.")


def identifier(value, field):
    require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,127}", value),
            "schema", field, "Supply an unambiguous identifier (letters, digits, dot, dash, underscore).")


def timestamp(value, field):
    try:
        parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
        require(parsed.tzinfo is not None and parsed <= datetime.now(timezone.utc),
                "timestamp", field, "Supply an observed, timezone-qualified timestamp, not a future time.")
        return parsed
    except (AttributeError, TypeError, ValueError) as error:
        if isinstance(error, Invalid):
            raise
        raise Invalid("timestamp", field, "Supply an ISO-8601 timestamp with timezone.") from error


def digest(data):
    return hashlib.sha256(data).hexdigest()


def relative(value, field):
    text(value, field)
    path = PurePosixPath(value)
    require(not path.is_absolute() and str(path) == value and bool(path.parts)
            and all(part not in (".", "..") for part in path.parts)
            and "\\" not in value and ":" not in value and "\x00" not in value,
            "path", field, "Use a normalized confined relative file path, not a URL or traversal.")
    return path


@contextmanager
def directory(root, parts=()):
    """Pin each admitted directory component; do not follow symlink ancestors."""
    fds = []
    try:
        fd = os.open(root, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW)
        fds.append(fd)
        for part in parts:
            fd = os.open(part, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=fd)
            fds.append(fd)
        yield fd
    finally:
        for fd in reversed(fds):
            os.close(fd)


def read_at(fd, name, limit):
    descriptor = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=fd)
    with os.fdopen(descriptor, "rb") as stream:
        info = os.fstat(stream.fileno())
        require(stat.S_ISREG(info.st_mode) and info.st_size <= limit, "receipt", name,
                f"Use a regular file no larger than {limit} bytes.")
        data = stream.read(limit + 1)
        require(len(data) <= limit, "receipt", name, "Reduce the oversized file.")
        return data


def confined_bytes(root, path, limit=MAX_RECEIPT):
    path = relative(path, "reference.path")
    with directory(root, path.parts[:-1]) as fd:
        return read_at(fd, path.name, limit)


def parse(data):
    def unique(pairs):
        result = {}
        for key, value in pairs:
            require(key not in result, "schema", key, "Remove the duplicate JSON key.")
            result[key] = value
        return result
    try:
        return json.loads(data, object_pairs_hook=unique,
                          parse_constant=lambda _: (_ for _ in ()).throw(ValueError("non-finite number")))
    except (ValueError, UnicodeError, RecursionError) as error:
        if isinstance(error, Invalid):
            raise
        raise Invalid("json", "$", "Supply bounded valid UTF-8 JSON without duplicate keys or non-finite numbers.") from error


def git(root, *args):
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True,
                            check=False, timeout=20)
    require(result.returncode == 0, "source", str(root), "Select an accessible Git worktree with origin configured.")
    return result.stdout.strip()


def source_snapshots(selections, *, allow_empty=False):
    result = {}
    for selection in selections:
        name, separator, raw = selection.partition("=")
        identifier(name, "--source")
        require(separator and Path(raw).is_absolute() and name not in result, "source", "--source",
                "Select each repository once using name=/absolute/worktree.")
        # Source setup aliases are supported only at this explicitly selected boundary.
        root = Path(raw).resolve(strict=True)
        require(Path(git(root, "rev-parse", "--show-toplevel")).resolve() == root,
                "source", name, "Select the Git root, not a nested directory.")
        result[name] = {"name": name, "root": str(root), "repository": git(root, "remote", "get-url", "origin"),
                        "revision": git(root, "rev-parse", "HEAD"),
                        "dirty": bool(git(root, "status", "--porcelain", "--untracked-files=normal"))}
    require(bool(result) or allow_empty, "source", "--source", "Select at least one actual source repository.")
    return result


def indexed(values, field):
    require(isinstance(values, list) and len(values) <= 128, "schema", field, "Supply an array with at most 128 entries.")
    result = {}
    for item in values:
        require(isinstance(item, dict), "schema", field, "Supply objects with distinct ids.")
        key = item.get("id")
        identifier(key, field + ".id")
        require(key not in result, "identity", field + ".id", "Remove the duplicate declaration/receipt identity.")
        result[key] = item
    return result


def check_sources(values, snapshots):
    require(isinstance(values, list) and len(values) == len(snapshots), "source", "sources",
            "Declare exactly the selected repositories.")
    seen = set()
    for value in values:
        keys(value, {"name", "root", "repository", "revision", "dirty", "qualification"}, "sources[]")
        name = value["name"]
        identifier(name, "sources[].name")
        require(name not in seen and name in snapshots, "source", name, "Use unique selected repository identities.")
        seen.add(name)
        text(value["root"], name + ".root")
        text(value["repository"], name + ".repository")
        require(Path(value["root"]).is_absolute()
                and isinstance(value["revision"], str)
                and re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", value["revision"]),
                "source", name, "Supply a canonical source root and full Git revision.")
        require(type(value["dirty"]) is bool, "schema", name + ".dirty", "Declare actual boolean dirty state.")
        require(all(value[key] == actual for key, actual in snapshots[name].items()), "source", name,
                "Reassess evidence against the selected repository/root/current HEAD and dirty state; do not relabel stale evidence.")
        if value["dirty"]:
            text(value["qualification"], name + ".qualification")
        else:
            require(value["qualification"] is None, "schema", name + ".qualification", "Use null for clean inputs.")


def check_receipts(values, snapshots, task_relative, historical=()):
    receipts = indexed(values, "receipts")
    for rid, receipt in receipts.items():
        keys(receipt, {"id", "task", "source", "revision", "observedAt", "producer", "reference", "summary", "localSmoke"}, rid)
        require(receipt["task"] == task_relative, "identity", rid + ".task", "Bind the receipt to this task.")
        source = receipt["source"]
        require(isinstance(source, str) and source in snapshots, "source", rid, "Reference a selected repository.")
        require(receipt["revision"] == snapshots[source]["revision"]
                or (rid in historical and isinstance(receipt["revision"], str)
                    and re.fullmatch(r"(?:[0-9a-f]{40}|[0-9a-f]{64})", receipt["revision"])),
                "source", rid + ".revision", "Use the current revision, or retain the original adverse fact's explicit historical revision.")
        timestamp(receipt["observedAt"], rid + ".observedAt")
        keys(receipt["producer"], {"kind", "id"}, rid + ".producer")
        require(receipt["producer"]["kind"] == "session-report", "provenance", rid + ".producer.kind",
                "Declare session-report; a supplied report cannot claim helper-observed semantic truth.")
        text(receipt["producer"]["id"], rid + ".producer.id")
        text(receipt["summary"], rid + ".summary")
        reference = receipt["reference"]
        keys(reference, {"root", "path", "sha256"}, rid + ".reference")
        require(reference["root"] in ("task", "scratch", "source"), "path", rid, "Choose task, scratch or source receipt root.")
        relative(reference["path"], rid + ".reference.path")
        require(isinstance(reference["sha256"], str) and re.fullmatch(r"[0-9a-f]{64}", reference["sha256"]),
                "receipt", rid + ".sha256", "Supply the receipt file's SHA-256.")
        smoke = receipt["localSmoke"]
        if smoke is not None:
            require(local_smoke_evidence.valid(smoke, task_relative), "visual", rid, "Supply the complete existing inspected Local smoke evidence record.")
            require(timestamp(smoke["inspectedAt"], rid + ".inspectedAt") <= timestamp(receipt["observedAt"], rid + ".observedAt"),
                    "timestamp", rid, "Receipt observation must not precede the recorded inspection.")
            require(smoke.get("sourceDirty") is snapshots[source]["dirty"]
                    and smoke["sourceRevision"] == receipt["revision"]
                    and smoke["sha256"] == reference["sha256"]
                    and reference["root"] == "scratch"
                    and smoke["screenshot"] == str(PurePosixPath("tmp", *[p[:5] for p in PurePosixPath(task_relative).parts[1:]]) / reference["path"]),
                    "visual", rid, "Match screenshot path/hash and source revision/dirty state to this receipt.")
    return receipts


def check_declarations(values, receipts, snapshots, task, fact_receipts=()):
    declarations = indexed(values, "declarations")
    require(bool(declarations) or not snapshots, "missing", "declarations", "Supply explicit validation, smoke and release-note declarations.")
    unresolved = []
    groups = {}
    used = set(fact_receipts)
    for did, declaration in declarations.items():
        keys(declaration, {"id", "kind", "source", "applicability", "requirementRef", "rationale", "result",
                           "role", "description", "receipts", "smokeKind"}, did)
        kind, source = declaration["kind"], declaration["source"]
        require(isinstance(kind, str) and kind in KINDS and isinstance(source, str) and source in snapshots,
                "schema", did, "Select a supported declaration kind and source.")
        applicability, result, role = declaration["applicability"], declaration["result"], declaration["role"]
        require(applicability in ("required", "not-applicable") and result in tuple(RESULTS)
                and role in ("final", "diagnostic"), "schema", did, "Use explicit applicability, result and final/diagnostic role.")
        for field in ("rationale", "description", "requirementRef"):
            text(declaration[field], did + "." + field)
        requirement = declaration["requirementRef"].split("#", 1)[0]
        confined_bytes(task, requirement, MAX_JSON)
        ids = declaration["receipts"]
        require(isinstance(ids, list) and all(isinstance(rid, str) for rid in ids)
                and len(ids) == len(set(ids)) and all(rid in receipts for rid in ids),
                "receipt", did, "Reference distinct existing receipt ids.")
        require(all(receipts[rid]["source"] == source and receipts[rid]["revision"] == snapshots[source]["revision"] for rid in ids),
                "source", did, "Use current-revision receipts for this declaration's source; historical adverse proof cannot supply a current pass.")
        used.update(ids)
        require((applicability == "not-applicable") == (result == "not-applicable"), "applicability", did,
                "Not-applicable is distinct from passing or skipping a required check; no waiver is supported.")
        if applicability == "not-applicable":
            require(not ids, "applicability", did, "Use rationale/requirementRef, not success receipts, for non-applicability.")
        elif result in ("passed", "failed"):
            require(bool(ids), "receipt", did, "Reference actual receipt files with durable summaries.")
        if kind == "smoke":
            require(declaration["smokeKind"] in ("visual", "nonvisual"), "schema", did, "Explicitly choose visual or nonvisual smoke.")
            if result == "passed" and declaration["smokeKind"] == "visual":
                require(all(receipts[rid]["localSmoke"] is not None
                            and receipts[rid]["localSmoke"]["scenario"] == declaration["description"] for rid in ids),
                        "visual", did, "Supply inspected local receipts matching the smoke scenario, not an image path alone.")
        else:
            require(declaration["smokeKind"] is None, "schema", did, "smokeKind applies only to smoke.")
        if kind != "smoke" or declaration["smokeKind"] == "nonvisual":
            require(all(receipts[rid]["localSmoke"] is None for rid in ids), "receipt", did,
                    "Use textual proof for validation/nonvisual/release declarations, not screenshot receipts.")
        if kind == "release-notes" and result == "passed":
            require(all(receipts[rid]["reference"]["root"] == "source"
                        and receipts[rid]["reference"]["path"].endswith(".md") for rid in ids),
                    "receipt", did, "Reference the source Markdown release fragment(s).")
        groups.setdefault((source, kind), []).append(declaration)
        if applicability == "required" and result not in ("passed",):
            unresolved.append({"category": result, "field": did, "nextAction": "Resolve the reported outcome; a declaration/reference is not passing evidence or permission."})
    require(used == set(receipts), "receipt", "receipts", "Remove unreferenced receipts; every receipt needs a declaration owner.")
    for source in snapshots:
        for kind in sorted(KINDS):
            group = groups.get((source, kind), [])
            require(bool(group), "missing", source + "." + kind, "Declare this category explicitly, including non-applicability with rationale.")
            results = {item["result"] for item in group}
            require(not ("passed" in results and "failed" in results)
                    and not ("not-applicable" in results and len(results) > 1),
                    "contradiction", source + "." + kind, "Reconcile contradictory applicable outcomes without hiding unresolved failures.")
            if not any(item["role"] == "final" for item in group):
                unresolved.append({"category": "diagnostic-only", "field": source + "." + kind,
                                   "nextAction": "Supply final evidence; diagnostic evidence cannot substitute for it."})
    return unresolved


def validate_payload(payload, workspace, task, snapshots, *, stored=False, live_operational=True):
    import terminal_gate_facts
    extra = {"operational"} if isinstance(payload, dict) and "operational" in payload else set()
    keys(payload, ENVELOPE | extra | ({"recordedAt", "observations"} if stored else set()), "$")
    require(type(payload["schemaVersion"]) is int and payload["schemaVersion"] == 1,
            "version", "schemaVersion", "Use supported protocol v1; do not fall back to prose.")
    require(payload["mode"] == "draft", "mode", "mode", "Only non-active draft records are supported; recording never selects readiness.")
    task_relative = str(task.relative_to(workspace))
    require(payload["workspace"] == str(workspace) and payload["task"] == task_relative,
            "identity", "workspace/task", "Bind the declaration to the selected canonical workspace and task.")
    identifier(payload["declarationId"], "declarationId")
    require(type(payload["revision"]) is int and payload["revision"] >= 1, "schema", "revision", "Use a positive integer revision.")
    check_sources(payload["sources"], snapshots)
    historical = terminal_gate_facts.original_receipts(payload)
    receipts = check_receipts(payload["receipts"], snapshots, task_relative, historical)
    unresolved = check_declarations(payload["declarations"], receipts, snapshots, task, historical)
    if not snapshots:
        unresolved.append({"category": "incomplete", "field": "sources/declarations",
                           "nextAction": "Select actual task sources and record explicit applicability and final evidence; empty creation records are not success."})
    if extra:
        operational, _ = terminal_gate_facts.validate(payload, receipts, snapshots, task, live=live_operational)
        unresolved.extend(operational)
    if stored:
        recorded = timestamp(payload["recordedAt"], "recordedAt")
        observations = payload["observations"]
        require(isinstance(observations, dict) and set(observations) == set(receipts), "provenance", "observations", "Require recorder observations for every receipt.")
        for rid, observation in observations.items():
            keys(observation, {"producer", "sha256", "bytes", "verifiedAt"}, rid + ".observation")
            require(observation["producer"] == "terminal-evidence/1"
                    and observation["sha256"] == receipts[rid]["reference"]["sha256"]
                    and type(observation["bytes"]) is int and 0 < observation["bytes"] <= MAX_RECEIPT
                    and timestamp(observation["verifiedAt"], rid) == recorded
                    and timestamp(receipts[rid]["observedAt"], rid) <= recorded,
                    "provenance", rid, "Retain a complete matching recorder observation; do not claim semantic helper proof.")
            smoke = receipts[rid]["localSmoke"]
            require(smoke is None or smoke["bytes"] == observation["bytes"], "visual", rid, "Retain matching capture size.")
    return unresolved


def observe(payload, workspace, task, snapshots):
    now = datetime.now(timezone.utc).isoformat()
    observations = {}
    for receipt in payload["receipts"]:
        reference = receipt["reference"]
        roots = {"task": task, "scratch": task_scratch_path(task, workspace),
                 "source": Path(snapshots[receipt["source"]]["root"])}
        data = confined_bytes(roots[reference["root"]], reference["path"])
        require(bool(data) and digest(data) == reference["sha256"], "receipt", receipt["id"], "Supply existing nonempty receipt bytes matching the declared SHA-256.")
        smoke = receipt["localSmoke"]
        if smoke is not None:
            require(smoke["bytes"] == len(data)
                    and local_smoke_evidence.raster(data, Path(reference["path"]).suffix.lower()),
                    "visual", receipt["id"], "Match actual raster bytes/size to the inspected receipt.")
        else:
            try:
                decoded = data.decode("utf-8")
            except UnicodeError as error:
                raise Invalid("receipt", receipt["id"], "Use bounded UTF-8 textual proof, or a complete inspected local-smoke receipt.") from error
            require(bool(decoded.strip()) and "\x00" not in decoded, "receipt", receipt["id"], "Use nonempty textual proof, not binary data.")
        observations[receipt["id"]] = {"producer": "terminal-evidence/1", "sha256": digest(data), "bytes": len(data), "verifiedAt": now}
    return {**payload, "recordedAt": now, "observations": observations}


def current_bytes(fd):
    try:
        return read_at(fd, FILENAME, MAX_JSON)
    except FileNotFoundError:
        return None


def record(workspace, task, candidate, snapshots, expected):
    """CAS for cooperating writers. Refusals precede generation/file mutation."""
    task_workspace(task, workspace)
    with admission(workspace), directory(workspace, task.relative_to(workspace).parts) as fd:
        try:
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError as error:
            raise Invalid("conflict", FILENAME, "Another declaration writer is active; reread after it completes.") from error
        before = current_bytes(fd)
        require(expected == (digest(before) if before is not None else "absent"), "conflict", "--expect", "Reread current bytes and explicitly reconcile the update; never blindly retry.")
        validate_payload(candidate, workspace, task, snapshots)
        if before is None:
            require(candidate["revision"] == 1, "conflict", "revision", "Create at revision 1.")
        else:
            old = parse(before)
            # Old source snapshots may legitimately be stale; validate their structure
            # with their retained identity, not against the new HEAD.
            require(isinstance(old, dict) and isinstance(old.get("sources"), list)
                    and all(isinstance(s, dict) and isinstance(s.get("name"), str) for s in old["sources"]),
                    "schema", FILENAME, "Inspect malformed existing evidence; do not overwrite it.")
            old_snapshots = {s["name"]: {k: v for k, v in s.items() if k != "qualification"} for s in old["sources"]}
            validate_payload(old, workspace, task, old_snapshots, stored=True, live_operational=False)
            require(candidate["declarationId"] == old["declarationId"] and candidate["revision"] == old["revision"] + 1,
                    "conflict", "declarationId/revision", "Preserve identity and increment the current revision by one.")
            import terminal_gate_facts
            terminal_gate_facts.preserve_facts(old, candidate)
        saved = observe(candidate, workspace, task, snapshots)
        unresolved = validate_payload(saved, workspace, task, snapshots, stored=True)
        data = (json.dumps(saved, indent=2, ensure_ascii=False, allow_nan=False) + "\n").encode()
        require(len(data) <= MAX_JSON, "schema", "$", "Reduce declaration size to 1 MiB including recorder observations.")
        require(current_bytes(fd) == before, "conflict", FILENAME, "Existing bytes changed; reconcile the update.")
        # All semantic/refusal checks are complete. Only successful writes invalidate
        # retention planning; unrelated task/Kanban/authority bytes are never written.
        invalidate(workspace, task)
        temporary = ".terminal-evidence-" + uuid.uuid4().hex
        output = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW, 0o600, dir_fd=fd)
        try:
            with os.fdopen(output, "wb") as stream:
                stream.write(data)
                stream.flush()
                os.fsync(stream.fileno())
            os.replace(temporary, FILENAME, src_dir_fd=fd, dst_dir_fd=fd)
            os.fsync(fd)
        finally:
            try:
                os.unlink(temporary, dir_fd=fd)
            except FileNotFoundError:
                pass
        return data, unresolved
