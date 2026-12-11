import json
import re
from pathlib import Path

import harness_validation_rules as rules
from checklist_progress import visible_lines
from repo_catalog import verify_file as verify_repo_catalog
from task_ids import validate_workspace_ids


def read_status(path: Path) -> str | None:
    return rules.epic_status(path.read_text()) if path.is_file() else None


def read_task_status(checklist: Path) -> str | None:
    return rules.task_status(checklist.read_text())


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
    return rules.terminal_consistency(kanban, checklist, read_task_status(checklist))


def validate_latest_task_created_at(task_dir: Path, latest: Path | None = None, *, checklist_rules) -> list[str]:
    latest = latest or task_checklist(task_dir)
    if latest is None:
        return []
    if rules.status_category(read_task_status(latest)) == "cancelled":
        return []
    return rules.created_at_diagnostics(latest, latest.read_text(), lambda stamp: checklist_rules.is_valid_created_at(stamp))


def validate_plugin_registry(root: Path) -> list[str]:
    violations: list[str] = []
    skills_root = root / ".agents" / "skills"
    registry = skills_root / rules.PLUGIN_REGISTRY
    if not registry.exists():
        return violations
    try:
        if not skills_root.resolve().is_relative_to(root.resolve()) or not registry.resolve().is_relative_to(skills_root.resolve()):
            return [f".agents/skills/{rules.PLUGIN_REGISTRY}: escapes selected workspace"]
        data = json.loads(registry.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [f".agents/skills/{rules.PLUGIN_REGISTRY}: invalid plugin registry JSON: {exc}"]

    plugins = rules.plugin_entries(data, violations)
    if plugins is None:
        return violations

    known_skill_paths: dict[str, set[Path]] = {}
    for skill_file in sorted(skills_root.rglob("SKILL.md")) if skills_root.is_dir() else []:
        if not skill_file.resolve().is_relative_to(root.resolve()):
            continue
        text = skill_file.read_text(encoding="utf-8", errors="replace")
        name = rules.plugin_name(text)
        if name:
            known_skill_paths.setdefault(name, set()).add(skill_file.resolve())

    seen_names: set[str] = set()
    seen_paths: set[str] = set()
    for index, plugin in enumerate(plugins):
        prefix, name, parsed = rules.plugin_entry(plugin, index, seen_names, seen_paths, violations)
        if parsed is None:
            continue
        skill_path = skills_root / parsed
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
        rules.plugin_identity_diagnostics(violations, prefix, name, rules.plugin_name(text), resolved, known_skill_paths)

    return violations


def validate_core_harness_files(root: Path) -> list[str]:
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

    violations.extend(validate_plugin_registry(root))
    return violations


def validate(root: Path, checklist_rules) -> list[str]:
    from task_scratch import legacy_scratch_diagnostics

    readme = root / "README.md"
    epics = root / "epics"
    violations: list[str] = validate_core_harness_files(root)
    try:
        validate_workspace_ids(root)
    except ValueError as exc:
        return [*violations, str(exc)]

    if not epics.is_dir():
        violations.append("epics/: missing")
        return violations

    readme_rows = rules.readme_epic_rows(readme.read_text()) if readme.is_file() else {}
    epic_dirs = sorted(path for path in epics.iterdir() if path.is_dir() and re.match(r"^E\d{4}-", path.name))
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
            categories.append(rules.status_category(read_task_status(checklist)))
            violations.extend(validate_latest_task_created_at(task_dir, checklist, checklist_rules=checklist_rules))
            content = checklist.read_text(encoding="utf-8")
            for violation in checklist_rules.verify(visible_lines(content), checklist):
                violations.append(f"{checklist}: {violation}")
            violations.extend(validate_terminal_kanban_done_consistency(task_dir, checklist))

        violations.extend(rules.epic_summary_diagnostics(epic_md, epic_name, epic_status, section, readme_cells, categories))

    return violations
