from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch

from scripts import check_rust_lint as lint

RATCHETED = "clippy::indexing_slicing"
OTHER = "clippy::map_err_ignore"
SOURCE = "src-tauri/src/lib.rs"
SECOND = "src-tauri/src/new.rs"
FINISHED = {"reason": "build-finished", "success": True}
VERSION = "clippy 0.1.100 (20ddd01716 2026-11-25)\n"
RUSTC = "rustc 1.100.1\ncommit-hash: 20ddd01716a87c0fcf06ae4752d85a4abc15bcdf\nrelease: 1.100.1\n"


def row(path=SOURCE, code=RATCHETED, count=1, **fields):
    return {"path": path, "lint": code, "count": count, "reason": "Existing checked source debt", **fields}


def span(path="src/lib.rs", start=10, **fields):
    return {"file_name": path, "byte_start": start, "byte_end": start + 5, "is_primary": True, **fields}


class RustLintTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name).resolve()
        for path in (SOURCE, SECOND):
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.touch()
        self.pin = self.root / lint.PIN_FILE
        self.pin.write_text('[toolchain]\nchannel = "1.100.1"\n', encoding="utf-8")
        self.table = self.root / lint.WORKSPACE / "Cargo.toml"
        self.table.write_text('[workspace.lints.clippy]\nunwrap_used = "deny"\n'
                              'map_err_ignore = "warn"\nindexing_slicing = "warn" # Ratcheted\n'
                              '[other]\nunknown = "warn"\n', encoding="utf-8")
        self.manifest = self.root / lint.MANIFEST
        self.manifest.parent.mkdir()
        self.write_rows(row())
        self.cargo = subprocess.CompletedProcess([], 0, "", "")
        self.rustc_version = RUSTC
        self.clippy_version = VERSION
        self.inventory = SOURCE + "\0" + SECOND + "\0"
        self.argv = []

    def write_rows(self, *rows, **fields):
        self.manifest.write_text(json.dumps({"schemaVersion": 1, "clippy": "0.1.100",
                                            "entries": rows, **fields}), encoding="utf-8")

    def diagnostic(self, *spans, level="warning", code=RATCHETED, target=SOURCE, package="member"):
        return {"reason": "compiler-message", "package_id": package, "target": {"src_path": str(self.root / target)},
                "message": {"level": level, "code": {"code": code}, "spans": spans,
                            "rendered": "Rendered compiler finding\n"}}

    def set_output(self, *events, success=True, finish=True, stderr=""):
        finished = [{**FINISHED, "success": success}] if finish else []
        stdout = "\n".join(json.dumps(event) for event in [*events, *finished])
        self.cargo = subprocess.CompletedProcess([], 0 if success else 101, stdout, stderr)

    def fake_command(self, cwd, executable, *args):
        if executable == "cargo":
            if args[0] == "metadata":
                return subprocess.CompletedProcess([], 0, '{"workspace_members":["member"]}', "")
            self.argv.append((cwd, args))
            return self.cargo
        stdout = {"git": self.inventory, "rustc": self.rustc_version, "clippy-driver": self.clippy_version}
        return subprocess.CompletedProcess([], 0, stdout[executable], "")

    def invoke(self, *, platform="darwin", candidates=False):
        out, err = io.StringIO(), io.StringIO()
        with patch.object(lint, "command", self.fake_command), patch.object(lint.sys, "platform", platform), \
                patch.object(lint, "__file__", str(self.root / "scripts/check_rust_lint.py")), \
                redirect_stdout(out), redirect_stderr(err):
            status = lint.main(["--candidates"] if candidates else [])
        return status, out.getvalue(), err.getvalue()

    def test_exact_count_deduplicates_test_and_regular_targets(self):
        self.set_output(self.diagnostic(span()), self.diagnostic(span(str(self.root / SOURCE))))
        status, out, err = self.invoke()
        self.assertEqual((status, err), (0, ""))
        self.assertIn("1 rows, 1 findings", out)
        self.assertEqual(self.argv, [(self.root / "src-tauri", (
            "clippy", "--workspace", "--all-targets", "--message-format=json", "--color", "never",
            "--", "-D", "warnings", "--force-warn", RATCHETED, "--force-warn", OTHER,
        ))])

    def test_new_grown_and_stale_counts(self):
        for findings, reason in (([self.diagnostic(span("src/new.rs"))], "new violation"),
                                 ([self.diagnostic(span(), span(start=30))], "grew"),
                                 ([], "stale")):
            with self.subTest(reason=reason):
                self.set_output(*findings)
                status, out, err = self.invoke()
                self.assertEqual((status, err), (3, ""))
                self.assertIn(reason, out)
        self.write_rows(row(count=2))
        self.set_output(self.diagnostic(span()))
        self.assertIn("stale", self.invoke()[1])

    def test_platform_counts_apply_including_zero(self):
        self.write_rows(row(count=2, platforms={"macos": 2, "linux": 0}))
        self.set_output(self.diagnostic(span(), span(start=30)))
        self.assertEqual(self.invoke()[0], 0)
        self.assertIn("grew", self.invoke(platform="linux")[1])
        self.set_output()
        self.assertEqual(self.invoke(platform="linux")[0], 0)
        self.assertIn("stale", self.invoke()[1])

    def test_bad_rows_refuse_before_cargo(self):
        no_reason = row()
        del no_reason["reason"]
        cases = [((row(), row()), "duplicate baseline row"),
                 ((row(reason="  "),), "missing reason"), ((no_reason,), "missing reason"),
                 ((row(count=True),), "malformed baseline row"),
                 ((row(path="src-tauri/../src/lib.rs"),), "malformed baseline path"),
                 ((row(path="src-tauri/src/*.rs"),), "malformed baseline path"),
                 ((row(path="src-tauri/src/renamed.rs"),), "stale baseline row: missing"),
                 ((row(code="clippy::unwrap_used"),), "not ratcheted"),
                 ((row(path=SECOND), row()), "must be sorted"),
                 ((row(platforms={"macos": 1, "linux": 1}),), "malformed platform counts"),
                 ((row(platforms={"macos": 2, "linux": 0}),), "malformed platform counts"),
                 ((row(platforms={"macos": True, "linux": 0}),), "malformed platform counts"),
                 ((row(platforms={"macos": 1}),), "malformed platform counts")]
        for rows, reason in cases:
            with self.subTest(rows=rows):
                self.write_rows(*rows)
                status, _, error = self.invoke()
                self.assertEqual(status, 1)
                self.assertIn(reason, error)
        self.assertEqual(self.argv, [])

    def test_deleted_git_listed_source_refuses(self):
        (self.root / SOURCE).unlink()
        self.assertIn("stale baseline row: missing", self.invoke()[2])

    def test_duplicate_json_keys_and_schema_refuse(self):
        self.manifest.write_text('{"schemaVersion":1,"schemaVersion":1}', encoding="utf-8")
        self.assertIn("duplicate JSON key", self.invoke()[2])
        self.write_rows(row(), schemaVersion=True)
        self.assertIn("malformed scripts/rust-lint.json", self.invoke()[2])

    def test_version_disagreement_refuses_before_cargo(self):
        self.clippy_version = VERSION.replace("0.1.100", "0.1.99")
        self.assertIn("Clippy version mismatch", self.invoke()[2])
        self.clippy_version = VERSION.replace("20ddd01716", "1234567890")
        self.assertIn("Clippy version mismatch", self.invoke()[2])
        self.clippy_version = VERSION
        self.rustc_version = RUSTC.replace("1.100.1", "1.100.0")
        self.assertIn("Clippy version mismatch", self.invoke()[2])
        self.rustc_version = RUSTC
        self.write_rows(row(), clippy="0.1.99")
        self.assertIn("version in scripts/rust-lint.json", self.invoke()[2])
        self.assertEqual(self.argv, [])

    def test_unexpected_diagnostics_refuse_and_render(self):
        cases = [self.diagnostic(span(), level="error"),
                 self.diagnostic(span(), code="unused_imports"),
                 self.diagnostic(span("/registry/dependency.rs")),
                 self.diagnostic(span("target/debug/generated.rs")),
                 self.diagnostic(span(), target="/dependency/lib.rs"),
                 self.diagnostic(span(), package="non-member-dependency"),
                 self.diagnostic(span(is_primary=False))]
        for diagnostic in cases:
            with self.subTest(diagnostic=diagnostic):
                self.set_output(diagnostic)
                status, _, err = self.invoke()
                self.assertEqual(status, 1)
                self.assertIn("unexpected diagnostic", err)
                self.assertIn("Rendered compiler finding", err)

    def test_macro_expansion_is_counted_at_repository_callsite(self):
        self.set_output(self.diagnostic(span("/rustc/core/src/macros.rs", expansion={"span": span()})),
                        self.diagnostic(span()))
        self.assertEqual(self.invoke()[0], 0)

    def test_incomplete_or_failed_cargo_refuses_even_in_candidate_mode(self):
        for success, finish, stderr in ((True, False, ""), (False, True, "native dependency unavailable"),
                                        (True, True, "warning: cargo config is ignored")):
            with self.subTest(success=success, finish=finish, stderr=stderr):
                self.set_output(success=success, finish=finish, stderr=stderr)
                status, out, error = self.invoke(candidates=True)
                self.assertEqual((status, out), (1, ""))
                self.assertIn("did not produce a clean completed scan", error)
                self.assertIn(stderr, error)
        self.cargo = subprocess.CompletedProcess([], 0, "not Cargo JSON", "")
        self.assertIn("malformed Cargo diagnostic stream", self.invoke()[2])

    def test_candidates_sort_and_do_not_read_or_write_the_manifest(self):
        original = b"not a baseline\n"
        self.manifest.write_bytes(original)
        self.set_output(self.diagnostic(span("src/new.rs")), self.diagnostic(span(), code=OTHER),
                        self.diagnostic(span()))
        status, out, err = self.invoke(candidates=True)
        self.assertEqual((status, err), (0, ""))
        self.assertEqual(json.loads(out), {"schemaVersion": 1, "clippy": "0.1.100", "entries": [
            row(reason=""), row(code=OTHER, reason=""), row(path=SECOND, reason=""),
        ]})
        self.assertEqual(self.manifest.read_bytes(), original)

    def test_lint_table_and_exact_pin_fail_closed(self):
        for text, reason in (("[clippy]\n", "missing [workspace.lints.clippy]"),
                             ('[workspace.lints.clippy]\ninvalid = "allow"\n', "invalid workspace Clippy lint"),
                             ('[workspace.lints.clippy]\nunwrap_used = "deny"\n', "no warn-level"),
                             ('[workspace.lints.clippy]\na = "warn"\na = "deny"\n', "invalid workspace Clippy lint")):
            with self.subTest(text=text):
                original = self.table.read_text()
                self.table.write_text(text)
                self.assertIn(reason, self.invoke()[2])
                self.table.write_text(original)
        self.pin.write_text('[toolchain]\nchannel = "stable"\n')
        self.assertIn("expected an exact Rust release", self.invoke()[2])
