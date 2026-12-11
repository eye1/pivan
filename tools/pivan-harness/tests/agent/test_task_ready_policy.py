import pytest

from task_ready_policy import validate_checklist, validate_kanban


@pytest.mark.parametrize("line,error", [
    ("**Task creation state:** creating", "creation transaction"),
    ("## Status: 🔵 Proposed", "unfinished approved"),
    ("## Status: ❌ Cancelled", "unfinished approved"),
    ("## Status: ✅ Done", "unfinished approved"),
    ("## Status: 🔴 Blocked", None),
    ("## Status: 🟡 In progress", None),
    ("## Status: 🟡 Not started", None),
    ("**Task creation state:** finalized", None),
])
def test_checklist_eligibility(line, error):
    text = f"# Ticket\n{line}\n"
    if error:
        with pytest.raises(ValueError, match=error):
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
        with pytest.raises(ValueError, match="unsupported Kanban mutation representation"):
            validate_kanban(metadata)
