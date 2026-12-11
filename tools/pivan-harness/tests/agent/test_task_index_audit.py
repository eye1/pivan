from pathlib import Path

import pytest
import task_index_audit as audit
from task_index_rules import ExpectedTask, Issue, TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR


@pytest.mark.parametrize("outcome", ["clean", "remaining", "write-refused"])
def test_repair_audits_reports_writes_and_reaudits_in_order(monkeypatch, outcome):
    root = Path("/fixture")
    epic = root / "epics/E9999-demo"
    index = epic / "INDEX.md"
    task = ExpectedTask("T0001", "[one](T0001-one/checklist.md)", "■■■■■■■■■■ 100%", "✅ Done", "✅ Done")
    stale = "\n".join([TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, "| T0001 | wrong | stale | stale |", ""])
    fixed = "\n".join([TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, task.row, ""])
    reads = iter([stale, stale, stale if outcome == "remaining" else fixed])
    calls = []

    def read(path):
        calls.append(("read", path))
        return next(reads)

    def write(path, content):
        calls.append(("write", path, content))
        if outcome == "write-refused":
            raise OSError("read-only storage")

    monkeypatch.setattr(Path, "read_text", read)
    monkeypatch.setattr(Path, "is_file", lambda path: path == index)
    monkeypatch.setattr(Path, "iterdir", lambda path: iter([epic / "T0001-one"]))
    monkeypatch.setattr(Path, "is_dir", lambda path: True)
    monkeypatch.setattr(audit, "epic_dirs", lambda path, selector: [epic])
    monkeypatch.setattr(audit, "expected_tasks", lambda path: calls.append(("tasks", path)) or {task.task_id: task})
    monkeypatch.setattr(audit, "validate_epic_ids", lambda path: calls.append(("validate", path)))
    monkeypatch.setattr(audit, "write_atomic", write)

    def run():
        return audit.audit_and_repair(root, epic.name, None, lambda issues: calls.append(("report", issues)))

    if outcome == "write-refused":
        with pytest.raises(OSError):
            run()
    else:
        result = run()
        assert result.changed == [epic.name]
        assert [issue.kind for issue in result.remaining] == (
            ["PROGRESS_MISMATCH", "STATUS_MISMATCH", "VERSION_LINK_MISMATCH"] if outcome == "remaining" else []
        )
    pass_effects = [("tasks", epic), ("validate", epic), ("read", index)]
    assert calls[:3] == pass_effects
    stage, issues = calls[3]
    assert stage == "report"
    assert [issue.kind for issue in issues] == ["PROGRESS_MISMATCH", "STATUS_MISMATCH", "VERSION_LINK_MISMATCH"]
    assert calls[4:] == [*pass_effects, ("write", index, fixed), *([] if outcome == "write-refused" else pass_effects)]


def test_audit_missing_index_does_not_read_checklists(monkeypatch):
    epic = Path("/fixture/epics/E9999-demo")
    monkeypatch.setattr(Path, "is_file", lambda path: False)
    monkeypatch.setattr(audit, "expected_tasks", lambda path: pytest.fail("unexpected read"))
    assert audit.audit_epic(epic) == [Issue("MISSING_INDEX", epic.name, "-", "")]
    with pytest.raises(audit.AuditError):
        audit.repair_epic(epic)


@pytest.mark.parametrize("table, malformed", [
    ("# no task table\n", False),
    (f"{TASK_TABLE_HEADER}\nnot a separator\n", True),
])
def test_audit_refuses_unusable_table(monkeypatch, table, malformed):
    epic = Path("/fixture/epics/E9999-demo")
    monkeypatch.setattr(audit, "validate_epic_ids", lambda path: None)
    monkeypatch.setattr(Path, "read_text", lambda path: table)
    with pytest.raises(audit.AuditError) as caught:
        audit.read_index_rows(epic / "INDEX.md")
    assert caught.value.__cause__.malformed == malformed


@pytest.mark.parametrize("selectors, expected", [
    ([], []),
    (["one", "other", "two"], [("E9998-other", None, True), ("E9999-demo", frozenset({"T0001", "T0002"}), False)]),
    (["one", "epic", "two"], [("E9999-demo", None, True)]),
])
def test_scope_facts_select_tasks_unless_epic_is_explicit(monkeypatch, selectors, expected):
    root = Path("/fixture")
    epic = root / "epics/E9999-demo"
    facts = {"one": (epic, "T0001"), "two": (epic, "T0002"), "epic": (epic, None),
             "other": (root / "epics/E9998-other", None)}
    monkeypatch.setattr(audit, "scope_path", lambda path, raw: raw)
    monkeypatch.setattr(audit, "scope_target_from_path", lambda path, selected: facts[selected])
    targets = audit.scope_targets(root, selectors)
    assert [(target.epic_dir.name, target.task_ids, target.include_orphans) for target in targets] == expected
