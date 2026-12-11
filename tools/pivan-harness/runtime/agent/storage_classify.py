from __future__ import annotations

import bisect
import json
import os
from pathlib import Path
import re
import shutil
import stat
import subprocess

from storage_roots import EPIC_CONTAINER, TASK_SCRATCH, checkout_marker, locate, physical_directory
from task_retention_policy import current_closure, instant, iso
from task_scratch import rebuildable_bulk

EPIC_DIRECTORY = re.compile(r"E[0-9]{4}-.+")
TASK_DIRECTORY = re.compile(r"T[0-9]{4}-.+")
WORKTREE_TASK_HINT = re.compile(r"(e[0-9]{4})-(t[0-9]{4})(?:-|$)", re.I)
STATUS = re.compile(r"^(?:## Status:|\*\*Status:\*\*)[^\S\n]*(.+)$", re.M)
CLOSED_AT = re.compile(r"^\*\*Closed at:\*\*[^\S\n]*([^\n]*)$", re.M)
TERMINAL = ("✅ Done", "❌ Cancelled")
BUILD_NAMES = frozenset(("target", "node_modules", ".next", "dist"))
INTERNAL_SCRATCH = frozenset((".pivan-maintenance", ".remote-ci-observer", ".metadata_never_index",
                              "task-id-reservation-locks", "task-scratch-legacy.json"))
ARTIFACT_REFERENCE = re.compile(r"`(artifacts/[^`\s<>*?\[]+)`")
TEXT_LIMIT = 1024 * 1024
PROBE_SECONDS = 30
MERGED_LIMIT = 300


class Refusal(ValueError):
    pass


def verdict(value, *reasons):
    return {"verdict": value, "reasons": [reason for reason in reasons if reason]}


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

    @property
    def terminal(self):
        return self.status in TERMINAL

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
        if self.error:
            return verdict("kept", self.error), None
        if self.protection:
            return verdict("kept", f"owner task protected: {self.protection}"), None
        try:
            decision = current_closure(self.checklist, now, seconds)
        except ValueError as exc:
            return verdict("kept", str(exc)[:300]), None
        if decision["state"] == "nonterminal":
            return verdict("kept", "owner task is not Done or Cancelled"), None
        if decision["state"] == "retained":
            return verdict("kept", f"inside the retention window until {decision['eligibleAt']}"), decision["eligibleAt"]
        return None, decision["eligibleAt"]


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
            raise Refusal(f"ambiguous task identity {epic}/{task}")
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
        prefix = str(path)
        pids = set()
        for value, pid in self.paths[bisect.bisect_left(self.paths, (prefix, "")):]:
            if not value.startswith(prefix):
                break
            if value == prefix or value.startswith(prefix + "/"):
                pids.add(pid)
        return [{"pid": int(pid), "command": self.commands.get(pid, "")} for pid in sorted(pids, key=int)]

    def check(self, path):
        users = self.under(path)
        if users is None:
            return verdict("kept", f"process use unknown: {self.error}"), "unknown"
        if users:
            return verdict("kept", "in use by a running process (open file, cwd or program)"), users
        return None, []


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
    return {Path(workspace) / match.rstrip("/") for match in ARTIFACT_REFERENCE.findall(text)}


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
        if location is None:
            raise Refusal("outside the workspace, repositories and worktree roots")
        if not location.relative:
            raise Refusal("a root or category root is never removed")
        if location.category == "taskFiles":
            raise Refusal("task files (epics/) are excluded")
        if ".git" in location.relative:
            raise Refusal("Git metadata is never removed")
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
        result["inUse"] = users
        if result["verdict"] == "candidate" and use:
            result.update(use)
        return result

    def main_repo(self, path, location):
        if len(location.relative) == 1:
            raise Refusal("a Main repos checkout is never removed")
        checkout = location.category_root / location.relative[0]
        if not checkout_marker(checkout):
            return {"kind": "build-output", **verdict("kept", "not inside a Git checkout")}
        inner = location.relative[1:]
        if not any(part in BUILD_NAMES for part in inner):
            return {"kind": "build-output", **verdict("kept", "not a rebuildable build-output subtree")}
        problem = ignored_untracked(checkout, path)
        if problem:
            return {"kind": "build-output", **verdict("kept", problem)}
        return self.with_use(path, {"kind": "build-output",
                                    **verdict("candidate", "ignored, untracked rebuildable build output")})

    def worktree(self, path, location):
        if len(location.relative) != 2 or not physical_directory(path) or not checkout_marker(path):
            if len(location.relative) > 2:
                return {"kind": "worktree", **verdict("kept", "only a whole registered worktree checkout is removable")}
            return {"kind": "worktree", **verdict("kept", "not a task worktree checkout")}
        facts = worktree_facts(path, self.merged)
        result = {"kind": "worktree", "worktree": public_facts(facts)}
        owner, problem = self.worktree_owner(path, facts)
        if owner is None:
            result.update(verdict("kept", problem))
            hint = self.hinted_owner(path)
            if hint is not None:
                result["owner"] = {**hint.describe(self.now), "verified": False}
            return result
        result.update(self.owner_fields(owner))
        result.update(self.worktree_verdict(owner, facts, path))
        return result

    def worktree_owner(self, path, facts):
        if not facts["registered"]:
            return None, "; ".join(facts["errors"]) or "not a registered linked worktree"
        receipt = facts.get("receipt")
        if receipt is None:
            return None, "; ".join(facts["errors"]) or "owner unverified: no ownership receipt"
        if receipt.get("workspace") != str(self.roots.workspace) or not isinstance(receipt.get("task"), str):
            return None, "worktree is owned by another workspace or has a malformed receipt"
        task = self.roots.workspace / receipt["task"]
        if not (task / "checklist.md").is_file():
            return None, "receipt names a task that no longer exists"
        return self.tasks.owner(task), None

    def hinted_owner(self, path):
        match = WORKTREE_TASK_HINT.match(path.name)
        if not match:
            return None
        try:
            task = self.tasks.find(*match.groups())
        except Refusal:
            return None
        return self.tasks.owner(task) if task else None

    def worktree_verdict(self, owner, facts, path):
        blocked, eligible_at = owner.window(self.now, self.policy.worktreeSeconds)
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
        return self.with_use(path, {**verdict("candidate", f"closed owner past the worktree window; clean; {merged}"),
                                    **extra})

    def artifact(self, path, location):
        result = {"kind": "artifact"}
        relative = location.relative
        if len(relative) >= 2 and EPIC_CONTAINER.fullmatch(relative[0]) and TASK_SCRATCH.fullmatch(relative[1][:5]):
            task = self.tasks.find(relative[0], relative[1][:5])
            if task is not None:
                result.update(self.owner_fields(self.tasks.owner(task)))
            else:
                result["unowned"] = "no-epic" if relative[0] not in self.tasks.epics else "no-task"
        if path == self.roots.workspace / "artifacts" / "README.md":
            return {**result, **verdict("kept", "artifacts/README.md is never removed")}
        for entry in self.listed_artifacts:
            if path == entry or entry in path.parents:
                return {**result, **verdict("kept", "shared resource listed in artifacts/README.md")}
            if path in entry.parents:
                return {**result, **verdict("kept", "contains a shared resource listed in artifacts/README.md")}
        return self.with_use(path, {**result, **verdict(
            "candidate", "artifact: removable only when named exactly; never counted in gain")})

    def shared_tool(self, path, location):
        return {"kind": "shared-tool", **verdict("kept", "shared tool environment in .tools/")}

    def scratch(self, path, location):
        relative = location.relative
        if relative[0] in INTERNAL_SCRATCH:
            return {"kind": "unowned-scratch", **verdict("kept", "Pivan internal state")}
        epic_dir = EPIC_CONTAINER.fullmatch(relative[0]) and physical_directory(location.category_root / relative[0])
        if epic_dir and relative[0] in self.tasks.epics:
            if len(relative) == 1:
                raise Refusal("an epic scratch container is never removed; name its task scratch items")
            if TASK_SCRATCH.fullmatch(relative[1]):
                task = self.tasks.find(relative[0], relative[1])
                if task is not None:
                    return self.task_scratch(path, relative[2:], self.tasks.owner(task))
            return self.unowned(path, "no-task")
        return self.unowned(path, "no-epic")

    def unowned(self, path, reason):
        return self.with_use(path, {"kind": "unowned-scratch", "unowned": reason,
                                    **verdict("candidate", f"unowned scratch ({reason}) with no process use")})

    def task_scratch(self, path, inner, owner):
        scratch_root = path.parents[len(inner) - 1] if inner else path
        bulk = next((scratch_root.joinpath(*inner[:index + 1]) for index in range(len(inner))
                     if bulk_directory(scratch_root.joinpath(*inner[:index + 1]))), None)
        if bulk is not None:
            kind, seconds, label = "scratch-bulk", 0, "rebuildable bulk of a closed task"
        elif inner and inner[0] == "disposable":
            kind, seconds, label = "task-scratch", self.policy.disposableScratchSeconds, "disposable scratch past its expiry"
        else:
            kind, seconds, label = "task-scratch", self.policy.evidenceScratchSeconds, "task scratch past its expiry"
        result = {"kind": kind, **self.owner_fields(owner)}
        blocked, eligible_at = owner.window(self.now, seconds)
        if eligible_at:
            result["eligibleAt"] = eligible_at
        if blocked:
            return {**result, **blocked}
        return self.with_use(path, {**result, **verdict("candidate", label)})


def merged_proof(value):
    return isinstance(value, str) and (value.startswith("merged PR") or value == "base contains HEAD")


def public_facts(facts):
    return {key: facts[key] for key in ("registered", "branch", "head", "clean", "upstream", "pushed", "merged")}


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
    if ignored.returncode == 1:
        return "not ignored by Git"
    if ignored.returncode != 0 or tracked.returncode != 0:
        return "Git ignore/tracking evidence unavailable"
    if tracked.stdout.strip("\0"):
        return "contains tracked files"
    return None
