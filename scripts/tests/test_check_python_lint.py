from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import check_python_lint as lint

ROOT = Path(__file__).resolve().parents[2]


def diagnostic(path="sample.py", code="F821"):
    return {"filename": path, "code": code, "message": "Undefined name `example`",
            "location": {"row": 1, "column": 7}}


class TestPythonLint(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        self.git("init", "-q")
        self.write("sample.py", "pass\n")
        self.write(lint.CONFIG, "")
        self.pin = (ROOT / lint.PIN_FILE).read_text()
        self.version = self.pin.split("ruff==", 1)[1].strip()
        self.write(lint.PIN_FILE, self.pin)
        self.manifest()

    def git(self, *args):
        subprocess.run(["git", "-C", str(self.root), *args], check=True, capture_output=True)

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)

    def entry(self, **overrides):
        return {"path": "sample.py", "rule": "F821", "count": 1,
                "reason": "Existing unresolved name in the fixture", **overrides}

    def manifest(self, *entries, **overrides):
        data = {"schemaVersion": 1, "ruff": self.version, "entries": list(entries), **overrides}
        self.write(lint.MANIFEST, json.dumps(data))

    def invoke(self, items=(), *, checkout=None, version=None, scan=None, args=()):
        version = version or subprocess.CompletedProcess([], 0, f"ruff {self.version}\n", "")
        scan = scan or subprocess.CompletedProcess([], int(bool(items)), json.dumps(list(items)), "")
        stdout, stderr = io.StringIO(), io.StringIO()
        with (patch.object(lint, "ruff", side_effect=[version, scan]) as tool,
              redirect_stdout(stdout), redirect_stderr(stderr)):
            status = lint.main(["--root", str(checkout or self.root), *args])
        return status, stdout.getvalue(), stderr.getvalue(), tool.call_args_list

    def assert_refusal(self, result, text):
        status, _output, error, _calls = result
        self.assertEqual(status, 1, error)
        self.assertIn(text, error)

    def test_check_passes_with_clean_tree_and_exact_records(self):
        status, _, error, calls = self.invoke()
        self.assertEqual((status, error), (0, ""))
        self.assertEqual(calls[0].args, (self.root, "--version"))
        self.assertEqual(calls[1].args[calls[1].args.index("--") + 1:], ("sample.py",))
        self.manifest(self.entry())
        status, _, error, _ = self.invoke([diagnostic(str(self.root / "sample.py"))])
        self.assertEqual((status, error), (0, ""))

    def test_current_repository_manifest_with_stubbed_findings(self):
        entries = json.loads((ROOT / lint.MANIFEST).read_text())["entries"]
        findings = [diagnostic(entry["path"], entry["rule"]) for entry in entries for _ in range(entry["count"])]
        status, _output, error, _ = self.invoke(findings, checkout=ROOT)
        self.assertEqual(status, 0, error)

    def test_operator_wording(self):
        cases = (
            (None, 1, "new violation"),
            (1, 2, "grew"),
            (2, 1, "lower the record to 1"),
            (1, 0, "remove the entry"),
        )
        for record, count, text in cases:
            with self.subTest(record=record, count=count):
                self.manifest(*(self.entry(count=record),) if record is not None else ())
                status, output, error, _ = self.invoke([diagnostic()] * count)
                self.assertEqual((status, error), (3, ""))
                self.assertIn(text, output)
                if count > (record or 0):
                    findings = [line.split(maxsplit=2)[:2] for line in output.splitlines() if line.startswith("sample.py:")]
                    self.assertEqual(findings, [["sample.py:1:7", "F821"]] * count)
                self.manifest(*(self.entry(count=count),) if count else ())
                self.assertEqual(self.invoke([diagnostic()] * count)[0], 0)

    def test_invalid_manifest(self):
        for overrides, text in (({"schemaVersion": True}, "invalid"), ({"ruff": "0.0.0"}, "must match"),
                                ({"extra": 1}, "invalid")):
            with self.subTest(overrides=overrides):
                self.manifest(**overrides)
                self.assert_refusal(self.invoke(), text)
        for overrides in ({"count": True}, {"count": 0}, {"count": 1.0}, {"reason": " "}, {"extra": 1},
                          {"rule": "B905"}, {"path": "notes.txt"}):
            with self.subTest(overrides=overrides):
                self.manifest(self.entry(**overrides))
                self.assert_refusal(self.invoke(), "malformed entry")
        self.manifest(self.entry(), self.entry())
        self.assert_refusal(self.invoke(), "duplicate entry")
        self.manifest(self.entry(rule="F841"), self.entry())
        self.assert_refusal(self.invoke(), "sorted by path, then rule")
        self.write(lint.MANIFEST, '{"entries": [], "entries": []}')
        self.assert_refusal(self.invoke(), "duplicate JSON key")
        self.write(lint.MANIFEST, "{")
        self.assert_refusal(self.invoke(), "Expecting property name")

    def test_renamed_manifest_path_reports_stale_and_new_but_refuses_invalid_path(self):
        self.manifest(self.entry())
        (self.root / "sample.py").rename(self.root / "renamed.py")
        result = self.invoke([diagnostic("renamed.py")])
        self.assert_refusal(result, "outside the Git Python inventory")
        self.assertIn("stale: sample.py F821", result[1])
        self.assertIn("renamed.py:1:7 F821", result[1])

    def test_git_inventory_includes_tracked_and_unignored_untracked_only(self):
        self.git("add", "sample.py")
        self.write(".gitignore", "sample.py\nignored.py\n")
        self.write("ignored.py", "pass\n")
        self.write("nested/- new.py", "pass\n")
        status, _output, error, calls = self.invoke()
        self.assertEqual(status, 0, error)
        command = calls[1].args
        self.assertEqual(command[command.index("--") + 1:], ("nested/- new.py", "sample.py"))
        self.assertIn("--ignore-noqa", command)
        self.assertIn("--no-fix", command)

    def test_missing_and_symlink_inventory_inputs_refused(self):
        self.git("add", "sample.py")
        (self.root / "sample.py").unlink()
        self.assert_refusal(self.invoke(), "missing/nonregular input: sample.py")
        self.write("real.py", "pass\n")
        (self.root / "sample.py").symlink_to(self.root / "real.py")
        self.assert_refusal(self.invoke(), "symlink input refused: sample.py")

    def test_invalid_pin_and_missing_or_wrong_ruff(self):
        for result, text in ((subprocess.CompletedProcess([], 1, "", "No module named ruff"), "Ruff unavailable"),
                             (subprocess.CompletedProcess([], 0, "ruff 0.0.0\n", ""), "version mismatch")):
            with self.subTest(text=text):
                outcome = self.invoke(version=result)
                self.assert_refusal(outcome, text)
                self.assertIn("docs/contributor-setup.md#prepare-a-checkout", outcome[2])
                self.assertEqual(len(outcome[3]), 1)
        self.write(lint.PIN_FILE, self.pin * 2)
        self.assert_refusal(self.invoke(), "invalid Ruff pin")

    def test_new_rules_are_reported_as_violations_instead_of_refusals(self):
        for code in (
            "S102", "S103", "S104", "S108", "S113", "S202", "S301", "S306",
            "S307", "S323", "S501", "S506", "S602", "S604", "S605", "S701",
            "RUF100", "PGH004", "C901",
        ):
            with self.subTest(code=code):
                status, output, error, _ = self.invoke([diagnostic(code=code)])
                self.assertEqual((status, error), (3, ""))
                finding, = [line.split(maxsplit=2)[:2] for line in output.splitlines() if line.startswith("sample.py:")]
                self.assertEqual(finding, ["sample.py:1:7", code])

    def test_invalid_or_incomplete_scanner_results(self):
        self.assert_refusal(self.invoke(scan=subprocess.CompletedProcess([], 2, "", "error")), "scan incomplete")
        self.assert_refusal(self.invoke(scan=subprocess.CompletedProcess([], 1, "[]", "")), "do not agree")
        self.assert_refusal(self.invoke(scan=subprocess.CompletedProcess([], 0, "[]", "I/O warning")), "scan incomplete")
        self.assert_refusal(self.invoke(scan=subprocess.CompletedProcess([], 0, "", "")), "Expecting value")
        self.assert_refusal(self.invoke([diagnostic("unknown.py")]), "outside the Python inventory")
        self.assert_refusal(self.invoke([{"filename": "sample.py", "code": "F821"}]), "malformed Ruff finding")
        for code in ("invalid-syntax", "E999", "B904", "B905", "I001", "S603", "S324", "RUF101", "PGH003", "C902"):
            with self.subTest(code=code):
                text = "could not parse" if code in ("invalid-syntax", "E999") else "unselected rule"
                self.assert_refusal(self.invoke([diagnostic(code=code)]), text)

    def test_candidates_are_read_only(self):
        manifest = self.root / lint.MANIFEST
        original = manifest.read_bytes()
        status, output, error, _ = self.invoke([diagnostic()] * 2, args=("--candidates",))
        self.assertEqual((status, error), (0, ""))
        self.assertEqual(json.loads(output), {"schemaVersion": 1, "ruff": self.version,
                                             "entries": [self.entry(count=2, reason="")]})
        self.assertEqual(manifest.read_bytes(), original)
