from __future__ import annotations

import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

import storage_classification_rules as rules
from storage_roots import EPIC_CONTAINER, TASK_SCRATCH, checkout_marker, locate, physical_directory
from task_retention_policy import current_closure, instant, iso
from task_scratch import rebuildable_bulk

EPIC_DIRECTORY = re.compile(r"E[0-9]{4}-.+")
TASK_DIRECTORY = re.compile(r"T[0-9]{4}-.+")
WORKTREE_TASK_HINT = re.compile(r"(e[0-9]{4})-(t[0-9]{4})(?:-|$)", re.I)
STATUS = re.compile(r"^(?:## Status:|\*\*Status:\*\*)[^\S\n]*(.+)$", re.M)
CLOSED_AT = re.compile(r"^\*\*Closed at:\*\*[^\S\n]*([^\n]*)$", re.M)
TEXT_LIMIT = 1024 * 1024
PROBE_SECONDS = 30
MERGED_LIMIT = 300


def read_text(path):
    fd = os.open(path, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
    with os.fdopen(fd, "rb") as stream:
        if not stat.S_ISREG(os.fstat(stream.fileno()).st_mode):
            raise ValueError(f"not a regular file: {path}")
        raw = stream.read(TEXT_LIMIT + 1)
    if len(raw) > TEXT_LIMIT:
        raise ValueError(f"oversized file: {path}")
    return raw.decode("utf-8")


def run(args, cwd=None):
    return subprocess.run(args, cwd=cwd, text=True, capture_output=True, timeout=PROBE_SECONDS, check=False,
                          env={**os.environ, "GIT_OPTIONAL_LOCKS": "0", "GIT_TERMINAL_PROMPT": "0"})


def git_output(path, *args):
    try:
        result = run(["git", "-C", str(path), *args])
    except (OSError, subprocess.SubprocessError):
        return None
    return result.stdout.strip() if result.returncode == 0 else None


def bulk_directory(path):
    def marker_mode(name):
        try:
            return os.lstat(path / name).st_mode
        except OSError:
            return 0

    return rebuildable_bulk(path.name, marker_mode)


class Owner:
    def __init__(self, task, now):
        self.task = Path(task)
        self.checklist = None
        self.status = None
        self.error = None
        self.protection = None
        try:
            self.checklist = read_text(self.task / "checklist.md")
            statuses = STATUS.findall(self.checklist)
            if len(statuses) != 1:
                raise ValueError("ambiguous checklist status")
            self.status = statuses[0].strip()
        except (OSError, ValueError, UnicodeError) as exc:
            self.error = f"owner task state unreadable: {exc}"[:300]
            return
        self.protection = protection(self.task, self.checklist, now)

    def closed_at(self):
        dates = CLOSED_AT.findall(self.checklist or "")
        if len(dates) != 1:
            return None
        try:
            return instant(dates[0].strip())
        except ValueError:
            return None

    def describe(self, now):
        closed = self.closed_at()
        return {"epic": self.task.parent.name, "task": self.task.name, "status": self.status,
                "closedAt": iso(closed) if closed else None,
                "ageSeconds": int((now - closed).total_seconds()) if closed else None}

    def window(self, now, seconds):
        blocked = rules.owner_protection(self.error, self.protection)
        if blocked:
            return blocked, None
        try:
            decision = current_closure(self.checklist, now, seconds)
        except ValueError as exc:
            return rules.verdict("kept", str(exc)[:300]), None
        return rules.owner_window(decision)


def protection(task, checklist, now):
    from task_manual_settlement import protected
    path = task / "kanban.json"
    try:
        if os.path.islink(path):
            return "symlinked Kanban metadata"
        metadata = json.loads(read_text(path)) if os.path.lexists(path) else None
        if metadata is not None and not isinstance(metadata, dict):
            return "malformed Kanban metadata"
        return protected(task, metadata, checklist, now=now)
    except (OSError, ValueError, UnicodeError, TypeError, AttributeError) as exc:
        return f"unreadable Kanban metadata: {exc}"[:200]


class Tasks:
    def __init__(self, workspace, now):
        self.workspace = Path(workspace)
        self.now = now
        self.index = {}
        self.epics = set()
        self.owners = {}
        with os.scandir(self.workspace / "epics") as epics:
            for epic in epics:
                if not EPIC_DIRECTORY.fullmatch(epic.name) or not epic.is_dir(follow_symlinks=False):
                    continue
                self.epics.add(epic.name[:5])
                with os.scandir(epic.path) as tasks:
                    for task in tasks:
                        if TASK_DIRECTORY.fullmatch(task.name) and task.is_dir(follow_symlinks=False):
                            self.index.setdefault((epic.name[:5], task.name[:5]), []).append(Path(task.path))

    def find(self, epic, task):
        found = self.index.get((epic.upper(), task.upper()), [])
        if len(found) > 1:
            raise rules.Refusal(f"ambiguous task identity {epic}/{task}")
        return found[0] if found else None

    def owner(self, task):
        task = Path(task)
        if task not in self.owners:
            self.owners[task] = Owner(task, self.now)
        return self.owners[task]


class ProcessUse:
    def __init__(self):
        self.paths = []
        self.commands = {}
        self.error = None
        if not shutil.which("lsof"):
            self.error = "lsof unavailable"
            return
        try:
            result = run(["lsof", "-nP", "-F", "pcn"])
        except (OSError, subprocess.SubprocessError) as exc:
            self.error = f"open-file probe failed: {exc}"[:200]
            return
        own = str(os.getpid())
        pid, seen_self = None, False
        for line in result.stdout.splitlines():
            if line.startswith("p"):
                pid = line[1:]
                seen_self |= pid == own
            elif line.startswith("c") and pid:
                self.commands[pid] = line[1:][:200]
            elif line.startswith("n/") and pid and pid != own:
                self.paths.append((line[1:], pid))
        if not seen_self:
            self.error = "incomplete open-file probe"
            self.paths = []
        self.paths.sort()

    def under(self, path):
        if self.error:
            return None
        return rules.users_under(str(path), self.paths, self.commands)

    def check(self, path):
        return rules.process_verdict(self.under(path), self.error)


class MergedPullRequests:
    def __init__(self):
        self.cache = {}

    def lookup(self, primary, head):
        key = str(primary)
        if key not in self.cache:
            self.cache[key] = self.load(primary)
        heads = self.cache[key]
        return heads if isinstance(heads, str) else heads.get(head)

    @staticmethod
    def load(primary):
        if not shutil.which("gh"):
            return "gh unavailable"
        try:
            result = run(["gh", "pr", "list", "--state", "merged", "--limit", str(MERGED_LIMIT),
                          "--json", "number,headRefOid"], cwd=primary)
            items = json.loads(result.stdout) if result.returncode == 0 else None
        except (OSError, ValueError, subprocess.SubprocessError):
            items = None
        if not isinstance(items, list):
            return "merged pull request evidence unavailable"
        return {item.get("headRefOid"): item.get("number") for item in items if isinstance(item, dict)}


def shared_artifacts(workspace):
    try:
        text = read_text(Path(workspace) / "artifacts" / "README.md")
    except FileNotFoundError:
        return set()
    return rules.listed_artifacts(Path(workspace), text)


class Classifier:
    def __init__(self, roots, now, policy, *, processes=None, merged=None):
        self.roots = roots
        self.now = now
        self.policy = policy
        self.tasks = Tasks(roots.workspace, now)
        self.processes = processes if processes is not None else ProcessUse()
        self.merged = merged if merged is not None else MergedPullRequests()
        self.listed_artifacts = shared_artifacts(roots.workspace)

    def classify(self, path):
        path = Path(path)
        location = locate(self.roots, path)
        rules.check_location(location.category if location else None, location.relative if location else ())
        handler = {"mainRepos": self.main_repo, "worktrees": self.worktree, "artifacts": self.artifact,
                   "sharedTools": self.shared_tool, "otherScratch": self.scratch}[location.category]
        item = {"path": str(path), "category": location.native_category, "owner": None, "unowned": None,
                "inUse": [], "measuredRoot": str(location.measured_root) if location.measured_root else None}
        item.update(handler(path, location))
        return item

    def owner_fields(self, owner):
        return {"owner": owner.describe(self.now)}

    def with_use(self, path, result):
        use, users = self.processes.check(path)
        return rules.with_process_use(result, use, users)

    def main_repo(self, path, location):
        checkout = location.category_root / location.relative[0]
        problem = rules.build_output_scope(location.relative[1:], checkout_marker(checkout))
        if not problem:
            problem = ignored_untracked(checkout, path)
        result = rules.build_output_verdict(problem)
        return result if problem else self.with_use(path, result)

    def worktree(self, path, location):
        depth = len(location.relative)
        checkout = depth == 2 and physical_directory(path) and checkout_marker(path)
        problem = rules.worktree_scope(depth, checkout)
        if problem:
            return {"kind": "worktree", **rules.verdict("kept", problem)}
        facts = worktree_facts(path, self.merged)
        result = {"kind": "worktree", "worktree": rules.public_worktree_facts(facts)}
        owner, problem = self.worktree_owner(facts)
        if owner is None:
            result.update(rules.verdict("kept", problem))
            hint = self.hinted_owner(path)
            if hint is not None:
                result["owner"] = {**hint.describe(self.now), "verified": False}
            return result
        result.update(self.owner_fields(owner))
        blocked, eligible_at = owner.window(self.now, self.policy.worktreeSeconds)
        decision = rules.worktree_verdict(blocked, eligible_at, facts)
        result.update(self.with_use(path, decision) if decision["verdict"] == "candidate" else decision)
        return result

    def worktree_owner(self, facts):
        relative, problem = rules.worktree_receipt_task(facts, str(self.roots.workspace))
        if problem:
            return None, problem
        task = self.roots.workspace / relative
        if not (task / "checklist.md").is_file():
            return None, "receipt names a task that no longer exists"
        return self.tasks.owner(task), None

    def hinted_owner(self, path):
        match = WORKTREE_TASK_HINT.match(path.name)
        if not match:
            return None
        try:
            task = self.tasks.find(*match.groups())
        except rules.Refusal:
            return None
        return self.tasks.owner(task) if task else None

    def artifact(self, path, location):
        result = {"kind": "artifact"}
        relative = location.relative
        if len(relative) >= 2 and EPIC_CONTAINER.fullmatch(relative[0]) and TASK_SCRATCH.fullmatch(relative[1][:5]):
            task = self.tasks.find(relative[0], relative[1][:5])
            if task is not None:
                result.update(self.owner_fields(self.tasks.owner(task)))
            else:
                result["unowned"] = rules.unowned_reason(relative[0] in self.tasks.epics)
        result.update(rules.artifact_verdict(path, self.roots.workspace / "artifacts", self.listed_artifacts))
        return self.with_use(path, result) if result["verdict"] == "candidate" else result

    def shared_tool(self, path, location):
        return rules.shared_tool_verdict()

    def scratch(self, path, location):
        relative = location.relative
        if relative[0] in rules.INTERNAL_SCRATCH:
            return rules.internal_scratch_verdict()
        epic_dir = EPIC_CONTAINER.fullmatch(relative[0]) and physical_directory(location.category_root / relative[0])
        known_epic = bool(epic_dir and relative[0] in self.tasks.epics)
        rules.check_scratch_container(relative, known_epic)
        if known_epic and TASK_SCRATCH.fullmatch(relative[1]):
            task = self.tasks.find(relative[0], relative[1])
            if task is not None:
                return self.task_scratch(path, relative[2:], self.tasks.owner(task))
        return self.with_use(path, rules.unowned_scratch_verdict(known_epic))

    def task_scratch(self, path, inner, owner):
        scratch_root = path.parents[len(inner) - 1] if inner else path
        bulk = next((scratch_root.joinpath(*inner[:index + 1]) for index in range(len(inner))
                     if bulk_directory(scratch_root.joinpath(*inner[:index + 1]))), None)
        kind, seconds, label = rules.scratch_retention(inner, bulk is not None, self.policy)
        result = {"kind": kind, **self.owner_fields(owner)}
        blocked, eligible_at = owner.window(self.now, seconds)
        if eligible_at:
            result["eligibleAt"] = eligible_at
        if blocked:
            return {**result, **blocked}
        return self.with_use(path, {**result, **rules.verdict("candidate", label)})


def worktree_facts(path, merged):
    from task_worktree_owner import NAME, read_owner, registration_paths
    facts = {"registered": False, "receipt": None, "branch": None, "head": None, "clean": None,
             "upstream": None, "pushed": None, "merged": None, "errors": []}
    try:
        admin, common = registration_paths(path)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        facts["errors"].append(f"not a registered linked worktree: {exc}"[:300])
        return facts
    facts["registered"] = True
    common = Path(common)
    if os.path.lexists(Path(admin) / NAME):
        try:
            facts["receipt"] = read_owner(path, Path(admin))
        except (OSError, ValueError) as exc:
            facts["errors"].append(f"ownership receipt unusable: {exc}"[:300])
    facts["head"] = git_output(path, "rev-parse", "HEAD")
    facts["branch"] = git_output(path, "branch", "--show-current")
    status = git_output(path, "status", "--porcelain", "--untracked-files=all", "--ignore-submodules=none")
    facts["clean"] = None if status is None else status == ""
    facts["upstream"] = git_output(path, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}")
    if facts["head"] and facts["upstream"]:
        facts["pushed"] = git_output(path, "merge-base", "--is-ancestor", "HEAD", "@{u}") is not None
    if facts["head"]:
        containing = git_output(path, "for-each-ref", "--contains", "HEAD", "--format=%(refname)",
                                "refs/remotes/origin/main", "refs/remotes/origin/master")
        if containing:
            facts["merged"] = "base contains HEAD"
        else:
            primary = common.parent if common.name == ".git" else common
            number = merged.lookup(primary, facts["head"])
            facts["merged"] = f"merged PR #{number}" if isinstance(number, int) else number
    return facts


def ignored_untracked(checkout, path):
    relative = str(Path(path).relative_to(checkout))
    try:
        ignored = run(["git", "-C", str(checkout), "check-ignore", "-q", "--no-index", "--", relative])
        tracked = run(["git", "-C", str(checkout), "ls-files", "-z", "--", relative])
    except (OSError, subprocess.SubprocessError):
        return "Git ignore/tracking evidence unavailable"
    return rules.build_output_git_problem(ignored.returncode, tracked.returncode, tracked.stdout)
