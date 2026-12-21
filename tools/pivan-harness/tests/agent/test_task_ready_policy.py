import pytest

from task_ready_policy import validate_checklist, validate_kanban


@pytest.mark.parametrize("line,eligible", [
    ("**Task creation state:** creating", False),
    ("## Status: 🔵 Proposed", False), ("## Status: ❌ Cancelled", False), ("## Status: ✅ Done", False),
    ("## Status: 🔴 Blocked", True), ("## Status: 🟡 In progress", True), ("## Status: 🟡 Not started", True),
    ("**Task creation state:** finalized", True),
])
def test_checklist_eligibility(line, eligible):
    text = f"# Ticket\n{line}\n"
    if not eligible:
        with pytest.raises(ValueError):
            validate_checklist(text)
    else:
        validate_checklist(text)


@pytest.mark.parametrize("metadata,ready", [
    ({"schemaVersion": 1}, True), ({"schemaVersion": 1, "guardrails": [{"status": "failed"}]}, True),
    ({"schemaVersion": 2}, False), ({"schemaVersion": True}, False), ({}, False), ([], False),
])
def test_only_supported_kanban_representation_is_required(metadata, ready):
    if ready:
        validate_kanban(metadata)
    else:
        with pytest.raises(ValueError):
            validate_kanban(metadata)
