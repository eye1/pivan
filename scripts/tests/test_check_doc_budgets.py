from contextlib import redirect_stderr
import io
import json
from pathlib import Path
import unittest
from tempfile import TemporaryDirectory

from scripts import check_doc_budgets as budgets

ROOT = Path(__file__).resolve().parents[2]
PLAIN_PROMPT = f"{budgets.PROMPTS}/plain.md"
PROCEDURE = f"{budgets.PROMPTS}/procedure.md"
GUIDE = "docs/guide.md"
BRIDGE = "docs/dev-bridge.md"
SCENARIO = "docs/dev-bridge/scenario.md"
HEADING = "## Contract"
CASES = (
    (f"{budgets.SKILLS}/task/SKILL.md", None, 12_288),
    (f"{budgets.SKILLS}/task/extra/SKILL.md", None, 16_384),
    (PLAIN_PROMPT, None, 4_096),
    (PROCEDURE, None, 8_192),
    ("src-tauri/workspace-scaffold/AGENTS.md", None, 12_288),
    ("README.md", None, 15_360),
    ("docs/pivan-overview.md", None, 16_384),
    (BRIDGE, None, 30_000),
    (SCENARIO, None, 48_000),
    ("docs/adr/example.md", HEADING, 6_144),
    ("docs/dev-bridge/nested/guide.md", HEADING, 6_144),
)


def row(path, size=None, section=None):
    entry = {"path": path, "reason": "Existing detail needs a separate owner."}
    if size is not None:
        entry["bytes"] = size
    if section is not None:
        entry["section"] = section
    return entry


class TestDocBudgets(unittest.TestCase):
    def test_current_tree(self):
        self.assertEqual(budgets.check(ROOT), [])

    def setUp(self):
        scratch = TemporaryDirectory()
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        for path, section, limit in CASES:
            self.write_size(path, section, limit)
        self.manifest(procedures=[row(PROCEDURE)])

    def write(self, path, content):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content)

    def write_size(self, path, section, size):
        prefix = (section + "\n").encode() if section and section != budgets.PREAMBLE else b""
        self.write(path, prefix + b"x" * (size - len(prefix)))

    def manifest(self, *, procedures=(), exceptions=()):
        content = {"schemaVersion": 1, "procedurePrompts": list(procedures), "exceptions": list(exceptions)}
        self.write(budgets.MANIFEST, json.dumps(content).encode())

    def assert_failure(self, *parts):
        failures = budgets.check(self.root)
        self.assertEqual(len(failures), 1, failures)
        for part in parts:
            self.assertIn(part, failures[0])

    def test_new_violation_and_growth_in_every_covered_set(self):
        self.assertEqual(budgets.check(self.root), [])
        for path, section, limit in CASES:
            with self.subTest(path=path):
                label = path if section is None else f"{path} [{section}]"
                self.write_size(path, section, limit + 1)
                self.assert_failure(label, "new violation", f"{limit + 1:,} bytes", f"budget {limit:,}",
                                    "move content to its owner")
                record = row(path, limit + 1, section)
                self.manifest(procedures=[row(PROCEDURE)], exceptions=[record])
                self.assertEqual(budgets.check(self.root), [])
                self.write_size(path, section, limit + 2)
                self.assert_failure(label, "growth", f"{limit + 2:,} bytes", f"recorded {limit + 1:,}",
                                    "in review with a new reason")
                self.write_size(path, section, limit)
                self.manifest(procedures=[row(PROCEDURE)])

    def write_guide(self, size):
        width, remainder = divmod(size, 9)
        content = []
        for index in range(9):
            heading = f"## Section {index}\n".encode()
            content.append(heading + b"x" * (width + (index < remainder) - len(heading) - 1) + b"\n")
        self.write(GUIDE, b"".join(content))

    def test_whole_guide_limit_and_exact_size_record(self):
        limit = 49_152
        self.write_guide(limit)
        self.assertEqual(budgets.check(self.root), [])
        self.write_guide(limit + 1)
        self.assert_failure(f"{GUIDE} [(file)]", "new violation", "49,153 bytes", "budget 49,152")
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, limit + 1, "(file)")])
        self.assertEqual(budgets.check(self.root), [])
        self.write_guide(limit + 2)
        self.assert_failure(f"{GUIDE} [(file)]", "growth", "recorded 49,153")
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, limit + 2, "(file)")])
        self.write_guide(limit + 1)
        self.assertEqual(budgets.check(self.root), [])
        self.write_guide(limit)
        self.assert_failure(f"{GUIDE} [(file)]", "stale exception", "remove")
        self.manifest(procedures=[row(PROCEDURE)])
        self.assertEqual(budgets.check(self.root), [])

    def test_task_ids_in_anchors_and_atx_headings_fail(self):
        cases = (
            (GUIDE, b'<a id="route-t1234"></a>\n', "anchor"),
            (PLAIN_PROMPT, b"<a class='route'\n  name='older-t1234-alias'></a>\n", "anchor"),
            ("README.md", b"# Published under T1234\n", "heading"),
            (f"{budgets.SKILLS}/task/SKILL.md", b"   ######\tRule (T1234)\n", "heading"),
        )
        for path, content, kind in cases:
            with self.subTest(path=path, kind=kind):
                original = (self.root / path).read_bytes() if (self.root / path).exists() else b""
                self.write(path, b"Intro\n" + content)
                self.assert_failure(f"{path}:2: task-ID {kind}", "without a task ID")
                if original:
                    self.write(path, original)
                else:
                    (self.root / path).unlink()

    def test_fenced_code_and_prose_are_not_anchor_violations(self):
        self.write(GUIDE, b'An example task is T1234.\n<a data-id="route-t1234"></a>\n'
                   b'## T12345 is not a task ID\n````md\n<a id="route-t1234"></a>\n```\n'
                   b'## T1234\n````\n~~~md\n# T2345\n<a name="old-t2345"></a>\n~~~\n')
        self.assertEqual(budgets.check(self.root), [])
        content = (self.root / GUIDE).read_bytes()
        self.write(GUIDE, content + b"## Now outside the fence (T1234)\n")
        self.assert_failure(f"{GUIDE}:13: task-ID heading")

    def test_named_file_warning_band_exits_successfully(self):
        for path, _, limit in CASES:
            if path in budgets.FILE_LIMITS:
                self.write_size(path, None, limit // 2)
        router = "docs/pivan-overview.md"
        self.write_size(router, None, 15_565)
        self.write_size(SCENARIO, None, 47_999)
        warning = io.StringIO()
        with redirect_stderr(warning):
            self.assertEqual(budgets.main(self.root), 0)
        self.assertEqual(warning.getvalue(),
                         f"warning: {router}: near file budget: 15,565 bytes of 16,384 (819 bytes remaining)\n")
        self.write_size(router, None, 15_564)
        warning = io.StringIO()
        with redirect_stderr(warning):
            self.assertEqual(budgets.main(self.root), 0)
        self.assertEqual(warning.getvalue(), "")

    def test_both_dev_bridge_failures_keep_recipe_guidance(self):
        for path, limit in ((BRIDGE, 30_000), (SCENARIO, 48_000)):
            with self.subTest(path=path):
                self.write_size(path, None, limit + 1)
                self.assert_failure(path, f"{limit + 1:,} bytes", f"budget {limit:,}",
                                    "common smoke path in docs/dev-bridge.md", "scenario page", "Scenario pages")
                self.write_size(path, None, limit)

    def test_shrink_allowance_and_boundaries(self):
        record = 7000
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, record, HEADING)])
        for size in (record, record - 1, record - 512):
            with self.subTest(size=size):
                self.write_size(GUIDE, HEADING, size)
                self.assertEqual(budgets.check(self.root), [])
        self.write_size(GUIDE, HEADING, record - 513)
        self.assert_failure(GUIDE, HEADING, "unlowered shrink", "6,487 bytes", "recorded 7,000", "lower the record")
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, record - 513, HEADING)])
        self.assertEqual(budgets.check(self.root), [])
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, record, HEADING)])
        self.write_size(GUIDE, HEADING, record + 1)
        self.assert_failure(GUIDE, HEADING, "growth", "7,001 bytes", "recorded 7,000")
        self.write_size(GUIDE, HEADING, 6144)
        self.assert_failure(GUIDE, HEADING, "stale exception", "remove")

    def test_stale_exception_at_budget_missing_section_and_missing_file(self):
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, 6200, HEADING)])
        self.write_size(GUIDE, HEADING, 6144)
        self.assert_failure(GUIDE, HEADING, "stale exception", "6,144 bytes", "6,200-byte record", "remove")
        self.write(GUIDE, b"## Different heading\n")
        self.assert_failure(GUIDE, HEADING, "stale exception", "section not measured", "remove")
        (self.root / GUIDE).unlink()
        self.assert_failure(GUIDE, HEADING, "stale exception", "file or section not measured", "remove")

    def test_over_default_prompt_refusal_explains_procedure_budget(self):
        self.write_size(PLAIN_PROMPT, None, 4097)
        self.assert_failure(PLAIN_PROMPT, "new violation", "multi-step procedure prompt",
                            "procedurePrompts", budgets.MANIFEST, "8 KiB")
        self.manifest(procedures=[row(PROCEDURE), row(PLAIN_PROMPT)])
        self.assertEqual(budgets.check(self.root), [])

        self.write_size(PLAIN_PROMPT, None, 8193)
        skill = f"{budgets.SKILLS}/task/SKILL.md"
        self.write_size(skill, None, 12_289)
        failures = budgets.check(self.root)
        self.assertEqual(len(failures), 2, failures)
        self.assertTrue(all("procedurePrompts" not in failure for failure in failures), failures)

    def test_procedure_is_stale_at_default_budget_or_when_missing(self):
        self.write_size(PROCEDURE, None, 4096)
        self.assert_failure(PROCEDURE, "stale procedure prompt", "4,096 bytes", "remove the procedure entry")
        (self.root / PROCEDURE).unlink()
        self.assert_failure(PROCEDURE, "stale procedure prompt", "file not measured", "remove the procedure entry")

    def test_sections_count_raw_bytes_and_ignore_headings_inside_fences(self):
        preamble = "Intro\r\n".encode() + "é".encode() * 3069 + b"\r\n"
        section = (b"## Contract\r\n   ````md\r\n## In backticks\r\n```\r\n"
                   b"~~~~\r\n## Still in backticks\r\n   ````` \r\n"
                   b"~~~md\r\n## In tildes\r\n~~~ not a close\r\n## Still in tildes\r\n~~~~\r\n")
        self.assertEqual(len(preamble), 6147)
        oversized = section + b"x" * (6145 - len(section) - 2) + b"\r\n"
        content = preamble + oversized + b"## Real H2\r\n"
        self.write(GUIDE, content)
        failures = budgets.check(self.root)
        self.assertEqual(len(failures), 2, failures)
        self.assertIn(f"{GUIDE} [{budgets.PREAMBLE}]: new violation: 6,147 bytes", failures[0])
        self.assertIn(f"{GUIDE} [{HEADING}]: new violation: 6,145 bytes", failures[1])
        self.manifest(procedures=[row(PROCEDURE)], exceptions=[row(GUIDE, 6147, budgets.PREAMBLE),
                                                              row(GUIDE, 6145, HEADING)])
        self.assertEqual(budgets.check(self.root), [])

    def test_duplicate_heading_is_an_error(self):
        self.write(GUIDE, b"## Contract\nfirst\n## Contract\nsecond\n")
        self.assert_failure(GUIDE, "duplicate H2", HEADING, "make section headings unique")

    def test_malformed_manifest_rows(self):
        valid = row(GUIDE, 6200, HEADING)
        invalid_cases = (
            ([{**valid, "extra": 1}], "unknown fields"),
            ([{key: value for key, value in valid.items() if key != "reason"}], "missing"),
            ([{**valid, "reason": "  "}], "non-empty reason"),
            ([{**valid, "bytes": True}], "integer"),
            ([{**valid, "bytes": 6200.0}], "integer"),
            ([{**valid, "bytes": "6200"}], "integer"),
            ([{**valid, "path": "docs/*.md"}], "literal repository-relative"),
            ([{**valid, "path": "docs/../README.md"}], "literal repository-relative"),
            ([{**valid, "path": "SETUP.md"}], "covered Markdown path"),
            ([{**valid, "path": f"{budgets.PROMPTS}/nested/not-covered.md"}], "covered Markdown path"),
            ([{**valid, "section": None}], "name the H2 heading"),
            ([row(BRIDGE, 31_000, HEADING)], "whole file"),
            ([row(BRIDGE, 31_000, "(file)")], "whole file"),
            ([valid, valid], "duplicate exception"),
        )
        for entries, error in invalid_cases:
            with self.subTest(entries=entries):
                self.manifest(procedures=[row(PROCEDURE)], exceptions=entries)
                self.assert_failure(budgets.MANIFEST, "malformed manifest", error)
        self.manifest(procedures=[row(PROCEDURE), row(PROCEDURE)])
        self.assert_failure("malformed manifest", "duplicate procedure prompt")
        self.manifest(procedures=[row(GUIDE)])
        self.assert_failure("malformed manifest", "procedure prompts must be directly under")
        self.write(budgets.MANIFEST, b'{"schemaVersion":1,"schemaVersion":1}')
        self.assert_failure("malformed manifest", "duplicate JSON field")

    def test_missing_covered_root_fails(self):
        (self.root / budgets.SCENARIOS).rename(self.root / "not-scenarios")
        self.assert_failure(budgets.SCENARIOS, "missing covered directory", "restore it")

    def test_missing_named_file_fails(self):
        (self.root / BRIDGE).unlink()
        self.assert_failure(BRIDGE, "missing or nonregular covered file", "restore a regular file")

    def test_symlinked_covered_file_fails_even_if_broken(self):
        (self.root / GUIDE).symlink_to(self.root / "missing.md")
        self.assert_failure(GUIDE, "symlinked input", "use a regular file")

    def test_symlinked_covered_root_fails(self):
        moved = self.root / "not-scenarios"
        (self.root / budgets.SCENARIOS).rename(moved)
        (self.root / budgets.SCENARIOS).symlink_to(moved, target_is_directory=True)
        self.assert_failure(budgets.SCENARIOS, "symlinked input")

    def test_non_markdown_and_uncovered_root_file_are_ignored(self):
        for path in ("SETUP.md", "docs/example-note.html", f"{budgets.SKILLS}/task/schema.json"):
            self.write_size(path, None, 70_000)
        self.assertEqual(budgets.check(self.root), [])
