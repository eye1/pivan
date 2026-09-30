"""Tests for rh-index-audit.py."""

import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
spec = importlib.util.spec_from_file_location(
    "rh_index_audit", HARNESS_ROOT / "runtime" / "agent" / "rh-index-audit.py"
)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def write_checklist(task_dir: Path, _version: str, status: str, progress: int) -> None:
    task_dir.mkdir(parents=True, exist_ok=True)
    task_dir.joinpath("checklist.md").write_text(
        "# Checklist\n\n"
        f"## Status: {status}\n\n"
        "## Phases\n"
        + "\n".join(f"- [{'x' if item < progress else ' '}] Item {item}" for item in range(100))
        + "\n"
    )


def write_index(epic: Path, rows: list[str]) -> None:
    epic.joinpath("INDEX.md").write_text(
        "← [README](../../README.md)\n\n"
        "# Demo — Task Index\n\n"
        "| # | Slug | Progress | Status |\n"
        "|---|---|---|---|\n"
        + "\n".join(rows)
        + "\n"
    )


class TestRhIndexAudit(unittest.TestCase):
    def test_blocker_badges_survive_audit_and_repair(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics/E9999-demo"
            task = epic / "T0001-one"
            write_checklist(task, "v1", "🔴 Blocked", 0)
            with (task / "checklist.md").open("a") as stream:
                stream.write("Blocked by: E0005/T1108 — source delivery\n")
            row = "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🔴 Blocked — ⛔ E0005/T1108 |"
            write_index(epic, [row])
            self.assertEqual(mod.audit(root), [])
            self.assertEqual(mod.repair(root), [])
            self.assertIn(row, (epic / "INDEX.md").read_text())

    def test_audit_detects_missing_status_progress_version_and_orphan_rows(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            task1 = epic / "T0001-one"
            task2 = epic / "T0002-two"
            write_checklist(task1, "v1", "✅ Done", 100)
            write_checklist(task1, "v2", "🟡 In progress", 50)
            write_checklist(task2, "v1", "✅ Done", 100)
            write_index(
                epic,
                [
                    "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                    "| T0999 | [ghost](T0999-ghost/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                ],
            )

            issues = [issue.format() for issue in mod.audit(root)]

            self.assertTrue(any("PROGRESS_MISMATCH E9999-demo T0001" in issue for issue in issues))
            self.assertTrue(any("PROGRESS_MISMATCH E9999-demo T0001" in issue for issue in issues))
            self.assertTrue(any("STATUS_MISMATCH E9999-demo T0001" in issue for issue in issues))
            self.assertTrue(any("MISSING_ROW E9999-demo T0002" in issue for issue in issues))
            self.assertTrue(any("ORPHAN_ROW E9999-demo T0999" in issue for issue in issues))

    def test_audit_detects_legacy_duplicate_checklist_link_cell(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            write_checklist(epic / "T0001-one", "v1", "✅ Done", 100)
            epic.joinpath("INDEX.md").write_text(
                "← [README](../../README.md)\n\n"
                "# Demo — Task Index\n\n"
                "| # | Slug | Checklist | Progress | Status |\n"
                "|---|---|---|---|---|\n"
                "| T0001 | [one](T0001-one/checklist.md) | [checklist](T0001-one/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |\n"
            )

            issues = [issue.format() for issue in mod.audit(root)]

            self.assertTrue(any("TASK_TABLE_SHAPE_MISMATCH E9999-demo -" in issue for issue in issues))
            self.assertTrue(any("TASK_TABLE_SHAPE_MISMATCH E9999-demo T0001" in issue for issue in issues))
            self.assertTrue(any("legacy_checklist_cell='[checklist](T0001-one/checklist.md)'" in issue for issue in issues))

    def test_active_progress_mismatch_is_warning_but_boundary_states_are_fatal(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            states = [
                ("T0001-active", "🟡 In progress", 40),
                ("T0002-new", "🟡 Not started", 0),
                ("T0003-done", "✅ Done", 100),
            ]
            for task_dir, status, progress in states:
                write_checklist(epic / task_dir, "v1", status, progress)
            write_index(
                epic,
                [
                    "| T0001 | [active](T0001-active/checklist.md) | □□□□□□□□□□   0% | 🟡 In progress |",
                    "| T0002 | [new](T0002-new/checklist.md) | ■□□□□□□□□□  10% | 🟡 Not started |",
                    "| T0003 | [done](T0003-done/checklist.md) | ■■■■■■■■■□  90% | ✅ Done |",
                ],
            )

            progress_issues = {
                issue.task_id: issue
                for issue in mod.audit(root)
                if issue.kind == "PROGRESS_MISMATCH"
            }

            self.assertFalse(progress_issues["T0001"].fatal)
            self.assertTrue(progress_issues["T0002"].fatal)
            self.assertTrue(progress_issues["T0003"].fatal)

            stdout = io.StringIO()
            stderr = io.StringIO()
            with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                result = mod.main(["--root", str(root), "--scope", str(epic / "T0001-active")])
            self.assertEqual(result, 0)
            self.assertIn("WARN PROGRESS_MISMATCH", stdout.getvalue())
            self.assertIn("active progress warning", stdout.getvalue())
            self.assertEqual(stderr.getvalue(), "")

    def test_repair_rewrites_canonical_rows_and_is_idempotent(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            task1 = epic / "T0001-one"
            task2 = epic / "T0002-two"
            write_checklist(task1, "v1", "✅ Done", 100)
            write_checklist(task1, "v2", "🟡 In progress", 50)
            write_checklist(task2, "v1", "✅ Done", 100)
            write_index(
                epic,
                [
                    "| T0001 | [one](T0001-one/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                    "| T0999 | [ghost](T0999-ghost/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                ],
            )

            changed = mod.repair(root)
            self.assertEqual(changed, ["E9999-demo"])
            self.assertEqual(mod.audit(root), [])
            self.assertEqual(mod.repair(root), [])

            index_text = epic.joinpath("INDEX.md").read_text()
            self.assertIn("| T0001 | [one](T0001-one/checklist.md) | ■■■■■□□□□□  50% | 🟡 In progress |", index_text)
            self.assertIn("| T0002 | [two](T0002-two/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |", index_text)
            self.assertNotIn("T0999", index_text)

    def test_epic_selector_accepts_unique_prefix(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            write_checklist(epic / "T0001-one", "v1", "✅ Done", 100)
            write_index(
                epic,
                ["| T0001 | [one](T0001-one/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |"],
            )

            self.assertEqual(mod.audit(root, "E9999"), [])

    def test_scope_ignores_unselected_epic_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            selected = root / "epics" / "E0007-repohub-gui"
            stale = root / "epics" / "E0012-other"
            write_checklist(selected / "T0001-good", "v1", "✅ Done", 100)
            write_index(
                selected,
                ["| T0001 | [good](T0001-good/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |"],
            )
            write_checklist(stale / "T0005-stale", "v1", "🟡 In progress", 6)
            write_index(
                stale,
                ["| T0005 | [stale](T0005-stale/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |"],
            )

            self.assertTrue(any("E0012-other" in issue.format() for issue in mod.audit(root)))
            self.assertEqual(mod.audit(root, scope=["E0007-repohub-gui"]), [])

    def test_scope_accepts_multiple_epics_and_empty_scope(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic1 = root / "epics" / "E0007-repohub-gui"
            epic2 = root / "epics" / "E0008-second"
            stale = root / "epics" / "E0012-stale"
            for epic, slug in [(epic1, "one"), (epic2, "two")]:
                write_checklist(epic / f"T0001-{slug}", "v1", "✅ Done", 100)
                write_index(
                    epic,
                    [f"| T0001 | [{slug}](T0001-{slug}/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |"],
                )
            write_checklist(stale / "T0001-bad", "v1", "✅ Done", 100)
            write_index(
                stale,
                ["| T0001 | [bad](T0001-bad/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |"],
            )

            self.assertEqual(mod.audit(root, scope=["E0007-repohub-gui", "E0008-second"]), [])
            self.assertEqual(mod.audit(root, scope=[]), [])

    def test_task_scope_ignores_other_rows_in_same_epic(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E9999-demo"
            task1 = epic / "T0001-one"
            task2 = epic / "T0002-two"
            write_checklist(task1, "v1", "✅ Done", 100)
            write_checklist(task2, "v1", "🟡 In progress", 50)
            write_index(
                epic,
                [
                    "| T0001 | [one](T0001-one/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |",
                    "| T0002 | [two](T0002-two/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                ],
            )

            self.assertEqual(mod.audit(root, scope=[str(task1)]), [])
            self.assertTrue(any("T0002" in issue.format() for issue in mod.audit(root, scope=[str(task2)])))


if __name__ == "__main__":
    unittest.main()
