from pathlib import PurePath
import re

import pytest
from task_index_checklist import MissingChecklistStatus, checklist_state
from task_index_rules import (
    TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, ExpectedTask, Issue, TaskTableError,
    canonicalize_task_table_shape, clean_status, compare_index_rows, find_duplicate_index_rows,
    find_duplicate_task_dirs, find_task_table_bounds, format_task_index_row, insert_task_row,
    generated_task_row_pattern, make_progress_bar, orphan_issues, parse_index_rows, rebuilt_index,
    remove_status_lines, repair_index_table, replace_task_row, update_epic_status, update_readme,
    update_row,
)

HEADER = [TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR]
EPIC = "E0005-demo"
DONE = "✅ Done"
ACTIVE = "🟡 In progress"
NEW = "🟡 Not started"
BLOCKED = "🔴 Blocked"
EMPTY = "□□□□□□□□□□   0%"
FULL = "■■■■■■■■■■ 100%"
HALF = "■■■■■□□□□□  50%"
ROW = "| T0001 | [one](T0001-one/checklist.md) | " + FULL + " | ✅ Done |"
OTHER = "| T0003 | [three](T0003-three/checklist.md) | " + EMPTY + " | 🟡 Not started |"
MISSING = "| T0002 | [two](T0002-two/checklist.md) | " + HALF + " | 🟡 In progress |"


@pytest.mark.parametrize("pct, bar", [(0, EMPTY), (4, "□□□□□□□□□□   4%"), (50, HALF),
                                       (85, "■■■■■■■■□□  85%"), (95, "■■■■■■■■■■  95%"), (100, FULL)])
def test_progress_bar(pct, bar):
    assert make_progress_bar(pct) == bar


@pytest.mark.parametrize("original, sync, audit", [
    pytest.param("✅ Closed — old", DONE, DONE, id="legacy-done"),
    pytest.param("🟡 Code complete; note", ACTIVE, ACTIVE, id="legacy-active"),
    pytest.param("🔴 Blocked (detail)", BLOCKED, BLOCKED, id="parenthesis"),
    pytest.param("🟡 Not started: details", NEW, NEW, id="colon"),
    pytest.param("✅\tClosed", "✅\tClosed", DONE, id="audit-accepts-a-tab"),
    pytest.param("🤔 Closed — old", "🤔 Done", "🤔 Closed — old", id="sync-accepts-wider-emoji-range"),
    pytest.param("unknown", "unknown", "unknown", id="unknown"),
])
def test_status_cleaning_uses_legacy_acceptance_profiles(original, sync, audit):
    assert clean_status(original) == sync
    assert clean_status(original, audit=True) == audit


@pytest.mark.parametrize("status, pct", [(DONE, 100), (ACTIVE, 50), (NEW, 50), (BLOCKED, 50), ("❌ Cancelled", 0)])
@pytest.mark.parametrize("blockers, suffix", [
    pytest.param("", "", id="none"),
    pytest.param("Blocked by: E0005/T1204 — reason\n", " — ⛔ E0005/T1204", id="task-blocker"),
    pytest.param("Blocked by: E0005/T1204 — first\nBlocked by: E0001/T0001 — second\n"
                 "Blocked by: E0005/T1204 — repeated\n", " — ⛔ E0005/T1204, E0001/T0001", id="ordered-unique"),
    pytest.param("- Blocked by: E0005/T1204 — prose\n", "", id="prose"),
    pytest.param("## Notes\n```text\nBlocked by: E0005/T1204 — example\n```\n", " — ⛔ E0005/T1204", id="legacy-fenced-reference"),
])
def test_checklist_cell_and_progress(status, pct, blockers, suffix):
    content = f"## Status: {status}\n## Phases\n- [x] A\n- [ ] B\n{blockers}"
    assert checklist_state(content) == (status, status + suffix, pct)


@pytest.mark.parametrize("content, expected", [
    ("**Status:** ✅ Done — finished\n**Progress:** 10%\n", (DONE, DONE, 100)),
    ("## Status: 🟡 In progress\n**Status:** ✅ Done\n**Progress:** 100%\n", (ACTIVE, ACTIVE, 0)),
    ("**Status:** 🔴 Not started\n", ("🔴 Not started", "🔴 Not started", 0)),
])
def test_legacy_checklist_content(content, expected):
    assert checklist_state(content) == expected


def test_missing_checklist_status_is_distinct():
    with pytest.raises(MissingChecklistStatus):
        checklist_state("**Progress:** 50%\n")


@pytest.mark.parametrize("lines, result, changed", [
    pytest.param([ROW, "", OTHER], [ROW, OTHER], True, id="between-rows"),
    pytest.param([HEADER[0], "", HEADER[1], ROW, "", OTHER], [*HEADER, ROW, OTHER], True, id="multiple-breaks"),
    pytest.param([ROW, "", "## Notes"], [ROW, "", "## Notes"], False, id="before-heading"),
    pytest.param(["", "", ROW, OTHER], ["", "", ROW, OTHER], False, id="leading-blank-lines"),
])
def test_repair_blank_break(lines, result, changed):
    assert repair_index_table(lines) == (result, changed)


@pytest.mark.parametrize("header, audit, expected", [
    pytest.param(HEADER, False, (1, 4), id="canonical"),
    pytest.param(["| # | Slug | Versions | Progress | Status |", "|---|---|---|---|---|"],
                 False, (1, 4), id="old-column"),
    pytest.param(["| # | Task | Progress | Status |", HEADER[1]], True, (1, 4), id="audit-task-column"),
    pytest.param(["| # | Task | Progress | Status |", HEADER[1]], False, "missing", id="sync-rejects-task-column"),
    pytest.param([HEADER[0], "|---|---|---|"], False, "malformed", id="bad-separator"),
    pytest.param(["unrelated"], True, "missing", id="no-header"),
])
def test_table_bounds(header, audit, expected):
    lines = ["# Index", *header, ROW, "", OTHER]
    if isinstance(expected, tuple):
        assert find_task_table_bounds(lines, audit=audit) == expected
    else:
        with pytest.raises(TaskTableError) as caught:
            find_task_table_bounds(lines, audit=audit)
        assert caught.value.malformed == (expected == "malformed")


@pytest.mark.parametrize("status", [NEW, ACTIVE, BLOCKED, DONE, "❌ Cancelled", "🔵 Proposed"])
def test_generated_row_matches_renderer(status):
    _, display, _ = checklist_state(f"## Status: {status}\nBlocked by: E0001/T0001 — a\nBlocked by: E0002/T0002 — b")
    pattern = generated_task_row_pattern()
    for pct in range(101):
        row = format_task_index_row("T0123-test-42", "T0123", make_progress_bar(pct), display)
        assert re.fullmatch(pattern, row.encode() + b"\r\n")


@pytest.mark.parametrize("row", [ROW, OTHER + "\n", MISSING + "\r\n", "| [T0019](T0019-fixture/checklist.md) | active |\n"])
def test_generated_row_compatibility(row):
    assert re.fullmatch(generated_task_row_pattern(), row.encode())


@pytest.mark.parametrize("row", [
    ROW.replace("T0001", "T0000"), ROW.replace("T0001-", "T0002-"), ROW.replace("[one]", "[two]"),
    ROW.replace("one", "one--two"), ROW.replace("one", "../one"), ROW.replace("checklist.md", "plan.md"),
    ROW.replace(FULL, "100%"), ROW.replace("100%", "101%"), ROW.replace("100%", " 50%"),
    ROW.replace(DONE, DONE + " — notes"), ROW.replace(DONE, BLOCKED + " — ⛔ E0001/T0000"),
    ROW + " notes |", ROW.replace(" | ", " | extra | ", 1), ROW + "\n" + OTHER,
    "| T0001 | human prose |", "| [T0001](T0002-one/checklist.md) | active |", "| [T0001] notes |",
])
def test_task_like_prose_and_malformed_rows_are_not_generated(row):
    assert not re.fullmatch(generated_task_row_pattern(), row.encode())


def test_task_row_uses_root_checklist():
    assert format_task_index_row("T0001-one", "T0001", FULL, DONE) == ROW


@pytest.mark.parametrize("rows, expected, inserted", [
    ([ROW, OTHER], [ROW, MISSING, OTHER], True),
    ([ROW], [ROW, MISSING], True),
    ([ROW, MISSING], [ROW, MISSING], False),
])
def test_ordered_insert(rows, expected, inserted):
    assert insert_task_row([*HEADER, *rows, "", "## Notes"], "T0002", MISSING) == (
        [*HEADER, *expected, "", "## Notes"], inserted,
    )


def test_canonicalize_replace_and_preserve_unrelated_content():
    old = ["| # | Slug | Checklist | Progress | Status |", "|---|---|---|---|---|",
           ROW.replace(f" | {FULL}", f" | [checklist](unused) | {FULL}"), "", "## Notes"]
    expected = [*HEADER, ROW, "", "## Notes"]
    assert canonicalize_task_table_shape(old) == (expected, True)
    assert canonicalize_task_table_shape(expected) == (expected, False)
    stale = expected.copy()
    stale[2] = ROW.replace(FULL, EMPTY)
    assert replace_task_row(stale, "T0001", ROW) == (expected, True)
    assert replace_task_row(expected, "T0001", ROW) == (expected, False)
    assert remove_status_lines(["**Status:** ✅ Done", *expected]) == (expected, True)
    assert remove_status_lines(expected) == (expected, False)


@pytest.mark.parametrize("names, duplicate_names", [
    (["T0001-one", "T0002-two", "T0001-extra", "T0000-none"], ["T0001-one", "T0001-extra"]),
    (["T0001-one", "T0002-two"], []),
])
def test_duplicate_directories(names, duplicate_names):
    result = find_duplicate_task_dirs([PurePath(name) for name in names])
    assert result == ({"T0001": [PurePath(n) for n in duplicate_names]} if duplicate_names else {})


@pytest.mark.parametrize("lines, expected", [
    ([*HEADER, ROW, OTHER, "", ROW], {"T0001": [3, 6]}),
    ([*HEADER, ROW, OTHER], {}),
])
def test_duplicate_rows(lines, expected):
    assert find_duplicate_index_rows(lines) == expected


def task(task_id, status, pct=0):
    return task_id, status.split()[0], status, pct


@pytest.mark.parametrize("tasks, counter, progress, status", [
    ([task("T0001", DONE, 100), task("T0002", ACTIVE, 50), task("T0003", BLOCKED), task("T0004", NEW),
      task("T0005", "🔵 Proposed"), task("T0006", "⛔ Held"), task("T0007", "❌ Cancelled"),
      task("T0008", "❓ Unknown")], "1 done · 3 active · 1 not started · 1 proposed", make_progress_bar(21), ACTIVE),
    ([task("T0001", DONE, 100), task("T0002", "❌ Cancelled")], "1 done", FULL, DONE),
    ([task("T0001", "❌ Cancelled")], "0 done", EMPTY, DONE),
    ([], "0 done", EMPTY, DONE),
])
def test_readme_initiative_summary(tasks, counter, progress, status):
    lines = ["## Initiatives", "| Epic | Progress | Status | Tasks |", HEADER[1], "",
             "## Notes", f"Mention of {EPIC} in prose"]
    result = update_readme(lines, EPIC, tasks)
    assert (result.inserted, result.changed, result.counter, result.progress, result.status) == (
        True, True, counter, progress, status,
    )
    assert result.lines == [*lines[:3], f"| [{EPIC}](epics/{EPIC}/INDEX.md) | {progress} | {status} | {counter} |",
                            *lines[3:]]


def test_readme_ongoing_entry_keeps_the_ongoing_format():
    lines = ["## Ongoing", f"| {EPIC} | old |", "", "## Initiatives"]
    result = update_readme(lines, EPIC, [task("T0001", ACTIVE, 50)])
    assert (result.inserted, result.changed, result.progress, result.status) == (False, True, None, "🔵 Active — ongoing")
    assert result.lines == [lines[0], f"| {EPIC} | 0 done · 1 active |", *lines[2:]]


@pytest.mark.parametrize("lines, column, changed, expected", [
    (["| T0001 | old |"], 2, True, ["| T0001 | new |"]),
    (["| T0001 | old |"], 10, True, ["| T0001 | old |"]),
    (["Prose | T0001 | old |"], 2, False, ["Prose | T0001 | old |"]),
    (["| T0002 | old |"], 2, False, ["| T0002 | old |"]),
])
def test_readme_cell_matching(lines, column, changed, expected):
    assert update_row(lines, "| T0001 |", {column: "new"}) == (expected, changed)


@pytest.mark.parametrize("original, expected", [
    ("# Epic\n\n**Status:** 🟡 In progress\n", "# Epic\n\n**Status:** ✅ Done\n"),
    ("← [README](../../README.md)\n\n# Epic\n\n## Goal\n",
     "← [README](../../README.md)\n\n# Epic\n\n**Status:** ✅ Done\n\n## Goal\n"),
    ("# Epic\n\n**Status:** ✅ Done\n", "# Epic\n\n**Status:** ✅ Done\n"),
])
def test_epic_status_text(original, expected):
    assert update_epic_status(original, DONE) == expected


def test_audit_parse_and_repair_legacy_and_invalid_rows():
    legacy = HEADER[0].replace("Progress", "Checklist | Progress")
    lines = ["# Index", legacy, "|---|---|---|---|---|",
             ROW.replace(f" | {FULL}", f" | legacy | {FULL}"), ROW, "| T0002 | broken |", OTHER, "", "# Notes"]
    start, end, rows, issues = parse_index_rows(lines, EPIC)
    assert (start, end, list(rows)) == (1, 7, ["T0001", "T0003"])
    assert [(issue.kind, issue.task_id) for issue in issues] == [
        ("TASK_TABLE_SHAPE_MISMATCH", "-"), ("TASK_TABLE_SHAPE_MISMATCH", "T0001"),
        ("DUPLICATE_ROW", "T0001"), ("MALFORMED_ROW", "T0002"),
    ]
    assert orphan_issues(EPIC, rows, {"T0001"}) == [Issue("ORPHAN_ROW", EPIC, "T0003", "line=7")]
    first = ExpectedTask("T0001", "[one](T0001-one/checklist.md)", FULL, DONE, DONE)
    second = ExpectedTask("T0002", "[two](T0002-two/checklist.md)", HALF, ACTIVE, ACTIVE)
    assert rebuilt_index(lines, start, end, {"T0002": second, "T0001": first}) == [
        "# Index", *HEADER, ROW, MISSING, "", "# Notes",
    ]


@pytest.mark.parametrize("status, fatal", [(ACTIVE, False), (NEW, True), (DONE, True)])
@pytest.mark.parametrize("cell, kinds", [
    ("wrong", ["STATUS_MISMATCH"]),
    ("base-status", ["STATUS_MISMATCH"]),
    ("correct", []),
    ("reversed-order", ["STATUS_MISMATCH"]),
])
def test_audit_comparison_preserves_warning_severity_and_compares_full_cell(status, fatal, cell, kinds):
    display_status = status + " — ⛔ E0005/T1204, E0001/T0001"
    options = {"wrong": "❓ stale", "base-status": status, "correct": display_status,
               "reversed-order": status + " — ⛔ E0001/T0001, E0005/T1204"}
    _, _, rows, parsed = parse_index_rows([*HEADER, f"| T0001 | bad link | {EMPTY} | {options[cell]} |"], EPIC)
    expected = ExpectedTask("T0001", "[one](T0001-one/checklist.md)", HALF, status, display_status)
    extra = ExpectedTask("T0002", "[two](T0002-two/checklist.md)", HALF, ACTIVE, ACTIVE)
    issues = compare_index_rows(EPIC, {"T0001": expected, "T0002": extra}, rows, parsed, None)
    assert [issue.kind for issue in issues] == ["VERSION_LINK_MISMATCH", "PROGRESS_MISMATCH", *kinds, "MISSING_ROW"]
    assert [issue.fatal for issue in issues] == [True, fatal, *([True] * len(kinds)), True]
    assert compare_index_rows(EPIC, {"T0001": expected, "T0002": extra}, rows, parsed, {"T0002"}) == [issues[-1]]
