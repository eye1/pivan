#!/usr/bin/env python3
"""Validate km-repo-tasks harness markdown consistency.

Read-only guardrail for CI and local checks. It validates:
- core harness files exist and are non-empty
- AGENTS.md is the only root context file
- .agents/skills/** is the only operational skill tree
- .agents/commands/** contains the retained command docs
- legacy Claude-specific source paths are absent
- every epic is listed in README.md exactly once
- every epic has canonical **Status:** metadata in epic.md
- INDEX.md does not carry duplicate epic-level **Status:** metadata
- initiative epics with all terminal tasks are marked ✅ Done in epic.md and README.md
- perpetual epics remain 🔵 Active — ongoing in epic.md and README.md
- every task checklist passes pivan-harness checklist verify rules
"""

from __future__ import annotations

import importlib.util
import os
import re
import sys
from pathlib import Path

ROOT = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
README = ROOT / "README.md"
EPICS = ROOT / "epics"
AGENTS = ROOT / "AGENTS.md"
CANONICAL_SKILLS = ROOT / ".agents" / "skills"
COMMANDS = ROOT / ".agents" / "commands"
EXPECTED_SKILL_FILES = [
    Path("rh-task/SKILL.md"),
    Path("rh-task/task-state.md"),
    Path("rh-task/task-lifecycle.md"),
    Path("rh-epic/SKILL.md"),
    Path("rh-resolve-conflicts/SKILL.md"),
]
EXPECTED_COMMAND_FILES = [
    Path("rh-hygiene.md"),
]


def _load_checklist_module():
    runtime_root = Path(os.environ.get("PIVAN_HARNESS_RUNTIME_ROOT", Path(__file__).resolve().parents[1]))
    path = runtime_root / "agent" / "rh-checklist.py"
    spec = importlib.util.spec_from_file_location("rh_checklist", path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"Could not load {path}")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


rh_checklist = _load_checklist_module()


def read_status(path: Path) -> str | None:
    if not path.is_file():
        return None
    for line in path.read_text().splitlines():
        match = re.match(r"^\*\*Status:\*\*\s+(.+)$", line)
        if match:
            return match.group(1).strip()
    return None


def read_task_status(checklist: Path) -> str | None:
    for line in checklist.read_text().splitlines():
        if line.startswith("## Status:"):
            return line[len("## Status:") :].strip()
        if line.startswith("**Status:**"):
            return line[len("**Status:**") :].strip()
    return None


def checklist_meta_text(checklist: Path) -> str:
    lines = checklist.read_text().splitlines()
    meta_block: list[str] = []
    in_meta = False
    for line in lines:
        if re.match(r"^##\s+Status:", line):
            in_meta = True
            continue
        if in_meta:
            if re.match(r"^##\s+", line):
                break
            meta_block.append(line)
    return "\n".join(meta_block)


def checklist_version_number(checklist: Path) -> int:
    match = re.fullmatch(r"v(\d+)", checklist.parent.name)
    if not match:
        return -1
    return int(match.group(1))


def latest_task_checklist(task_dir: Path) -> Path | None:
    checklists = sorted(
        task_dir.glob("v*/checklist.md"),
        key=lambda checklist: (checklist_version_number(checklist), checklist.parent.name),
    )
    return checklists[-1] if checklists else None


def validate_latest_task_created_at(task_dir: Path, latest: Path | None = None) -> list[str]:
    latest = latest or latest_task_checklist(task_dir)
    if latest is None:
        return []
    if status_category(read_task_status(latest)) == "cancelled":
        return []

    meta_text = checklist_meta_text(latest)
    created_at_match = re.search(r"^\*\*Created at:\*\*[ \t]*(.*)$", meta_text, re.MULTILINE)
    if not created_at_match or not created_at_match.group(1).strip():
        return [
            f"{latest}: missing **Created at:** metadata for latest non-cancelled task checklist; "
            "add `**Created at:** YYYY-MM-DDTHH:MM:SSZ` under the status metadata "
            "or mark the task `❌ Cancelled` when it is intentionally cancelled"
        ]

    created_at = created_at_match.group(1).strip()
    if not rh_checklist.is_valid_created_at(created_at):
        return [
            f"{latest}: **Created at:** metadata must be an RFC3339 UTC timestamp like "
            "2026-07-16T13:45:00Z"
        ]
    return []


def status_category(status: str | None) -> str:
    if not status:
        return "unknown"
    if status.startswith("✅"):
        return "done"
    if status.startswith("❌"):
        return "cancelled"
    if status.startswith("🟡") or status.startswith("🔴") or status.startswith("⛔"):
        return "active"
    if status.startswith("📋") or status.startswith("🔵"):
        return "proposed"
    return "unknown"


def _relative_file_set(root: Path) -> set[Path]:
    if not root.is_dir():
        return set()
    return {path.relative_to(root) for path in root.rglob("*") if path.is_file()}


def validate_core_harness_files(root: Path = ROOT) -> list[str]:
    violations: list[str] = []
    agents = root / "AGENTS.md"
    readme = root / "README.md"
    claude = root / "CLAUDE.md"
    legacy_claude_dir = root / ".claude"

    for path in [agents, readme]:
        rel = path.relative_to(root)
        if not path.is_file() or path.stat().st_size == 0:
            violations.append(f"{rel}: missing or empty")

    if claude.exists():
        violations.append("CLAUDE.md: legacy root context must be removed; AGENTS.md is canonical")
    if legacy_claude_dir.exists():
        violations.append(".claude/: legacy Claude-specific harness config must be removed")

    canonical_skills = root / ".agents" / "skills"
    if not canonical_skills.is_dir():
        violations.append(".agents/skills/: missing")

    for rel in EXPECTED_SKILL_FILES:
        if not (canonical_skills / rel).is_file():
            violations.append(f".agents/skills/{rel}: missing")

    commands = root / ".agents" / "commands"
    if not commands.is_dir():
        violations.append(".agents/commands/: missing")
    for rel in EXPECTED_COMMAND_FILES:
        if not (commands / rel).is_file():
            violations.append(f".agents/commands/{rel}: missing")

    return violations


def readme_epic_rows() -> dict[str, tuple[str, list[str]]]:
    rows: dict[str, tuple[str, list[str]]] = {}
    current = ""
    for line in README.read_text().splitlines():
        if line.startswith("## "):
            current = line.strip()
            continue
        if not line.strip().startswith("|"):
            continue
        cells = [part.strip() for part in line.strip().strip("|").split("|")]
        for match in re.finditer(r"E\d{4}-[A-Za-z0-9_.-]+", line):
            slug = match.group(0)
            if slug in {"E000N-", "E0099-missing"}:
                continue
            if current in {"## Ongoing", "## Initiatives"}:
                rows[slug] = (current, cells)
    return rows


def validate() -> list[str]:
    violations: list[str] = validate_core_harness_files(ROOT)

    if not EPICS.is_dir():
        violations.append("epics/: missing")
        return violations

    readme_rows = readme_epic_rows() if README.is_file() else {}
    epic_dirs = sorted(path for path in EPICS.iterdir() if path.is_dir() and re.match(r"^E\d{4}-", path.name))
    epic_names = {path.name for path in epic_dirs}

    for epic_name in sorted(epic_names - set(readme_rows)):
        violations.append(f"README.md: missing epic row for {epic_name}")
    for epic_name in sorted(set(readme_rows) - epic_names):
        violations.append(f"README.md: row references missing epic directory {epic_name}")

    for epic_dir in epic_dirs:
        epic_name = epic_dir.name
        section, readme_cells = readme_rows.get(epic_name, (None, []))
        epic_md = epic_dir / "epic.md"
        index_md = epic_dir / "INDEX.md"
        epic_status = read_status(epic_md)
        index_status = read_status(index_md)

        if not epic_md.is_file():
            violations.append(f"{epic_md}: missing")
        elif epic_status is None:
            violations.append(f"{epic_md}: missing **Status:** line")
        if not index_md.is_file():
            violations.append(f"{index_md}: missing")
        elif index_status is not None:
            violations.append(f"{index_md}: duplicate epic **Status:** line; canonical status belongs in epic.md")

        task_dirs = sorted(path for path in epic_dir.iterdir() if path.is_dir() and re.match(r"^T\d{3,4}-", path.name))
        categories: list[str] = []
        for task_dir in task_dirs:
            checklists = sorted(
                task_dir.glob("v*/checklist.md"),
                key=lambda checklist: (checklist_version_number(checklist), checklist.parent.name),
            )
            if not checklists:
                violations.append(f"{task_dir}: missing vN/checklist.md")
                continue
            latest = latest_task_checklist(task_dir)
            categories.append(status_category(read_task_status(latest)) if latest else "unknown")
            violations.extend(validate_latest_task_created_at(task_dir, latest))
            for checklist in checklists:
                for violation in rh_checklist.verify(checklist):
                    violations.append(f"{checklist}: {violation}")

        if section == "## Ongoing":
            expected = "🔵 Active — ongoing"
            if epic_status != expected:
                violations.append(f"{epic_md}: perpetual epic status should be '{expected}', found '{epic_status}'")
            if len(readme_cells) >= 3 and readme_cells[2] != expected:
                violations.append(f"README.md: perpetual epic {epic_name} should not have initiative-style status cell")
        elif section == "## Initiatives" and categories:
            unresolved = [category for category in categories if category not in {"done", "cancelled"}]
            expected = "✅ Done" if not unresolved else "🟡 In progress"
            if not (epic_status or "").startswith(expected):
                violations.append(f"{epic_md}: initiative status should start with '{expected}', found '{epic_status}'")
            if len(readme_cells) >= 3 and not readme_cells[2].startswith(expected):
                violations.append(f"README.md: initiative {epic_name} status should start with '{expected}', found '{readme_cells[2]}'")

    return violations


def main() -> None:
    violations = validate()
    if violations:
        print("Harness validation failed:", file=sys.stderr)
        for violation in violations:
            print(f"- {violation}", file=sys.stderr)
        sys.exit(1)
    print("✅ harness valid")


if __name__ == "__main__":
    main()
