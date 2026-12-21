from pathlib import Path
import re
import subprocess
import sys
import tempfile
import unittest

from scripts import check_adr_code_locations as check

ADR = "docs/adr/0001-example.md"
INDEX = "docs/adr/README.md"
ROW = "| [0001](0001-example.md) | Example |\n"


class AdrCodeLocationTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.write(ADR, "## Code location\n\n- `src/example.rs` — module, `wanted` and `second`\n- `src`\n")
        self.write(INDEX, "## Index\n\n" + ROW)
        self.write("src/example.rs", "fn wanted() {}\nfn second() {}\n")

    def write(self, name, text):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text, encoding="utf-8")

    def test_valid_paths_directory_symbols_and_plain_words(self):
        self.assertEqual(check.violations(self.root), [])

    def test_ignores_pointers_outside_code_location(self):
        self.write(ADR, "## Decision\n\n- `missing`\n\n## Code location\n\n"
                        "- `src/example.rs`\n\n## Consequences\n\n- `also-missing`\n")
        self.assertEqual(check.violations(self.root), [])

    def test_missing_code_location_section(self):
        self.write(ADR, "## Decision\n\n- `src/example.rs`\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], ADR)
        self.write(ADR, "## Code location\n\n- `src/example.rs`\n")
        self.assertEqual(check.violations(self.root), [])

    def test_missing_path(self):
        self.write(ADR, "## Code location\n\n- `src/missing.rs` — `wanted`\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], ADR)
        self.assertEqual(re.findall(r"`([^`]+)`", error), ["src/missing.rs"])
        self.write("src/missing.rs", "fn wanted() {}\n")
        self.assertEqual(check.violations(self.root), [])

    def test_missing_symbol_is_not_satisfied_by_substrings(self):
        self.write("src/example.rs", "fn unwanted() {}\nfn wanted_suffix() {}\nfn second() {}\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], ADR)
        self.assertEqual(re.findall(r"`([^`]+)`", error), ["src/example.rs", "wanted"])

    def test_missing_second_symbol_is_checked(self):
        self.write("src/example.rs", "fn wanted() {}\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], ADR)
        self.assertEqual(re.findall(r"`([^`]+)`", error), ["src/example.rs", "second"])

    def test_line_numbers_are_rejected_even_for_existing_paths(self):
        for entry in ("`src/example.rs:42`", "`src/example.rs`:42"):
            with self.subTest(entry=entry):
                self.write(ADR, f"## Code location\n\n- {entry}\n")
                error, = check.violations(self.root)
                self.assertEqual(error.split(":", 1)[0], ADR)
                self.assertEqual(re.findall(r"`([^`]+)`", error), ["src/example.rs:42"])

    def test_missing_index_row(self):
        self.write(INDEX, "## Template\n\n" + ROW + "\n## Index\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], ADR)
        self.write(INDEX, "## Template\n\n" + ROW + "\n## Index\n" + ROW)
        self.assertEqual(check.violations(self.root), [])

    def test_stale_index_row(self):
        self.write(INDEX, "## Index\n\n" + ROW + "| [0002](0002-gone.md) | Gone |\n")
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], INDEX)
        self.assertEqual(re.findall(r"`([^`]+)`", error), ["0002-gone.md"])

    def test_duplicate_index_row(self):
        self.write(INDEX, "## Index\n\n" + ROW * 2)
        error, = check.violations(self.root)
        self.assertEqual(error.split(":", 1)[0], INDEX)
        self.assertEqual(re.findall(r"`([^`]+)`", error), ["0001-example.md"])

    def test_cli_fails_with_diagnostic(self):
        self.write("src/example.rs", "fn renamed() {}\nfn second() {}\n")
        result = subprocess.run(
            [sys.executable, check.__file__, "--root", str(self.root)],
            capture_output=True, text=True, check=False,
        )
        self.assertEqual(result.returncode, 1)
        self.assertEqual(result.stderr.splitlines(), check.violations(self.root))

    def test_operator_wording(self):
        for path, contents, action in (
            (ADR, "## Decision\n\n- `src/example.rs`\n", "add a ## Code location heading"),
            (ADR, "## Code location\n\n- `src/example.rs:42`\n", "name the path and symbol instead"),
            (ADR, "## Code location\n\n- `src/missing.rs`\n", "update the pointer"),
            (INDEX, "## Index\n", f"add a link in {INDEX}"),
            (INDEX, "## Index\n" + ROW + "| [0002](0002-gone.md) | Gone |\n", "update or remove the row"),
            (INDEX, "## Index\n" + ROW * 2, "keep one row per ADR"),
        ):
            with self.subTest(action=action):
                original = (self.root / path).read_text()
                try:
                    self.write(path, contents)
                    error, = check.violations(self.root)
                    self.assertIn(action, error)
                finally:
                    self.write(path, original)
