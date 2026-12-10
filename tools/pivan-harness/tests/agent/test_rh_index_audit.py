import contextlib
import importlib.util
import io
import sys
import tempfile
import unittest
from pathlib import Path
from unittest import mock

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
spec = importlib.util.spec_from_file_location(
    "rh_index_audit", HARNESS_ROOT / "runtime" / "agent" / "rh-index-audit.py"
)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)
sync_spec = importlib.util.spec_from_file_location(
    "index_audit_sync_contract", HARNESS_ROOT / "runtime" / "agent" / "rh-sync-progress.py"
)
sync = importlib.util.module_from_spec(sync_spec)
sync_spec.loader.exec_module(sync)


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
    def test_dependency_status_matches_generator_and_repair_without_input_changes(self):
        blocker_cases = [
            ("", ""),
            ("Blocked by: E0005/T1204 — declaration\n", " — ⛔ E0005/T1204"),
            (
                "Blocked by: E0005/T1204 — declaration\n"
                "## Phases\n### Phase 1\n"
                "Blocked by: E0001/T0001 – phase dependency\n"
                "Blocked by: E0005/T1204 - repeated\n",
                " — ⛔ E0005/T1204, E0001/T0001",
            ),
            ("- Blocked by: E0005/T1204 — prose\n", ""),
            ("## Notes\n```text\nBlocked by: E0005/T1206 — example\n```\n", " — ⛔ E0005/T1206"),
        ]
        for status in ("🟡 Not started", "🟡 In progress", "✅ Done", "❌ Cancelled", "🔴 Blocked"):
            for blockers, suffix in blocker_cases:
                with self.subTest(status=status, blockers=blockers), tempfile.TemporaryDirectory() as tmp:
                    root = Path(tmp)
                    epic = root / "epics" / "E0005-demo"
                    task = epic / "T1205-dependent"
                    write_checklist(task, "v1", status, 50)
                    checklist = task / "checklist.md"
                    checklist.write_text(checklist.read_text() + blockers)
                    original = checklist.read_bytes()
                    generated_status, bar, _ = sync.parse_checklist(checklist)
                    self.assertEqual(generated_status, status + suffix)
                    row = sync.format_task_index_row(task, "T1205", bar, generated_status)
                    write_index(epic, [row])
                    correct_index = (epic / "INDEX.md").read_bytes()
                    self.assertEqual(mod.audit(root), [])
                    self.assertEqual((epic / "INDEX.md").read_bytes(), correct_index)
                    self.assertEqual(mod.repair(root), [])
                    write_index(epic, [row.replace(f" | {generated_status} |", " | ❓ stale |")])
                    self.assertEqual(mod.repair(root), [epic.name])
                    self.assertEqual(mod.audit(root), [])
                    self.assertEqual(mod.repair(root), [])
                    self.assertEqual((epic / "INDEX.md").read_bytes(), correct_index)
                    self.assertEqual(mod.expected_task(task).row, row)
                    self.assertEqual(checklist.read_bytes(), original)

    def test_dependency_drift_is_fatal_and_scoped_audit_remains_strict(self):
        correct = "🟡 Not started — ⛔ E0005/T1204, E0001/T0001"
        incorrect = [
            "✅ Done — ⛔ E0005/T1204, E0001/T0001",
            "🟡 Not started",
            "🟡 Not started — ⛔ E0005/T1204",
            correct + ", E0005/T1206",
            "🟡 Not started — ⛔ E0005/T1206, E0001/T0001",
            "🟡 Not started — ⛔ E0001/T0001, E0005/T1204",
            correct + " — arbitrary suffix",
        ]
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            epic = root / "epics" / "E0005-demo"
            task = epic / "T1205-dependent"
            write_checklist(task, "v1", "🟡 Not started", 0)
            checklist = task / "checklist.md"
            checklist.write_text(checklist.read_text() + "Blocked by: E0005/T1204 — first\nBlocked by: E0001/T0001 — second\n")
            other = epic / "T1206-other"
            write_checklist(other, "v1", "🟡 Not started", 0)
            for status in incorrect:
                with self.subTest(status=status):
                    write_index(epic, [
                        f"| T1205 | [dependent](T1205-dependent/checklist.md) | □□□□□□□□□□   0% | {status} |",
                        "| T1206 | [other](T1206-other/checklist.md) | □□□□□□□□□□   0% | 🟡 Not started |",
                    ])
                    snapshot = {path: path.read_bytes() for path in root.rglob("*.md")}
                    issues = mod.audit(root, scope=[str(task)])
                    self.assertEqual([issue.kind for issue in issues], ["STATUS_MISMATCH"])
                    self.assertTrue(issues[0].fatal)
                    self.assertEqual(mod.audit(root, scope=[str(other)]), [])
                    self.assertEqual(mod.audit(root), issues)
                    self.assertEqual({path: path.read_bytes() for path in snapshot}, snapshot)

    def test_dependency_suffix_does_not_change_progress_mismatch_severity(self):
        for status, progress, fatal in (("🟡 In progress", 40, False), ("🟡 Not started", 0, True), ("✅ Done", 100, True)):
            with self.subTest(status=status), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                epic = root / "epics" / "E0005-demo"
                task = epic / "T1205-dependent"
                write_checklist(task, "v1", status, progress)
                checklist = task / "checklist.md"
                checklist.write_text(checklist.read_text() + "Blocked by: E0005/T1204 — dependency\n")
                write_index(epic, [f"| T1205 | [dependent](T1205-dependent/checklist.md) | ■□□□□□□□□□  10% | {status} — ⛔ E0005/T1204 |"])
                issues = mod.audit(root)
                self.assertEqual([issue.kind for issue in issues], ["PROGRESS_MISMATCH"])
                self.assertEqual(issues[0].fatal, fatal)
                with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    self.assertEqual(mod.main(["--root", str(root)]), int(fatal))
                    self.assertEqual(mod.main(["--root", str(root), "--strict-active-progress"]), 1)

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

    def test_sync_progress_output_round_trips_through_audit_and_repair(self):
        with tempfile.TemporaryDirectory() as tmp, contextlib.redirect_stdout(io.StringIO()), \
                mock.patch.object(sync, "WORKSPACE", Path(tmp)), mock.patch.object(sync, "README", Path(tmp) / "R.md"):
            root, epic = Path(tmp), Path(tmp) / "epics/E0005-demo"
            (root / "R.md").write_text("## Initiatives\n\n| Epic | Progress | Status | Tasks |\n|---|---|---|---|\n")
            write_checklist(epic / "T1206-x", "v1", "🟡 Not started", 0)
            with (epic / "T1206-x/checklist.md").open("a") as checklist:
                checklist.write("Blocked by: E0005/T1204 — a\nBlocked by: E0005/T1205 — b\nBlocked by: E0005/T1204 — a\n")
            write_index(epic, [])
            sync._sync_progress(epic.name, "T1206")
            stable = {path: path.read_bytes() for path in root.rglob("*.md")}
            self.assertIn(" | □□□□□□□□□□   0% | 🟡 Not started — ⛔ E0005/T1204, E0005/T1205 |", (epic / "INDEX.md").read_text())
            self.assertEqual(mod.audit(root), [])
            for suffix in (b"", " — ⛔ E0005/T0999".encode()):
                (epic / "INDEX.md").write_bytes(stable[epic / "INDEX.md"].replace(" — ⛔ E0005/T1204, E0005/T1205".encode(), suffix))
                self.assertEqual([issue.kind for issue in mod.audit(root, scope=[str(epic / "T1206-x")])], ["STATUS_MISMATCH"])
                self.assertEqual(mod.main(["--root", str(root), "--repair", "--scope", str(epic)]), 0)
                sync._sync_progress(epic.name, "T1206")
                self.assertEqual({path: path.read_bytes() for path in root.rglob("*.md")}, stable)

if __name__ == "__main__":
    unittest.main()
