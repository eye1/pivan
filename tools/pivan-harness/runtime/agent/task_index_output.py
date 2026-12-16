import sys


_NOTICES = {
    "verified": "✅ verified {} checklist.md",
    "task": "  task: {} → {} (checklist.md) | {}",
    "blank-line-repair": "  INDEX.md: repaired blank-line table break",
    "deprecated-status-removed": "  INDEX.md: removed deprecated epic status line",
    "index-row-inserted": "  INDEX.md: inserted row for {}",
    "index-done": "  INDEX.md ✅",
    "readme-row-inserted": "  README.md: inserted {} row for {}",
    "perpetual-summary": "  README.md (perpetual): {}",
    "initiative-summary": "  README.md (initiative): {} | {} | {}",
    "readme-done": "README.md ✅",
    "epic-status": "  epic.md: {}",
    "epic-done": "epic.md ✅",
}
_ERRORS = {
    "missing-status": "  warning: {0}: No Status line found in {0}",
    "checklist-warning": "  warning: {}: {}",
    "missing-checklist": "  warning: no root checklist.md found for {}",
    "refusal": "Error: {}",
}


def emit(kind: str, *facts: object) -> None:
    if kind in _ERRORS:
        print(_ERRORS[kind].format(*facts), file=sys.stderr)
    else:
        print(_NOTICES[kind].format(*facts))
