from __future__ import annotations

from dataclasses import dataclass, field
import json
from pathlib import Path

from checklist_progress import visible_lines
from checklist_rules import verify as verify_checklist
from kanban_schema_runtime import validate


@dataclass
class Finding:
    severity: str
    message: str


@dataclass
class Result:
    outcome: str
    findings: list[Finding] = field(default_factory=list)


def parse_checklist_status(path: Path) -> str | None:
    if not path.is_file():
        return None
    for line in path.read_text().splitlines():
        for prefix in ("## Status:", "**Status:**"):
            if line.startswith(prefix):
                return line[len(prefix):].strip()
    return None


def verify(kanban_path: Path, checklist_path: Path) -> Result:
    try:
        if kanban_path.parent != checklist_path.parent or kanban_path.name != "kanban.json" or checklist_path.name != "checklist.md":
            raise ValueError("Lifecycle files must identify the same canonical task")
        for path in (kanban_path, checklist_path):
            if path.is_symlink():
                raise ValueError(f"Redirected lifecycle input: {path.name}")
        raw = json.loads(kanban_path.read_text())
        validate(raw, profile="active")
        content = checklist_path.read_text(encoding="utf-8")
        errors = verify_checklist(visible_lines(content), checklist_path)
        if errors:
            raise ValueError("; ".join(errors))
    except (OSError, ValueError, TypeError, KeyError) as error:
        return Result("failed", [Finding("failed", str(error))])
    completed = parse_checklist_status(checklist_path) == "✅ Done"
    pending = str(raw.get("substate") or "").lower() == "done evidence pending"
    return Result("close-eligible" if completed or pending else "safe-to-continue")
