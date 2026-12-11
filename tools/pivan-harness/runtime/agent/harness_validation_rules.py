import re
from pathlib import Path, PurePosixPath


BUNDLED_SKILL_NAMES = frozenset({
    "bash-cli", "ci-design", "clean-code", "delivery-engineering", "documentation",
    "pragmatic-engineering", "epic", "gh-git", "resolve-conflicts", "task", "smoke-testing",
    "ui-design",
})
LEGACY_SKILL_TARGETS = {
    "rh-epic": "epic",
    "rh-gh-git": "gh-git",
    "rh-resolve-conflicts": "resolve-conflicts",
    "rh-task": "task",
}
PLUGIN_REGISTRY = Path("plugins.json")
SKILL_NAME_PATTERN = re.compile(r"^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$")
FRONTMATTER_NAME_PATTERN = re.compile(r"^name:\s*([a-z0-9][a-z0-9-]{0,62})\s*$", re.MULTILINE)


def epic_status(content: str) -> str | None:
    for line in content.splitlines():
        match = re.match(r"^\*\*Status:\*\*\s+(.+)$", line)
        if match:
            return match.group(1).strip()
    return None


def task_status(content: str) -> str | None:
    for line in content.splitlines():
        if line.startswith("## Status:"):
            return line[len("## Status:") :].strip()
        if line.startswith("**Status:**"):
            return line[len("**Status:**") :].strip()
    return None


def checklist_meta_text(content: str) -> str:
    lines = content.splitlines()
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


def readme_epic_rows(content: str) -> dict[str, tuple[str, list[str]]]:
    rows: dict[str, tuple[str, list[str]]] = {}
    current = ""
    for line in content.splitlines():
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


def terminal_consistency(kanban, checklist, status):
    status = status or "missing"
    if status == "✅ Done":
        return []
    return [
        f"{kanban}: currentLane Done requires {checklist} to have status ✅ Done; "
        f"found status {status!r}"
    ]


def created_at_diagnostics(latest, content, is_valid_created_at):
    meta_text = checklist_meta_text(content)
    created_at_match = re.search(r"^\*\*Created at:\*\*[ \t]*(.*)$", meta_text, re.MULTILINE)
    if not created_at_match or not created_at_match.group(1).strip():
        return [
            f"{latest}: missing **Created at:** metadata for root non-cancelled task checklist; "
            "add `**Created at:** YYYY-MM-DDTHH:MM:SSZ` under the status metadata "
            "or mark the task `❌ Cancelled` when it is intentionally cancelled"
        ]

    created_at = created_at_match.group(1).strip()
    if not is_valid_created_at(created_at):
        return [
            f"{latest}: **Created at:** metadata must be an RFC3339 UTC timestamp like "
            "2026-07-16T13:45:00Z"
        ]
    return []


def epic_summary_diagnostics(epic_md, epic_name, epic_status, section, readme_cells, categories):
    violations = []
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


def plugin_entries(data, violations):
    if not isinstance(data, dict):
        violations.append(f".agents/skills/{PLUGIN_REGISTRY}: registry must be an object")
        return None
    if data.get("schemaVersion") != 1:
        violations.append(f".agents/skills/{PLUGIN_REGISTRY}: schemaVersion must be 1")
    plugins = data.get("plugins")
    if not isinstance(plugins, list):
        violations.append(f".agents/skills/{PLUGIN_REGISTRY}: plugins must be a list")
        return None
    return plugins


def plugin_entry(plugin, index, seen_names, seen_paths, violations):
    prefix = f".agents/skills/{PLUGIN_REGISTRY}: plugins[{index}]"
    if not isinstance(plugin, dict):
        violations.append(f"{prefix}: entry must be an object")
        return prefix, None, None
    name = plugin.get("name")
    path = plugin.get("path")
    extends = plugin.get("extends")
    enabled = plugin.get("enabled")
    if not isinstance(name, str) or not SKILL_NAME_PATTERN.fullmatch(name):
        violations.append(f"{prefix}.name: invalid Pi skill name")
    elif name in BUNDLED_SKILL_NAMES:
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
            if LEGACY_SKILL_TARGETS.get(target, target) not in BUNDLED_SKILL_NAMES:
                violations.append(f"{prefix}.extends: unknown scaffold skill {target}")
    if not isinstance(path, str):
        violations.append(f"{prefix}.path: must be a string")
        return prefix, None, None
    parsed = PurePosixPath(path)
    if path.startswith("/") or "\\" in path or parsed.name != "SKILL.md" or any(part in {"", ".", ".."} for part in parsed.parts):
        violations.append(f"{prefix}.path: must be a contained relative */SKILL.md path")
        return prefix, None, None
    if path in seen_paths:
        violations.append(f"{prefix}.path: duplicate plugin path {path}")
    seen_paths.add(path)
    return prefix, name, parsed


def plugin_name(content):
    match = FRONTMATTER_NAME_PATTERN.search(content)
    return match.group(1) if match else None


def plugin_identity_diagnostics(violations, prefix, name, actual_name, resolved, known_paths):
    if actual_name is None:
        violations.append(f"{prefix}.path: plugin SKILL.md missing frontmatter name")
    elif actual_name != name:
        violations.append(f"{prefix}.path: frontmatter name {actual_name} does not match registry name {name}")
    if isinstance(name, str) and known_paths.get(name, set()) - {resolved}:
        violations.append(f"{prefix}.name: collides with existing skill {name}")
