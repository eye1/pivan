import contextlib
import io
import json
from pathlib import Path, PurePosixPath
import subprocess
import tempfile
import unittest

from scripts import check_production_file_sizes as check


def record(path, size):
    return {"path": path, "bytes": size, "reason": "Existing owner."}


def run_check(root):
    stderr = io.StringIO()
    with contextlib.redirect_stderr(stderr), contextlib.redirect_stdout(io.StringIO()):
        status = check.main(root)
    return status, stderr.getvalue()


class ProductionFileSizes(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.git("init", "-q")
        self.write_json(check.HARNESS_LAYERS, {"sizes": [{"module": "recorded"}]})
        self.set_manifest([])

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(content)
        return path

    def write_json(self, name, data):
        self.write(name, json.dumps(data).encode("utf-8"))

    def set_manifest(self, rows):
        self.write_json(check.MANIFEST, {"schemaVersion": 1, "entries": rows})

    def sized(self, path, size=check.CEILING_BYTES + 1):
        return self.write(path, b"x" * size)

    def test_discovers_tracked_and_untracked_and_measures_bytes_in_worktree(self):
        ceiling = check.CEILING_BYTES
        self.sized("at-ceiling.rs", ceiling)
        self.sized("tracked with space.ts", ceiling)
        self.git("add", "--", "tracked with space.ts")
        self.write("tracked with space.ts", "é".encode("utf-8") * (ceiling // 2 + 1))
        self.sized("untracked.mjs")
        self.write(".gitignore", b"ignored.py\ntracked*\n")
        self.sized("ignored.py")
        self.sized("uncovered.js")
        self.assertEqual(check.oversized_files(self.root), {
            "tracked with space.ts": ceiling + 2, "untracked.mjs": ceiling + 1,
        })
        status, errors = run_check(self.root)
        self.assertEqual(status, 1)
        self.assertEqual(len(errors.splitlines()), 2, errors)
        self.set_manifest([record("tracked with space.ts", ceiling + 2), record("untracked.mjs", ceiling + 1)])
        self.assertEqual(run_check(self.root), (0, ""))

    def test_excludes_each_rule_without_exempting_similar_production_paths(self):
        for path in (
            "nested/tests/large.rs", "__tests__/large.ts", "test-fixtures/large.py", "fixtures/large.mjs",
            "test_support/large.tsx", "nested/test_large.py", "large_test.py", "conftest.py",
            "nested/tests.rs", "large_tests.rs", "test_support.rs", "large.test.ts", "large.test.tsx",
            "large.spec.ts", "large.spec.tsx", "large.d.ts", "dist/large.mjs", "node_modules/lib/large.ts",
            "tools/pivan-harness/adapter/recorded.py",
        ):
            self.sized(path)
        self.write(".gitignore", b"/dist/\n/node_modules/\n")
        self.git("add", "-f", "--", "dist/large.mjs", "node_modules/lib/large.ts")
        production = ("tools/pivan-harness/unrecorded.py", "other/recorded.py", "nested/dist/large.tsx",
                      "test/production.rs", "large.test.mjs", "tools/pivan-harness/adapter/recorded.ts")
        for path in production:
            self.sized(path)
        self.assertEqual(set(check.oversized_files(self.root)), set(production))

    def test_growth_and_shrinkage_need_different_fixes(self):
        size = check.CEILING_BYTES + 10
        self.sized("grew.py", size)
        self.sized("shrank.tsx", size)
        self.set_manifest([record("grew.py", size - 1), record("shrank.tsx", size + 1)])
        status, errors = run_check(self.root)
        self.assertEqual(status, 1)
        self.assertEqual([line.split(": ", 1)[0] for line in errors.splitlines()], ["'grew.py'", "'shrank.tsx'"])
        self.assertEqual(check.oversized_files(self.root), {"grew.py": size, "shrank.tsx": size})
        self.set_manifest([record("grew.py", size), record("shrank.tsx", size)])
        self.assertEqual(run_check(self.root), (0, ""))

    def test_stale_entries_include_unstaged_deletions_excluded_paths_and_boundary(self):
        size = check.CEILING_BYTES + 1
        self.sized("deleted.py")
        self.git("add", "--", "deleted.py")
        (self.root / "deleted.py").unlink()
        self.sized("tests/excluded.py")
        self.sized("threshold.rs", check.CEILING_BYTES)
        paths = ("deleted.py", "missing.py", "tests/excluded.py", "threshold.rs")
        self.set_manifest([record(path, size) for path in paths])
        status, errors = run_check(self.root)
        self.assertEqual(status, 1)
        self.assertEqual([line.split(": ", 1)[0] for line in errors.splitlines()], list(map(repr, paths)))
        self.set_manifest([])
        self.assertEqual(run_check(self.root), (0, ""))

    def test_rejects_symlink_even_when_target_is_small_or_missing(self):
        (self.root / "linked.py").symlink_to(self.write("target", b"small"))
        for target_exists in (True, False):
            with self.subTest(target_exists=target_exists):
                if not target_exists:
                    (self.root / "target").unlink()
                status, errors = run_check(self.root)
                self.assertEqual(status, 1)
                finding, = errors.splitlines()
                self.assertEqual(finding.split(": ", 1)[0], "'linked.py'")
                self.assertEqual((self.root / "linked.py").readlink(), self.root / "target")

    def test_rejects_tracked_source_under_symlinked_parent(self):
        self.sized("owner/main.rs", 1)
        self.git("add", "--", "owner/main.rs")
        (self.root / "owner").rename(self.root / "moved")
        (self.root / "owner").symlink_to("moved", target_is_directory=True)
        status, errors = run_check(self.root)
        self.assertEqual(status, 1)
        finding, = errors.splitlines()
        self.assertEqual(finding.split(": ", 1)[0], "'owner/main.rs'")
        self.assertEqual((self.root / "moved/main.rs").stat().st_size, 1)
        self.assertEqual((self.root / "owner").readlink(), Path("moved"))

    def test_operator_wording(self):
        size = check.CEILING_BYTES + 1
        entry = record("a.py", size)
        for accepted, current, action in (
            ({}, {"a.py": size}, "split or shrink the file"),
            ({"a.py": size}, {"a.py": size + 1}, "split or shrink the file"),
            ({"a.py": size + 1}, {"a.py": size}, f"lower its {check.MANIFEST} record to {size}"),
            ({"a.py": size}, {}, f"remove its {check.MANIFEST} entry"),
        ):
            with self.subTest(accepted=accepted, current=current):
                finding, = check.violations(accepted, current)
                self.assertIn(action, finding)
        (self.root / "target").mkdir()
        (self.root / "linked").symlink_to("target", target_is_directory=True)
        (self.root / "linked.py").symlink_to("no-target")
        for path, action in (("linked/file.py", "replace it with a real directory"),
                             ("linked.py", "replace it with a regular file")):
            with self.subTest(path=path), self.assertRaisesRegex(check.CheckError, action):
                check.regular_file_size(self.root, PurePosixPath(path))
        cases = [
            (None, "schemaVersion"),
            ({"schemaVersion": True, "entries": []}, "schemaVersion"),
            ({"schemaVersion": 2, "entries": []}, "schemaVersion"),
            ({"schemaVersion": 1}, "entries array"),
            ({"schemaVersion": 1, "entries": {}}, "entries array"),
            ({"schemaVersion": 1, "entries": [], "extra": 1}, "no other fields"),
        ]
        row_cases = [
            ([{"path": "a.py", "bytes": size}], "exactly path, bytes and reason"),
            ([dict(entry, extra=0)], "exactly path, bytes and reason"),
            ([entry, entry], "remove the duplicate entry"),
            ([record("z.py", size), entry], "sort entries by path"),
            *[([dict(entry, bytes=value)], "non-negative integer") for value in (True, 1.5, "1", -1)],
            *[([dict(entry, reason=value)], "non-empty reason") for value in (None, "", " \t")],
            *[([dict(entry, path=value)], "normalized repository-relative path") for value in
              (None, "", ".", "/a.py", "./a.py", "a//b.py", "a/../b.py", "a\\b.py", "C:/a.py",
               "a.py/", "*.py", "a?.py", "[a].py")],
        ]
        cases.extend(({"schemaVersion": 1, "entries": rows}, remedy) for rows, remedy in row_cases)
        for data, remedy in cases:
            with self.subTest(data=data):
                self.write_json(check.MANIFEST, data)
                status, errors = run_check(self.root)
                self.assertEqual(status, 1)
                self.assertIn(check.MANIFEST, errors)
                self.assertIn(remedy, errors)
        self.write(check.MANIFEST, b"{invalid json")
        status, errors = run_check(self.root)
        self.assertEqual(status, 1)
        self.assertIn(f"{check.MANIFEST}: restore valid JSON", errors)


class CurrentTree(unittest.TestCase):
    def test_current_tree_passes(self):
        self.assertEqual(run_check(check.ROOT), (0, ""))
