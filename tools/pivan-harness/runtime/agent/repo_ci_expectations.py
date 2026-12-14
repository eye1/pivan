from __future__ import annotations

import hashlib
import os
from pathlib import Path
import re
import subprocess
import time

from ci_wait_policy import BudgetExpired
from ci_expectation_rules import ACTION, REPOSITORY as REPOSITORY, require, validate_document
from git_probe import run_git_probe

LIMIT = 131072


def parse(text, repository, base):
    from repo_catalog import parse as parse_catalog
    document = parse_catalog(text).get("ciExpectations")
    require(document is not None, "saved CI setup absent for exact repository/base")
    return validate_document(document, repository, base)


def git(workspace, *args, deadline=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    remaining = 10 if deadline is None else min(10, deadline - time.monotonic())
    if remaining <= 0:
        raise BudgetExpired("CI catalog observation budget exhausted")
    try:
        result = run_git_probe(workspace, *args, env=env, text=True, timeout=remaining)
    except subprocess.TimeoutExpired as error:
        if remaining < 10:
            raise BudgetExpired("CI catalog observation budget exhausted") from error
        raise RuntimeError("CI catalog observation read timed out; retain unknown setup") from error
    require(result.returncode == 0, "reviewed primary CI catalog Git read unavailable")
    return result.stdout.rstrip("\n")


class Snapshot:
    # `deadline` (time.monotonic) bounds every Git read; the wait sets it after loading.
    def __init__(self, workspace, task, repository, base, *, deadline=None):
        self.workspace, self.task = workspace, task
        self.deadline = deadline
        self.repository, self.base = repository, base
        text = self.read()
        self.digest = hashlib.sha256(text.encode()).hexdigest()
        self.record = parse(text, repository, base)

    def read(self):
        root, task = self.workspace, self.task
        def read_git(*args):
            return git(root, *args, deadline=self.deadline)
        require((root / ".git").is_dir() and not (root / ".git").is_symlink(),
                "CI catalog must belong to the selected primary workspace, not a feature checkout")
        require(Path(read_git("rev-parse", "--show-toplevel")).resolve() == root
                and read_git("symbolic-ref", "--quiet", "HEAD") == "refs/heads/main",
                "CI catalog primary workspace must be on main")
        relative = task.relative_to(root)
        require(len(relative.parts) == 3 and relative.parts[0] == "epics"
                and re.fullmatch(r"E[0-9]{4,}-[^/]+", relative.parts[1])
                and re.fullmatch(r"T[0-9]{4,}-[^/]+", relative.parts[2])
                and task.is_dir() and (task / "checklist.md").is_file(), "canonical task context required")
        path = task.parent / "repos.json"
        require(path.resolve(strict=True) == path, "symlinked CI catalog is not trusted")
        catalog = path.relative_to(root).as_posix()
        require(not read_git("status", "--porcelain", "--", catalog),
                "CI catalog has unreviewed local changes")
        blob = "HEAD:" + catalog
        size = read_git("cat-file", "-s", blob)
        require(size.isdigit() and int(size) <= LIMIT, "CI catalog exceeds size bound")
        return read_git("show", blob)

    def recheck(self):
        require(hashlib.sha256(self.read().encode()).hexdigest() == self.digest,
                "saved CI setup changed during observation; revalidate exact target/setup")


def load(task, repository, base):
    try:
        raw = os.environ.get("PIVAN_WORKSPACE_ROOT")
        require(raw and Path(raw).is_absolute(), "admitted selected workspace is unavailable")
        workspace = Path(raw).resolve(strict=True)
        require((workspace / "AGENTS.md").is_file() and (workspace / "README.md").is_file(),
                "selected workspace markers unavailable")
        raw_task = task or os.environ.get("PIVAN_TASK_PATH")
        require(raw_task and Path(raw_task).is_absolute(), "--task absolute canonical task path required")
        requested = Path(raw_task)
        resolved = requested.resolve(strict=True)
        require(requested == resolved, "task context must not use a symlink alias")
        return Snapshot(workspace, resolved, repository, base)
    except (OSError, ValueError, subprocess.SubprocessError) as exc:
        raise RuntimeError("saved CI setup unavailable: " + str(exc) + "; " + ACTION) from exc


def discover(query, repository, base):
    from required_hosted_checks import provider_requirements
    requirements = provider_requirements(query, "repos/" + repository.lower(), base)
    require(requirements, "provider exposes no required checks; operator must supply CI yes/no and expectations")
    record = dict(repository=repository.lower(), base=base, hostedCi=True,
                  checks=[dict(context=name, appId=app) for name, app in
                          sorted(requirements, key=lambda item: (item[0], item[1] or 0))],
                  origin="provider-discovered")
    validate_document(dict(schemaVersion=2, repositories=[record]), repository, base)
    return record
