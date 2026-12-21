import contextlib
import io
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest

from scripts import guardrail_exceptions as report
from scripts import guardrail_suppressions as suppressions

LAYERS = "tools/pivan-harness/harness-layers.json"
BUDGETS = "docs/doc-budgets.json"
SIZES = "scripts/production-file-sizes.json"
DEAD = "scripts/python-dead-code.json"
LINT = "scripts/python-lint.json"
RUST_LINT = "scripts/rust-lint.json"
RUST_LAYERS = "src-tauri/rust-layers.json"
SCRIPT_ENROLLMENT = "scripts/script-test-enrollment-exceptions.json"
FRONTEND_DECISIONS = "frontend-tooling/frontend-decisions.json"
PANEL = "src/features/sample/ui/Panel.tsx"
SPECIFIC = "Existing parser keeps its grammar tables together."


def why(subject):
    return f"Existing {subject} keeps its grammar tables together."


def size_row(path, size=40_000, reason=None):
    return {"path": path, "bytes": size, "reason": reason if reason is not None else why(path)}


class GuardrailExceptions(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.git("init", "-q")
        self.git("config", "user.email", "test@example.invalid")
        self.git("config", "user.name", "Test")
        self.write_json(LAYERS, {"flagAllowlist": [{"flag": "domainInside", "module": "cli", "reason": why("flag")}],
                                 "sizes": [{"module": "cli", "bytes": 9000, "reason": why("cli")}]})
        self.write_json(BUDGETS, {"procedurePrompts": [{"path": "p.md", "reason": why("prompt")}],
                                  "exceptions": [{"path": "a.md", "section": "## A", "bytes": 7000, "reason": why("a")},
                                                 {"path": "b.md", "bytes": 9000, "reason": why("b")}]})
        self.write_json(SIZES, {"entries": [size_row("big.rs")]})
        self.write_json(DEAD, {"entries": [
            {"fingerprint": "f" * 64, "kind": "function", "path": "x.py", "symbol": "hook", "reason": why("x")},
            {"fingerprint": "f" * 64, "kind": "function", "path": "y.py", "symbol": "hook", "reason": why("y")}]})
        self.write_json(LINT, {"entries": [{"path": "x.py", "rule": "B007", "count": 1, "reason": SPECIFIC}]})
        self.write_json(RUST_LINT, {"entries": [{"path": "src-tauri/src/lib.rs", "lint": "clippy::indexing_slicing",
                                               "count": 1, "reason": SPECIFIC}]})
        self.write_json(SCRIPT_ENROLLMENT, {"entries": [{"path": "scripts/test-prepared-runtime.mjs", "reason": why("runtime")}]})
        self.write_json(RUST_LAYERS, {"flagAllowlist": [{"flag": "domainInside", "path": "src/lib.rs", "reason": SPECIFIC}],
                                     "sizes": [size_row("src/lib.rs")]})
        self.write_json(FRONTEND_DECISIONS, {
            "flagAllowlist": [{"flag": "rulesInside", "path": PANEL, "reason": SPECIFIC}],
            "sizes": [size_row(PANEL, 9000)],
        })

    def git(self, *args):
        return subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True,
                              text=True).stdout.strip()

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content, encoding="utf-8")

    def write_json(self, name, data):
        self.write(name, json.dumps(data))

    def commit(self, message="change", date="2026-01-01T00:00:00"):
        self.git("add", "-A")
        subprocess.run(["git", "-C", str(self.root), "commit", "-q", "-m", message], check=True,
                       env={**os.environ, "GIT_COMMITTER_DATE": date, "GIT_AUTHOR_DATE": date})
        return self.git("rev-parse", "HEAD")

    def run_report(self, *args):
        out, err = io.StringIO(), io.StringIO()
        with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
            status = report.main(list(args), root=self.root)
        return status, out.getvalue(), err.getvalue()

    def json_report(self, *args):
        status, out, err = self.run_report("--json", *args)
        self.assertEqual(status, 0, err)
        return json.loads(out)

    def registry(self, data, file, name):
        return next(item for item in data["registries"] if item["file"] == file and item["list"] == name)

    def test_counts_every_registry_and_names_uncovered_sources(self):
        self.commit()
        data = self.json_report()
        counts = {(item["file"], item["list"]): item["count"] for item in data["registries"]}
        self.assertEqual(counts, {(LAYERS, "flagAllowlist"): 1, (LAYERS, "sizes"): 1, (BUDGETS, "exceptions"): 2,
                                  (BUDGETS, "procedurePrompts"): 1, (SIZES, "entries"): 1, (DEAD, "entries"): 2,
                                  (LINT, "entries"): 1, (RUST_LINT, "entries"): 1, (SCRIPT_ENROLLMENT, "entries"): 1,
                                  (RUST_LAYERS, "flagAllowlist"): 1, (RUST_LAYERS, "sizes"): 1,
                                  (FRONTEND_DECISIONS, "flagAllowlist"): 1, (FRONTEND_DECISIONS, "sizes"): 1})
        self.assertIsNone(data["ref"])
        self.assertIsNone(self.registry(data, SIZES, "entries")["netDelta"])
        self.assertIn("eslint.config.mjs", [item["source"] for item in data["uncovered"]])
        status, text, _ = self.run_report()
        self.assertEqual(status, 0)
        self.assertTrue(text.startswith("Guardrail exceptions: 15 registry rows in 13 lists\n"))
        self.assertIn([f"{RUST_LINT}:entries", "1"], [line.split() for line in text.splitlines()])
        self.assertIn("Not read by this report", text)

    def test_second_rust_flag_for_the_same_file_has_its_own_identity(self):
        base = self.commit()
        rows = json.loads((self.root / RUST_LAYERS).read_text())
        rows["flagAllowlist"].append({"flag": "transportInside", "path": "src/lib.rs", "reason": SPECIFIC})
        self.write_json(RUST_LAYERS, rows)
        data = self.json_report("--since", base)
        allowances = self.registry(data, RUST_LAYERS, "flagAllowlist")
        self.assertEqual([row["identity"] for row in allowances["added"]], ["transportInside :: src/lib.rs"])
        self.assertEqual(self.registry(data, RUST_LAYERS, "sizes")["netDelta"], 0)

    def test_frontend_decision_identities_and_weak_reasons(self):
        base = self.commit()
        rows = json.loads((self.root / FRONTEND_DECISIONS).read_text())
        rows["flagAllowlist"].append({"flag": "workflowInside", "path": PANEL, "reason": "legacy"})
        rows["sizes"][0]["reason"] = "TODO determine the size rationale"
        self.write_json(FRONTEND_DECISIONS, rows)
        data = self.json_report("--since", base)
        allowances = self.registry(data, FRONTEND_DECISIONS, "flagAllowlist")
        self.assertEqual([row["identity"] for row in allowances["added"]], [f"workflowInside :: {PANEL}"])
        sizes = self.registry(data, FRONTEND_DECISIONS, "sizes")
        self.assertEqual([row["identity"] for row in sizes["changed"]], [PANEL])
        weak = {(row["registry"], row["identity"]): row["problem"] for row in data["weakRows"]}
        self.assertEqual(weak[(f"{FRONTEND_DECISIONS}:flagAllowlist", f"workflowInside :: {PANEL}")],
                         "generic reason: 'legacy'")
        self.assertIn("generic reason", weak[(f"{FRONTEND_DECISIONS}:sizes", PANEL)])

    def test_since_reports_added_removed_and_changed_rows_with_net_delta(self):
        base = self.commit()
        self.write_json(SIZES, {"entries": [size_row("big.rs", 39_000), size_row("new.ts"), size_row("other.py")]})
        self.write_json(LINT, {"entries": []})
        data = self.json_report("--since", base)
        sizes = self.registry(data, SIZES, "entries")
        self.assertEqual([item["identity"] for item in sizes["added"]], ["new.ts", "other.py"])
        self.assertEqual(sizes["changed"], [{"identity": "big.rs", "fields": {"bytes": [40_000, 39_000]}}])
        self.assertEqual(sizes["netDelta"], 2)
        lint = self.registry(data, LINT, "entries")
        self.assertEqual([item["identity"] for item in lint["removed"]], ["x.py :: B007"])
        self.assertEqual(lint["netDelta"], -1)
        self.assertEqual(self.registry(data, DEAD, "entries")["netDelta"], 0)
        _, text, _ = self.run_report("--since", base)
        self.assertIn(f"since {base}: +2 -1 ~1, net +1", text.splitlines()[0])
        self.assertIn(f"  + {SIZES}:entries  new.ts", text)
        self.assertIn(f"  - {LINT}:entries  x.py :: B007", text)
        self.assertIn(f"  ~ {SIZES}:entries  big.rs  (bytes 40000 -> 39000)", text)

    def test_since_separates_byte_raises_from_lowers_and_keeps_old_and_new_sizes(self):
        manifest = json.loads((self.root / BUDGETS).read_text())
        manifest["exceptions"].append({"path": "a.md", "section": "(file)", "bytes": 50_000, "reason": SPECIFIC})
        self.write_json(BUDGETS, manifest)
        base = self.commit()
        manifest["exceptions"][0]["bytes"] = 6900
        manifest["exceptions"][2]["bytes"] = 51_000
        self.write_json(BUDGETS, manifest)
        result = self.registry(self.json_report("--since", base), BUDGETS, "exceptions")
        self.assertEqual(result["added"], [])
        self.assertEqual(result["changed"], [
            {"identity": "a.md :: ## A", "fields": {"bytes": [7000, 6900]}},
            {"identity": "a.md :: (file)", "fields": {"bytes": [50_000, 51_000]}},
        ])
        status, text, _ = self.run_report("--since", base)
        self.assertEqual(status, 0)
        self.assertIn("byte limits: 1 raised, 1 lowered", text.splitlines()[0])
        self.assertIn("a.md :: (file)  (bytes 50000 -> 51000)", text)

    def test_optional_identity_fields_and_shared_fingerprints_stay_distinct(self):
        base = self.commit()
        self.write_json(BUDGETS, {"procedurePrompts": [{"path": "p.md", "reason": SPECIFIC}],
                                  "exceptions": [{"path": "a.md", "section": "## A", "bytes": 7000, "reason": SPECIFIC},
                                                 {"path": "a.md", "bytes": 9000, "reason": SPECIFIC},
                                                 {"path": "b.md", "bytes": 9000, "reason": SPECIFIC}]})
        data = self.json_report("--since", base)
        budgets = self.registry(data, BUDGETS, "exceptions")
        self.assertEqual([item["identity"] for item in budgets["added"]], ["a.md"])
        self.assertEqual(budgets["removed"], [])
        self.assertEqual(self.registry(data, DEAD, "entries")["count"], 2)

    def test_registry_or_list_missing_at_ref_counts_current_rows_as_added(self):
        self.git("add", LINT)
        self.git("commit", "-q", "-m", "only the lint registry")
        base = self.git("rev-parse", "HEAD")
        data = self.json_report("--since", base)
        sizes = self.registry(data, SIZES, "entries")
        self.assertEqual(([item["identity"] for item in sizes["added"]], sizes["netDelta"]), (["big.rs"], 1))
        self.assertEqual(self.registry(data, LINT, "entries")["netDelta"], 0)
        self.write_json(LAYERS, {"sizes": [{"module": "cli", "bytes": 9000, "reason": SPECIFIC}]})
        older = self.commit("older schema without flagAllowlist")
        self.write_json(LAYERS, {"flagAllowlist": [{"flag": "domainInside", "module": "cli", "reason": SPECIFIC}],
                                 "sizes": [{"module": "cli", "bytes": 9000, "reason": SPECIFIC}]})
        data = self.json_report("--since", older)
        self.assertEqual(self.registry(data, LAYERS, "flagAllowlist")["netDelta"], 1)
        self.assertEqual(self.registry(data, LAYERS, "sizes")["netDelta"], 0)

    def test_weak_reasons_flag_missing_generic_short_and_repeated_rows(self):
        repeated = "Size when the ratchet began."
        self.write_json(SIZES, {"entries": [size_row("empty.rs", reason="   "), size_row("legacy.rs", reason="Legacy."),
                                            size_row("todo.rs", reason="TODO split this parser module later"),
                                            size_row("short.rs", reason="Big parser."), size_row("fine.rs")]})
        self.write_json(LAYERS, {"flagAllowlist": [], "sizes": [{"module": f"m{index}", "bytes": 1, "reason": repeated}
                                                                for index in range(report.REPEATED_REASON_ROWS)]})
        long_reason = "ctypes declaration consumed by ctypes on every native invocation of this helper."
        self.write_json(LINT, {"entries": [{"path": f"l{index}.py", "rule": "B007", "count": 1, "reason": long_reason}
                                           for index in range(report.REPEATED_REASON_ROWS)]})
        problems = {item["identity"]: item["problem"] for item in self.json_report()["weakRows"]}
        self.assertEqual(problems["empty.rs"], "missing reason")
        self.assertTrue(problems["legacy.rs"].startswith("generic reason"))
        self.assertTrue(problems["todo.rs"].startswith("generic reason"))
        self.assertTrue(problems["short.rs"].startswith("short reason"))
        self.assertTrue(problems["m0"].startswith(f"repeated reason ({report.REPEATED_REASON_ROWS} rows)"))
        self.assertNotIn("fine.rs", problems)
        self.assertNotIn("l0.py :: B007", problems)
        _, text, _ = self.run_report()
        self.assertIn(f"{LAYERS}:sizes  {report.REPEATED_REASON_ROWS} rows: repeated reason", text)

    def test_oldest_rows_use_first_commit_that_introduced_each_identity(self):
        first = self.commit("first", "2025-03-04T00:00:00")
        self.write_json(SIZES, {"entries": [size_row("big.rs", 39_000), size_row("new.ts")]})
        self.commit("second", "2025-06-07T00:00:00")
        self.write_json(LINT, {"entries": [{"path": "x.py", "rule": "B007", "count": 1, "reason": SPECIFIC},
                                           {"path": "z.py", "rule": "F841", "count": 1, "reason": SPECIFIC}]})
        oldest = self.json_report("--oldest", "100")["oldest"]
        by_identity = {(item["registry"], item["identity"]): item for item in oldest}
        self.assertEqual(by_identity[(f"{SIZES}:entries", "big.rs")]["date"], "2025-03-04")
        self.assertEqual(by_identity[(f"{SIZES}:entries", "big.rs")]["firstCommit"], first[:12])
        self.assertEqual(by_identity[(f"{SIZES}:entries", "new.ts")]["date"], "2025-06-07")
        self.assertIsNone(by_identity[(f"{LINT}:entries", "z.py :: F841")]["date"])
        self.assertEqual(oldest[-1]["identity"], "z.py :: F841")
        self.assertEqual(len(self.json_report("--oldest", "2")["oldest"]), 2)
        self.assertEqual(self.json_report("--oldest", "0")["oldest"], [])

    def test_suppressions_count_directives_by_type_and_file_with_delta(self):
        self.write("src/a.ts", "// eslint-disable-next-line no-console -- why\nconsole.log(1);\n"
                               "// @ts-ignore\nconst a = 1;\n// @ts-expect-error\nconst b = 2;\n"
                               "const text = '// eslint-disable';\n")
        self.write("src/b.tsx", "/* eslint-disable react/no-danger */\nexport const B = () => <div/>;\n")
        self.write("tool.py", "import os  # noqa: F401\nx = 1  # type: ignore\nif x:  # pragma: no cover\n    pass\n"
                              "s = '# noqa'\n")
        self.write("lib.rs", "#![allow(dead_code)]\n#[allow(unused)]\nfn f() {}\nconst S: &str = \"#[allow(x)]\";\n")
        base = self.commit()
        self.write("tool.py", "x = 1\n")
        self.write("src/c.ts", "// eslint-disable-next-line\nlet c = 1;\n")
        data = self.json_report("--since", base)["suppressions"]
        self.assertEqual(data["byType"], {"eslint-disable": 3, "@ts-ignore": 1, "@ts-expect-error": 1, "noqa": 0,
                                          "type: ignore": 0, "pragma: no cover": 0, "rust allow": 2,
                                          "rust expect": 0})
        self.assertEqual(data["byFile"]["src/a.ts"], {"eslint-disable": 1, "@ts-ignore": 1, "@ts-expect-error": 1})
        self.assertNotIn("tool.py", data["byFile"])
        self.assertEqual(data["delta"]["byType"]["noqa"], -1)
        self.assertEqual(data["delta"]["byType"]["eslint-disable"], 1)
        self.assertEqual(data["delta"]["byFile"]["tool.py"], {"noqa": -1, "type: ignore": -1, "pragma: no cover": -1})
        self.assertEqual(data["delta"]["byFile"]["src/c.ts"], {"eslint-disable": 1})
        _, text, _ = self.run_report("--since", base)
        self.assertIn("tool.py: none now", text)
        self.assertIsNone(self.json_report()["suppressions"]["delta"])

    def test_unparseable_source_is_listed_not_fatal(self):
        self.write("broken.py", "def f(:\n    pass  # noqa\n")
        self.commit()
        data = self.json_report()["suppressions"]
        self.assertEqual(data["unscanned"], ["broken.py"])

    def test_operator_wording(self):
        self.commit()
        for case, action in (
            ("ref", "unknown Git ref 'no-such-ref'"),
            ("json", f"{SIZES}: malformed JSON"),
            ("row", f"{SIZES}: entries row 1 lacks string path"),
            ("missing-registry", "cannot read"),
            ("not-a-checkout", "not a Git checkout"),
        ):
            with self.subTest(case=case):
                if case == "ref":
                    status, out, err = self.run_report("--since", "no-such-ref")
                elif case == "not-a-checkout":
                    with tempfile.TemporaryDirectory() as empty:
                        stdout, stderr = io.StringIO(), io.StringIO()
                        with contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
                            status = report.main([], root=Path(empty))
                        out, err = stdout.getvalue(), stderr.getvalue()
                else:
                    if case == "json":
                        self.write(SIZES, "{")
                    elif case == "row":
                        self.write_json(SIZES, {"entries": [{"bytes": 1}]})
                    else:
                        self.write_json(SIZES, {"entries": []})
                        (self.root / LINT).unlink()
                    status, out, err = self.run_report()
                self.assertEqual((status, out), (1, ""))
                line, = err.splitlines()
                self.assertIn(action, line)

    def test_report_never_changes_the_checkout(self):
        base = self.commit()
        self.write("src/a.ts", "// @ts-ignore\nconst a = 1;\n")
        self.git("add", "src/a.ts")
        before = (self.git("status", "--porcelain"), self.git("rev-parse", "HEAD"), self.git("stash", "list"))
        self.json_report("--since", base)
        self.run_report()
        self.assertEqual((self.git("status", "--porcelain"), self.git("rev-parse", "HEAD"),
                          self.git("stash", "list")), before)

    def test_directives_ignore_unsupported_languages(self):
        self.assertEqual(suppressions.directives("notes.md", "# noqa\n"), [])


if __name__ == "__main__":
    unittest.main()
