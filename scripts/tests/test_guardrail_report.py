import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts import guardrail_exceptions as report
from scripts import guardrail_report_analysis as analysis
from scripts import guardrail_report_facts as facts_module
from scripts import guardrail_report_html as page
from scripts import guardrail_suppressions as suppressions

LAYERS = "tools/pivan-harness/harness-layers.json"
BUDGETS = "docs/doc-budgets.json"
SIZES = "scripts/production-file-sizes.json"
DEAD = "scripts/python-dead-code.json"
LINT = "scripts/python-lint.json"
RUST_LINT = "scripts/rust-lint.json"
RUST_LAYERS = "src-tauri/rust-layers.json"
FRONTEND_DECISIONS = "frontend-tooling/frontend-decisions.json"
PANEL = "src/features/sample/ui/Panel.tsx"
REASON = "Existing parser keeps its grammar tables together."


class GuardrailReviewPage(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name) / "repo"
        self.out = Path(temporary.name) / "out"
        self.root.mkdir()
        self.out.mkdir()
        self.git("init", "-q")
        self.git("remote", "add", "origin", "git@github.com:example/project.git")
        self.write_json(LAYERS, {"flagAllowlist": [], "sizes": [{"module": "cli", "bytes": 9000, "reason": REASON}]})
        self.write_json(BUDGETS, {"procedurePrompts": [],
                                  "exceptions": [{"path": "docs/a.md", "section": "## A", "bytes": 7000, "reason": REASON}]})
        self.write_json(SIZES, {"entries": [{"path": "big.rs", "bytes": 40_000, "reason": REASON}]})
        self.write_json(DEAD, {"entries": []})
        self.write_json(LINT, {"entries": [{"path": "x.py", "rule": "B007", "count": 2, "reason": REASON}]})
        self.write_json(RUST_LINT, {"entries": [{"path": "src-tauri/src/lib.rs", "lint": "clippy::indexing_slicing",
                                               "count": 1, "reason": REASON}]})
        self.write_json(RUST_LAYERS, {"flagAllowlist": [{"flag": "domainInside", "path": "src/lib.rs", "reason": REASON}],
                                     "sizes": [{"path": "src/lib.rs", "bytes": 9000, "reason": REASON}]})
        self.write_json(FRONTEND_DECISIONS, {
            "flagAllowlist": [{"flag": "rulesInside", "path": PANEL, "reason": REASON}],
            "sizes": [{"path": PANEL, "bytes": 9000, "reason": REASON}],
        })
        self.write("ruff.toml", '[lint]\nselect = ["F", "E9", "B"]\n')
        self.commit("Start the ratchets (#10)", "2026-01-01T00:00:00")
        self.write_json(LAYERS, {"flagAllowlist": [], "sizes": [{"module": "cli", "bytes": 9500, "reason": REASON}]})
        self.write_json(SIZES, {"entries": [{"path": "big.rs", "bytes": 39_000, "reason": REASON}]})
        self.write("tool.py", "import os  # noqa: S603 - intentional\nx = 1  # noqa: F401 - re-export\n")
        self.write("lib.rs", '#[expect(\n    clippy::too_many_arguments,\n    reason = "Mirror IPC fields"\n)]\nfn f() {}\n')
        self.write("src/view.tsx", "// eslint-disable-next-line react-hooks/set-state-in-effect -- Reset on open.\nx();\n")
        self.write("src/__tests__/t.ts", "// eslint-disable-next-line no-console -- test only\nconsole.log(1);\n")
        self.commit("Grow the CLI (#11)", "2026-01-02T00:00:00")

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True,
                              text=True).stdout.strip()

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def write_json(self, name, data):
        self.write(name, json.dumps(data))

    def commit(self, message, date):
        self.git("add", "-A")
        env = {**os.environ, "GIT_AUTHOR_NAME": "T", "GIT_AUTHOR_EMAIL": "t@example.invalid",
               "GIT_COMMITTER_NAME": "T", "GIT_COMMITTER_EMAIL": "t@example.invalid",
               "GIT_AUTHOR_DATE": date, "GIT_COMMITTER_DATE": date}
        subprocess.run(["git", "-C", str(self.root), "commit", "-q", "-m", message], check=True, env=env)

    def run_main(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = report.main(list(args), root=self.root)
        return status, out.getvalue(), err.getvalue()

    def facts(self):
        status, _, err = self.run_main("--facts", str(self.out / "facts.json"))
        self.assertEqual(status, 0, err)
        return json.loads((self.out / "facts.json").read_text())

    def analysis_for(self, facts, **changes):
        raised = facts["limitChanges"]["raised"][0]["id"]
        data = {"schemaVersion": 1, "factsId": facts["factsId"], "author": "Test reviewer",
                "verdict": {"status": "watch", "headline": "Mostly fine.", "summary": "One raise to check."},
                "takeaways": [{"action": "Check the CLI raise.", "detail": "It grew by 500 bytes.", "refs": [raised]}],
                "notes": {raised: {"status": "watch", "text": "Grew without a split."}},
                "configRelaxations": [{"language": "Python", "source": "ruff.toml", "scope": "Whole repo",
                                       "relaxed": "Only F, E9 and B", "why": "Correctness only."}]}
        data.update(changes)
        path = self.out / "analysis.json"
        path.write_text(json.dumps(data))
        return path

    def test_facts_measure_limits_sizes_and_lint_from_history(self):
        facts = self.facts()
        limits = facts["limitChanges"]
        self.assertEqual(limits["since"], "2026-01-01")
        self.assertEqual([(item["identity"], item["from"], item["to"], item["pr"], item["subject"])
                          for item in limits["raised"]], [("cli", 9000, 9500, 11, "Grow the CLI")])
        self.assertEqual(limits["lowered"], 1)
        self.assertEqual(facts["oversizedFiles"]["items"][0]["over"], 39_000 - 32_768)
        self.assertEqual(facts["docsOverBudget"]["items"][0]["over"], 7000 - 6 * 1024)
        self.assertEqual(facts["repository"]["url"], "https://github.com/example/project")
        inline = {(item["path"], item["rule"]): item for item in facts["lint"]["inline"]}
        self.assertEqual(set(inline), {("tool.py", "S603"), ("tool.py", "F401"), ("lib.rs", "clippy::too_many_arguments"),
                                       ("src/view.tsx", "react-hooks/set-state-in-effect")})
        self.assertIn("does not enable", inline[("tool.py", "S603")]["inactive"])
        self.assertIsNone(inline[("tool.py", "F401")]["inactive"])
        self.assertEqual(inline[("lib.rs", "clippy::too_many_arguments")]["reason"], "Mirror IPC fields")
        self.assertEqual(facts["lint"]["recorded"], {"total": 2, "files": 1, "byRule": {"B007": 2}})
        self.assertEqual(len(facts["factsId"]), 16)
        self.assertEqual(self.facts()["factsId"], facts["factsId"])

    def test_file_rows_use_the_guide_limit_in_facts_and_review(self):
        rows = json.loads((self.root / BUDGETS).read_text())
        rows["exceptions"].extend([
            {"path": "docs/a.md", "section": "(file)", "bytes": 51_200, "reason": REASON},
            {"path": "docs/fits.md", "section": "(file)", "bytes": 49_152, "reason": REASON},
        ])
        self.write_json(BUDGETS, rows)
        self.commit("Record guide limits (#12)", "2026-01-03T00:00:00")
        rows["exceptions"][0]["bytes"] = 6900
        rows["exceptions"][1]["bytes"] = 52_224
        self.write_json(BUDGETS, rows)
        self.commit("Change whole guide and section separately (#13)", "2026-01-04T00:00:00")
        facts = self.facts()
        items = facts["docsOverBudget"]["items"]
        self.assertEqual([(item["section"], item["bytes"], item["budget"], item["over"]) for item in items], [
            ("(file)", 52_224, 49_152, 3072), ("## A", 6900, 6144, 756),
        ])
        raised = facts["limitChanges"]["raised"]
        self.assertIn(("docs/a.md :: (file)", 51_200, 52_224),
                      [(item["identity"], item["from"], item["to"]) for item in raised])
        html = page.render(facts, None, "missing")
        self.assertIn("lowered 2 times and raised 2 times", html)
        self.assertIn("<b>a.md</b><br><span class='muted small'>(file)</span>", html)
        self.assertIn("51 KB <span class='muted'>/ 48 KB</span>", html)

    def test_facts_report_rust_lint_count_limit_changes(self):
        self.write_json(RUST_LINT, {"entries": [{"path": "src-tauri/src/lib.rs", "lint": "clippy::indexing_slicing",
                                               "count": 2, "reason": REASON}]})
        self.commit("Record changed lint limit (#12)", "2026-01-03T00:00:00")
        changed, = [item for item in self.facts()["limitChanges"]["raised"] if item["kind"] == "Rust lint findings"]
        self.assertEqual((changed["identity"], changed["from"], changed["to"], changed["measure"]),
                         ("src-tauri/src/lib.rs :: clippy::indexing_slicing", 1, 2, "count"))

    def test_facts_report_rust_layers_as_accepted_rows_and_size_changes(self):
        rows = json.loads((self.root / RUST_LAYERS).read_text())
        rows["sizes"][0]["bytes"] = 9100
        self.write_json(RUST_LAYERS, rows)
        self.commit("Record changed outer file size (#12)", "2026-01-03T00:00:00")
        facts = self.facts()
        changed, = [item for item in facts["limitChanges"]["raised"] if item["kind"] == "Rust outer file size"]
        self.assertEqual((changed["identity"], changed["from"], changed["to"], changed["measure"]),
                         ("src/lib.rs", 9000, 9100, "bytes"))
        accepted = {item["registry"]: item["count"] for item in facts["accepted"]}
        self.assertEqual(accepted[f"{RUST_LAYERS}:flagAllowlist"], 1)
        self.assertEqual(accepted[f"{RUST_LAYERS}:sizes"], 1)

    def test_facts_report_frontend_decisions_as_accepted_rows_and_size_changes(self):
        rows = json.loads((self.root / FRONTEND_DECISIONS).read_text())
        rows["sizes"][0]["bytes"] = 9100
        self.write_json(FRONTEND_DECISIONS, rows)
        self.commit("Record changed decision module size (#12)", "2026-01-03T00:00:00")
        facts = self.facts()
        changed, = [item for item in facts["limitChanges"]["raised"]
                    if item["kind"] == "Frontend decision module size"]
        self.assertEqual((changed["registry"], changed["identity"], changed["from"], changed["to"], changed["measure"]),
                         (f"{FRONTEND_DECISIONS}:sizes", PANEL, 9000, 9100, "bytes"))
        accepted = {item["registry"]: item["count"] for item in facts["accepted"]}
        self.assertEqual(accepted[f"{FRONTEND_DECISIONS}:flagAllowlist"], 1)
        self.assertEqual(accepted[f"{FRONTEND_DECISIONS}:sizes"], 1)

    def test_page_without_analysis_shows_measurements_and_a_banner(self):
        status, out, err = self.run_main("--html", str(self.out / "page.html"))
        self.assertEqual(status, 0)
        self.assertIn("analysis missing", out)
        self.assertIn(facts_module.DOC_ANCHOR, err)
        html = (self.out / "page.html").read_text()
        self.assertIn("Analysis not written yet.", html)
        self.assertIn("https://github.com/example/project/pull/11", html)
        self.assertIn("big.rs", html)
        self.assertIn("Not reviewed yet.", html)

    def test_page_with_current_analysis_shows_verdict_notes_and_relaxations(self):
        path = self.analysis_for(self.facts())
        status, out, err = self.run_main("--html", str(self.out / "page.html"), "--analysis", str(path))
        self.assertEqual((status, err), (0, ""))
        self.assertIn("analysis current", out)
        html = (self.out / "page.html").read_text()
        self.assertNotIn("Analysis not written yet.", html)
        for text in ("Mostly fine.", "Check the CLI raise.", "Grew without a split.", "Correctness only.", "Test reviewer"):
            self.assertIn(text, html)

    def test_analysis_for_older_facts_renders_with_a_stale_banner(self):
        path = self.analysis_for(self.facts(), factsId="0000000000000000")
        status, out, err = self.run_main("--html", str(self.out / "page.html"), "--analysis", str(path))
        self.assertEqual(status, 0)
        self.assertIn("analysis stale", out)
        self.assertIn("analysis stale", err)
        html = (self.out / "page.html").read_text()
        self.assertIn("Analysis is out of date.", html)
        self.assertIn("Mostly fine.", html)

    def test_invalid_analysis_names_the_field_to_fix(self):
        facts = self.facts()
        cases = (
            ({"verdict": {"status": "great", "headline": "x", "summary": "y"}}, "analysis.verdict.status"),
            ({"takeaways": []}, "analysis.takeaways"),
            ({"notes": {"limit:nope": {"status": "ok", "text": "x"}}}, "unknown fact id 'limit:nope'"),
            ({"verdict": {"status": "ok", "headline": "x" * 81, "summary": "y"}}, "analysis.verdict.headline"),
            ({"extra": 1}, "unknown extra"),
        )
        for change, expected in cases:
            with self.subTest(expected=expected):
                path = self.analysis_for(facts, **change)
                status, _, err = self.run_main("--html", str(self.out / "page.html"), "--analysis", str(path))
                self.assertEqual(status, 1)
                self.assertIn(expected, err)
        (self.out / "analysis.json").write_text("{")
        status, _, err = self.run_main("--html", str(self.out / "page.html"), "--analysis", str(self.out / "analysis.json"))
        self.assertEqual(status, 1)
        self.assertIn("malformed JSON", err)

    def test_outputs_inside_the_checkout_and_bad_combinations_are_refused(self):
        status, _, err = self.run_main("--html", str(self.root / "page.html"))
        self.assertEqual(status, 1)
        self.assertIn("write outside the checkout", err)
        self.assertFalse((self.root / "page.html").exists())
        for args in (("--analysis", "a.json"), ("--facts", str(self.out / "f.json"), "--json")):
            with self.subTest(args=args), contextlib.redirect_stderr(io.StringIO()), self.assertRaises(SystemExit):
                report.main(list(args), root=self.root)

    def test_html_escapes_text_from_the_repository(self):
        facts = self.facts()
        facts["oversizedFiles"]["items"][0]["path"] = "src/<script>alert(1)</script>.rs"
        html = page.render(facts, None, "missing")
        self.assertNotIn("<script>alert", html)
        self.assertIn("&lt;script&gt;", html)

    def test_directives_report_rule_and_reason_per_language(self):
        found = suppressions.directives("a.rs", "#![allow(dead_code, unused)]\nfn f() {}\n")
        self.assertEqual([(item["type"], item["rule"], item["reason"]) for item in found],
                         [("rust allow", "dead_code unused", "")])
        found = suppressions.directives("a.py", "if x:  # pragma: no cover - argparse owns it\n    pass\n")
        self.assertEqual([(item["type"], item["reason"]) for item in found], [("pragma: no cover", "argparse owns it")])

    def test_analysis_validation_accepts_empty_notes_and_relaxations(self):
        facts = self.facts()
        data = json.loads(self.analysis_for(facts, notes={}, configRelaxations=[]).read_text())
        self.assertEqual(analysis.validate(data, facts)["configRelaxations"], [])


if __name__ == "__main__":
    unittest.main()
