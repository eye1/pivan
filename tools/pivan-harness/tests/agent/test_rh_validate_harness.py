"""Unit tests for scripts/agent/rh-validate-harness.py core resource checks."""
import importlib.util
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[4]
HARNESS_ROOT = ROOT / "tools" / "pivan-harness"
SCRIPT = HARNESS_ROOT / "runtime" / "agent" / "rh-validate-harness.py"

spec = importlib.util.spec_from_file_location("rh_validate_harness", SCRIPT)
mod = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = mod
spec.loader.exec_module(mod)


def write_minimal_core(root: Path) -> None:
    (root / "AGENTS.md").write_text("# rules\n")
    (root / "README.md").write_text("# readme\n")
    canonical = root / ".agents" / "skills"
    for rel in mod.EXPECTED_SKILL_FILES:
        (canonical / rel).parent.mkdir(parents=True, exist_ok=True)
        (canonical / rel).write_text(f"# {rel}\n")
    commands = root / ".agents" / "commands"
    commands.mkdir(parents=True, exist_ok=True)
    for rel in mod.EXPECTED_COMMAND_FILES:
        (commands / rel).write_text(f"# {rel}\n")


class TestCoreHarnessFiles(unittest.TestCase):
    def test_accepts_agents_only_layout(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            self.assertEqual(mod.validate_core_harness_files(root), [])

    def test_rejects_legacy_claude_context_file(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / "CLAUDE.md").write_text("# legacy\n")
            violations = mod.validate_core_harness_files(root)
            self.assertIn("CLAUDE.md: legacy root context must be removed; AGENTS.md is canonical", violations)

    def test_rejects_legacy_claude_directory(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".claude" / "skills").mkdir(parents=True)
            violations = mod.validate_core_harness_files(root)
            self.assertIn(".claude/: legacy Claude-specific harness config must be removed", violations)

    def test_rejects_missing_agents_skill(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".agents" / "skills" / "rh-epic" / "SKILL.md").unlink()
            violations = mod.validate_core_harness_files(root)
            self.assertIn(".agents/skills/rh-epic/SKILL.md: missing", violations)

    def test_rejects_missing_agents_command_doc(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            write_minimal_core(root)
            (root / ".agents" / "commands" / "rh-research.md").unlink()
            violations = mod.validate_core_harness_files(root)
            self.assertIn(".agents/commands/rh-research.md: missing", violations)


if __name__ == "__main__":
    unittest.main()
