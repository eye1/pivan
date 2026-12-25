import subprocess
import unittest
from pathlib import Path

from scripts import nightly_macos_gate as gate
from scripts import nightly_macos_selection as selection

ROOT = Path(__file__).resolve().parents[2]

CURRENT = "c" * 40


def decide(event="schedule", runs=None, mac_ok=lambda _id: True, ancestor=lambda b, h: True, paths=lambda b, h: ["src/App.tsx"]):
    return gate.decide(event, CURRENT, lambda: runs if runs is not None else [{"id": 1, "head_sha": "a" * 40}], mac_ok, ancestor, paths)


class GateDecisionTests(unittest.TestCase):
    def test_manual_dispatch_always_runs(self):
        run, _ = decide("workflow_dispatch", runs=[{"id": 1, "head_sha": CURRENT}])
        self.assertTrue(run)

    def test_unchanged_validated_sha_skips(self):
        run, reason = decide(runs=[{"id": 1, "head_sha": CURRENT}])
        self.assertFalse(run)
        self.assertIn("already passed", reason)

    def test_docs_only_range_skips_and_relevant_runs(self):
        docs = ["docs/a.md", "release-notes/unreleased/x.md", "README.md"]
        self.assertFalse(decide(paths=lambda b, h: docs)[0])
        for path in ("src/App.tsx", "src-tauri/harness-skills/a/SKILL.md", "package-lock.json",
                     "src-tauri/bundled-pi-cli/package-lock.json", "src-tauri/Cargo.lock",
                     "installer/pivan-python-requirements.txt", "vitest.config.ts",
                     "src-tauri/tests/lifecycle_observers.m", "docs/components-overview.md",
                     ".github/workflows/nightly-macos-validation.yaml", "scripts/nightly_macos_gate.py",
                     "tools/pivan-harness/x.py", "unknown/new.bin", "docs/image.png"):
            self.assertTrue(decide(paths=lambda b, h, p=path: docs + [p])[0], path)

    def test_no_baseline_or_failed_mac_history_runs(self):
        self.assertTrue(decide(runs=[])[0])
        self.assertTrue(decide(mac_ok=lambda _id: False)[0])

    def test_skipped_mac_job_is_not_a_baseline(self):
        runs = [{"id": 2, "head_sha": "b" * 40}, {"id": 1, "head_sha": "a" * 40}]
        seen = []
        def mac_ok(run_id):
            seen.append(run_id)
            return run_id == 1
        decide(runs=runs, mac_ok=mac_ok, paths=lambda b, h: [] if b == "a" * 40 else ["src/x.ts"])
        self.assertEqual(seen, [2, 1])
        self.assertTrue(decide(runs=runs, mac_ok=lambda i: i == 1, paths=lambda b, h: ["src/x.ts"] if b == "a" * 40 else [])[0])

    def test_non_ancestor_and_uncertainty_fail_open(self):
        self.assertTrue(decide(ancestor=lambda b, h: False)[0])
        def boom(*_):
            raise gate.GateUncertain("api failure")
        self.assertTrue(decide(mac_ok=boom)[0])
        self.assertTrue(decide(paths=boom)[0])
        self.assertTrue(gate.decide("schedule", CURRENT, boom, boom, boom, boom)[0])
        self.assertTrue(gate.decide("schedule", CURRENT, lambda: [{"id": 1}], lambda i: True, lambda b, h: True, lambda b, h: [])[0])

    def test_empty_diff_between_distinct_revisions_skips(self):
        self.assertFalse(decide(paths=lambda b, h: [])[0])

    def test_real_git_diff_sees_both_rename_sides(self):
        import tempfile
        with tempfile.TemporaryDirectory() as d:
            def git(*a):
                return subprocess.run(["git", "-C", d, *a], check=True, capture_output=True, text=True).stdout
            git("init", "-q"); git("config", "user.email", "t@e"); git("config", "user.name", "t")
            Path(d, "docs").mkdir(); Path(d, "docs/a.md").write_text("x\n")
            git("add", "."); git("commit", "-qm", "1"); base = git("rev-parse", "HEAD").strip()
            Path(d, "src-tauri").mkdir(); git("mv", "docs/a.md", "src-tauri/embedded.md"); git("commit", "-qm", "2"); head = git("rev-parse", "HEAD").strip()
            out = git("diff", "--name-only", "-z", "--no-renames", base, head).split("\0")
            self.assertEqual(sorted(p for p in out if p), ["docs/a.md", "src-tauri/embedded.md"])
            self.assertTrue(gate.relevant_paths([p for p in out if p]))


class SelectionContractTests(unittest.TestCase):
    def test_selected_files_exist_and_cfg_owners_are_listed(self):
        for path in selection.PYTHON_FILES:
            self.assertTrue((ROOT / path).is_file(), path)
        macos_cfg = subprocess.run(
            ["git", "grep", "-l", 'target_os = "macos"', "--", "src-tauri/src", "src-tauri/crates"],
            cwd=ROOT, capture_output=True, text=True,
        ).stdout.split()
        self.assertEqual(sorted(macos_cfg), sorted(selection.RUST_CFG_OWNERS), "new macOS cfg file needs a selection owner")

    def test_required_cases_are_named_in_selected_sources(self):
        py_text = "".join((ROOT / p).read_text() for p in selection.PYTHON_FILES)
        for needed in selection.PYTHON_REQUIRED_EXECUTED:
            self.assertIn(needed.split("::")[1], py_text)
        rs_text = "".join(p.read_text() for p in (ROOT / "src-tauri/src").rglob("*.rs"))
        for needed in selection.RUST_REQUIRED_EXECUTED:
            self.assertIn(f"fn {needed}", rs_text)

    def test_missing_required_case_fails(self):
        self.assertEqual(selection._require(("a",), {"b"}, "x"), 1)
        self.assertEqual(selection._require(("a",), {"a"}, "x"), 0)


if __name__ == "__main__":
    unittest.main()
