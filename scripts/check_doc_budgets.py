#!/usr/bin/env python3
from __future__ import annotations

import json
from pathlib import Path, PurePosixPath
import re
import sys
from typing import Optional

KIB = 1024
SKILL_BYTES = 12 * KIB
HELPER_BYTES = 16 * KIB
PROMPT_BYTES = 4 * KIB
PROCEDURE_BYTES = 8 * KIB
AGENTS_BYTES = 12 * KIB
README_BYTES = 15 * KIB
ROUTER_BYTES = 16 * KIB
RUNBOOK_BYTES = 30_000
SCENARIO_BYTES = 48_000
SECTION_BYTES = 6 * KIB

SKILLS = "src-tauri/harness-skills/.agents/skills"
PROMPTS = "src-tauri/harness-prompts"
SCENARIOS = "docs/dev-bridge"
MANIFEST = "docs/doc-budgets.json"
PREAMBLE = "(preamble)"
FILE_LIMITS = {
    "README.md": README_BYTES,
    "src-tauri/workspace-scaffold/AGENTS.md": AGENTS_BYTES,
    "docs/pivan-overview.md": ROUTER_BYTES,
    "docs/dev-bridge.md": RUNBOOK_BYTES,
}
FENCE = re.compile(rb"^ {0,3}(`{3,}|~{3,})(.*)")
Key = tuple[str, Optional[str]]


def is_prompt(path):
    return path.parent.as_posix() == PROMPTS and path.name.endswith(".md")


def file_budget(relative, procedures):
    path = PurePosixPath(relative)
    if relative in FILE_LIMITS:
        return FILE_LIMITS[relative]
    if is_prompt(path):
        return PROCEDURE_BYTES if relative in procedures else PROMPT_BYTES
    if path.parent.as_posix() == SCENARIOS:
        return SCENARIO_BYTES
    if path.is_relative_to(SKILLS):
        parts = path.relative_to(SKILLS).parts
        return SKILL_BYTES if len(parts) == 2 and parts[-1] == "SKILL.md" else HELPER_BYTES
    return None


def covered_path(value):
    if not isinstance(value, str) or re.search(r"[\x00-\x1f*?\[\]\\]", value):
        return False
    path = PurePosixPath(value)
    return (path.as_posix() == value and ".." not in path.parts and path.name.endswith(".md")
            and (value in FILE_LIMITS or is_prompt(path) or path.is_relative_to(SKILLS)
                 or path.is_relative_to("docs")))


def unique_fields(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError(f"duplicate JSON field {key!r}")
        result[key] = value
    return result


def checked_path(root, relative):
    path = root
    for part in PurePosixPath(relative).parts:
        path /= part
        if path.is_symlink():
            raise ValueError(f"{relative}: symlinked input; use a regular file or directory")
    return path


def load_manifest(root):
    manifest_path = checked_path(root, MANIFEST)
    if not manifest_path.is_file():
        raise ValueError("restore the checked-in manifest as a regular file")
    data = json.loads(manifest_path.read_text(encoding="utf-8"), object_pairs_hook=unique_fields)
    if (not isinstance(data, dict) or set(data) != {"schemaVersion", "procedurePrompts", "exceptions"}
            or type(data["schemaVersion"]) is not int or data["schemaVersion"] != 1):
        raise ValueError("expected schemaVersion 1 and only procedurePrompts and exceptions arrays")
    procedures = set()
    exceptions: dict[Key, int] = {}
    for group in ("procedurePrompts", "exceptions"):
        if not isinstance(data[group], list):
            raise ValueError(f"{group} must be an array")
        for index, row in enumerate(data[group], start=1):
            try:
                if group == "procedurePrompts":
                    read_procedure(row, procedures)
                else:
                    read_exception(row, exceptions)
            except ValueError as error:
                raise ValueError(f"{group} entry {index}: {error}") from error
    return procedures, exceptions


def entry_path(row, required, optional=()):
    fields = {"path", "reason", *required}
    if not isinstance(row, dict) or not fields <= row.keys() or row.keys() - fields - set(optional):
        raise ValueError("missing or unknown fields")
    path = row["path"]
    if not covered_path(path):
        raise ValueError(f"{path!r}: use one literal repository-relative covered Markdown path")
    reason = row["reason"]
    if not isinstance(reason, str) or not reason.strip():
        raise ValueError(f"{path}: supply a non-empty reason")
    return path


def read_procedure(row, procedures):
    path = entry_path(row, ())
    if not is_prompt(PurePosixPath(path)):
        raise ValueError(f"{path}: procedure prompts must be directly under {PROMPTS}")
    if path in procedures:
        raise ValueError(f"{path}: remove duplicate procedure prompt")
    procedures.add(path)


def read_exception(row, exceptions):
    path = entry_path(row, ("bytes",), ("section",))
    section = row.get("section")
    if file_budget(path, ()) is None:
        if not isinstance(section, str) or not (section == PREAMBLE or
                (section.startswith("## ") and "\n" not in section and "\r" not in section)):
            raise ValueError(f"{path}: name the H2 heading or use {PREAMBLE!r}")
    elif section is not None:
        raise ValueError(f"{path}: this budget applies to the whole file, not a section")
    key = path, section
    if type(row["bytes"]) is not int or row["bytes"] < 0:
        raise ValueError(f"{label(key)}: bytes must be a non-negative integer")
    if key in exceptions:
        raise ValueError(f"{label(key)}: remove duplicate exception")
    exceptions[key] = row["bytes"]


def discover(root):
    paths = set(FILE_LIMITS)
    for relative, pattern in (("docs", "**/*.md"), (SCENARIOS, "*.md"),
                              (SKILLS, "**/*.md"), (PROMPTS, "*.md")):
        directory = checked_path(root, relative)
        if not directory.is_dir():
            raise ValueError(f"{relative}: missing covered directory; restore it")
        paths.update(path.relative_to(root).as_posix() for path in directory.glob(pattern))
    return sorted(paths)


def section_sizes(content):
    sections = {}
    heading, size, fence = PREAMBLE, 0, None
    for line in content.splitlines(keepends=True):
        match = FENCE.match(line)
        if fence:
            if match and match[1][:1] == fence[:1] and len(match[1]) >= len(fence) and not match[2].strip():
                fence = None
        elif match and (match[1][:1] == b"~" or b"`" not in match[2]):
            fence = match[1]
        elif line.startswith(b"## "):
            sections[heading] = size
            heading, size = line.rstrip(b"\r\n").decode("utf-8"), 0
            if heading in sections:
                raise ValueError(f"duplicate H2 {heading!r}; make section headings unique")
        size += len(line)
    sections[heading] = size
    return sections


def measure(root, paths, procedures):
    measurements = {}
    failures = []
    for relative in paths:
        try:
            path = checked_path(root, relative)
            if not path.is_file():
                raise ValueError("missing or nonregular covered file; restore a regular file")
            budget = file_budget(relative, procedures)
            if budget is not None:
                measurements[relative, None] = path.stat().st_size, budget
            else:
                for section, size in section_sizes(path.read_bytes()).items():
                    measurements[relative, section] = size, SECTION_BYTES
        except (OSError, ValueError) as error:
            failures.append(f"{relative}: {error}")
    return measurements, failures


def label(key):
    path, section = key
    return path if section is None else f"{path} [{section}]"


def size_failure(size, budget, recorded):
    actual = f"{size:,} bytes (budget {budget:,})"
    if recorded is None and size > budget:
        return f"new violation: {actual}; move content to its owner to fit the budget"
    if recorded is not None:
        if size <= budget:
            return f"stale exception: {actual}; remove the {recorded:,}-byte record from {MANIFEST}"
        if size > recorded:
            return (f"growth: {actual}, recorded {recorded:,}; move content to its owner, or raise "
                    f"the record in review with a new reason in {MANIFEST}")
        if size < recorded:
            return f"unlowered shrink: {actual}, recorded {recorded:,}; lower the record in {MANIFEST}"
    return None


def check(root):
    try:
        procedures, exceptions = load_manifest(root)
    except (OSError, ValueError) as error:
        return [f"{MANIFEST}: malformed manifest: {error}; fix the manifest"]
    try:
        paths = discover(root)
    except (OSError, ValueError) as error:
        return [str(error)]
    measurements, failures = measure(root, paths, procedures)
    for key, (size, budget) in measurements.items():
        problem = size_failure(size, budget, exceptions.get(key))
        if problem:
            if key[0] == "docs/dev-bridge.md" or budget == SCENARIO_BYTES:
                problem += (". Keep the common smoke path in docs/dev-bridge.md and move task-specific "
                            "recipes to a scenario page under docs/dev-bridge/ linked from its Scenario pages list")
            failures.append(f"{label(key)}: {problem}")
    for key in sorted(exceptions.keys() - measurements.keys()):
        failures.append(f"{label(key)}: stale exception: file or section not measured; "
                        f"remove the {exceptions[key]:,}-byte record from {MANIFEST} if it no longer exists")
    for path in sorted(procedures):
        measured = measurements.get((path, None))
        if measured is None or measured[0] <= PROMPT_BYTES:
            actual = "file not measured" if measured is None else f"{measured[0]:,} bytes"
            failures.append(f"{path}: stale procedure prompt: {actual} (default budget {PROMPT_BYTES:,}); "
                            f"remove the procedure entry from {MANIFEST} if missing or within budget")
    return failures


def main():
    failures = check(Path(__file__).resolve().parents[1])
    for failure in failures:
        print(failure.replace("\n", r"\n").replace("\r", r"\r"), file=sys.stderr)
    return int(bool(failures))


if __name__ == "__main__":
    raise SystemExit(main())
