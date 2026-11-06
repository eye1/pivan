"""Inert saved CI setup from the admitted primary workspace's reviewed catalog.

Configuration acquisition is explicit; recurring observation never discovers settings.
"""
from __future__ import annotations

from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import time

LIMIT = 131072
FENCE = re.compile(r"^```pivan-ci-expectations\n(.*?)^```[ \t]*$", re.M | re.S)
REPOSITORY = re.compile(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+")
ACTION = "Save explicit CI setup in the selected epic repos.md through a reviewed task; refresh only on operator request."


def require(condition, reason):
    if not condition:
        raise RuntimeError(reason + "; " + ACTION)


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate CI setup JSON key")
        result[key] = value
    return result


def parse(text, repository, base):
    require(len(text.encode()) <= LIMIT, "CI catalog exceeds size bound")
    blocks = FENCE.findall(text)
    require(len(blocks) == 1 and text.count("```pivan-ci-expectations") == 1,
            "exactly one pivan-ci-expectations catalog block required")
    document = json.loads(blocks[0], object_pairs_hook=unique)
    require(isinstance(document, dict) and set(document) == {"schemaVersion", "repositories"}
            and type(document["schemaVersion"]) is int and document["schemaVersion"] == 1
            and isinstance(document["repositories"], list) and len(document["repositories"]) <= 100,
            "unsupported CI setup schema")
    seen, selected = set(), None
    for record in document["repositories"]:
        require(isinstance(record, dict) and set(record) == {
            "repository", "base", "hostedCi", "checks", "origin", "acquiredAt", "source", "limitations"},
            "unsupported CI setup record")
        require(isinstance(record["repository"], str) and REPOSITORY.fullmatch(record["repository"])
                and isinstance(record["base"], str) and record["base"] and not record["base"].startswith("-")
                and not any(c.isspace() for c in record["base"]), "invalid CI setup target")
        key = record["repository"].lower(), record["base"]
        require(key not in seen, "duplicate CI setup repository/base")
        seen.add(key)
        require(type(record["hostedCi"]) is bool and isinstance(record["checks"], list)
                and len(record["checks"]) <= 100 and bool(record["checks"]) == record["hostedCi"],
                "CI yes requires nonempty checks; CI no requires explicit false and empty checks")
        require(isinstance(record["origin"], str) and record["origin"] in {"operator-declared", "provider-discovered"}
                and all(isinstance(record[field], str) for field in ("acquiredAt", "source", "limitations"))
                and record["source"].strip(), "CI setup provenance unavailable")
        instant = datetime.fromisoformat(record["acquiredAt"].replace("Z", "+00:00"))
        require(instant.tzinfo is not None, "CI setup acquisition time needs timezone")
        contexts = set()
        for check in record["checks"]:
            require(isinstance(check, dict) and set(check) in (
                {"context", "appId"}, {"context", "statusCreatorId"}), "unsupported CI check/source shape")
            context = check["context"]
            require(isinstance(context, str) and context.strip() and context not in contexts,
                    "invalid/duplicate CI completion context")
            contexts.add(context)
            field = "appId" if "appId" in check else "statusCreatorId"
            producer = check[field]
            require((type(producer) is int and producer > 0) or
                    (field == "appId" and producer is None and record["origin"] == "provider-discovered"),
                    "CI completion check needs trusted producer binding")
        if key == (repository.lower(), base):
            selected = record
    require(selected is not None, "saved CI setup absent for exact repository/base")
    return selected


def git(workspace, *args, deadline=None):
    env = {k: v for k, v in os.environ.items() if not k.startswith("GIT_")}
    remaining = 10 if deadline is None else min(10, deadline - time.monotonic())
    require(remaining > 0, "CI catalog observation budget exhausted")
    try:
        result = subprocess.run(["git", "-C", str(workspace), *args], env=env,
                                capture_output=True, text=True, timeout=remaining)
    except subprocess.TimeoutExpired as error:
        raise RuntimeError("CI catalog observation read timed out; retain unknown setup") from error
    require(result.returncode == 0, "reviewed primary CI catalog Git read unavailable")
    return result.stdout.rstrip("\n")


class Snapshot:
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
        path = task.parent / "repos.md"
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
    """Explicit acquisition only. Return a candidate, never persist or infer no-CI."""
    from required_hosted_checks import provider_requirements
    requirements = provider_requirements(query, "repos/" + repository.lower(), base)
    require(requirements, "provider exposes no required checks; operator must supply CI yes/no and expectations")
    record = dict(repository=repository.lower(), base=base, hostedCi=True,
                  checks=[dict(context=name, appId=app) for name, app in
                          sorted(requirements, key=lambda item: (item[0], item[1] or 0))],
                  origin="provider-discovered", acquiredAt=datetime.now().astimezone().isoformat(),
                  source="Explicit GitHub classic protection and active inherited rules acquisition",
                  limitations="Saved setup may not describe later remote changes; refresh only on operator request. GitHub merge restrictions remain authoritative.")
    text = "```pivan-ci-expectations\n" + json.dumps(dict(schemaVersion=1, repositories=[record])) + "\n```"
    parse(text, repository, base)
    return record
