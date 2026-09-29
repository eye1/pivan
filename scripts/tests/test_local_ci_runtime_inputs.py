"""Installed-tree/environment bounds; real macOS closure is exercised separately."""
import json
import os
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts.local_ci_inputs import UnprovenInput
from scripts.local_ci_runtime_inputs import BUILD_STAGE, artifact_identity, git_controls, normalized_environment, runtime_identity, tree_identity


class RuntimeInputTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix="ci runtime inputs ")
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.dependencies = self.root / "node_modules"
        self.dependencies.mkdir()

    def put(self, name, value="content"):
        path = self.dependencies / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(value)
        return path

    def snapshot(self):
        return tree_identity(self.dependencies, dependencies=True)

    def test_new_top_level_configuration_is_unproven(self):
        (self.root / "jest.config.cjs").write_text("module.exports = {}")
        with patch("scripts.local_ci_runtime_inputs.sys.platform", "darwin"):
            with self.assertRaisesRegex(UnprovenInput, "top-level"):
                runtime_identity(self.root)

    def test_changed_package_configuration_requires_reader_review(self):
        (self.root / "package.json").write_text("{}")
        (self.root / ".prettierrc").write_text(json.dumps({
            "semi": True, "singleQuote": False, "trailingComma": "all", "printWidth": 100, "tabWidth": 2}))
        with patch("scripts.local_ci_runtime_inputs.sys.platform", "darwin"):
            with self.assertRaisesRegex(UnprovenInput, "configuration input closure"):
                runtime_identity(self.root)

    def test_installed_bytes_names_modes_and_mutation_observations(self):
        file = self.put("package/index.js")
        first = self.snapshot()
        file.write_text("different")
        self.assertNotEqual(first.content, self.snapshot().content)
        file.write_text("content")
        self.assertEqual(first.content, self.snapshot().content)
        self.assertNotEqual(first.observation, self.snapshot().observation)
        file.chmod(0o700)
        self.assertNotEqual(first.content, self.snapshot().content)
        file.rename(file.with_name("other.js"))
        self.assertNotEqual(first.content, self.snapshot().content)

    def test_internal_binary_links_bind_the_actual_file(self):
        file = self.put("package/bin.js")
        (self.dependencies / ".bin").mkdir()
        (self.dependencies / ".bin/tool").symlink_to("../package/bin.js")
        before = self.snapshot()
        file.write_text("changed executable")
        self.assertNotEqual(before.content, self.snapshot().content)

    def test_external_directory_and_special_inputs_are_not_reusable(self):
        outside = self.root / "outside"
        outside.write_text("external")
        link = self.dependencies / "link"
        link.symlink_to(outside)
        with self.assertRaises(UnprovenInput):
            self.snapshot()
        link.unlink()
        directory = self.dependencies / "directory"
        directory.mkdir()
        link.symlink_to(directory)
        with self.assertRaises(UnprovenInput):
            self.snapshot()
        link.unlink()
        os.mkfifo(self.dependencies / "fifo")
        with self.assertRaises(UnprovenInput):
            self.snapshot()

    def test_only_known_vite_generation_is_excluded(self):
        self.put("package/index.js")
        before = self.snapshot()
        self.put(".vite-temp/config.timestamp.mjs", "generated temporary config")
        self.put(".vite/vitest/results.json", "test optimization output")
        self.assertEqual(before, self.snapshot())
        self.put(".cache/unknown/index.js", "potential executable input")
        self.assertNotEqual(before.content, self.snapshot().content)

    def test_dist_identity_requires_real_retained_output(self):
        with self.assertRaises(UnprovenInput):
            artifact_identity(self.root, BUILD_STAGE)
        dist = self.root / "dist"
        dist.mkdir()
        file = dist / "index.html"
        file.write_text("first")
        before = artifact_identity(self.root, BUILD_STAGE)
        file.write_text("changed")
        self.assertNotEqual(before, artifact_identity(self.root, BUILD_STAGE))
        self.assertIsNone(artifact_identity(self.root, "ESLint"))

    def adapter(self, name):
        directory = self.root / ("pivan-local-ci-python." + name)
        directory.mkdir(mode=0o700)
        (directory / "python3").write_text("#!/bin/sh\nexec '/selected/python3' \"$@\"\n")
        return directory

    def test_verified_adapter_location_normalizes_but_content_does_not(self):
        first, second = self.adapter("first"), self.adapter("second")
        with patch.dict(os.environ, {"PATH": str(first) + ":/usr/bin", "LANG": "C"}, clear=True):
            before = normalized_environment()
        with patch.dict(os.environ, {"PATH": str(second) + ":/usr/bin", "LANG": "C"}, clear=True):
            self.assertEqual(before, normalized_environment())
            (second / "python3").write_text("#!/bin/sh\nexec '/different/python3' \"$@\"\n")
            self.assertNotEqual(before, normalized_environment())
            (second / "node").touch()
            with self.assertRaises(UnprovenInput):
                normalized_environment()

    def test_git_local_exclude_rules_are_fingerprinted(self):
        metadata = self.root / ".git"
        (metadata / "info").mkdir(parents=True)
        with patch("scripts.local_ci_runtime_inputs.git", return_value=os.fsencode(metadata)):
            before = git_controls(self.root)
            (metadata / "info/exclude").write_text("src/hidden.ts\n")
            self.assertNotEqual(before.content, git_controls(self.root).content)
            before = git_controls(self.root)
            (metadata / "info/exclude").write_text("src/other.ts\n")
            self.assertNotEqual(before.content, git_controls(self.root).content)

    def test_effective_environment_is_not_silently_allowlisted(self):
        with patch.dict(os.environ, {"PATH": "/usr/bin", "NEW_BUILD_CONTROL": "one"}, clear=True):
            before = normalized_environment()
            os.environ["NEW_BUILD_CONTROL"] = "two"
            self.assertNotEqual(before, normalized_environment())


if __name__ == "__main__":
    unittest.main()
