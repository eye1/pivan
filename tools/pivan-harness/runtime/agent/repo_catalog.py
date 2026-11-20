"""Strict bounded JSON repository catalog; saved-CI semantics have their own owner."""
from __future__ import annotations

from datetime import date
import json
from pathlib import Path
import re

LIMIT = 131072
CELL_LIMIT = 200
ARRAY_LIMIT = 100
NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_.-]*")
LINK = re.compile(r"\[[^\]\n]+\]\([^\s()]+(?:\([^\s()]*\)[^\s()]*)*\)")
TARGET_FIELDS = {"number", "repositoryBase", "profile", "target", "measure", "setBy", "setOn", "evidence"}


def require(condition, reason):
    if not condition:
        raise RuntimeError("invalid repository catalog: " + reason)


def unique(pairs):
    result = {}
    for key, value in pairs:
        require(key not in result, "duplicate JSON key")
        result[key] = value
    return result


def text(value):
    require(isinstance(value, str) and value.strip() and len(value) <= 8192
            and not any(ord(c) < 32 for c in value), "invalid bounded string")
    visible = LINK.sub(lambda m: m.group().split("](", 1)[0][1:], value)
    visible = re.sub(r"(`+)(.*?)\1", r"\2", visible)
    visible = re.sub(r"(?<!\w)(\*\*?|__?)(.+?)\1(?!\w)", r"\2", visible)
    require(len(visible) <= CELL_LIMIT, "string exceeds 200 visible characters")


def array(value):
    require(isinstance(value, list) and len(value) <= ARRAY_LIMIT, "invalid bounded array")


def links(value):
    array(value)
    for link in value:
        text(link)
        require(LINK.fullmatch(link), "expected entry-document link")


def parse(raw):
    require(len(raw.encode("utf-8")) <= LIMIT, "catalog exceeds size bound")
    try:
        value = json.loads(raw, object_pairs_hook=unique)
    except (ValueError, RecursionError) as exc:
        raise RuntimeError("invalid repository catalog: malformed JSON") from exc
    require(isinstance(value, dict) and {"schemaVersion", "repositories"} <= value.keys()
            and value.keys() <= {"schemaVersion", "repositories", "references", "ciExpectations", "ciTargets"}
            and type(value["schemaVersion"]) is int and value["schemaVersion"] == 1,
            "unsupported schema or fields")
    array(value["repositories"])
    seen = set()
    for repo in value["repositories"]:
        require(isinstance(repo, dict) and {"name", "path", "remote", "base", "protected"} <= repo.keys()
                and repo.keys() <= {"name", "path", "remote", "base", "protected", "docs"}, "unsupported repository fields")
        for field in ("name", "path", "remote", "base", "protected"):
            text(repo[field])
        name = repo["name"]
        require(NAME.fullmatch(name) and ".." not in name and name != "pivan-workspace"
                and name not in seen, "invalid or duplicate repository identity")
        seen.add(name)
        require(re.fullmatch(r"(?:/[^`]+|\$\{PIVAN_REPOSITORIES_ROOT\}/[^`]+)", repo["path"]), "invalid primary path")
        require(re.fullmatch(r"(?:public |private )?`?(?:[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+|https?://[^\s`]+|git@[^\s`]+)`?(?: public| private)?", repo["remote"]), "invalid remote")
        require(not any(c.isspace() for c in repo["base"]) and "`" not in repo["base"], "invalid base")
        if "docs" in repo:
            links(repo["docs"])
    if "references" in value:
        links(value["references"])
    if "ciTargets" in value:
        array(value["ciTargets"])
        for number, target in enumerate(value["ciTargets"], 1):
            require(isinstance(target, dict) and target.keys() == TARGET_FIELDS
                    and type(target["number"]) is int and target["number"] == number, "invalid advisory target fields or numbering")
            for field in TARGET_FIELDS - {"number", "evidence"}:
                text(target[field])
            links(target["evidence"])
            require(target["evidence"], "target evidence required")
            try:
                require(re.fullmatch(r"\d{4}-\d{2}-\d{2}", target["setOn"]), "invalid target date")
                date.fromisoformat(target["setOn"])
            except ValueError as exc:
                raise RuntimeError("invalid repository catalog: invalid target date") from exc
    if "ciExpectations" in value:
        from repo_ci_expectations import validate_document
        validate_document(value["ciExpectations"])
    return value


def verify(raw: str, path: str) -> list[str]:
    try:
        parse(raw)
        return []
    except RuntimeError as exc:
        return [f"{path}:1: {exc}"]


def verify_file(path: Path) -> list[str]:
    try:
        with path.open("rb") as stream:
            raw = stream.read(LIMIT + 1)
        require(len(raw) <= LIMIT, "catalog exceeds size bound")
        return verify(raw.decode("utf-8"), str(path))
    except (OSError, UnicodeError, RuntimeError) as exc:
        return [f"{path}:1: cannot read catalog: {exc}"]
