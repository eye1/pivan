"""Unit tests for rh-sync-progress.py — all pure functions and string-based I/O."""
import importlib.util
import tempfile
import unittest
from pathlib import Path


ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
spec = importlib.util.spec_from_file_location(
    "rh_sync_progress", HARNESS_ROOT / "runtime" / "agent" / "rh-sync-progress.py"
)
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

# Unbind for convenience
make_progress_bar = mod.make_progress_bar
repair_index_table = mod.repair_index_table
parse_checklist = mod.parse_checklist
status_emoji = mod.status_emoji
update_row = mod.update_row
format_task_index_row = mod.format_task_index_row
find_task_table_bounds = mod.find_task_table_bounds
insert_task_row = mod.insert_task_row
epic_type_in_readme = mod.epic_type_in_readme
count_tasks_by_status = mod.count_tasks_by_status
build_counter = mod.build_counter
readme_has_epic = mod.readme_has_epic
insert_readme_row = mod.insert_readme_row
sync_status_line = mod.sync_status_line
remove_status_lines = mod.remove_status_lines
find_duplicate_task_dirs = mod.find_duplicate_task_dirs
find_duplicate_index_rows = mod.find_duplicate_index_rows
validate_unique_task_ids = mod.validate_unique_task_ids
find_task_dir = mod.find_task_dir
DuplicateTaskIdError = mod.DuplicateTaskIdError


# ============================================================================
# make_progress_bar
# ============================================================================

class TestMakeProgressBar(unittest.TestCase):
    def test_zero(self):
        self.assertEqual(make_progress_bar(0), "□□□□□□□□□□   0%")

    def test_fifty(self):
        self.assertEqual(make_progress_bar(50), "■■■■■□□□□□  50%")

    def test_one_hundred(self):
        self.assertEqual(make_progress_bar(100), "■■■■■■■■■■ 100%")

    def test_rounding_up(self):
        # round(9.5) = 10 in Python 3 (banker's rounding: ties to even)
        self.assertEqual(make_progress_bar(95), "■■■■■■■■■■  95%")

    def test_rounding_85(self):
        # round(8.5) = 8 (banker's: 8 is even)
        self.assertEqual(make_progress_bar(85), "■■■■■■■■□□  85%")

    def test_rounding_down(self):
        self.assertEqual(make_progress_bar(4), "□□□□□□□□□□   4%")

    def test_length_always_10(self):
        for pct in (0, 1, 12, 50, 99, 100):
            bar = make_progress_bar(pct).split()[0]
            self.assertEqual(len(bar), 10)


# ============================================================================
# repair_index_table (existing + edge cases)
# ============================================================================

class TestRepairIndexTable(unittest.TestCase):
    def test_removes_blank_between_rows(self):
        lines = [
            "| T0001 | link | 100% | ✅  Done |",
            "",
            "| T0002 | link | 50% | 🟡 In progress |",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertTrue(repaired)
        self.assertEqual(len(fixed), 2)
        self.assertTrue(fixed[0].startswith("| T0001"))
        self.assertTrue(fixed[1].startswith("| T0002"))

    def test_preserves_blank_before_heading(self):
        lines = [
            "| T0001 | link | 100% | ✅  Done |",
            "| T0002 | link | 50% | 🟡 In progress |",
            "",
            "## Notes",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertFalse(repaired)
        self.assertEqual(len(fixed), 4)
        self.assertEqual(fixed[2], "")

    def test_clean_table_noop(self):
        lines = [
            "| T0001 | link | 100% | ✅  Done |",
            "| T0002 | link | 50% | 🟡 In progress |",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertFalse(repaired)
        self.assertEqual(fixed, lines)

    def test_multiple_breaks(self):
        lines = [
            "| T0001 | link | 100% | ✅  Done |",
            "",
            "| T0002 | link | 50% | 🟡 In progress |",
            "",
            "| T0003 | link | 0% | 🔵 Proposed |",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertTrue(repaired)
        self.assertEqual(len(fixed), 3)
        self.assertTrue(fixed[0].startswith("| T0001"))
        self.assertTrue(fixed[1].startswith("| T0002"))
        self.assertTrue(fixed[2].startswith("| T0003"))

    def test_blank_after_single_row_not_removed(self):
        lines = [
            "| T0001 | link | 100% | ✅  Done |",
            "",
            "some non-table text",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertFalse(repaired)
        self.assertEqual(fixed, lines)

    def test_blank_between_header_and_separator(self):
        lines = [
            "| # | Slug | Progress | Status |",
            "",
            "|---|---|---|---|",
            "| T0001 | link | 100% | ✅  Done |",
        ]
        fixed, repaired = repair_index_table(lines)
        self.assertTrue(repaired)
        self.assertEqual(len(fixed), 3)

    def test_empty_lines_at_top_untouched(self):
        lines = ["", "", "| T0001 | link | 100% | ✅ Done |"]
        fixed, repaired = repair_index_table(lines)
        self.assertFalse(repaired)
        self.assertEqual(fixed, lines)


# ============================================================================
# duplicate task ID guards
# ============================================================================

class TestDuplicateTaskIdGuards(unittest.TestCase):
    def test_find_duplicate_task_dirs_reports_duplicate_folder_ids(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = Path(tmp) / "E9999-test"
            (epic / "T0123-one").mkdir(parents=True)
            (epic / "T0123-two").mkdir()
            (epic / "T0124-three").mkdir()

            dupes = find_duplicate_task_dirs(epic)

            self.assertEqual(list(dupes), ["T0123"])
            self.assertEqual([path.name for path in dupes["T0123"]], ["T0123-one", "T0123-two"])

    def test_find_duplicate_index_rows_reports_duplicate_first_column_ids(self):
        lines = [
            "| # | Slug | Progress | Status |",
            "|---|---|---|---|",
            "| T0123 | [one](T0123-one) | 0% | 🟡 Not started |",
            "| T0124 | [two](T0124-two) | 0% | 🟡 Not started |",
            "| T0123 | [three](T0123-three) | 0% | 🟡 Not started |",
        ]

        self.assertEqual(find_duplicate_index_rows(lines), {"T0123": [3, 5]})

    def test_validate_unique_task_ids_fails_before_sync_writes(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = Path(tmp) / "E9999-test"
            (epic / "T0123-one").mkdir(parents=True)
            (epic / "T0123-two").mkdir()
            index = epic / "INDEX.md"
            index.write_text(
                "| # | Slug | Progress | Status |\n"
                "|---|---|---|---|\n"
                "| T0124 | [one](T0124-one) | 0% | 🟡 Not started |\n"
                "| T0124 | [two](T0124-two) | 0% | 🟡 Not started |\n"
            )

            with self.assertRaises(DuplicateTaskIdError) as ctx:
                validate_unique_task_ids(epic, index)

            message = str(ctx.exception)
            self.assertIn(f"Duplicate task IDs found in {epic}", message)
            self.assertIn("filesystem folders: T0123", message)
            self.assertIn("T0123-one", message)
            self.assertIn("T0123-two", message)
            self.assertIn("INDEX.md rows: T0124: INDEX.md lines 3, 4", message)

    def test_find_task_dir_refuses_multiple_matches_for_requested_id(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = Path(tmp) / "E9999-test"
            (epic / "T0123-one").mkdir(parents=True)
            (epic / "T0123-two").mkdir()

            with self.assertRaises(DuplicateTaskIdError) as ctx:
                find_task_dir(epic, "T0123")

            self.assertIn("T0123-one", str(ctx.exception))
            self.assertIn("T0123-two", str(ctx.exception))

    def test_valid_single_folder_single_index_row_passes(self):
        with tempfile.TemporaryDirectory() as tmp:
            epic = Path(tmp) / "E9999-test"
            task = epic / "T0123-one"
            task.mkdir(parents=True)
            index = epic / "INDEX.md"
            index.write_text(
                "| # | Slug | Progress | Status |\n"
                "|---|---|---|---|\n"
                "| T0123 | [one](T0123-one) | 0% | 🟡 Not started |\n"
            )

            validate_unique_task_ids(epic, index)
            self.assertEqual(find_task_dir(epic, "T0123"), task)


# ============================================================================
# parse_checklist
# ============================================================================

CHECKLIST_CURRENT = """## Status: 🟡 In progress
**Epic:** harness-improvements
**Progress:** ■■■■■□□□□□  50%

## 👉 What's left

- [ ] do the thing
"""

CHECKLIST_LEGACY = """**Status:** ✅ Done — finished everything
**Epic:** test
**Progress:** 100%

## What was done
- all of it
"""

CHECKLIST_LEGACY_NO_BAR = """**Status:** 🔴 Not started
**Progress:** 0%
"""

CHECKLIST_NO_STATUS = """**Progress:** 50%
"""

CHECKLIST_NO_PROGRESS_DONE = """## Status: ✅ Done
"""

CHECKLIST_NO_PROGRESS_IN_PROGRESS = """## Status: 🟡 In progress
"""

CHECKLIST_NO_PROGRESS_LEGACY_DONE = """**Status:** ✅ Done — finished
"""


class TestParseChecklist(unittest.TestCase):
    def test_current_format(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(CHECKLIST_CURRENT)
            f.flush()
            status, bar, pct = parse_checklist(Path(f.name))
        self.assertEqual(status, "🟡 In progress")
        self.assertIn("■■■■■□□□□□  50%", bar)
        self.assertEqual(pct, 50)

    def test_legacy_format(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(CHECKLIST_LEGACY)
            f.flush()
            status, bar, pct = parse_checklist(Path(f.name))
        self.assertEqual(status, "✅ Done")
        self.assertIn("■", bar)
        self.assertEqual(pct, 100)

    def test_legacy_no_bar_synthesizes(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(CHECKLIST_LEGACY_NO_BAR)
            f.flush()
            status, bar, pct = parse_checklist(Path(f.name))
        self.assertEqual(status, "🔴 Not started")
        self.assertEqual(pct, 0)
        self.assertEqual(bar, "□□□□□□□□□□   0%")

    def test_current_format_priority_over_legacy(self):
        """## Status: takes priority over **Status:** if both present."""
        content = """## Status: 🟡 In progress
**Status:** ✅ Done
**Progress:** ■■■■■■■■■■ 100%
"""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(content)
            f.flush()
            status, _, _ = parse_checklist(Path(f.name))
        self.assertEqual(status, "🟡 In progress")

    def test_blocked_by_refs_decorate_status_for_index_visibility(self):
        content = """## Status: 🔴 Blocked
Blocked by: E0007/T0733 — Waiting for close
Blocked by: E0001/T0001 — Other dependency
Blocked by: E0007/T0733 — Duplicate mention
**Progress:** □□□□□□□□□□   0%
"""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(content)
            f.flush()
            status, _, _ = parse_checklist(Path(f.name))
        self.assertEqual(status, "🔴 Blocked — ⛔ E0007/T0733, E0001/T0001")

    def test_noncanonical_blocker_like_text_does_not_decorate_status(self):
        content = """## Status: 🟡 In progress
- Blocked by: E0007/T0733 — prose list item
**Progress:** ■□□□□□□□□□  10%
"""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(content)
            f.flush()
            status, _, _ = parse_checklist(Path(f.name))
        self.assertEqual(status, "🟡 In progress")

    def test_missing_status_raises(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(CHECKLIST_NO_STATUS)
            f.flush()
            with self.assertRaises(ValueError) as ctx:
                parse_checklist(Path(f.name))
            self.assertIn("No Status", str(ctx.exception))

    def test_missing_progress_done_falls_back_to_100(self):
        """Missing Progress line with ✅ Done → 100% fallback, no error."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as f:
            f.write(CHECKLIST_NO_PROGRESS_DONE)
            f.flush()
            path = Path(f.name)
        try:
            status, bar, pct = parse_checklist(path)
            self.assertEqual(status, "✅ Done")
            self.assertEqual(pct, 100)
            self.assertEqual(bar, make_progress_bar(100))
            # Verify file was repaired
            content = path.read_text()
            self.assertIn("**Progress:**", content)
            self.assertIn("■■■■■■■■■■ 100%", content)
        finally:
            path.unlink(missing_ok=True)

    def test_missing_progress_in_progress_falls_back_to_0(self):
        """Missing Progress line with 🟡 In progress → 0% fallback."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as f:
            f.write(CHECKLIST_NO_PROGRESS_IN_PROGRESS)
            f.flush()
            path = Path(f.name)
        try:
            status, bar, pct = parse_checklist(path)
            self.assertEqual(status, "🟡 In progress")
            self.assertEqual(pct, 0)
            self.assertEqual(bar, make_progress_bar(0))
            # Verify file was repaired
            content = path.read_text()
            self.assertIn("**Progress:**", content)
        finally:
            path.unlink(missing_ok=True)

    def test_missing_progress_legacy_done_falls_back_to_100(self):
        """Legacy format **Status:** ✅ Done with no progress → 100%."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as f:
            f.write(CHECKLIST_NO_PROGRESS_LEGACY_DONE)
            f.flush()
            path = Path(f.name)
        try:
            status, bar, pct = parse_checklist(path)
            self.assertEqual(status, "✅ Done")
            self.assertEqual(pct, 100)
            content = path.read_text()
            self.assertIn("**Progress:**", content)
        finally:
            path.unlink(missing_ok=True)

    def test_missing_progress_does_not_raise(self):
        """No Progress line → fallback, not error."""
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md") as f:
            f.write(CHECKLIST_NO_PROGRESS_IN_PROGRESS)
            f.flush()
            # Should not raise
            status, bar, pct = parse_checklist(Path(f.name))
            self.assertEqual(status, "🟡 In progress")


# ============================================================================
# status_emoji
# ============================================================================

class TestStatusEmoji(unittest.TestCase):
    def test_done(self):
        self.assertEqual(status_emoji("✅ Done"), "✅")
        self.assertEqual(status_emoji("✅ Done — all good"), "✅")

    def test_in_progress(self):
        self.assertEqual(status_emoji("🟡 In progress"), "🟡")

    def test_proposed(self):
        self.assertEqual(status_emoji("🔵 Proposed"), "🔵")

    def test_blocked(self):
        self.assertEqual(status_emoji("🔴 Blocked"), "🔴")

    def test_blocked_variant(self):
        self.assertEqual(status_emoji("⛔ Blocked — dependency"), "⛔")

    def test_cancelled(self):
        self.assertEqual(status_emoji("❌ Cancelled"), "❌")

    def test_unknown_fallback(self):
        self.assertEqual(status_emoji("weird status"), "❓")


# ============================================================================
# update_row
# ============================================================================

class TestUpdateRow(unittest.TestCase):
    def test_updates_single_column(self):
        lines = [
            "| T0001 | [slug](link) | □□□□ 0% | 🔵 Proposed |",
            "| T0002 | [slug2](link2) | ■■■■ 100% | ✅ Done |",
        ]
        result, changed = update_row(lines, "| T0001 |", {3: "■■■■■□□□  50%", 4: "🟡 In progress"})
        self.assertTrue(changed)
        self.assertIn("■■■■■□□□  50%", result[0])
        self.assertIn("🟡 In progress", result[0])
        self.assertEqual(result[1], lines[1])  # T0002 untouched

    def test_row_key_not_found(self):
        lines = ["| T0001 | ... |"]
        result, changed = update_row(lines, "| T0999 |", {3: "x"})
        self.assertFalse(changed)
        self.assertEqual(result, lines)

    def test_non_table_line_with_key_not_updated(self):
        lines = ["Some text with | T0001 | inside but not a table row"]
        result, changed = update_row(lines, "| T0001 |", {3: "x"})
        self.assertFalse(changed)

    def test_multiple_columns_at_once(self):
        lines = ["| T0001 | link | col3 | col4 | col5 |"]
        result, changed = update_row(lines, "| T0001 |", {3: "NEW3", 5: "NEW5"})
        self.assertTrue(changed)
        self.assertIn(" NEW3 ", result[0])
        self.assertIn(" NEW5 ", result[0])
        # col4 untouched
        self.assertIn(" col4 ", result[0])

    def test_column_index_beyond_length_ignored(self):
        """Row key matched, but no column was in range. Function reports changed
        because the row was found (even if text is identical)."""
        lines = ["| T0001 | link | col3 |"]
        result, changed = update_row(lines, "| T0001 |", {99: "x"})
        self.assertTrue(changed)  # row matched, though no columns updated
        self.assertEqual(result[0], lines[0])  # text unchanged


# ============================================================================
# task INDEX row insertion
# ============================================================================

class TestTaskIndexRowInsertion(unittest.TestCase):
    def test_format_task_index_row_links_root_checklist(self):
        with tempfile.TemporaryDirectory() as tmp:
            task_dir = Path(tmp) / "T0123-my-new-task"
            task_dir.mkdir(parents=True)
            (task_dir / "checklist.md").write_text("## Status: 🟡 In progress\n")

            row = format_task_index_row(task_dir, "T0123", "■■■■■□□□□□  50%", "🟡 In progress")

        self.assertEqual(
            row,
            "| T0123 | [my-new-task](T0123-my-new-task/checklist.md) | "
            "■■■■■□□□□□  50% | 🟡 In progress |",
        )

    def test_insert_task_row_inserts_missing_row_in_task_id_order(self):
        lines = [
            "# Epic — Task Index",
            "",
            "| # | Slug | Progress | Status |",
            "|---|---|---|---|",
            "| T0122 | [old](T0122-old/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |",
            "| T0124 | [newer](T0124-newer/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
            "",
            "## Notes",
        ]
        row = "| T0123 | [middle](T0123-middle/checklist.md) | ■□□□□□□□□□  10% | 🟡 In progress |"

        result, inserted = insert_task_row(lines, "T0123", row)

        self.assertTrue(inserted)
        self.assertEqual(result[5], row)
        self.assertEqual(result[6], lines[5])
        self.assertEqual(result[7], "")

    def test_insert_task_row_appends_after_last_task_row(self):
        lines = [
            "| # | Slug | Progress | Status |",
            "|---|---|---|---|",
            "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
        ]
        row = "| T0002 | [two](T0002-two/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |"

        result, inserted = insert_task_row(lines, "T0002", row)

        self.assertTrue(inserted)
        self.assertEqual(result[-1], row)

    def test_insert_task_row_noops_when_row_already_exists(self):
        lines = [
            "| # | Slug | Progress | Status |",
            "|---|---|---|---|",
            "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
        ]

        result, inserted = insert_task_row(lines, "T0001", "| T0001 | different |")

        self.assertFalse(inserted)
        self.assertEqual(result, lines)

    def test_find_task_table_bounds_fails_on_missing_table(self):
        with self.assertRaises(ValueError) as ctx:
            find_task_table_bounds(["# No task table here"])

        self.assertIn("Canonical INDEX.md task table not found", str(ctx.exception))

    def test_find_task_table_bounds_fails_on_malformed_separator(self):
        lines = [
            "| # | Slug | Progress | Status |",
            "|---|---|---|",
        ]

        with self.assertRaises(ValueError) as ctx:
            find_task_table_bounds(lines)

        self.assertIn("header is not followed by a separator", str(ctx.exception))


# ============================================================================
# epic_type_in_readme
# ============================================================================

class TestEpicTypeInReadme(unittest.TestCase):
    def test_perpetual_under_ongoing(self):
        lines = [
            "## Ongoing",
            "| E0001-harness-improvements | 46 done · 2 active · 11 proposed |",
            "",
            "## Initiatives",
            "| E0006-fleet-modernization | ... |",
        ]
        self.assertEqual(epic_type_in_readme(lines, "E0001-harness-improvements"), "perpetual")

    def test_initiative_under_initiatives(self):
        lines = [
            "## Ongoing",
            "| E0006 | ... |",
            "",
            "## Initiatives",
            "| E0006-fleet-modernization | ... |",
        ]
        self.assertEqual(epic_type_in_readme(lines, "E0006-fleet-modernization"), "initiative")

    def test_defaults_to_initiative_if_not_found(self):
        lines = ["## Ongoing", "| E0006 | ... |"]
        self.assertEqual(epic_type_in_readme(lines, "E0099-missing"), "initiative")

    def test_slug_is_substring_but_no_table_row(self):
        lines = ["## Ongoing", "E0001-harness-improvements is great"]
        self.assertEqual(epic_type_in_readme(lines, "E0001-harness-improvements"), "initiative")


class TestReadmeRowHelpers(unittest.TestCase):
    def test_readme_has_epic_only_counts_table_rows(self):
        lines = ["## Initiatives", "E0011-staffera-product-workshops mentioned in prose"]
        self.assertFalse(readme_has_epic(lines, "E0011-staffera-product-workshops"))

    def test_insert_readme_row_appends_to_section_table(self):
        lines = [
            "## Ongoing",
            "| Epic | Tasks |",
            "|---|---|",
            "| [E0001-harness-improvements](epics/E0001-harness-improvements/INDEX.md) | 63 done |",
            "",
            "## Initiatives",
            "| Epic | Progress | Status | Tasks |",
            "|---|---|---|---|",
            "| [E0009-insta-content-factory](epics/E0009-insta-content-factory/INDEX.md) | bar | 🟡 In progress | 1 active |",
            "",
        ]
        row = "| [E0011-staffera-product-workshops](epics/E0011-staffera-product-workshops/INDEX.md) | bar | ✅ Done | 3 done |"
        result, inserted = insert_readme_row(lines, "## Initiatives", row)
        self.assertTrue(inserted)
        self.assertEqual(result[9], row)


class TestRemoveStatusLines(unittest.TestCase):
    def test_removes_epic_metadata_status_from_index_lines(self):
        lines = [
            "← [README](../../README.md)",
            "",
            "# Epic — Task Index",
            "",
            "**Status:** ✅ Done",
            "| # | Task | Progress | Status |",
        ]
        result, changed = remove_status_lines(lines)
        self.assertTrue(changed)
        self.assertNotIn("**Status:** ✅ Done", result)
        self.assertIn("| # | Task | Progress | Status |", result)

    def test_noop_without_status_line(self):
        lines = ["# Epic — Task Index", "", "| # | Task | Progress | Status |"]
        result, changed = remove_status_lines(lines)
        self.assertFalse(changed)
        self.assertEqual(result, lines)


class TestSyncStatusLine(unittest.TestCase):
    def test_updates_existing_status(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as f:
            f.write("# Epic\n\n**Status:** 🟡 In progress\n")
            f.flush()
            path = Path(f.name)
        try:
            changed = sync_status_line(path, "✅ Done")
            self.assertTrue(changed)
            self.assertIn("**Status:** ✅ Done", path.read_text())
        finally:
            path.unlink(missing_ok=True)

    def test_inserts_missing_status_after_h1(self):
        with tempfile.NamedTemporaryFile(mode="w", suffix=".md", delete=False) as f:
            f.write("← [README](../../README.md)\n\n# Epic\n\n## Goal\n")
            f.flush()
            path = Path(f.name)
        try:
            changed = sync_status_line(path, "✅ Done", insert_if_missing=True)
            self.assertTrue(changed)
            self.assertIn("# Epic\n\n**Status:** ✅ Done\n\n## Goal", path.read_text())
        finally:
            path.unlink(missing_ok=True)


# ============================================================================
# count_tasks_by_status
# ============================================================================

class TestCountTasksByStatus(unittest.TestCase):
    def test_mixed(self):
        tasks = [
            ("T0001", "v1", "✅", 100),
            ("T0002", "v1", "✅", 100),
            ("T0003", "v1", "🟡", 50),
            ("T0004", "v1", "🔴", 0),
            ("T0005", "v1", "🔵 Proposed", 0),
            ("T0006", "v1", "⛔", 0),
        ]
        done, active, new, proposed = count_tasks_by_status(tasks)
        self.assertEqual(done, 2)
        self.assertEqual(active, 3)  # 🟡 + 🔴 + ⛔
        self.assertEqual(proposed, 1)

    def test_all_done(self):
        tasks = [("T0001", "v1", "✅", 100), ("T0002", "v1", "✅", 100)]
        done, active, new, proposed = count_tasks_by_status(tasks)
        self.assertEqual((done, active, new, proposed), (2, 0, 0, 0))

    def test_empty(self):
        done, active, new, proposed = count_tasks_by_status([])
        self.assertEqual((done, active, new, proposed), (0, 0, 0, 0))

    def test_unknown_emoji_ignored(self):
        tasks = [("T0001", "v1", "🤔", 50)]
        done, active, new, proposed = count_tasks_by_status(tasks)
        self.assertEqual((done, active, new, proposed), (0, 0, 0, 0))


# ============================================================================
# build_counter
# ============================================================================

class TestBuildCounter(unittest.TestCase):
    def test_all_present(self):
        self.assertEqual(
            build_counter(5, 2, 1, 3),
            "5 done · 2 active · 1 not started · 3 proposed",
        )

    def test_only_done(self):
        self.assertEqual(build_counter(5, 0, 0, 0), "5 done")

    def test_done_and_active(self):
        self.assertEqual(build_counter(5, 2, 0, 0), "5 done · 2 active")

    def test_zeros_omitted(self):
        self.assertEqual(build_counter(1, 0, 0, 1), "1 done · 1 proposed")


if __name__ == "__main__":
    unittest.main()
