"""Durable selected-workspace branch facts; never task or scratch owned."""
from __future__ import annotations

from contextlib import contextmanager
import copy
import fcntl
import json
import os
import re
from pathlib import Path
import stat
import subprocess

MAX_BYTES = 8 * 1024 * 1024
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def require(condition, message):
    if not condition:
        raise ValueError(message)


def outcome(value):
    return (isinstance(value, dict) and isinstance(value.get("state"), str)
            and value["state"] in {"passed", "pending", "failed", "unavailable"}
            and isinstance(value.get("scope"), str) and bool(value["scope"])
            and bool(re.fullmatch(r"[a-f0-9]{40}", str(value.get("revision", "")))))


def outcomes(value, state=None, expected_revision=None):
    return (isinstance(value, dict) and all(outcome(item) and item["scope"] == scope
            and (state is None or item["state"] == state)
            and (expected_revision is None or item["revision"] == expected_revision) for scope, item in value.items()))


def validate(value, workspace):
    require(isinstance(value, dict) and type(value.get("schemaVersion")) is int and value["schemaVersion"] in {1, 2},
            "unsupported branch-health store version; retain original state")
    require(value.get("workspace") == str(workspace), "branch-health workspace identity mismatch")
    require(type(value.get("generation")) is int and value["generation"] >= 0,
            "invalid branch-health generation")
    for name in ("repositories", "tasks"):
        require(isinstance(value.get(name), dict), "invalid branch-health " + name)
    require(all(type(value.get(key, 0)) is int and value.get(key, 0) >= 0 for key in ("cursor", "taskCursor", "seedCursor")),
            "invalid branch-health continuation cursor")
    require(type(value.get("referenceCursor", 0)) is int and value.get("referenceCursor", 0) >= 0
            and isinstance(value.get("taskReferences", {}), dict), "invalid task reference continuation")
    require(type(value.get("selectionIncomplete", False)) is bool, "invalid repository selection completeness")
    errors = value.get("taskReferenceErrors", {})
    require(isinstance(errors, dict) and len(errors) <= 10000 and all(
        isinstance(path, str) and re.fullmatch(r"epics/E[0-9]{4,}-[^/]+/T[0-9]{4,}-[^/]+", path)
        and isinstance(error, str) and 0 < len(error) <= 300 for path, error in errors.items()),
        "invalid task reference errors")
    for reference in value.get("taskReferences", {}).values():
        require(isinstance(reference, dict) and isinstance(reference.get("taskPath"), str)
                and reference.get("status") in {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed", "✅ Done", "❌ Cancelled"}
                and (reference.get("closedAt") is None or isinstance(reference["closedAt"], str))
                and isinstance(reference.get("repositories"), list)
                and all(isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str)
                        and (pair[1] is None or isinstance(pair[1], str)) for pair in reference["repositories"]),
                "invalid task reference facts")
    seen_aliases = set(value["repositories"])
    for key, repo in value["repositories"].items():
        require(isinstance(repo, dict) and repo.get("repository") == key
                and isinstance(repo.get("branches"), dict)
                and (repo.get("providerId") is None or (type(repo["providerId"]) is int and repo["providerId"] > 0))
                and type(repo.get("cursor", 0)) is int and repo.get("cursor", 0) >= 0, "invalid branch-health repository")
        event_scope = repo.get("eventScope")
        require(all(type(repo.get(key, 0)) is int and repo.get(key, 0) >= 0
                    for key in ("eventScopeCursor", "contextCursor", "recoveryCursor"))
                and type(repo.get("eventPage", 1)) is int and 1 <= repo.get("eventPage", 1) <= 10
                and (event_scope is None or (isinstance(event_scope, list) and len(event_scope) == 2
                     and all(isinstance(item, str) and item for item in event_scope))),
                "invalid protected event continuation")
        aliases = repo.get("aliases", [])
        require(isinstance(aliases, list) and all(isinstance(alias, str)
                and re.fullmatch(r"[a-z0-9_.-]+/[a-z0-9_.-]+", alias)
                and all(part not in {".", ".."} for part in alias.split("/")) for alias in aliases)
                and len(aliases) == len(set(aliases)) and not seen_aliases.intersection(aliases),
                "invalid or contradictory branch-health repository aliases")
        seen_aliases.update(aliases)
        eligibility = repo.get("eligibility")
        require(eligibility is None or (isinstance(eligibility, dict) and eligibility.get("state") in {"active", "inactive", "unknown"}
                and isinstance(eligibility.get("checkedAt"), str) and isinstance(eligibility.get("references"), list)
                and all(isinstance(ref, dict) and isinstance(ref.get("taskPath"), str)
                        and isinstance(ref.get("status"), str) and (ref.get("closedAt") is None or isinstance(ref["closedAt"], str))
                        for ref in eligibility["references"])), "invalid task eligibility")
        require(isinstance(repo.get("contexts", {}), dict), "invalid event contexts")
        for branch, row in [*repo["branches"].items(), *repo.get("contexts", {}).items()]:
            event = branch in repo.get("contexts", {})
            require(not event or (isinstance(row.get("context"), dict) and isinstance(row.get("current", True), bool)
                    and type(row["context"].get("workflowId")) is int and row["context"]["workflowId"] > 0
                    and all(isinstance(row["context"].get(field), str) and row["context"][field] for field in ("event", "ref"))
                    and (row["context"].get("pr") is None or (type(row["context"]["pr"]) is int and row["context"]["pr"] > 0))
                    and json.dumps([row["context"][field] for field in ("workflowId", "event", "ref", "pr")], separators=(",", ":")) == branch),
                    "invalid independent event context")
            require(isinstance(row, dict) and (event or row.get("branch") == branch) and row.get("repository") == key
                    and isinstance(row.get("state"), str) and row["state"] in {"pending", "passed", "failed", "unavailable", "not-configured"}
                    and (row.get("revision") is None or bool(re.fullmatch(r"[a-f0-9]{40}", str(row["revision"]))))
                    and (row["state"] not in {"passed", "failed"} or isinstance(row.get("revision"), str))
                    and outcomes(row.get("failures"), "failed")
                    and ("outcomes" not in row or outcomes(row["outcomes"], expected_revision=row.get("revision")))
                    and ("settled" not in row or outcomes(row["settled"], "passed"))
                    and isinstance(row.get("history"), list) and all(outcome(item) for item in row["history"]),
                    "invalid branch-health branch")
            require(not (event and row.get("current") is False and row["failures"]), "unresolved event cannot be excluded from current scope")
            require(row["state"] != "not-configured" or (not event and not row["failures"] and not row.get("outcomes")
                    and not row.get("error") and isinstance(row.get("configuration"), dict)
                    and row["configuration"].get("hostedCi") is False and row["configuration"].get("repository") == key
                    and row["configuration"].get("base") == branch), "invalid no-CI scope")
            require(row["state"] != "passed" or (row.get("outcomes") and not row["failures"]
                    and not row.get("error") and outcomes(row["outcomes"], "passed", row["revision"])),
                    "passing branch has no complete applicable proof")
    for name, repo in value['repositories'].items():
        latest = repo.get('latestResults')
        if latest is None:
            continue  # Existing durable evidence is not migrated or replayed.
        require(isinstance(latest, dict) and set(latest) == {'schemaVersion', 'refs', 'rows', 'notConfigured', 'checkedAt'}
                and type(latest['schemaVersion']) is int and latest['schemaVersion'] == 1
                and isinstance(latest['checkedAt'], str) and isinstance(latest['refs'], list)
                and len(latest['refs']) <= 64 and all(isinstance(ref, str) and ref for ref in latest['refs'])
                and len(latest['refs']) == len(set(latest['refs'])) and isinstance(latest['rows'], dict)
                and len(latest['rows']) <= 256 and isinstance(latest['notConfigured'], dict)
                and set(latest['notConfigured']) <= set(latest['refs']), 'invalid private latest-result map')
        contexts = {}
        for key, entry in latest['rows'].items():
            require(isinstance(entry, dict) and set(entry) == {'runNumber', 'conclusion', 'row'}
                    and type(entry['runNumber']) is int and entry['runNumber'] > 0
                    and (entry['conclusion'] is None or isinstance(entry['conclusion'], str)),
                    'invalid private latest execution chronology')
            row = entry['row']
            require(isinstance(row, dict) and isinstance(row.get('context'), dict), 'invalid latest row')
            context = row['context']
            workflow, ref = context.get('workflowId'), context.get('ref')
            scope = f'workflow:{workflow}'
            require(key == json.dumps([workflow, ref], separators=(',', ':')) and ref in latest['refs']
                    and row.get('current') is True and context.get('pr') is None
                    and isinstance(context.get('event'), str) and not context['event'].startswith('pull_request')
                    and row.get('branch') == ref and isinstance(row.get('outcomes'), dict)
                    and set(row['outcomes']) == {scope} and row.get('history') == []
                    and set(row.get('failures', {})) <= {scope}
                    and isinstance(row.get('checkedAt'), str), 'invalid latest workflow/ref projection')
            item = row['outcomes'][scope]
            require(type(item.get('runId')) is int and item['runId'] > 0
                    and type(item.get('attempt')) is int and item['attempt'] > 0
                    and item.get('url') in {f'https://github.com/{identity}/actions/runs/{item["runId"]}'
                                            for identity in [name, *repo.get('aliases', [])]}
                    and isinstance(item.get('name'), str) and item['name'].strip()
                    and isinstance(item.get('path'), str) and item['path'].startswith('.github/workflows/'),
                    'invalid latest outcome identity')
            contexts[json.dumps([context.get(field) for field in ('workflowId', 'event', 'ref', 'pr')], separators=(',', ':'))] = row
        anchors = {ref: {'repository': name, 'branch': ref, 'state': 'unavailable', 'revision': None,
                         'current': False, 'outcomes': {}, 'failures': {}, 'history': []} for ref in latest['refs']}
        for ref, configuration in latest['notConfigured'].items():
            anchors[ref].update(state='not-configured', configuration=configuration)
        # Reuse strict existing row/revision checks; never relax finite/full readers.
        validate({'schemaVersion': 2, 'workspace': str(workspace), 'generation': 0, 'tasks': {},
                  'repositories': {name: {'repository': name, 'branches': anchors, 'contexts': contexts}}}, workspace)
    for task in value["tasks"].values():
        require(isinstance(task, dict) and isinstance(task.get("taskPath"), str)
                and isinstance(task.get("repository"), str) and task["repository"] in value["repositories"]
                and (task.get("pr") is None or (type(task["pr"]) is int and task["pr"] > 0))
                and all(task.get(key) is None or isinstance(task[key], str) for key in ("prUrl", "base", "revision", "diagnostic"))
                and ("kind" not in task or (isinstance(task["kind"], str)
                     and task["kind"] in {"delivery", "requested-revision"})), "invalid branch-health task association")
        result = task.get("result")
        require(result is None or (isinstance(result, dict) and isinstance(result.get("state"), str) and result["state"] in {"passed", "failed"}
                and isinstance(result.get("checkedAt"), str)
                and bool(re.fullmatch(r"[a-f0-9]{40}", str(result.get("revision", ""))))
                and bool(re.fullmatch(r"[a-f0-9]{40}", str(result.get("deliveredRevision", ""))))
                and isinstance(result.get("relation"), str) and result["relation"] in {"exact", "later-included-recovery"}
                and bool(result.get("outcomes"))
                and outcomes(result["outcomes"], "passed" if result["state"] == "passed" else None,
                             result["revision"])), "invalid branch-health task result")
    return value


def same_directory(recorded, current):
    """Durable binding: the saved inode of a directory; the saved device number is history only.

    OS device numbers are renumbered by reboot/remount, so they are never authority.
    Current-operation descriptor pins keep comparing the live (device, inode) pair.
    """
    return (isinstance(recorded, list) and len(recorded) == 2
            and all(type(item) is int and item >= 0 for item in recorded)
            and recorded[1] == current[1])


class Store:
    def __init__(self, workspace):
        self.workspace = Path(workspace).resolve(strict=True)
        env = {key: value for key, value in os.environ.items() if not key.startswith("GIT_")}
        try:
            result = subprocess.run(["git", "-C", str(self.workspace), "rev-parse", "--show-toplevel", "--absolute-git-dir"],
                                    env=env, text=True, capture_output=True, check=True, timeout=10)
        except (OSError, subprocess.SubprocessError) as error:
            raise ValueError("branch-health selected workspace Git identity unavailable") from error
        roots = result.stdout.splitlines()
        require(len(roots) == 2 and Path(roots[0]).resolve(strict=True) == self.workspace,
                "branch-health requires the exact selected workspace Git root; no ancestor routing")
        self.git = Path(roots[1])
        require(self.git.is_absolute() and self.git.resolve(strict=True) == self.git,
                "branch-health Git state directory redirected")
        self.workspace_identity = self.identity(self.workspace)
        self.git_identity = self.identity(self.git)

    @staticmethod
    def identity(path):
        info = os.stat(path, follow_symlinks=False)
        require(stat.S_ISDIR(info.st_mode), "branch-health directory replaced")
        return [info.st_dev, info.st_ino]

    @contextmanager
    def directory(self):
        parent = os.open(self.git, FLAGS)
        child = None
        try:
            require(self.identity(self.git) == self.git_identity
                    and [os.fstat(parent).st_dev, os.fstat(parent).st_ino] == self.git_identity,
                    "branch-health Git state directory replaced")
            created = False
            try:
                os.mkdir("pivan-branch-health", 0o700, dir_fd=parent)
                created = True
            except FileExistsError:
                pass
            child = os.open("pivan-branch-health", FLAGS, dir_fd=parent)
            fcntl.flock(child, fcntl.LOCK_EX | fcntl.LOCK_NB)
            require(self.identity(self.workspace) == self.workspace_identity,
                    "branch-health workspace replaced")
            current = os.stat("pivan-branch-health", dir_fd=parent, follow_symlinks=False)
            require((current.st_dev, current.st_ino) == (os.fstat(child).st_dev, os.fstat(child).st_ino),
                    "branch-health store directory replaced")
            if created:
                initial = {"schemaVersion": 2, "workspace": str(self.workspace), "generation": 0,
                           "workspaceIdentity": self.workspace_identity,
                           "seeded": False, "cursor": 0, "repositories": {}, "tasks": {}}
                self.publish(child, initial)
                os.fsync(parent)
            yield child
        finally:
            if child is not None:
                os.close(child)
            os.close(parent)

    def read(self, directory):
        try:
            fd = os.open("state.json", os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
        except FileNotFoundError as error:
            raise ValueError("branch-health state is missing from an existing store; retain bytes and reconcile, never reset to empty health") from error
        with os.fdopen(fd, "rb") as stream:
            info = os.fstat(stream.fileno())
            require(stat.S_ISREG(info.st_mode) and info.st_size <= MAX_BYTES,
                    "branch-health state exceeds regular-file bounds")
            raw = stream.read(MAX_BYTES + 1)
        require(len(raw) <= MAX_BYTES, "branch-health state too large")
        value = validate(json.loads(raw), self.workspace)
        require(same_directory(value.get("workspaceIdentity"), self.workspace_identity),
                "branch-health workspace generation replaced")
        # Validated v1 facts are retained verbatim; only the derived store's
        # version changes on its next normal atomic write. Old participants refuse.
        value["schemaVersion"] = 2
        return value

    @contextmanager
    def observation(self):
        # Observation single-flight is independent of the short persistence lock:
        # concurrent enrollment remains available during provider reads.
        with self.directory() as directory:
            fd = os.open("observe.lock", os.O_RDWR | os.O_CREAT | os.O_NOFOLLOW | os.O_NONBLOCK,
                         0o600, dir_fd=directory)
        try:
            require(stat.S_ISREG(os.fstat(fd).st_mode), "branch-health observation lock redirected")
            fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
            yield
        finally:
            os.close(fd)

    def load(self):
        with self.directory() as directory:
            return self.read(directory)

    @staticmethod
    def publish(directory, value):
        raw = (json.dumps(value, sort_keys=True, ensure_ascii=False) + "\n").encode()
        require(len(raw) <= MAX_BYTES, "branch-health capacity reached; retain unresolved facts")
        try:
            os.unlink("state.pending", dir_fd=directory)
        except FileNotFoundError:
            pass
        fd = os.open("state.pending", os.O_WRONLY | os.O_CREAT | os.O_EXCL | os.O_NOFOLLOW,
                     0o600, dir_fd=directory)
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        os.replace("state.pending", "state.json", src_dir_fd=directory, dst_dir_fd=directory)
        os.fsync(directory)

    def update(self, change, *, expected=None):
        with self.directory() as directory:
            value = self.read(directory)
            require(expected is None or value["generation"] == expected,
                    "branch-health generation changed; observation deferred without overwriting enrollment")
            original = copy.deepcopy(value)
            change(value)
            if value == original:
                return value
            value["generation"] += 1
            value["workspaceIdentity"] = self.workspace_identity
            validate(value, self.workspace)
            self.publish(directory, value)
            return value
