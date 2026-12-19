from __future__ import annotations

from contextlib import redirect_stdout
import importlib.util
import io
import json
import sys
import tempfile
import unittest
from unittest.mock import patch
from pathlib import Path

import pytest

import checklist_rules
import harness_validation as validation
import harness_validation_io as workspace_io
import harness_validation_rules as rules

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-validate-harness.py"

spec = importlib.util.spec_from_file_location("rh_validate_harness", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


@pytest.mark.parametrize("alternate", ["updated", "missing", "sibling-alias"])
def test_workspace_validation_selects_rules_from_the_configured_runtime(tmp_path, monkeypatch, alternate):
    own = SCRIPT.parent.parent
    root = tmp_path / "runtime"
    if alternate == "sibling-alias":
        root.symlink_to(own, target_is_directory=True)
    else:
        (root / "agent").mkdir(parents=True)
    path = root / "agent" / "checklist_rules.py"
    if alternate == "updated":
        path.write_text("def verify(lines, path):\n    return ['selected rule copy']\n")
    monkeypatch.setenv("PIVAN_HARNESS_RUNTIME_ROOT", str(root))
    if alternate == "missing":
        with pytest.raises(FileNotFoundError) as raised:
            workspace_io.selected_checklist_rules()
        assert Path(raised.value.filename) == path
    elif alternate == "sibling-alias":
        assert workspace_io.selected_checklist_rules() is checklist_rules
    else:
        assert workspace_io.selected_checklist_rules().verify([], tmp_path / "checklist.md") == ["selected rule copy"]


def write_minimal_core(root: Path) -> None:
    (root / "AGENTS.md").write_text("# rules\n")
    (root / "README.md").write_text("# readme\n")
    (root / ".agents" / "skills").mkdir(parents=True)


def write_checklist(
    path: Path,
    *,
    status: str,
    created_at: str | None = "2026-07-16T13:45:00Z",
    progress: str = "░░░░░░░░░░  0%",
) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    created_at_line = "" if created_at is None else f"**Created at:** {created_at}\n"
    path.write_text(
        "# Task T0001 — Example\n"
        "\n"
        f"## Status: {status}\n"
        "**Epic:** E9999-test\n"
        "**Created by:** Test User\n"
        f"{created_at_line}"
        f"**Progress:** {progress}\n"
        "**Task creation state:** finalized\n"
        "\n"
        "## 👉 What's left\n"
        "\n"
        "1. Continue.\n"
        "\n"
        "## Goal\n"
        "\n"
        "Test fixture.\n",
        encoding="utf-8",
    )


def write_kanban(path: Path, *, lane: str = "Done") -> None:
    path.write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "classification": {"workType": "test", "area": "kanban"},
                "modeType": "Dispatcher-managed",
                "autonomyLevel": "A3",
                "currentLane": lane,
                "substate": "Done evidence pending" if lane == "Done" else "Running",
                "scheduler": {"runState": "succeeded" if lane == "Done" else "running"},
            },
            indent=2,
        )
        + "\n",
        encoding="utf-8",
    )


class TestRepoCatalogIntegration(unittest.TestCase):
    def test_absent_valid_and_prose_catalogs(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            epic = root / "epics" / "E0001-fixture"
            epic.mkdir(parents=True)
            (epic / "epic.md").write_text("**Status:** 🔵 Active — ongoing\n")
            (epic / "INDEX.md").write_text("# Tasks\n")
            (root / "README.md").write_text(
                "## Ongoing\n\n| [E0001-fixture](epics/E0001-fixture/INDEX.md) | 0 done |\n")
            self.assertEqual([], validation.validate(root, checklist_rules))
            catalog = epic / "repos.json"
            catalog.write_text('{"schemaVersion": 1, "repositories": []}\n')
            self.assertEqual([], validation.validate(root, checklist_rules))
            catalog.write_text("# Repo catalog — E0001 Fixture\nprose\n")
            violations = validation.validate(root, checklist_rules)
            self.assertTrue(any(str(catalog) + ":1:" in item for item in violations), violations)


class TestCommandHelp(unittest.TestCase):
    def test_help_never_validates_even_with_operational_arguments(self):
        for args in (["--help"], ["-h"], ["--repair-generated-progress", "--help"],
                     ["-h", "--scope", "E9999-test"], ["--scope", "E9999-test", "-h"]):
            with self.subTest(args=args), patch.object(sys, "argv", [str(SCRIPT), *args]), \
                    patch.object(mod, "validate", side_effect=AssertionError("validation called")), \
                    redirect_stdout(io.StringIO()) as output:
                mod.main()
                self.assertIn("internal core stage of pivan-harness validate-harness", output.getvalue())
                self.assertIn("--help", output.getvalue())
                self.assertIn("-h", output.getvalue())

    def test_ordinary_validation_still_reports_failure(self):
        with patch.object(sys, "argv", [str(SCRIPT)]), \
                patch.object(mod, "validate", return_value=["fixture violation"]) as validate, \
                patch("sys.stderr", new_callable=io.StringIO) as error:
            with self.assertRaises(SystemExit) as result:
                mod.main()
            self.assertEqual(result.exception.code, 1)
            validate.assert_called_once_with(workspace_io.workspace_root(), checklist_rules)
            self.assertIn("fixture violation", error.getvalue())


class TestLatestTaskCreatedAt(unittest.TestCase):
    def test_accepts_latest_non_cancelled_with_created_at(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0001-example"
            write_checklist(task / "checklist.md", status="🟡 In progress")

            self.assertEqual(validation.validate_latest_task_created_at(task, checklist_rules=checklist_rules), [])

    def test_rejects_latest_non_cancelled_without_created_at(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0001-example"
            checklist = task / "checklist.md"
            write_checklist(checklist, status="✅ Done", created_at=None)

            violations = validation.validate_latest_task_created_at(task, checklist_rules=checklist_rules)

            self.assertEqual(len(violations), 1)
            self.assertIn(str(checklist), violations[0])
            self.assertIn("missing **Created at:** metadata", violations[0])
            self.assertIn("root non-cancelled task checklist", violations[0])

    def test_allows_cancelled_task_without_created_at(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0001-example"
            write_checklist(task / "checklist.md", status="❌ Cancelled", created_at=None)

            self.assertEqual(validation.validate_latest_task_created_at(task, checklist_rules=checklist_rules), [])

    def test_checks_root_checklist_only(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0001-example"
            write_checklist(task / "checklist.md", status="✅ Done", created_at=None)
            write_checklist(task / "archived" / "checklist.md", status="✅ Done")

            violations = validation.validate_latest_task_created_at(task, checklist_rules=checklist_rules)
            self.assertEqual(len(violations), 1)
            self.assertIn(str(task / "checklist.md"), violations[0])


class TestTerminalKanbanDoneConsistency(unittest.TestCase):
    def test_rejects_done_lane_with_open_zero_percent_checklist(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0706-fixture-gap"
            checklist = task / "checklist.md"
            write_checklist(checklist, status="🟡 In progress")
            write_kanban(task / "kanban.json", lane="Done")

            violations = validation.validate_terminal_kanban_done_consistency(task, checklist)

            self.assertEqual(len(violations), 1)
            self.assertIn(str(task / "kanban.json"), violations[0])
            self.assertIn(str(checklist), violations[0])
            self.assertIn("currentLane Done", violations[0])
            self.assertIn("status ✅ Done", violations[0])
            self.assertIn("🟡 In progress", violations[0])
            self.assertNotIn("progress", violations[0].split("; found status")[0])

    def test_accepts_finalized_done_lane_with_done_100_checklist(self):
        with tempfile.TemporaryDirectory() as tmp:
            task = Path(tmp) / "T0999-finalized"
            checklist = task / "checklist.md"
            write_checklist(checklist, status="✅ Done", progress="██████████ 100%")
            write_kanban(task / "kanban.json", lane="Done")

            self.assertEqual(validation.validate_terminal_kanban_done_consistency(task, checklist), [])


class TestPluginRegistry(unittest.TestCase):
    def test_complete_bundled_identity_set_supports_every_base_and_order(self):
        bundled = ROOT / "src-tauri/harness-skills/.agents/skills"
        self.assertEqual(rules.BUNDLED_SKILL_NAMES, {p.name for p in bundled.iterdir() if p.is_dir()})
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            skills = root / ".agents/skills"
            entries = []
            for index, base in enumerate(sorted(rules.BUNDLED_SKILL_NAMES)):
                name = f"local-{index}"
                path = skills / name / "SKILL.md"
                path.parent.mkdir()
                path.write_text(f"---\nname: {name}\ndescription: Local addition\n---\n")
                entries.append({"name": name, "path": f"{name}/SKILL.md", "extends": [base], "enabled": index % 2 == 0})
            registry = skills / "plugins.json"
            registry.write_text(json.dumps({"schemaVersion": 1, "plugins": entries}))
            before = registry.read_bytes()
            self.assertEqual(validation.validate_plugin_registry(root), [])
            self.assertEqual(registry.read_bytes(), before)

    def test_retired_rh_targets_are_rejected_without_registry_or_custom_mutation(self):
        self.assertFalse(hasattr(rules, "LEGACY_SKILL_TARGETS"))
        retired = {
            "rh-epic": "epic",
            "rh-gh-git": "gh-git",
            "rh-resolve-conflicts": "resolve-conflicts",
            "rh-task": "task",
        }
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            skills = root / ".agents/skills"
            plugin = skills / "local-plugin/SKILL.md"
            plugin.parent.mkdir()
            plugin.write_text("---\nname: local-plugin\ndescription: Local guidance\n---\n")
            legacy = skills / "rh-task/SKILL.md"
            legacy.parent.mkdir()
            legacy.write_text("---\nname: rh-task\ndescription: Independent legacy\n---\n")
            registry = skills / "plugins.json"
            for old, new in retired.items():
                entry = {"name": "local-plugin", "path": "local-plugin/SKILL.md",
                         "extends": [new], "enabled": True}
                registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [entry]}))
                before = {p: p.read_bytes() for p in (plugin, legacy, registry)}
                self.assertEqual(validation.validate_plugin_registry(root), [])
                self.assertEqual({p: p.read_bytes() for p in before}, before)
                for targets in ([old], [old, new]):
                    entry["extends"] = targets
                    registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [entry]}))
                    before = {p: p.read_bytes() for p in (plugin, legacy, registry)}
                    violations = validation.validate_plugin_registry(root)
                    self.assertTrue(any(f"unknown scaffold skill {old}" in v for v in violations), violations)
                    self.assertEqual({p: p.read_bytes() for p in before}, before)
            entry["extends"] = ["rh-unknown"]
            registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [entry]}))
            self.assertTrue(any("unknown scaffold skill rh-unknown" in v
                                for v in validation.validate_plugin_registry(root)))

    def test_additive_bases_are_extendable_but_their_names_are_reserved(self):
        for base in ("pragmatic-engineering", "ci-design", "documentation", "ui-design"):
            with self.subTest(base=base), tempfile.TemporaryDirectory() as tmp:
                root = Path(tmp)
                write_minimal_core(root)
                skills = root / ".agents/skills"
                path = skills / "local-guidance/SKILL.md"
                path.parent.mkdir()
                path.write_text("---\nname: local-guidance\ndescription: Local examples\n---\n")
                entry = {"name": "local-guidance", "path": "local-guidance/SKILL.md",
                         "extends": [base], "enabled": True}
                registry = skills / "plugins.json"
                registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [entry]}))
                self.assertEqual(validation.validate_plugin_registry(root), [])
                before = path.read_bytes()
                entry["name"] = base
                registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [entry]}))
                self.assertTrue(any(f"must not collide with scaffold skill {base}" in v
                                    for v in validation.validate_plugin_registry(root)))
                self.assertEqual(path.read_bytes(), before)

    def test_rejects_same_custom_name_at_another_path_and_registry_escape(self):
        with tempfile.TemporaryDirectory() as tmp, tempfile.TemporaryDirectory() as outside:
            root = Path(tmp)
            write_minimal_core(root)
            skills = root / ".agents/skills"
            for name in ("one", "two"):
                path = skills / name / "SKILL.md"
                path.parent.mkdir()
                path.write_text("---\nname: local-plugin\ndescription: Local addition\n---\n")
            registry = skills / "plugins.json"
            registry.write_text(json.dumps({"schemaVersion": 1, "plugins": [{"name": "local-plugin", "path": "one/SKILL.md", "extends": ["bash-cli"]}]}))
            self.assertTrue(any("collides with existing skill local-plugin" in v for v in validation.validate_plugin_registry(root)))
            registry.unlink()
            target = Path(outside) / "plugins.json"
            target.write_text("{}")
            registry.symlink_to(target)
            self.assertTrue(any("escapes selected workspace" in v for v in validation.validate_plugin_registry(root)))

    def test_rejects_non_object_registry(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".agents/skills/plugins.json").write_text("[]")
            self.assertTrue(any("registry must be an object" in v for v in validation.validate_plugin_registry(root)))

    def test_accepts_valid_additive_plugin_and_independent_skill(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            skills = root / ".agents" / "skills"
            (skills / "pivan-local-rh-task-output-budget").mkdir(parents=True)
            (skills / "pivan-local-rh-task-output-budget" / "SKILL.md").write_text(
                "---\nname: pivan-local-rh-task-output-budget\ndescription: Extends task.\n---\n\n# Plugin\n",
                encoding="utf-8",
            )
            (skills / "independent-skill").mkdir(parents=True)
            (skills / "independent-skill" / "SKILL.md").write_text(
                "---\nname: independent-skill\ndescription: Independent.\n---\n\n# Independent\n",
                encoding="utf-8",
            )
            (skills / "plugins.json").write_text(
                '{"schemaVersion":1,"plugins":[{"name":"pivan-local-rh-task-output-budget","path":"pivan-local-rh-task-output-budget/SKILL.md","extends":["task"],"enabled":true,"origin":"E0001/T0999"}]}',
                encoding="utf-8",
            )

            self.assertEqual(validation.validate_plugin_registry(root), [])

    def test_rejects_plugin_escape_collision_and_unknown_target(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            skills = root / ".agents" / "skills"
            (skills / "plugins.json").write_text(
                '{"schemaVersion":1,"plugins":[{"name":"task","path":"../outside/SKILL.md","extends":["unknown"],"enabled":"yes"}]}',
                encoding="utf-8",
            )

            violations = validation.validate_plugin_registry(root)

            self.assertTrue(any("must not collide with scaffold skill task" in item for item in violations))
            self.assertTrue(any("unknown scaffold skill unknown" in item for item in violations))
            self.assertTrue(any("enabled: must be boolean" in item for item in violations))
            self.assertTrue(any("contained relative */SKILL.md path" in item for item in violations))


class TestCoreHarnessFiles(unittest.TestCase):
    def test_accepts_agents_only_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            self.assertEqual(validation.validate_core_harness_files(root), [])

    def test_rejects_legacy_claude_context_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / "CLAUDE.md").write_text("# legacy\n")
            violations = validation.validate_core_harness_files(root)
            self.assertIn("CLAUDE.md: legacy root context must be removed; AGENTS.md is canonical", violations)

    def test_rejects_legacy_claude_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".claude" / "skills").mkdir(parents=True)
            violations = validation.validate_core_harness_files(root)
            self.assertIn(".claude/: legacy Claude-specific harness config must be removed", violations)

    def test_accepts_absent_optional_skill_tree_and_preserves_legacy_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".agents" / "skills").rmdir()
            self.assertEqual(validation.validate_core_harness_files(root), [])
            legacy = root / ".agents/skills/task/SKILL.md"
            legacy.parent.mkdir(parents=True)
            legacy.write_text("customized old bytes")
            self.assertEqual(validation.validate_core_harness_files(root), [])
            self.assertEqual(legacy.read_text(), "customized old bytes")

    def test_accepts_absent_commands_and_preserves_custom_and_legacy_bytes(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            self.assertFalse((root / ".agents/commands").exists())
            self.assertEqual(validation.validate_core_harness_files(root), [])
            commands = root / ".agents/commands"
            commands.mkdir()
            for name in ("rh-hygiene.md", "custom.md"):
                (commands / name).write_text("customized command bytes")
            self.assertEqual(validation.validate_core_harness_files(root), [])
            for name in ("rh-hygiene.md", "custom.md"):
                self.assertEqual((commands / name).read_text(), "customized command bytes")
            (root / "AGENTS.md").unlink()
            self.assertIn("AGENTS.md: missing or empty", validation.validate_core_harness_files(root))


if __name__ == "__main__":
    unittest.main()
