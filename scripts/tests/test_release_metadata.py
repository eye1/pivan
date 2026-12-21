import hashlib
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from scripts import ci_path_classifier as classifier

ROOT = Path(__file__).resolve().parents[2]


def metadata(version):
    return {
        "package.json": json.dumps({"name": "pivan", "version": version, "scripts": {"test": "test"}, "private": True}),
        "package-lock.json": json.dumps({"name": "pivan", "version": version, "packages": {"": {"version": version}, "node_modules/a": {"version": "1.0.0", "integrity": "abc"}}}),
        "src-tauri/tauri.conf.json": json.dumps({"version": version, "app": {"security": {"csp": None}}}),
        "src-tauri/Cargo.toml": f'[package]\nname = "pivan"\nversion = "{version}"\n\n[features]\ndefault = []\n',
        "src-tauri/Cargo.lock": f'version = 4\n\n[[package]]\nname = "pivan"\nversion = "{version}"\n\n[[package]]\nname = "dep"\nversion = "1.0.0"\nchecksum = "abc"\n',
    }


def snapshots(before=None, after=None):
    blobs = {}
    def tree(files):
        result = {}
        for path, text in files.items():
            content = text.encode()
            sha = hashlib.sha1(b"blob " + str(len(content)).encode() + b"\0" + content).hexdigest()
            blobs[sha] = text
            result[path] = ("100644", sha)
        return result
    return tree(before or metadata("0.3.2")), tree(after or metadata("0.3.3")), blobs


class TestReleaseMetadata(unittest.TestCase):
    def classify(self, after=None, before=None):
        old, new, blobs = snapshots(before, after)
        return classifier.classify_trees(old, new, blobs.__getitem__)

    def test_valid_patch_minor_major_and_notes(self):
        for version in ("0.3.3", "0.4.0", "1.0.0"):
            with self.subTest(version=version):
                before = {**metadata("0.3.2"), "release-notes/unreleased/T1.md": "old fragment"}
                after = {**metadata(version), "RELEASE_NOTES.md": "index", "release-notes/releases/new.md": "notes"}
                result = self.classify(after, before)
                self.assertTrue(result.release_metadata_only)
                self.assertFalse(result.docs_only)
                self.assertFalse(result.node_ci or result.rust_ci or result.harness_ci)
                self.assertTrue(result.release_notes_changed)

    def test_json_serialization_only_is_neutral_but_types_are_not(self):
        after = metadata("0.3.3")
        after["package.json"] = json.dumps(json.loads(after["package.json"]), indent=4, sort_keys=True)
        self.assertTrue(self.classify(after).release_metadata_only)
        after["package.json"] = after["package.json"].replace("true", "1")
        self.assertFalse(self.classify(after).release_metadata_only)

    def test_substantive_and_mixed_edits_never_shortcut(self):
        changes = [
            ("package.json", '"test": "test"', '"test": "skip"'),
            ("package-lock.json", '"integrity": "abc"', '"integrity": "xyz"'),
            ("package-lock.json", '"version": "1.0.0"', '"version": "2.0.0"'),
            ("src-tauri/Cargo.lock", 'checksum = "abc"', 'checksum = "xyz"'),
            ("src-tauri/Cargo.lock", 'version = "1.0.0"', 'version = "2.0.0"'),
            ("src-tauri/Cargo.toml", 'default = []', 'default = ["feature"]'),
            ("src-tauri/tauri.conf.json", '"csp": null', '"csp": "unsafe"'),
        ]
        for path, old, new in changes:
            after = metadata("0.3.3")
            after[path] = after[path].replace(old, new)
            with self.subTest(path=path, edit=old):
                self.assertFalse(self.classify(after).release_metadata_only)
        for path in ("src/source.ts", "scripts/test.py", ".github/workflows/ci.yaml", "unknown", "docs/guide.md", "release-notes/data.json"):
            with self.subTest(path=path):
                self.assertFalse(self.classify({**metadata("0.3.3"), path: "new"}).release_metadata_only)

    def test_invalid_or_ambiguous_mirrors_fail_lightweight_check(self):
        changes = [
            ("package.json", '{"version":"0.3.3","version":"0.3.3"}'),
            ("package.json", '{"version":"0.3.3","a":NaN}'),
            ("package-lock.json", '{"version":"0.3.3","packages":{"":{"version":"0.3.2"}}}'),
            ("src-tauri/tauri.conf.json", '{'),
            ("src-tauri/Cargo.lock", 'package = ["invalid-schema"]'),
            ("src-tauri/Cargo.toml", '[package]\nname="pivan"\nversion="0.3.3"\nversion="0.3.3"'),
            ("src-tauri/Cargo.lock", metadata("0.3.3")["src-tauri/Cargo.lock"] + '\n[[package]]\nname="pivan"\nversion="9.0.0"\n'),
            ("src-tauri/Cargo.lock", metadata("0.3.3")["src-tauri/Cargo.lock"] + '\n[[package]]\nname="dep"\nversion="1.0.0"\n'),
        ]
        for path, text in changes:
            with self.subTest(path=path):
                after = metadata("0.3.3")
                after[path] = text
                with self.assertRaises(ValueError) as refused:
                    self.classify(after)
                self.assertIsInstance(refused.exception.__cause__, (KeyError, TypeError, ValueError))
        for version in ("v0.3.3", "01.3.3", "0.3.3-beta", "bad"):
            with self.assertRaises(ValueError):
                self.classify(metadata(version))
        self.assertFalse(self.classify(metadata("0.3.1")).release_metadata_only)

    def test_missing_renamed_deleted_modes_and_content_refuse(self):
        for fault in ("missing", "rename", "executable", "symlink", "missing-mode", "notes-mode"):
            old, new, blobs = snapshots()
            path = "package.json"
            if fault == "missing": del new[path]
            elif fault == "rename": new["renamed.json"] = new.pop(path)
            elif fault == "notes-mode": new["RELEASE_NOTES.md"] = ("120000", new[path][1])
            else: new[path] = ({"executable": "100755", "symlink": "120000", "missing-mode": None}[fault], new[path][1])
            with self.subTest(fault=fault):
                self.assertFalse(classifier.classify_trees(old, new, blobs.__getitem__).release_metadata_only)
        old, new, blobs = snapshots()
        with self.assertRaises(ValueError):
            classifier.classify_trees(old, new, {}.__getitem__)
        self.assertFalse(classifier.classify_trees({}, {}, blobs.__getitem__).release_metadata_only)
        self.assertTrue(classifier.classify_paths(classifier.VERSION_FILES).node_ci)


class TestReleaseGitDispatch(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "Fixture")
        self.git("config", "user.email", "fixture@example.test")
        self.write(metadata("0.3.2"))
        self.before = self.commit()
        self.git("remote", "add", "origin", str(self.root))
        self.git("checkout", "-q", "-b", "feature")

    def git(self, *args):
        return subprocess.run(["git", *args], cwd=self.root, capture_output=True, text=True, check=True).stdout.strip()

    def write(self, files):
        for path, text in files.items():
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(text)

    def commit(self):
        self.git("add", ".")
        self.git("commit", "-qm", "fixture")
        return self.git("rev-parse", "HEAD")

    def dispatch(self, after, ref="refs/heads/feature"):
        output, summary = self.root / "outputs", self.root / "summary"
        output.write_text("")
        summary.write_text("")
        result = subprocess.run([sys.executable, str(ROOT / "scripts/ci_path_classifier.py"), "--push",
                                 "--github-output", str(output), "--summary", str(summary)], cwd=self.root,
                                env={**{key: value for key, value in os.environ.items() if key not in {"GH_TOKEN", "GITHUB_REPOSITORY"}},
                                     "AFTER": after, "REF": ref}, capture_output=True, text=True)
        values = dict(line.split("=", 1) for line in output.read_text().splitlines())
        return result, values

    def test_actual_branch_and_main_dispatch_skip_heavy_commands(self):
        self.write(metadata("0.3.3"))
        after = self.commit()
        result, outputs = self.dispatch(after)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(outputs["release_metadata_only"], "true")
        self.assertEqual([outputs[key] for key in ("node_ci", "rust_ci", "harness_ci")], ["false"] * 3)
        result, outputs = self.dispatch(after, "refs/heads/main")
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(outputs["release_metadata_only"], "false")
        self.assertEqual([outputs[key] for key in ("node_ci", "rust_ci", "harness_ci")], ["true"] * 3)
        workflow = (ROOT / ".github/workflows/ci.yaml").read_text()
        self.assertIn('python3 scripts/ci_path_classifier.py --push', workflow)
        for job, domain in (("node-checks", "node_ci"), ("harness-batch-1", "harness_ci"), ("harness-batch-2", "harness_ci"), ("rust-checks", "rust_ci")):
            block = workflow.split(f"  {job}:", 1)[1].split("    steps:", 1)[0]
            self.assertIn(f"needs.classify-changes.outputs.{domain} == 'true'", block)
        classification = workflow.split("  classify-changes:", 1)[1].split("  node-checks:", 1)[0]
        self.assertNotIn("npm ci", classification)
        self.assertNotIn("cargo ", classification)
        self.assertNotIn("continue-on-error", classification)

    def test_source_cannot_hide_behind_followup_on_a_branch(self):
        self.write({**metadata("0.3.3"), "src/source.ts": "substantive"})
        self.commit()
        self.write({"release-notes/new.md": "followup"})
        followup = self.commit()
        result, outputs = self.dispatch(followup)
        self.assertEqual(result.returncode, 0)
        self.assertEqual(outputs["release_metadata_only"], "false")
        self.assertEqual(outputs["node_ci"], "true")

    def test_git_blob_line_endings_remain_significant(self):
        after = metadata("0.3.3")
        after["src-tauri/Cargo.toml"] = after["src-tauri/Cargo.toml"].replace("\n", "\r\n")
        self.write(after)
        head = self.commit()
        result, outputs = self.dispatch(head)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(outputs["release_metadata_only"], "false")
        self.assertEqual(outputs["node_ci"], "true")

    def test_invalid_mirror_is_fatal_and_discovery_failure_never_skips(self):
        after = metadata("0.3.3")
        after["package-lock.json"] = after["package-lock.json"].replace('"version": "0.3.3"', '"version": "0.3.4"', 1)
        self.write(after)
        head = self.commit()
        result, outputs = self.dispatch(head)
        self.assertNotEqual(result.returncode, 0)
        self.assertEqual(outputs["release_metadata_only"], "false")
        for after, ref in (("f" * 40, "refs/heads/feature"), ("f" * 40, "refs/heads/main"), ("bad", "refs/heads/main")):
            result, outputs = self.dispatch(after, ref)
            self.assertNotEqual(result.returncode, 0)
            self.assertEqual(outputs["node_ci"], "true")
            self.assertEqual(outputs["release_metadata_only"], "false")


if __name__ == "__main__":
    unittest.main()
