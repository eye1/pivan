"""Cheap enrollment proof: prose is editable, embedded paths/ownership are not arbitrary."""
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts.check_workspace_scaffold_drift import load_ownership_manifest

ROOT = Path(__file__).resolve().parents[2]


class TestScaffoldOwnership(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="scaffold ownership ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        (self.root / "AGENTS.md").write_text("# Original heading\nOrdinary guidance.\n")
        self.manifest = {"schemaVersion": 1, "files": [
            {"path": "AGENTS.md", "ownership": "scaffold-owned"},
        ]}
        self.save()

    def save(self):
        (self.root / "scaffold-ownership.json").write_text(json.dumps(self.manifest))

    def test_retained_prompt_extras_are_informational_and_preserved(self):
        workspace = self.root / "live"
        workspace.mkdir()
        (workspace / "AGENTS.md").write_bytes((self.root / "AGENTS.md").read_bytes())
        legacy = workspace / ".agents/prompts/guided-create-task.md"
        legacy.parent.mkdir(parents=True)
        legacy.write_bytes(b"legacy customization\xff")
        # The live tree is separate from scaffold enrollment, as in production.
        scaffold = self.root / "scaffold"
        scaffold.mkdir()
        (scaffold / "AGENTS.md").write_bytes((self.root / "AGENTS.md").read_bytes())
        (scaffold / "scaffold-ownership.json").write_text(json.dumps(self.manifest))
        result = subprocess.run([sys.executable, str(ROOT / "scripts/check_workspace_scaffold_drift.py"),
                                 "--workspace-root", str(workspace), "--scaffold-root", str(scaffold)],
                                capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("workspace-side extra informational files: 1", result.stdout)
        self.assertEqual(legacy.read_bytes(), b"legacy customization\xff")
        self.assertFalse(any(path.startswith(".agents/prompts/")
                             for path in load_ownership_manifest(ROOT / "src-tauri/workspace-scaffold")))

    def test_rewording_and_style_are_not_ownership_contracts(self):
        before = load_ownership_manifest(self.root)
        (self.root / "AGENTS.md").write_text("## A renamed heading\nRephrased **guidance**.\n")
        self.assertEqual(load_ownership_manifest(self.root), before)

    def test_schema_role_duplicate_and_unsafe_paths_fail(self):
        scenarios = [
            ({"schemaVersion": 2, "files": []}, "unsupported schemaVersion"),
            ({"schemaVersion": 1, "files": {}}, "files must be a list"),
            ({"schemaVersion": 1, "files": [self.manifest["files"][0]] * 2}, "duplicate path"),
        ]
        for path, role, error in [
            ("../AGENTS.md", "scaffold-owned", "parent components"),
            ("/AGENTS.md", "scaffold-owned", "relative"),
            ("AGENTS.md", "unknown", "invalid ownership"),
            ("scaffold-ownership.json", "scaffold-owned", "must not classify itself"),
        ]:
            scenarios.append(({"schemaVersion": 1, "files": [{"path": path, "ownership": role}]}, error))
        for manifest, error in scenarios:
            with self.subTest(manifest=manifest):
                self.manifest = manifest
                self.save()
                with self.assertRaisesRegex(SystemExit, error):
                    load_ownership_manifest(self.root)

    def test_added_deleted_and_renamed_markdown_need_matching_enrollment(self):
        for operation in ("add", "delete", "rename"):
            with self.subTest(operation=operation):
                original = self.root / "AGENTS.md"
                extra = self.root / "NEW.md"
                if operation == "add":
                    extra.write_text("new guidance")
                elif operation == "delete":
                    original.unlink()
                else:
                    original.rename(extra)
                with self.assertRaisesRegex(SystemExit, "missing ownership records|stale ownership records"):
                    load_ownership_manifest(self.root)
                extra.unlink(missing_ok=True)
                original.write_text("restored guidance")

    def test_cli_integrity_mode_passes_valid_and_rejects_missing_files(self):
        command = [sys.executable, str(ROOT / "scripts/check_workspace_scaffold_drift.py"),
                   "--check-manifest", "--scaffold-root", str(self.root)]
        valid = subprocess.run(command, capture_output=True, text=True)
        self.assertEqual(valid.returncode, 0, valid.stderr)
        self.assertIn("1 embedded files classified", valid.stdout)
        (self.root / "AGENTS.md").unlink()
        invalid = subprocess.run(command, capture_output=True, text=True)
        self.assertNotEqual(invalid.returncode, 0)
        self.assertIn("stale ownership records", invalid.stderr)


if __name__ == "__main__":
    unittest.main()
