"""Offline, recoverable zero-padding migration. Never used as a runtime ID reader.

The manifest is a review artifact, not an authorization token. Apply requires
an offline workspace, a reviewed Git worktree and explicit writer quiescence.
External identifiers and immutable transcripts are not rewritten.
"""

from __future__ import annotations

import base64
import hashlib
import json
import os
import re
import subprocess
import tempfile
from pathlib import Path

from task_ids import TASK_DIR_RE, is_task_directory_candidate, read_historical_paths, validate_workspace_ids

LEGACY_DIR = re.compile(r"T([0-9]{3,4})-([a-z0-9]+(?:-[a-z0-9]+)*)\Z")
TOKEN = re.compile(r"(?<![A-Za-z0-9_])T([0-9]{3})(?![0-9])")
# Punctuation ends a qualified identity; never fall back to the file's epic.
QUALIFIED = re.compile(r"(E[0-9]{4}(?:-[^/\s]+)?)/(T[0-9]{3})(?!\w)")
URL = re.compile(r"(?:https?://|git@)[^\s<>\"']+")
# Only task directories move. Repository asset locators and filename tokens
# retain their spelling even when the referenced artifact is outside inventory.
ARTIFACT_REFERENCE = re.compile(
    r"(?<![A-Za-z0-9_])(?:\.github/pr-assets/[A-Za-z0-9_./@+-]+|"
    r"T[0-9]{3}(?![0-9])[-A-Za-z0-9_]*(?:\.[A-Za-z0-9_-]+)+)"
)
WORKTREE_REFERENCE = re.compile(r"(?<![A-Za-z0-9_])(?:repos/)?_worktrees/[A-Za-z0-9_./@+-]+")
GIT_REF_REFERENCE = re.compile(
    r"(?<![A-Za-z0-9_])(?:task|feature|fix|chore|bugfix|hotfix)/T[0-9]{3}(?![0-9])[A-Za-z0-9_./@-]*"
)
PRESERVED_KEYS = {
    "piSession", "piSessionName", "piSessionPath", "sessionPath", "sessionName",
    "runId", "continuationOf", "requestId", "requestIds", "eventId", "eventIds",
    "origin", "sessionId", "channelId", "featureBranch", "baseBranch", "headRefName",
    "baseRefName", "branch", "headBranch", "sourceBranch", "targetBranch",
    "targetRef", "baseRef", "headRef", "url", "commit", "headSha", "baseSha", "mergeSha",
}
TEXT_SUFFIXES = {".md", ".json", ".yaml", ".yml", ".txt", ".toml", ".html"}
ASSOCIATIONS_FILE = ".pivan/task-id-associations.json"


class MigrationError(ValueError):
    pass


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def pad_narrative(text: str) -> str:
    segments = re.split(r"((?:https?://|git@)[^\s<>\"']+)", text)
    return "".join(segment if URL.fullmatch(segment) else TOKEN.sub(lambda match: "T0" + match[1], segment) for segment in segments)


def git(root: Path, *args: str) -> str:
    result = subprocess.run(["git", "-C", str(root), *args], capture_output=True, text=True)
    if result.returncode:
        raise MigrationError(result.stderr.strip())
    return result.stdout


def validate_git_operation_state(root: Path) -> None:
    if git(root, "diff", "--name-only", "--diff-filter=U").strip():
        raise MigrationError("Resolve Git conflicts before migration")
    for marker in ("MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"):
        if (root / git(root, "rev-parse", "--git-path", marker).strip()).exists():
            raise MigrationError(f"Finish the active Git operation before migration: {marker}")


def input_file(root: Path, name: str) -> Path:
    relative = Path(name)
    if relative.is_absolute() or ".." in relative.parts:
        raise MigrationError(f"Unsafe inventory path: {name}")
    path = root
    for part in relative.parts:
        path = path / part
        if path.is_symlink():
            raise MigrationError(f"Tracked/unignored symlink requires explicit classification: {name}")
    return path


def inventory(root: Path) -> list[dict]:
    root = root.resolve(strict=True)
    tasks = []
    for epic in sorted((root / "epics").iterdir()):
        if not re.fullmatch(r"E[0-9]{4}-.+", epic.name):
            continue
        if epic.is_symlink():
            raise MigrationError(f"Unsafe epic symlink: {epic}")
        if not epic.is_dir():
            continue
        numbers = set()
        for task in sorted(epic.iterdir()):
            if not is_task_directory_candidate(task.name) or not (task.is_dir() or task.is_symlink()):
                continue
            match = LEGACY_DIR.fullmatch(task.name)
            if task.is_symlink() or not match or not 1 <= int(match[1]) <= 9999:
                raise MigrationError(f"Invalid or unsafe task directory: {task}")
            number = int(match[1])
            if number in numbers:
                raise MigrationError(f"Numeric task collision in {epic}: {number}")
            numbers.add(number)
            if (task / "checklist.md").is_symlink():
                raise MigrationError(f"Unsafe root checklist symlink: {task}")
            if not (task / "checklist.md").is_file():
                raise MigrationError(f"Missing root checklist: {task}")
            old = task.relative_to(root).as_posix()
            new = f"epics/{epic.name}/T{number:04d}-{match[2]}"
            tasks.append({"epic": epic.name[:5], "oldId": f"T{match[1]}",
                          "newId": f"T{number:04d}", "old": old, "new": new})
        index = epic / "INDEX.md"
        if index.is_symlink():
            raise MigrationError(f"Unsafe INDEX symlink: {epic}")
        if not index.is_file():
            raise MigrationError(f"Missing INDEX: {epic}")
        rows = re.findall(r"^\|\s*T([0-9]+)\s*\|", index.read_text(), re.M)
        if len(rows) != len(set(int(row) for row in rows)) or set(map(int, rows)) != numbers:
            raise MigrationError(f"INDEX identities differ from folders: {epic}")
    return tasks


def recorded_identifiers(value, key: str = "") -> set[str]:
    """Collect evidence identities only from their existing structured owners."""
    if isinstance(value, str):
        return {value} if key in PRESERVED_KEYS and TOKEN.search(value) and not URL.fullmatch(value) else set()
    if isinstance(value, list):
        return set().union(*(recorded_identifiers(item, key) for item in value))
    if isinstance(value, dict):
        return set().union(*(recorded_identifiers(item, name) for name, item in value.items()))
    return set()


class ReferenceMapper:
    """Map only known identities, with an epic context and explicit exceptions."""

    def __init__(self, root: Path, tasks: list[dict], filenames: set[str] | None = None, identifiers: set[str] | None = None):
        self.root = root
        self.epic_names = {Path(task["old"]).parts[1] for task in tasks}
        self.filenames = filenames or set()
        self.by_epic = {(t["epic"], t["oldId"]): t["newId"] for t in tasks}
        self.path_targets = {t["old"]: t["new"] for t in tasks}
        self.identifiers_by_token: dict[str, list[tuple[int, str]]] = {}
        task_references = {value for task in tasks for value in (task["oldId"], Path(task["old"]).name, task["old"], task["old"][len("epics/"):], str(root / task["old"]), task["epic"] + "/" + task["oldId"])}
        for identifier in identifiers or set():
            # A branch may literally equal a task name. Its structured field
            # stays opaque, but cannot exempt matching canonical task prose.
            if identifier.startswith((str(root) + "/", "file://" + str(root) + "/")):
                continue
            if identifier in task_references or re.fullmatch(r"(?:T[0-9]{3}(?:-[a-z0-9-]+)?|(?:epics/)?E[0-9]{4}(?:-[a-z0-9-]+)?/T[0-9]{3}(?:-[a-z0-9-]+)?)", identifier):
                continue
            for match in TOKEN.finditer(identifier):
                self.identifiers_by_token.setdefault(match[0], []).append((match.start(), identifier))
        self.exceptions: list[dict] = []
        self.unresolved: list[dict] = []
        self.json_rules: dict[str, list[dict]] = {}
        self.used_json_rules: set[int] = set()

    def within_root_prefix(self, text: str, start: int) -> bool:
        root = str(self.root)
        prefix = text.rfind(root, 0, start + len(root))
        return prefix >= 0 and prefix <= start < prefix + len(root)

    def text(self, text: str, path: str, *, key: str = "") -> str:
        if "\x00PIVAN_URL_" in text:
            raise MigrationError("Reference placeholder collision")
        for rule in self.json_rules.get(path, []):
            if rule["jsonKey"] == key and rule["oldText"] == text:
                self.used_json_rules.add(id(rule))
                self.exceptions.append({"path": path, "key": key, "reason": rule["reason"], "action": rule["action"], "reference": text})
                if rule["action"] == "preserve":
                    return text
                # Narrative-only padding must still preserve external URL identity.
                return pad_narrative(text)
        if key in PRESERVED_KEYS:
            if TOKEN.search(text):
                self.exceptions.append({"path": path, "key": key, "reason": "immutable external/session identifier"})
            return text
        protected = []

        def protect(match):
            protected.append(match[0])
            if TOKEN.search(match[0]):
                self.exceptions.append({"path": path, "reason": "external URL", "value": match[0]})
            return f"\x00PIVAN_URL_{len(protected)-1}\x00"

        value = URL.sub(protect, text)
        spans = set()
        for match in TOKEN.finditer(value):
            for offset, identifier in self.identifiers_by_token.get(match[0], []):
                start = match.start() - offset
                if start >= 0 and value.startswith(identifier, start) and not self.within_root_prefix(value, start):
                    spans.add((start, start + len(identifier), identifier))
        locator_in_binding = any(TOKEN.search(match[0]) and not self.within_root_prefix(value, match.start()) for pattern in (GIT_REF_REFERENCE, WORKTREE_REFERENCE) for match in pattern.finditer(value))
        if key in {"taskId", "taskPath", "taskLink"} and (spans or locator_in_binding):
            self.unresolved.append({"path": path, "reference": text, "reason": "opaque identifier in canonical task binding"})
            return text
        retained_spans = []
        for start, end, identifier in sorted(spans, key=lambda span: (span[0], -span[1])):
            if retained_spans and start < retained_spans[-1][1]:
                previous_start, previous_end, _ = retained_spans.pop()
                start, end = previous_start, max(previous_end, end)
                identifier = value[start:end]
            retained_spans.append((start, end, identifier))
        for start, end, identifier in reversed(retained_spans):
            protected.append(identifier)
            self.exceptions.append({"path": path, "reason": "recorded opaque identifier in narrative", "value": identifier})
            value = value[:start] + f"\x00PIVAN_URL_{len(protected)-1}\x00" + value[end:]

        def retained_artifact(match):
            if self.within_root_prefix(match.string, match.start()) or not TOKEN.search(match[0]):
                return match[0]
            protected.append(match[0])
            self.exceptions.append({"path": path, "reason": "retained artifact locator/basename", "value": match[0]})
            return f"\x00PIVAN_URL_{len(protected)-1}\x00"

        value = ARTIFACT_REFERENCE.sub(retained_artifact, value)
        if key not in {"taskId", "taskPath", "taskLink"}:
            def retained_git_ref(match):
                if self.within_root_prefix(match.string, match.start()):
                    return match[0]
                protected.append(match[0])
                self.exceptions.append({"path": path, "reason": "retained git-ref locator", "value": match[0]})
                return f"\x00PIVAN_URL_{len(protected)-1}\x00"
            value = GIT_REF_REFERENCE.sub(retained_git_ref, value)
            def retained_worktree(match):
                if self.within_root_prefix(match.string, match.start()) or not TOKEN.search(match[0]):
                    return match[0]
                protected.append(match[0])
                self.exceptions.append({"path": path, "reason": "retained repository worktree locator", "value": match[0]})
                return f"\x00PIVAN_URL_{len(protected)-1}\x00"
            value = WORKTREE_REFERENCE.sub(retained_worktree, value)
        # Artifacts are not renamed. Protect their exact basenames even when a
        # screenshot/report filename embeds its original owning task number.
        for filename in sorted(self.filenames, key=len, reverse=True):
            def artifact(match):
                if self.within_root_prefix(match.string, match.start()):
                    return match[0]
                protected.append(match[0])
                self.exceptions.append({"path": path, "reason": "retained artifact filename", "value": filename})
                return f"\x00PIVAN_URL_{len(protected)-1}\x00"
            value = re.sub(r"(?<![A-Za-z0-9_])" + re.escape(filename) + r"(?![A-Za-z0-9_])", artifact, value)
        # A foreign absolute workspace path is not a local reference. Retain it
        # for classification rather than repairing another workspace implicitly.
        def foreign_path(match):
            candidate = match[0]
            if candidate == str(self.root) or candidate.startswith(str(self.root) + "/"):
                return candidate
            protected.append(candidate)
            self.unresolved.append({"path": path, "reference": candidate,
                                    "reason": "foreign absolute workspace path"})
            return f"\x00PIVAN_URL_{len(protected)-1}\x00"

        value = re.sub(r"(?<![A-Za-z0-9_])/[^\n`\"<>]*?/epics/E[0-9]{4}-[^\n`\"<>]*T[0-9]{3}(?![0-9])[^\n`\"<>]*", foreign_path, value)
        # The selected workspace root itself is never migrated. It can contain
        # a task-like ancestor when a disposable fixture lives in task scratch.
        def workspace_prefix(match):
            protected.append(match[0])
            return f"\x00PIVAN_URL_{len(protected)-1}\x00"

        value = re.sub(re.escape(str(self.root)) + r"(?=/|$|[\s`\"<>])", workspace_prefix, value)
        # Full task paths require an exact slug, not merely a matching number.
        # One scan also avoids comparing every JSON string with every task.
        def task_path(match):
            original = match[0]
            relative = original if original.startswith("epics/") else "epics/" + original
            target = self.path_targets.get(relative)
            if target is not None:
                return target if original.startswith("epics/") else target[len("epics/"):]
            protected.append(original)
            self.unresolved.append({"path": path, "reference": original, "reason": "unknown task path/slug"})
            return f"\x00PIVAN_URL_{len(protected)-1}\x00"

        value = re.sub(r"(?:epics/)?E[0-9]{4}-[a-z0-9-]+/T[0-9]{3}-[a-z0-9]+(?:-[a-z0-9]+)*", task_path, value)

        def qualified(match):
            epic = match[1]
            new = self.by_epic.get((epic[:5], match[2])) if "-" not in epic or epic in self.epic_names else None
            if new is None:
                self.unresolved.append({"path": path, "reference": match[0], "reason": "unknown epic-qualified task"})
                protected.append(match[0])
                return f"\x00PIVAN_URL_{len(protected)-1}\x00"
            return match[0][:-len(match[2])] + new

        value = QUALIFIED.sub(qualified, value)
        context = re.match(r"epics/(E[0-9]{4})-", path)

        def bare(match):
            old = match[0]
            new = self.by_epic.get((context[1], old)) if context else None
            if new is not None:
                return new
            self.unresolved.append({"path": path, "reference": old, "reason": "unqualified or foreign task reference"})
            return old

        value = TOKEN.sub(bare, value)
        for index, original in enumerate(protected):
            value = value.replace(f"\x00PIVAN_URL_{index}\x00", original)
        return value

    def json_value(self, value, path: str, key: str = ""):
        if key == "historicalExecutionEvidence" and Path(path).name == "kanban.json":
            # This schema-owned archive is provenance, not live task bindings.
            if not isinstance(value, list) or any(
                not isinstance(item, dict) or set(item) != {"field", "value", "reason"}
                or not isinstance(item["field"], str) or not isinstance(item["reason"], str)
                for item in value
            ):
                raise MigrationError(f"Invalid historicalExecutionEvidence archive: {path}")
            if value:
                self.exceptions.append({"path": path, "key": key, "reason": "immutable archived execution evidence"})
            return value
        if isinstance(value, str):
            return self.text(value, path, key=key)
        if isinstance(value, list):
            return [self.json_value(item, path, key) for item in value]
        if isinstance(value, dict):
            if value.get("type") == "task-created":
                required = {"schemaVersion", "type", "eventId", "origin", "workspaceRoot", "taskPath", "taskId", "commit", "sequence", "publishedAt"}
                if set(value) != required or type(value["schemaVersion"]) is not int or value["schemaVersion"] != 1:
                    raise MigrationError(f"Unsupported publication receipt artifact: {path}")
                self.exceptions.append({"path": path, "reason": "immutable original task-created publication receipt"})
                return value
            return {name: self.json_value(item, path, name) for name, item in value.items()}
        return value


def file_entry(name: str, before: bytes, after: bytes, *, existed: bool = True) -> dict:
    changed = before != after
    return {"path": name, "existed": existed, "beforeHash": digest(before), "afterHash": digest(after),
            "before": base64.b64encode(before).decode() if changed else None,
            "after": base64.b64encode(after).decode() if changed else None}


def create_plan(root: Path, *, reference_root: Path | None = None, classifications: list[dict] | None = None) -> dict:
    root = root.resolve(strict=True)
    validate_git_operation_state(root)
    tasks = inventory(root)
    files = []
    # Git defines durable workspace content. Scratch, immutable sessions and
    # ignored app logs are neither traversed nor imported into a migration.
    names = git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0")
    filenames = {Path(name).name for name in names if TOKEN.search(Path(name).name)}
    if filenames.intersection(Path(task["old"]).name for task in tasks):
        raise MigrationError("Ambiguous task-directory/artifact filename collision")
    identifiers = set()
    json_preimages = {}
    for name in set(filter(None, names)):
        if Path(name).suffix != ".json":
            continue
        path = input_file(root, name)
        if path.is_file():
            try:
                json_preimages[name] = path.read_bytes()
                identifiers.update(recorded_identifiers(json.loads(json_preimages[name])))
            except (ValueError, UnicodeDecodeError) as exc:
                raise MigrationError(f"Invalid JSON: {name}") from exc
    mapper = ReferenceMapper((reference_root or root).resolve(), tasks, filenames, identifiers)
    classifications = classifications or []
    classified_paths = {rule.get("path") for rule in classifications}
    if not classified_paths.issubset(set(names)):
        raise MigrationError("Classification references a file outside the inventory")
    for name in sorted(set(filter(None, names))):
        path = input_file(root, name)
        if path.is_symlink():
            raise MigrationError(f"Tracked/unignored symlink requires explicit classification: {name}")
        if not path.is_file():
            raise MigrationError(f"Tracked file unavailable: {name}")
        before = json_preimages[name] if name in json_preimages else path.read_bytes()
        if path.suffix == ".jsonl":
            if name in classified_paths:
                raise MigrationError("Immutable transcripts do not accept rewrite classifications")
            mapper.exceptions.append({"path": name, "reason": "immutable transcript"})
            files.append(file_entry(name, before, before))
            continue
        after = before
        rules = [rule for rule in classifications if rule["path"] == name]
        for rule in rules:
            if rule.get("sha256") != digest(before) or not str(rule.get("reason", "")).strip():
                raise MigrationError(f"Stale or unexplained reference classification: {name}")
        narrative_keys = {"handoffEvidence", "handoffNextAction", "handoffResumePrompt", "lastOutcome", "notes", "evidence", "nextAction", "reason", "stopReason"}
        json_rules = [rule for rule in rules if "jsonKey" in rule]
        if any(path.suffix != ".json" or rule["jsonKey"] not in narrative_keys or rule.get("action") not in {"preserve", "pad"} or not isinstance(rule.get("oldText"), str) for rule in json_rules):
            raise MigrationError("JSON classifications are limited to exact narrative values")
        mapper.json_rules[name] = json_rules
        preserve_file = [rule for rule in rules if rule.get("action") == "preserve-file"]
        if preserve_file:
            if len(rules) != 1 or path.suffix in TEXT_SUFFIXES:
                raise MigrationError("Whole-file preservation is limited to classified opaque artifacts")
            mapper.exceptions.append({"path": name, "sha256": digest(before), "reason": preserve_file[0]["reason"]})
        elif path.suffix in TEXT_SUFFIXES or name == ".lock":
            try:
                text = before.decode("utf-8")
            except UnicodeDecodeError as exc:
                raise MigrationError(f"Opaque reference-bearing file: {name}") from exc
            retained = {}
            for index, rule in enumerate(rules):
                if "jsonKey" in rule:
                    continue
                if path.suffix == ".json":
                    raise MigrationError("Use a jsonKey classification for structured narrative values")
                old = rule.get("oldText", "")
                if not old or text.count(old) != 1 or rule.get("action") not in {"preserve", "pad"}:
                    raise MigrationError(f"Classification anchor must match exactly once: {name}")
                token = f"PIVAN_RETAINED_REFERENCE_{index}_PLACEHOLDER"
                if token in text:
                    raise MigrationError("Classification placeholder collision")
                retained[token] = old if rule["action"] == "preserve" else pad_narrative(old)
                text = text.replace(old, token)
                mapper.exceptions.append({"path": name, "sha256": digest(before), "reason": rule["reason"], "action": rule["action"], "reference": old})
            if path.suffix == ".json":
                try:
                    original = json.loads(text)
                except ValueError as exc:
                    raise MigrationError(f"Invalid JSON: {name}") from exc
                mapped = mapper.json_value(original, name)
                if mapped != original or retained:
                    after = (json.dumps(mapped, indent=2, ensure_ascii=False) + "\n").encode()
            else:
                after = mapper.text(text, name).encode()
            for token, value in retained.items():
                # JSON values need JSON escaping; classifications are text anchors
                # within strings, not a mechanism to rewrite JSON structure.
                replacement = json.dumps(value, ensure_ascii=False)[1:-1] if path.suffix == ".json" else value
                after = after.replace(token.encode(), replacement.encode())
        elif re.search(rb"\bT[0-9]{3}\b", before):
            mapper.unresolved.append({"path": name, "reason": "unclassified binary/code reference"})
        files.append(file_entry(name, before, after))
    if any(id(rule) not in mapper.used_json_rules for rules in mapper.json_rules.values() for rule in rules):
        raise MigrationError("JSON classification did not match its exact narrative value")
    aliases_path = root / ASSOCIATIONS_FILE
    if aliases_path.parent.is_symlink():
        raise MigrationError("Unsafe historical association directory symlink")
    if aliases_path.exists():
        read_historical_paths(root)  # interrupted/invalid association state requires recovery
    before_aliases = aliases_path.read_bytes() if aliases_path.exists() else b""
    aliases = json.loads(before_aliases) if before_aliases else {"schemaVersion": 1, "paths": {}}
    if set(aliases) != {"schemaVersion", "paths"} or aliases["schemaVersion"] != 1 or not isinstance(aliases["paths"], dict):
        raise MigrationError("Invalid existing historical association schema")
    for task in tasks:
        if task["old"] != task["new"]:
            previous = aliases["paths"].get(task["old"])
            if previous is not None and previous != task["new"]:
                raise MigrationError("Historical association collision")
            aliases["paths"][task["old"]] = task["new"]
    after_aliases = (json.dumps(aliases, indent=2, ensure_ascii=False) + "\n").encode()
    files = [entry for entry in files if entry["path"] != ASSOCIATIONS_FILE]
    if aliases["paths"]:
        files.append(file_entry(ASSOCIATIONS_FILE, before_aliases, after_aliases, existed=aliases_path.exists()))
    return {"schemaVersion": 1, "workspace": str(root), "referenceRoot": str(mapper.root), "head": git(root, "rev-parse", "HEAD").strip(),
            "state": "planned", "tasks": tasks, "files": files,
            "createdDirectories": [".pivan"] if aliases["paths"] and not (root / ".pivan").exists() else [],
            "trackedPaths": sorted(set(filter(None, names))),
            "exceptions": mapper.exceptions, "unresolved": mapper.unresolved, "journal": []}


def sync_directory(path: Path) -> None:
    descriptor = os.open(path, os.O_RDONLY)
    try:
        os.fsync(descriptor)
    finally:
        os.close(descriptor)


def append_journal(manifest_path: Path, event: dict) -> None:
    # Preimages are saved once before mutation. Append small durable events,
    # rather than rewriting hundreds of MB of backups after every task rename.
    path = manifest_path.with_name(manifest_path.name + ".journal.jsonl")
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_APPEND | os.O_NOFOLLOW, 0o600)
    with os.fdopen(descriptor, "ab") as stream:
        stream.write((json.dumps(event) + "\n").encode())
        stream.flush()
        os.fsync(stream.fileno())
    sync_directory(path.parent)


def atomic_write(path: Path, data: bytes, *, mode: int = 0o600) -> None:
    temporary = None
    try:
        with tempfile.NamedTemporaryFile(dir=path.parent, prefix=".task-id-migration-", delete=False) as stream:
            temporary = Path(stream.name)
            stream.write(data)
            stream.flush()
            os.fchmod(stream.fileno(), mode)
            os.fsync(stream.fileno())
        os.replace(temporary, path)
        sync_directory(path.parent)
    finally:
        if temporary is not None:
            temporary.unlink(missing_ok=True)


def save_manifest(path: Path, manifest: dict) -> None:
    atomic_write(path, (json.dumps(manifest, indent=2, ensure_ascii=False) + "\n").encode())


def validate_manifest(root: Path, manifest_path: Path, manifest: dict) -> None:
    if manifest.get("schemaVersion") != 1 or manifest.get("workspace") != str(root.resolve()):
        raise MigrationError("Manifest schema/workspace identity mismatch")
    if manifest_path.resolve().is_relative_to(root.resolve()):
        raise MigrationError("Manifest/backup must be outside the workspace being renamed")
    file_paths = [entry["path"] for entry in manifest["files"]]
    expected_paths = set(manifest["trackedPaths"])
    if any(task["old"] != task["new"] for task in manifest["tasks"]):
        expected_paths.add(ASSOCIATIONS_FILE)
    if len(file_paths) != len(set(file_paths)) or set(file_paths) != expected_paths:
        raise MigrationError("Manifest file inventory is incomplete or contains collisions")
    for entry in manifest["files"]:
        relative = Path(entry["path"])
        if relative.is_absolute() or ".." in relative.parts or ".git" in relative.parts:
            raise MigrationError("Manifest file path escapes workspace content boundary")
        if entry["path"] not in manifest["trackedPaths"] and not (
            entry["path"] == ASSOCIATIONS_FILE and entry["existed"] is False
        ):
            raise MigrationError("Manifest file is outside the inventoried content")
        if (root / relative).resolve() != root / relative:
            raise MigrationError("Manifest file path follows a symlink")
        if entry["before"] is None or entry["after"] is None:
            if not (entry["before"] is None and entry["after"] is None and entry["existed"] is True and entry["beforeHash"] == entry["afterHash"]):
                raise MigrationError("Unchanged-file fingerprint mismatch or missing changed-file preimage/afterimage")
        else:
            for side in ("before", "after"):
                if digest(base64.b64decode(entry[side], validate=True)) != entry[f"{side}Hash"]:
                    raise MigrationError("Manifest backup fingerprint mismatch")
    if manifest["createdDirectories"] not in ([], [".pivan"]):
        raise MigrationError("Manifest contains unrelated directory creation")
    for side in ("old", "new"):
        paths = [task[side] for task in manifest["tasks"]]
        if len(paths) != len(set(paths)):
            raise MigrationError("Manifest contains task path collisions")
    for task in manifest["tasks"]:
        for side in ("old", "new"):
            candidate = root / task[side]
            if candidate.is_symlink() or candidate.resolve() != candidate:
                raise MigrationError("Manifest task path follows a symlink")
            parts = Path(task[side]).parts
            if len(parts) != 3 or parts[0] != "epics" or not re.fullmatch(r"E[0-9]{4}-.+", parts[1]):
                raise MigrationError("Manifest task path escapes task namespace")
        old = LEGACY_DIR.fullmatch(Path(task["old"]).name)
        new = TASK_DIR_RE.fullmatch(Path(task["new"]).name)
        if not old or not new or int(old[1]) != int(new[1][1:]) or old[2] != new[2]:
            raise MigrationError("Manifest does not preserve numeric identity/slug")
        if Path(task["old"]).parent != Path(task["new"]).parent:
            raise MigrationError("Manifest changes epic identity")
        if task["oldId"] != "T" + old[1] or task["newId"] != new[1] or task["epic"] != Path(task["old"]).parts[1][:5]:
            raise MigrationError("Manifest task metadata differs from its paths")


def offline_gate(root: Path, writers_paused: bool) -> None:
    validate_git_operation_state(root)
    if not writers_paused:
        raise MigrationError("Offline cutover required: stop/flush GUI, Pi writers and native sync; acknowledge --writers-paused")
    locks = list((root / "epics").glob("E*/T*/.lock"))
    if locks:
        raise MigrationError(f"Active task lock prevents exclusive cutover: {locks[0]}")
    branch = git(root, "branch", "--show-current").strip()
    if branch in {"main", "master", "dev", "staging", ""}:
        raise MigrationError("Apply only in a reviewed migration feature worktree; primary/base branch mutation is forbidden")


def apply(root: Path, manifest_path: Path, manifest: dict, *, writers_paused: bool) -> None:
    validate_manifest(root, manifest_path, manifest)
    offline_gate(root, writers_paused)
    if manifest["unresolved"]:
        raise MigrationError("Unresolved semantic references: review/classify the dry-run before apply")
    if manifest["state"] == "applied":
        validate_workspace_ids(root)
        if {task["old"] for task in inventory(root)} != {task["new"] for task in manifest["tasks"]}:
            raise MigrationError("Applied workspace task inventory changed")
        for entry in manifest["files"]:
            path = current_file(root, entry["path"], manifest)
            if digest(path.read_bytes()) != entry["afterHash"]:
                raise MigrationError(f"Applied workspace changed: {entry['path']}")
        names = filter(None, git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0"))
        current_paths = {name for name in names if (root / name).is_symlink() or (root / name).is_file()}
        expected = {current_file(root, entry["path"], manifest).relative_to(root).as_posix() for entry in manifest["files"]}
        if current_paths != expected:
            raise MigrationError("Applied workspace file inventory changed")
        return
    if manifest["state"] != "planned":
        raise MigrationError("Interrupted migration: recover first; do not restart apply")
    if git(root, "rev-parse", "HEAD").strip() != manifest["head"] or inventory(root) != manifest["tasks"]:
        raise MigrationError("Workspace identity/HEAD changed since dry-run")
    current_paths = sorted(set(filter(None, git(root, "ls-files", "-z", "--cached", "--others", "--exclude-standard").split("\0"))))
    if current_paths != manifest["trackedPaths"]:
        raise MigrationError("Workspace file inventory changed since dry-run")
    for entry in manifest["files"]:
        path = root / entry["path"]
        if path.exists() != entry["existed"] or (entry["existed"] and digest(path.read_bytes()) != entry["beforeHash"]):
            raise MigrationError(f"Preflight file changed: {entry['path']}")
    if manifest_path.with_name(manifest_path.name + ".journal.jsonl").exists():
        raise MigrationError("Migration journal already exists; preserve it and recover or use a fresh manifest")
    manifest["state"] = "applying"
    save_manifest(manifest_path, manifest)  # all rewritten-file preimages durable before mutation
    append_journal(manifest_path, {"state": "applying"})
    for directory in manifest["createdDirectories"]:
        (root / directory).mkdir()
        sync_directory(root)
    for entry in manifest["files"]:
        if entry["beforeHash"] != entry["afterHash"]:
            path = root / entry["path"]
            mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
            atomic_write(path, base64.b64decode(entry["after"]), mode=mode)
            event = {"write": entry["path"]}
            manifest["journal"].append(event)
            append_journal(manifest_path, event)
    for task in manifest["tasks"]:
        if task["old"] != task["new"]:
            (root / task["old"]).rename(root / task["new"])
            sync_directory((root / task["new"]).parent)
            event = {"rename": task["old"], "to": task["new"]}
            manifest["journal"].append(event)
            append_journal(manifest_path, event)
    validate_workspace_ids(root)
    read_historical_paths(root)
    manifest["state"] = "applied"
    save_manifest(manifest_path, manifest)
    append_journal(manifest_path, {"state": "applied"})


def current_file(root: Path, relative: str, manifest: dict) -> Path:
    path = root / relative
    for task in manifest["tasks"]:
        if relative.startswith(task["old"] + "/") and (root / task["new"]).is_dir():
            path = root / (task["new"] + relative[len(task["old"]):])
            break
    if path.resolve() != path:
        raise MigrationError(f"Current file follows a symlink: {path}")
    return path


def recover(root: Path, manifest_path: Path, manifest: dict, *, writers_paused: bool) -> None:
    validate_manifest(root, manifest_path, manifest)
    offline_gate(root, writers_paused)
    if manifest["state"] == "recovered":
        return
    if manifest["state"] not in {"applying", "applied", "recovering"}:
        raise MigrationError("No started migration to recover")
    if git(root, "rev-parse", "HEAD").strip() != manifest["head"]:
        raise MigrationError("Recovery HEAD changed; do not overwrite later committed work")
    # Validate every destination and current file before any recovery mutation.
    for task in manifest["tasks"]:
        old, new = root / task["old"], root / task["new"]
        if old != new and old.exists() and new.exists():
            raise MigrationError(f"Recovery collision: {old} and {new}")
    for entry in manifest["files"]:
        path = current_file(root, entry["path"], manifest)
        current = path.read_bytes() if path.exists() else b""
        if (not path.exists() and entry["existed"]) or digest(current) not in {entry["beforeHash"], entry["afterHash"]}:
            raise MigrationError(f"Recovery would overwrite a concurrent change: {entry['path']}")
    manifest["state"] = "recovering"
    save_manifest(manifest_path, manifest)
    append_journal(manifest_path, {"state": "recovering"})
    # Infer actual state as a crash can occur between mutation and journal flush.
    for task in reversed(manifest["tasks"]):
        old, new = root / task["old"], root / task["new"]
        if old == new:
            continue
        if old.exists() and new.exists():
            raise MigrationError(f"Recovery collision: {old} and {new}")
        if new.exists():
            new.rename(old)
            sync_directory(old.parent)
            append_journal(manifest_path, {"recoverRename": task["new"], "to": task["old"]})
    for entry in manifest["files"]:
        path = root / entry["path"]
        current = path.read_bytes() if path.exists() else b""
        if digest(current) not in {entry["beforeHash"], entry["afterHash"]}:
            raise MigrationError(f"Recovery would overwrite a concurrent change: {entry['path']}")
    for entry in manifest["files"]:
        path = root / entry["path"]
        if not entry["existed"]:
            path.unlink(missing_ok=True)
            sync_directory(path.parent)
            append_journal(manifest_path, {"removed": entry["path"]})
        elif entry["beforeHash"] != entry["afterHash"]:
            atomic_write(path, base64.b64decode(entry["before"]), mode=path.stat().st_mode & 0o777)
            append_journal(manifest_path, {"recovered": entry["path"]})
    for directory in reversed(manifest["createdDirectories"]):
        path = root / directory
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()
            sync_directory(root)
    manifest["state"] = "recovered"
    save_manifest(manifest_path, manifest)
    append_journal(manifest_path, {"state": "recovered"})
