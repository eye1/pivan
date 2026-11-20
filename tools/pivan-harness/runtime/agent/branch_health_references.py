"""Read-only bounded task-reference selection; eligibility grants no task effects."""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import stat
import subprocess
import time

from branch_health_provider import instant, repository_name
from branch_health_store import require, same_directory
from repo_catalog import parse as parse_catalog
from repo_ci_expectations import LIMIT, Snapshot, git, parse
from task_closure import status

OPEN = {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed"}
TERMINAL = {"✅ Done", "❌ Cancelled"}
WINDOW = 72 * 3600
FLAGS = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW


def read_file(directory, name):
    fd = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=directory)
    with os.fdopen(fd, "rb") as stream:
        before = os.fstat(stream.fileno())
        require(stat.S_ISREG(before.st_mode) and before.st_size <= 2 * 1024 * 1024,
                "task reference input exceeds regular-file bounds")
        raw = stream.read(2 * 1024 * 1024 + 1)
        after = os.fstat(stream.fileno())
        current = os.stat(name, dir_fd=directory, follow_symlinks=False)
        require(len(raw) <= 2 * 1024 * 1024 and
                (before.st_dev, before.st_ino, before.st_mtime_ns, before.st_size) ==
                (after.st_dev, after.st_ino, after.st_mtime_ns, after.st_size) ==
                (current.st_dev, current.st_ino, current.st_mtime_ns, current.st_size),
                "task reference input changed during read")
        return raw.decode("utf-8")


def names(directory, pattern):
    with os.scandir(directory) as entries:
        result = sorted(entry.name for entry in entries if re.fullmatch(pattern, entry.name))
    require(len(result) <= 10000, "task reference directory bound exceeded")
    return result


def catalog_names(text):
    """Catalog names are identity hints only; N/A uses the independent trusted reader."""
    records = parse_catalog(text).get("ciExpectations", {}).get("repositories", [])
    result = {}
    for record in records:
        name = repository_name(record["repository"])
        parse(text, name, record["base"])
        result.setdefault(name.split("/")[1], set()).add(name)
    return result


def references(metadata, logical):
    require(isinstance(metadata, dict), "task repository metadata is not an object")
    result = set()
    remote = metadata.get("remoteCi") or {}
    require(isinstance(remote, dict), "task remote CI metadata is not an object")
    for item in remote.get("activeRequests", []) + remote.get("runHistory", []):
        repo = item.get("repository") or {}
        name = repository_name(f"{repo['owner']}/{repo['name']}")
        result.add((name, item.get("targetBranch") or item.get("baseBranch")))
    for repo in metadata.get("repositories", []):
        base = repo.get("baseBranch")
        identities = set()
        for pr in repo.get("pullRequests", []):
            match = re.fullmatch(r"https://github\.com/([^/]+/[^/]+)/pull/[1-9][0-9]*", pr.get("url") or "")
            if match:
                identities.add(repository_name(match[1]))
        label = repo.get("name")
        if isinstance(label, str):
            if "/" in label:
                identities.add(repository_name(label))
            elif len(logical.get(label, set())) == 1:
                identities.update(logical[label])
        result.update((name, base) for name in identities)
    require(all(base is None or isinstance(base, str) for _, base in result), "invalid task reference base")
    return result


def monitoring_status(text):
    """Read canonical lifecycle without lending historical metadata close authority."""
    canonical = re.findall(r"^## Status:[ \t]*(.+)$", text, re.M)
    if not canonical:
        return status(text)  # Preserve standalone legacy admission and ambiguity checks.
    require(len(canonical) == 1, "ambiguous canonical task lifecycle")
    sections = []
    for line in text.splitlines():
        heading = re.fullmatch(r"(#{1,6})[ \t]+(.+)", line)
        if heading:
            depth, title = len(heading[1]), heading[2]
            sections = [(level, name) for level, name in sections if level < depth]
            sections.append((depth, title))
        if re.match(r"^\*\*Status:\*\*", line):
            require(dict(sections).get(2) == "Notes" and dict(sections).get(3) == "Original proposal metadata",
                    "ambiguous canonical task lifecycle")
    return canonical[0]


def lifecycle(text, now):
    state = monitoring_status(text)
    require(state in OPEN | TERMINAL, "unknown canonical task lifecycle")
    closed = None
    if state in TERMINAL:
        dates = re.findall(r"^\*\*Closed at:\*\*[ \t]*(.*?)[ \t]*$", text, re.M)
        require(len(dates) <= 1, "closed reference has no unique canonical Closed at")
        if not dates:
            return state, None  # Authoritative legacy exclusion, not failed input.
        closed = dates[0]
        require(instant(closed) <= instant(now), "closed reference has future Closed at")
    return state, closed


def reconcile(workspace, value, now, enroll, *, deadline=None):
    """Rotate finite local reads; failed reads retain last-good facts, not empty health."""
    deadline = min(time.monotonic() + 20, deadline if deadline is not None else float("inf"))
    cache = value.setdefault("taskReferences", {})
    errors = value.setdefault("taskReferenceErrors", {})
    diagnostics, paths, catalogs = [], [], {}
    def diagnostic(path, error):
        if len(diagnostics) < 20:
            diagnostics.append({"path": str(path), "reason": str(error)[:300]})
    root = os.open(workspace, FLAGS)
    complete = False
    try:
        info = os.fstat(root)
        require(same_directory(value["workspaceIdentity"], [info.st_dev, info.st_ino]), "task reference workspace replaced")
        try:
            epics = os.open("epics", FLAGS, dir_fd=root)
        except FileNotFoundError:
            epics = None
        if epics is not None:
            try:
                for epic in names(epics, r"E[0-9]{4,}-.+"):
                    require(time.monotonic() < deadline, "Task reference discovery deferred by observation budget")
                    directory = os.open(epic, FLAGS, dir_fd=epics)
                    try:
                        relative = Path("epics") / epic
                        try:
                            catalogs[epic] = catalog_names(read_file(directory, "repos.json"))
                        except FileNotFoundError:
                            catalogs[epic] = {}
                        except (OSError, ValueError, KeyError, TypeError, RuntimeError) as error:
                            catalogs[epic] = {}
                            diagnostic(relative / "repos.json", error)
                        paths.extend(relative / task for task in names(directory, r"T[0-9]{4,}-.+"))
                        require(len(paths) <= 10000, "task reference task bound exceeded")
                    finally:
                        os.close(directory)
            finally:
                os.close(epics)
        complete = True
    except (OSError, ValueError) as error:
        diagnostic("epics", error)
    finally:
        os.close(root)
    if complete:
        for decisions in (cache, errors):
            for path in set(decisions) - {str(path) for path in paths}:
                del decisions[path]  # Authoritative removal, not a failed read.
    cursor = value.get("referenceCursor", 0) % max(1, len(paths))
    ordered = paths[cursor:] + paths[:cursor]
    processed = 0
    for relative in ordered[:256]:
        if time.monotonic() >= deadline:
            break
        processed += 1
        descriptors = []
        try:
            fd = os.open(workspace, FLAGS)
            descriptors.append(fd)
            for part in relative.parts:
                fd = os.open(part, FLAGS, dir_fd=fd)
                descriptors.append(fd)
            text = read_file(fd, "checklist.md")
            state, closed = lifecycle(text, now)
            excluded = state in TERMINAL and closed is None
            if excluded:
                refs = set()  # No repository metadata is needed to prove non-candidacy.
            else:
                try:
                    metadata = json.loads(read_file(fd, "kanban.json"))
                except FileNotFoundError:
                    metadata = {}
                refs = references(metadata, catalogs.get(relative.parts[1], {}))
            absolute = str(workspace / relative)
            for task in value["tasks"].values():
                if not excluded and task["taskPath"] in {str(relative), absolute}:
                    refs.add((task["repository"], task.get("base")))
            # Pin the directory path too: replacement cannot lend an old fd eligibility.
            current = os.stat(workspace / relative, follow_symlinks=False)
            require((current.st_dev, current.st_ino) == (os.fstat(fd).st_dev, os.fstat(fd).st_ino),
                    "task reference directory replaced")
            cache[str(relative)] = {"taskPath": absolute, "status": state, "closedAt": closed,
                                    "repositories": [[repo, base] for repo, base in sorted(refs, key=str)]}
            errors.pop(str(relative), None)
        except (OSError, ValueError, KeyError, TypeError, AttributeError, RuntimeError) as error:
            diagnostic(relative, error)
            errors[str(relative)] = str(error)[:300] or type(error).__name__
            if str(relative) in cache:
                cache[str(relative)]["error"] = errors[str(relative)]
        finally:
            for descriptor in reversed(descriptors):
                os.close(descriptor)
    value["referenceCursor"] = (cursor + processed) % max(1, len(paths))
    unread = any(str(path) not in cache and str(path) not in errors for path in paths)
    value["selectionIncomplete"] = not complete or unread or bool(errors) or any(reference.get("error") for reference in cache.values())
    if any(str(path) not in cache and str(path) not in errors for path in ordered[processed:]):
        diagnostic("epics", "Task reference reconciliation continues in bounded rotating batches")
    for reference in cache.values():
        for name, _ in reference["repositories"]:
            enroll(value, name)
    for name, repo in value["repositories"].items():
        identities = {name, *repo.get("aliases", [])}
        refs = [{key: reference[key] for key in ("taskPath", "status", "closedAt")} | {"base": base}
                for reference in cache.values() for identity, base in reference["repositories"] if identity in identities]
        active = any(not reference.get("error") and any(identity in identities for identity, _ in reference["repositories"])
                     and (reference["status"] in OPEN or (reference["closedAt"] is not None and
                     0 <= instant(now) - instant(reference["closedAt"]) < WINDOW)) for reference in cache.values())
        uncertain = not active and bool(refs) and (not complete or any(
                     reference.get("error") for reference in cache.values()
                     if any(identity in identities for identity, _ in reference["repositories"])))
        repo["eligibility"] = {"state": "active" if active and not uncertain else "unknown" if uncertain else "inactive",
                               "checkedAt": now, "references": refs}
    value["referenceDiagnostics"] = diagnostics


class MonitorCatalog:
    """One observation's equivalent primary/main proof, never merge admission."""
    def __init__(self, workspace, repositories, deadline):
        self.workspace, self.deadline = workspace, deadline
        candidates = set()
        for repo in repositories:
            for ref in repo.get('eligibility', {}).get('references', []):
                try:
                    task = Path(ref['taskPath'])
                    relative = task.relative_to(workspace)
                    require(len(relative.parts) == 3 and relative.parts[0] == 'epics'
                            and re.fullmatch(r'E[0-9]{4,}-.+', relative.parts[1])
                            and task.resolve(strict=True) == task, 'canonical monitor task required')
                    directory = os.open(task.parent, FLAGS)
                    try:
                        hint = parse(read_file(directory, 'repos.json'), repo['repository'], ref.get('base'))
                    finally:
                        os.close(directory)
                    if hint['hostedCi'] is False:
                        candidates.add(str((task.parent / 'repos.json').relative_to(workspace)))
                except (OSError, ValueError, RuntimeError, KeyError, TypeError):
                    pass  # Hints can only decline omission, never establish trust.
        self.paths = sorted(candidates)
        self.initial = None
        self.failure = None
        self.final_checked = False

    def read(self):
        root = self.workspace
        require((root / '.git').is_dir() and not (root / '.git').is_symlink()
                and root.resolve(strict=True) == root, 'monitor catalog needs exact primary workspace')
        # rev-parse applies output options in argument order: root, full commit,
        # then full symbolic ref. Keep this fresh on both initial and final reads.
        identity = git(root, 'rev-parse', '--show-toplevel', 'HEAD', '--symbolic-full-name', 'HEAD',
                       deadline=self.deadline).splitlines()
        require(len(identity) == 3 and Path(identity[0]).resolve() == root
                and re.fullmatch('[a-f0-9]{40}', identity[1]) and identity[2] == 'refs/heads/main',
                'monitor catalog primary must be on main')
        head = identity[1]
        require(len(self.paths) <= 100 and all('\n' not in path and (root / path).resolve(strict=True) == root / path
                    for path in self.paths), 'monitor catalog path identity unavailable')
        require(not git(root, 'status', '--porcelain', '--', *self.paths, deadline=self.deadline),
                'monitor catalogs have unreviewed changes')
        def batch(option, inputs):
            remaining = min(10, self.deadline - time.monotonic())
            require(remaining > 0, 'monitor catalog budget exhausted')
            result = subprocess.run(['git', '-C', str(root), 'cat-file', option],
                input=('\n'.join(inputs) + '\n').encode(), capture_output=True, timeout=remaining,
                env={k: v for k, v in os.environ.items() if not k.startswith('GIT_')}, check=False)
            require(result.returncode == 0, 'monitor committed catalogs unavailable')
            return result.stdout
        headers = batch('--batch-check', ['HEAD:' + path for path in self.paths]).decode().splitlines()
        require(len(headers) == len(self.paths), 'monitor catalog object inventory incomplete')
        objects = []
        for header in headers:
            parts = header.split()
            require(len(parts) == 3 and re.fullmatch('[a-f0-9]{40}', parts[0])
                    and parts[1] == 'blob' and parts[2].isdigit() and int(parts[2]) <= LIMIT,
                    'monitor committed catalog exceeds blob bounds')
            objects.append(parts[0])
        raw, position, texts = batch('--batch', objects), 0, {}
        for path, expected in zip(self.paths, headers):
            end = raw.find(b'\n', position)
            require(end >= 0 and raw[position:end].decode() == expected, 'monitor catalog batch binding changed')
            size = int(expected.split()[2]); position = end + 1
            text = raw[position:position+size]
            require(len(text) == size and raw[position+size:position+size+1] == b'\n', 'monitor catalog batch truncated')
            texts[path] = text.decode().rstrip('\n'); position += size + 1
        require(position == len(raw), 'monitor catalog batch has trailing data')
        return head, texts

    def scope(self, task, repository, base):
        if self.initial is None and self.failure is None:
            try:
                self.initial = self.read()
            except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
                self.failure = str(error)
        require(self.failure is None, self.failure or 'monitor catalog unavailable')
        path = str((task.parent / 'repos.json').relative_to(self.workspace))
        return MonitorCatalogScope(self, repository, base, parse(self.initial[1][path], repository, base))

    def recheck(self):
        if not self.final_checked:
            require(self.read() == self.initial, 'monitor catalog content/HEAD changed during observation')
            self.final_checked = True


class MonitorCatalogScope:
    def __init__(self, catalog, repository, base, record):
        self.catalog, self.repository, self.base, self.record = catalog, repository, base, record
        self.deadline = catalog.deadline

    def recheck(self):
        self.catalog.deadline = self.deadline
        self.catalog.recheck()


def no_ci(workspace, repo, *, deadline=None, verified=None, catalog_view=None):
    """Reuse exact trusted catalog/scope reads within this observation only."""
    records, errors, snapshots = {}, set(), {}
    for ref in repo["eligibility"]["references"]:
        if deadline is not None and time.monotonic() >= deadline:
            return {}  # Unvisited/conflicting inputs cannot establish omission.
        if not ref.get("base"):
            continue
        try:
            task = Path(ref["taskPath"])
            # Each association still binds a canonical, nonsymlink task. Only the
            # shared catalog read is reused; no feature-controlled or dirty input.
            relative = task.relative_to(workspace)
            require(len(relative.parts) == 3 and relative.parts[0] == "epics"
                    and re.fullmatch(r"E[0-9]{4,}-.+", relative.parts[1])
                    and re.fullmatch(r"T[0-9]{4,}-.+", relative.parts[2])
                    and task.resolve(strict=True) == task and task.is_dir()
                    and (task / "checklist.md").is_file(), "canonical task context required")
            key = (task.parent, repo["repository"], ref["base"])
            if key not in snapshots:
                snapshots[key] = None  # A failed scoped read is not retried per reference.
                # An untrusted local hint can only decline omission. Do not spend
                # five Git processes proving catalogs that cannot even nominate
                # this exact scope as CI=no. Every actual omission still requires
                # the unchanged committed-clean-main Snapshot and final rechecks.
                directory = os.open(task.parent, FLAGS)
                try:
                    hint = parse(read_file(directory, "repos.json"), repo["repository"], ref["base"])
                finally:
                    os.close(directory)
                require(hint["hostedCi"] is False, "no exact no-CI omission candidate")
                if catalog_view is not None and deadline is not None:
                    catalog_view.deadline = deadline
                snapshots[key] = (catalog_view.scope(task, repo['repository'], ref['base']) if catalog_view is not None
                                  else Snapshot(workspace, task, repo['repository'], ref['base'], deadline=deadline))
            snapshot = snapshots[key]
            if snapshot is None:
                errors.add(ref["base"])
            else:
                records.setdefault(ref["base"], []).append(snapshot.record)
        except (OSError, ValueError, RuntimeError):
            errors.add(ref["base"])
    for (_, _, base), snapshot in snapshots.items():
        if snapshot is None:
            continue
        try:
            if catalog_view is None:
                snapshot.recheck()
            if verified is not None:
                verified.append(snapshot)
        except (OSError, ValueError, RuntimeError, TimeoutError):
            errors.add(base)
    result = {}
    for base, candidates in records.items():
        if base not in errors and all(record == candidates[0] for record in candidates) and not candidates[0]["hostedCi"]:
            result[base] = candidates[0]
    return result
