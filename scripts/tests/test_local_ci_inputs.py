"""Actual Git/worktree input observations; no tests are replaced with cache flags."""
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts.local_ci_inputs import UnprovenInput, source_snapshot


class InputTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.env = dict(os.environ, GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
                        GIT_AUTHOR_NAME="Fixture", GIT_AUTHOR_EMAIL="fixture@example.invalid",
                        GIT_COMMITTER_NAME="Fixture", GIT_COMMITTER_EMAIL="fixture@example.invalid")
        self.git("init", "-q", "-b", "main")
        self.put("tools/check.py", "original\n")
        self.git("add", ".")
        self.git("commit", "-qm", "initial")

    def test_custom_in_tree_cargo_output_is_unproven_not_source_mutation(self):
        with patch.dict(os.environ, {"CARGO_TARGET_DIR": str(self.root / "custom-target")}):
            with self.assertRaisesRegex(UnprovenInput, "generated output"):
                source_snapshot(self.root)

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], env=self.env,
                              check=True, capture_output=True, timeout=10).stdout

    def put(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)
        return path

    def snapshot(self, lint=False):
        return source_snapshot(self.root, lint=lint)

    def test_repeat_and_content_identical_commits_ignore_head(self):
        original = self.snapshot()
        self.assertEqual(original, self.snapshot())
        self.git("commit", "--allow-empty", "-qm", "new provenance, same inputs")
        self.assertEqual(original.content, self.snapshot().content)

    def test_dirty_untracked_ignored_deleted_renamed_and_modes(self):
        original = self.snapshot().content
        self.put("tools/check.py", "dirty\n")
        self.assertNotEqual(original, self.snapshot().content)
        self.put("tools/check.py", "original\n")
        self.assertEqual(original, self.snapshot().content)
        unusual = self.put("tools/space and\nnewline.py", "new enrollment\n")
        self.assertNotEqual(original, self.snapshot().content)
        unusual.unlink()
        self.put(".gitignore", "tools/ignored.py\n")
        ignored = self.put("tools/ignored.py", "ignored input\n")
        before = self.snapshot().content
        ignored.write_text("changed ignored input\n")
        self.assertNotEqual(before, self.snapshot().content)
        path = self.root / "tools/check.py"
        before = self.snapshot().content
        path.chmod(0o755)
        self.assertNotEqual(before, self.snapshot().content)
        before = self.snapshot().content
        path.rename(self.root / "tools/renamed.py")
        self.assertNotEqual(before, self.snapshot().content)
        before = self.snapshot().content
        (self.root / "tools/renamed.py").unlink()
        self.assertNotEqual(before, self.snapshot().content)

    def test_incoming_main_not_outstanding_branch_diff_still_invalidates(self):
        self.git("checkout", "-qb", "task")
        self.put("task.py", "task\n")
        self.git("add", ".")
        self.git("commit", "-qm", "task")
        before = self.snapshot().content
        self.git("checkout", "-q", "main")
        self.put("tools/check.py", "upstream change\n")
        self.git("commit", "-qam", "upstream")
        self.git("checkout", "-q", "task")
        self.git("merge", "main", "--no-edit")
        self.assertNotIn(b"tools/check.py", self.git("diff", "--name-only", "main...HEAD"))
        self.assertNotEqual(before, self.snapshot().content)

    def test_only_rust_bodies_are_outside_lint_closure(self):
        rust = self.put("src-tauri/src/view.rs", "fn first() {}\n")
        general, lint = self.snapshot(), self.snapshot(lint=True)
        rust.write_text("fn second() {}\n")
        self.assertNotEqual(general.content, self.snapshot().content)
        self.assertEqual(lint.content, self.snapshot(lint=True).content)
        self.put("src/features/view/view.css", "body { color: blue; }\n")
        self.assertNotEqual(lint.content, self.snapshot(lint=True).content)
        lint = self.snapshot(lint=True)
        self.put("src-tauri/src/pi_auth_ops/helper.js", "new native JS input\n")
        self.assertNotEqual(lint.content, self.snapshot(lint=True).content)

    def test_restored_content_still_exposes_mid_run_mutation(self):
        before = self.snapshot()
        self.put("tools/check.py", "changed\n")
        self.put("tools/check.py", "original\n")
        after = self.snapshot()
        self.assertEqual(before.content, after.content)
        self.assertNotEqual(before.observation, after.observation)

    def test_input_identity_is_stricter_than_bytecode_profile_classification(self):
        # -B prevents writes, not reads. Existing bytecode can affect imports even
        # though the required-profile classifier correctly ignores generated pyc.
        before = self.snapshot().content
        self.put("tools/__pycache__/generated.pyc", "generated\n")
        self.assertNotEqual(before, self.snapshot().content)
        before = self.snapshot().content
        self.put("tools/__pycache__/new-input.txt", "source\n")
        self.assertNotEqual(before, self.snapshot().content)
        before = self.snapshot().content
        self.git("add", "tools/__pycache__/generated.pyc")
        self.assertEqual(before, self.snapshot().content)

    def test_symlinks_special_files_and_submodule_like_inputs_are_unproven(self):
        path = self.root / "linked"
        path.symlink_to(self.root / "tools")
        with self.assertRaises(UnprovenInput):
            self.snapshot()
        path.unlink()
        path.symlink_to(self.root / "tools/check.py")
        with self.assertRaises(UnprovenInput):
            self.snapshot()
        path.unlink()
        os.mkfifo(path)
        with self.assertRaises(UnprovenInput):
            self.snapshot()


if __name__ == "__main__":
    unittest.main()
