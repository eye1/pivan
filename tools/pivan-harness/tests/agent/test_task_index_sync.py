from pathlib import Path

import pytest
import task_index_sync as sync

from task_index_rules import TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR


@pytest.fixture
def facts(monkeypatch):
    root = Path("/fixture")
    epic = root / "epics/E9999-demo"
    task = epic / "T0001-one"
    index, readme, epic_doc = epic / "INDEX.md", root / "README.md", epic / "epic.md"
    contents = {
        index: f"# Index\n\n{TASK_TABLE_HEADER}\n{TASK_TABLE_SEPARATOR}\n",
        readme: "# Workspace\n\n## Initiatives\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n",
        epic_doc: "# Epic\n\n**Status:** ✅ Done\n",
        task / "checklist.md": "## Status: 🟡 In progress\n## Phases\n- [x] A\n- [ ] B\n",
    }
    calls = []

    def read(path):
        calls.append(("read", path))
        return contents[path]

    def write(path, content):
        calls.append(("write", path))
        contents[path] = content

    monkeypatch.setattr(Path, "read_text", read)
    monkeypatch.setattr(Path, "is_dir", lambda path: path == epic)
    monkeypatch.setattr(Path, "is_file", lambda path: path in contents)
    monkeypatch.setattr(Path, "glob", lambda path, pattern: iter([task]))
    monkeypatch.setattr(sync, "validate_unique_task_ids", lambda *paths: calls.append(("validate", *paths)))
    monkeypatch.setattr(sync, "write_atomic", write)
    monkeypatch.setattr("pr_delivery_feedback.emit_task_advisories", lambda *args: calls.append(("advisories", *args)))
    return root, epic, task, contents, calls


def test_sync_orders_guard_checklist_index_readme_status_and_advisories(facts):
    root, epic, task, contents, calls = facts
    index, readme, epic_doc, checklist = epic / "INDEX.md", root / "README.md", epic / "epic.md", task / "checklist.md"
    sync.sync_progress(root, epic.name, "1", lambda kind, *_: calls.append((kind,)))
    assert calls == [
        ("validate", epic, index), ("read", checklist), ("task",),
        ("read", index), ("write", index), ("index-row-inserted",), ("index-done",),
        ("read", checklist), ("read", readme), ("readme-row-inserted",), ("write", readme),
        ("initiative-summary",), ("readme-done",), ("read", epic_doc), ("write", epic_doc),
        ("epic-status",), ("epic-done",), ("advisories", task, "🟡 In progress"),
    ]
    assert "| T0001 | [one](T0001-one/checklist.md) | ■■■■■□□□□□  50% | 🟡 In progress |" in contents[index]
    assert contents[epic_doc] == "# Epic\n\n**Status:** 🟡 In progress\n"


@pytest.mark.parametrize("problem, notices", [
    ("duplicate", []),
    ("absent-checklist", ["missing-checklist"]),
    ("missing-status", ["missing-status", "missing-checklist"]),
    ("bad-table", ["task", "blank-line-repair"]),
])
def test_refusal_or_warning_leaves_files_untouched(facts, monkeypatch, problem, notices):
    root, epic, task, contents, calls = facts
    index, checklist = epic / "INDEX.md", task / "checklist.md"
    if problem == "duplicate":
        def reject(*_):
            raise sync.DuplicateTaskIdError("duplicate fixture")
        monkeypatch.setattr(sync, "validate_unique_task_ids", reject)
    elif problem == "absent-checklist":
        del contents[checklist]
    elif problem == "missing-status":
        contents[checklist] = "# No status\n"
    else:
        contents[index] = f"{TASK_TABLE_HEADER}\n\n| T0001 | malformed |\n"
    snapshot = contents.copy()

    def run():
        sync.sync_progress(root, epic.name, "T0001", lambda kind, *_: calls.append((kind,)))

    if problem in ("duplicate", "bad-table"):
        with pytest.raises(sync.SyncRefusal) as caught:
            run()
        assert isinstance(caught.value.__cause__, ValueError)
    else:
        run()
    assert [call[0] for call in calls if call[0] not in {"read", "validate"}] == notices
    assert contents == snapshot


def test_checked_summary_uses_verified_snapshot_even_if_target_changes(facts, monkeypatch):
    root, epic, task, contents, calls = facts
    checklist = task / "checklist.md"
    monkeypatch.setattr(sync, "exact_task_directory", lambda *_: (task, "T0001"))
    valid = ("# Task T0001 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E9999-demo\n\n"
             "## Goal\n\nFixture.\n\n## Phases\n\n### Phase 1 — Work\n- [x] A\n- [ ] B\n")

    def read_then_replace(path):
        calls.append(("verified-read", path))
        contents[checklist] = "## Status: ✅ Done\n"
        return valid

    monkeypatch.setattr(sync, "read_creation_file", read_then_replace)
    sync.sync_checked_progress(root, task, lambda kind, *_: calls.append((kind,)))
    assert ("read", checklist) not in calls
    assert calls.count(("verified-read", checklist)) == 1
    assert calls.index(("verified",)) < calls.index(("write", epic / "INDEX.md"))
    assert "50% | 🟡 In progress" in contents[epic / "INDEX.md"]
    assert "🟡 In progress" in contents[root / "README.md"]


def test_duplicate_guard_gathers_both_kinds_of_evidence_before_refusing(monkeypatch):
    epic = Path("/fixture/epics/E9999-demo")
    index = epic / "INDEX.md"
    one, two = epic / "T0001-one", epic / "T0001-two"
    calls = []
    monkeypatch.setattr(sync, "validate_epic_ids", lambda path: calls.append(("validate", path)))
    monkeypatch.setattr(Path, "iterdir", lambda path: iter([two, one]))
    monkeypatch.setattr(Path, "is_dir", lambda path: path in {epic, one, two})
    monkeypatch.setattr(Path, "is_file", lambda path: path == index)
    monkeypatch.setattr(Path, "read_text", lambda path: "| T0002 | two |\n| T0002 | repeated |\n")
    with pytest.raises(sync.DuplicateTaskIdError):
        sync.validate_unique_task_ids(epic, index)
    assert calls == [("validate", epic)]


@pytest.mark.parametrize("error", [ValueError("attempted write"), OSError("partial write"), KeyboardInterrupt()])
def test_failed_write_is_not_replayed(facts, monkeypatch, error):
    root, epic, _, contents, calls = facts
    index, readme = epic / "INDEX.md", root / "README.md"
    original_readme = contents[readme]
    write = sync.write_atomic

    def fail_readme(path, content):
        if path == readme:
            calls.append(("failed-write", path))
            raise error
        write(path, content)

    monkeypatch.setattr(sync, "write_atomic", fail_readme)
    with pytest.raises(type(error)) as caught:
        sync.sync_progress(root, epic.name, "T0001", lambda *_: None)
    assert caught.value is error
    assert [call for call in calls if call[0].endswith("write")] == [("write", index), ("failed-write", readme)]
    assert contents[readme] == original_readme
    assert "T0001" in contents[index]
    assert not any(call[0] == "advisories" for call in calls)
