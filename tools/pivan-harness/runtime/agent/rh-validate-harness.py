#!/usr/bin/env python3
"""Validate pivan-workspace harness markdown consistency.

Read-only guardrail for CI and local checks. It validates:
- core harness files exist and are non-empty
- AGENTS.md is the only root context file
- app-owned bundled skill identities coexist with optional workspace skills/plugins
- app-owned prompt commands need no workspace copies; legacy/custom bytes remain untouched
- legacy Claude-specific source paths are absent
- every epic is listed in README.md exactly once
- every epic has canonical **Status:** metadata in epic.md
- INDEX.md does not carry duplicate epic-level **Status:** metadata
- initiative epics with all terminal tasks are marked ✅ Done in epic.md and README.md
- perpetual epics remain 🔵 Active — ongoing in epic.md and README.md
- every existing epic repos.json follows Repository Catalog Schema v1
- every task checklist passes pivan-harness checklist verify rules
"""

from __future__ import annotations

import importlib.util
import json
import os
import re
import sys
from pathlib import Path, PurePosixPath

from task_ids import validate_workspace_ids
from repo_catalog import verify_file as verify_repo_catalog

ROOT = Path(os.environ.get("PIVAN_WORKSPACE_ROOT", Path.cwd())).resolve()
README = ROOT / "README.md"
EPICS = ROOT / "epics"
AGENTS = ROOT / "AGENTS.md"
# Complete app-owned identity set, verified against packaged assets by tests.
BUNDLED_SKILL_NAMES = frozenset({
    "bash-cli", "ci-design", "clean-code", "delivery-engineering", "documentation",
    "pragmatic-engineering", "epic", "gh-git", "resolve-conflicts", "task", "smoke-testing",
})
# Existing ordered registries keep their bytes and old base associations.
LEGACY_SKILL_TARGETS = {
    "rh-epic": "epic",
    "rh-gh-git": "gh-git",
    "rh-resolve-conflicts": "resolve-conflicts",
    "rh-task": "task",
}
PLUGIN_REGISTRY = Path("plugins.json")
SKILL_NAME_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
FRONTMATTER_NAME_PATTERN = re.compile(r"^name:\s*([a-z0-9][a-z0-9-]{0,62})\s*$", re.MULTILINE)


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


def task_checklist(task_dir: Path) -> Path | None:
    checklist = task_dir / "checklist.md"
    return checklist if checklist.is_file() else None


def validate_terminal_kanban_done_consistency(task_dir: Path, checklist: Path) -> list[str]:
    kanban = task_dir / "kanban.json"
    if not kanban.is_file():
        return []
    try:
        data = json.loads(kanban.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f"{kanban}: invalid kanban.json: {exc}"]
    if not isinstance(data, dict) or data.get("currentLane") != "Done":
        return []

    status = read_task_status(checklist) or "missing"
    if status == "✅ Done":
        return []
    return [
        f"{kanban}: currentLane Done requires {checklist} to have status ✅ Done; "
        f"found status {status!r}"
    ]


def validate_latest_task_created_at(task_dir: Path, latest: Path | None = None) -> list[str]:
    latest = latest or task_checklist(task_dir)
    if latest is None:
        return []
    if status_category(read_task_status(latest)) == "cancelled":
        return []

    meta_text = checklist_meta_text(latest)
    created_at_match = re.search(r"^\*\*Created at:\*\*[ \t]*(.*)$", meta_text, re.MULTILINE)
    if not created_at_match or not created_at_match.group(1).strip():
        return [
            f"{latest}: missing **Created at:** metadata for root non-cancelled task checklist; "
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


def validate_plugin_registry(root: Path = ROOT) -> list[str]:
    violations: list[str] = []
    skills_root = root / ".agents" / "skills"
    registry = skills_root / PLUGIN_REGISTRY
    if not registry.exists():
        return violations
    try:
        if not skills_root.resolve().is_relative_to(root.resolve()) or not registry.resolve().is_relative_to(skills_root.resolve()):
            return [f".agents/skills/{PLUGIN_REGISTRY}: escapes selected workspace"]
        data = json.loads(registry.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f".agents/skills/{PLUGIN_REGISTRY}: invalid plugin registry JSON: {exc}"]

    if not isinstance(data, dict):
        return [f".agents/skills/{PLUGIN_REGISTRY}: registry must be an object"]
    if data.get("schemaVersion") != 1:
        violations.append(f".agents/skills/{PLUGIN_REGISTRY}: schemaVersion must be 1")
    plugins = data.get("plugins")
    if not isinstance(plugins, list):
        violations.append(f".agents/skills/{PLUGIN_REGISTRY}: plugins must be a list")
        return violations

    scaffold_skill_names = BUNDLED_SKILL_NAMES
    known_skill_paths: dict[str, set[Path]] = {}
    for skill_file in sorted(skills_root.rglob("SKILL.md")) if skills_root.is_dir() else []:
        if not skill_file.resolve().is_relative_to(root.resolve()):
            continue
        text = skill_file.read_text(encoding="utf-8", errors="replace")
        match = FRONTMATTER_NAME_PATTERN.search(text)
        if match:
            known_skill_paths.setdefault(match.group(1), set()).add(skill_file.resolve())

    seen_names: set[str] = set()
    seen_paths: set[str] = set()
    for index, plugin in enumerate(plugins):
        prefix = f".agents/skills/{PLUGIN_REGISTRY}: plugins[{index}]"
        if not isinstance(plugin, dict):
            violations.append(f"{prefix}: entry must be an object")
            continue
        name = plugin.get("name")
        path = plugin.get("path")
        extends = plugin.get("extends")
        enabled = plugin.get("enabled")
        if not isinstance(name, str) or not SKILL_NAME_PATTERN.fullmatch(name):
            violations.append(f"{prefix}.name: invalid Pi skill name")
        elif name in scaffold_skill_names:
            violations.append(f"{prefix}.name: must not collide with scaffold skill {name}")
        elif name in seen_names:
            violations.append(f"{prefix}.name: duplicate plugin name {name}")
        else:
            seen_names.add(name)
        if enabled is not None and not isinstance(enabled, bool):
            violations.append(f"{prefix}.enabled: must be boolean when present")
        if not isinstance(extends, list) or not extends or not all(isinstance(item, str) for item in extends):
            violations.append(f"{prefix}.extends: must list one or more scaffold skill names")
        else:
            for target in extends:
                if LEGACY_SKILL_TARGETS.get(target, target) not in scaffold_skill_names:
                    violations.append(f"{prefix}.extends: unknown scaffold skill {target}")
        if not isinstance(path, str):
            violations.append(f"{prefix}.path: must be a string")
            continue
        parsed = PurePosixPath(path)
        if path.startswith("/") or "\\" in path or parsed.name != "SKILL.md" or any(part in {"", ".", ".."} for part in parsed.parts):
            violations.append(f"{prefix}.path: must be a contained relative */SKILL.md path")
            continue
        if path in seen_paths:
            violations.append(f"{prefix}.path: duplicate plugin path {path}")
        seen_paths.add(path)
        skill_path = skills_root / path
        try:
            resolved = skill_path.resolve(strict=False)
            skills_resolved = skills_root.resolve(strict=True)
        except OSError as exc:
            violations.append(f"{prefix}.path: failed to resolve path: {exc}")
            continue
        if not skills_resolved.is_relative_to(root.resolve()) or not resolved.is_relative_to(skills_resolved):
            violations.append(f"{prefix}.path: escapes .agents/skills")
            continue
        if not skill_path.is_file():
            violations.append(f"{prefix}.path: plugin SKILL.md is missing")
            continue
        text = skill_path.read_text(encoding="utf-8", errors="replace")
        match = FRONTMATTER_NAME_PATTERN.search(text)
        if not match:
            violations.append(f"{prefix}.path: plugin SKILL.md missing frontmatter name")
        elif isinstance(name, str) and match.group(1) != name:
            violations.append(f"{prefix}.path: frontmatter name {match.group(1)} does not match registry name {name}")
        if isinstance(name, str) and known_skill_paths.get(name, set()) - {resolved}:
            violations.append(f"{prefix}.name: collides with existing skill {name}")

    return violations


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

    # Built-ins are packaged with Pivan, not copied into every workspace.
    # An absent optional skill tree/registry is valid.

    violations.extend(validate_plugin_registry(root))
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
    from task_scratch import legacy_scratch_diagnostics

    violations: list[str] = validate_core_harness_files(ROOT)
    try:
        validate_workspace_ids(ROOT)
    except ValueError as exc:
        return [*violations, str(exc)]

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
        catalog = epic_dir / "repos.json"
        if catalog.exists():
            violations.extend(verify_repo_catalog(catalog))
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

        task_dirs = sorted(path for path in epic_dir.iterdir() if path.is_dir() and re.match(r"^T(?!0000)[0-9]{4}-", path.name))
        categories: list[str] = []
        for task_dir in task_dirs:
            try:
                violations.extend(legacy_scratch_diagnostics(task_dir))
            except (OSError, ValueError) as exc:
                violations.append(f"{task_dir}: scratch safety check failed: {exc}")
            checklist = task_checklist(task_dir)
            if checklist is None:
                violations.append(f"{task_dir}: missing checklist.md")
                continue
            categories.append(status_category(read_task_status(checklist)))
            violations.extend(validate_latest_task_created_at(task_dir, checklist))
            for violation in rh_checklist.verify(checklist):
                violations.append(f"{checklist}: {violation}")
            violations.extend(validate_terminal_kanban_done_consistency(task_dir, checklist))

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
    if any(arg in {"-h", "--help"} for arg in sys.argv[1:]):
        print("""Usage: rh-validate-harness.py (internal core stage of pivan-harness validate-harness)

Validate core harness Markdown and task consistency across the full workspace.

Options:
  -h, --help  Show this help without validation or writes.

Help takes precedence over all other arguments. Core validation has no scope
or repair options; use validate-harness for scoped audits and generated repair.""")
        return
    violations = validate()
    if violations:
        print("Harness validation failed:", file=sys.stderr)
        for violation in violations:
            print(f"- {violation}", file=sys.stderr)
        sys.exit(1)
    print("✅ harness valid")


if __name__ == "__main__":
    main()
