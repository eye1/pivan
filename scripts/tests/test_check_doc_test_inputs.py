from pathlib import Path
import unittest
from unittest.mock import patch

from scripts import doc_test_inputs
from scripts.check_doc_test_inputs import read_inputs, repo_check_readers, violations

READER = 'src/__tests__/renderer.repo.test.ts'
GUIDE = 'docs/sample-guide.md'


def registry_for(*rows):
    return doc_test_inputs.parse_registry({'schemaVersion': 1, 'inputs': list(rows)})


class TestDocTestInputs(unittest.TestCase):
    def test_detects_new_literal_reads_and_stale_rows(self):
        reads = {READER: read_inputs(READER, f'readFileSync("{GUIDE}", "utf8")', {'docs'})}
        self.assertEqual(len(violations((), reads)), 1)
        self.assertIn(f'{READER}: {GUIDE}: test inputs: add a row', violations((), reads)[0])
        registry = registry_for({'path': GUIDE, 'domains': ['node'], 'reader': READER})
        self.assertEqual(violations(registry, reads), [])
        self.assertIn(f'{READER}: {GUIDE}: test inputs: remove the row', violations(registry, {})[0])
        self.assertIn('add a row for node', violations(
            registry_for({'path': GUIDE, 'domains': ['rust'], 'reader': READER}), reads)[0])

    def test_bare_root_reads_are_not_disposable_workspace_reads(self):
        cases = [
            (READER, 'readFileSync("README.md"); readFileSync(join(workspace, "README.md"));', {'README.md'}),
            (READER, 'readFileSync(join(workspace, "README.md"));', set()),
            ('scripts/tests/test_reader.py', 'Path("README.md").read_text()', {'README.md'}),
            ('scripts/tests/test_reader.py', '(tmp_path / "README.md").read_text()', set()),
            ('scripts/tests/test_reader.py', '(tmp_path / "docs/guide.md").exists()', set()),
            ('scripts/tests/test_reader.py', 'Path("README.md").write_text("text")', set()),
        ]
        for reader, source, expected in cases:
            with self.subTest(source=source):
                self.assertEqual(read_inputs(reader, source, set()), expected)

    def test_discovers_anchored_globs_imports_and_inline_rust_test_modules(self):
        cases = [
            ('scripts/tests/test_reader.py', 'ROOT = Path(__file__).parents[2]\n(ROOT / "docs").glob("*.md")', {'docs/'}),
            (READER, 'import doc from "./fixture.md?raw";', {'src/__tests__/fixture.md'}),
            (READER, 'const root = resolve(__dirname, "../../docs");\nreadFileSync(join(root, `${id}.md`));', {'docs/'}),
            ('src-tauri/src/module.rs', '#[cfg(test)] mod tests { const A: &str = include_str!("../../docs/example.md"); }',
             {'docs/example.md'}),
            ('src-tauri/src/module.rs', 'const A: &str = include_str!("../../docs/example.md");', set()),
        ]
        for reader, source, expected in cases:
            with self.subTest(source=source):
                self.assertEqual(read_inputs(reader, source, {'docs'}), expected)

    def test_node_read_of_native_launch_source_needs_exact_route(self):
        path = 'src-tauri/src/pi_rpc_ops/session_launch.rs'
        source = ('const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");\n'
                  'expect(/literal\' quote in a regex/).toBeDefined();\n'
                  f'readFileSync(resolve(repoRoot, "{path}"), "utf8");\n'
                  'readFileSync(resolve(fixtureRoot, "src-tauri/src/not-from-repo.rs"), "utf8");')
        reads = {READER: read_inputs(READER, source, set(), {path, 'src-tauri/src/not-from-repo.rs'})}
        self.assertEqual(reads[READER], {path})
        self.assertIn(f'{READER}: {path}: test inputs: add a row for node', violations((), reads)[0])
        registry = registry_for({'path': path, 'domains': ['node'], 'reader': READER})
        self.assertEqual(violations(registry, reads), [])

    def test_source_scan_catches_foreign_literal_globs_and_rust_includes(self):
        path = 'tools/pivan-harness/runtime/fixture.py'
        reader = 'src-tauri/src/sample/tests.rs'
        source = ('include_str!(concat!(env!("CARGO_MANIFEST_DIR"), "/../tools/pivan-harness/runtime/fixture.py"));\n'
                  'Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime/not_read.py");')
        self.assertEqual(read_inputs(reader, source, set(), {path, 'tools/pivan-harness/runtime/not_read.py'}), {path})
        self.assertEqual(read_inputs('scripts/tests/test_reader.py', 'Path("src-tauri/src").glob("*.rs")', set(),
                                     {'src-tauri/src/lib.rs', 'src-tauri/src/outer/inner.rs'}), {'src-tauri/src/lib.rs'})

    def test_doc_prefix_does_not_match_native_config_in_the_same_directory(self):
        prefix = 'src-tauri/harness-skills/'
        registry = registry_for({'prefix': prefix, 'domains': ['node'], 'reader': READER, 'reason': 'Walk skill docs'})
        with patch.object(doc_test_inputs, 'load_doc_test_inputs', return_value=registry):
            self.assertEqual(doc_test_inputs.registered_input_domains([prefix + 'skill.md', prefix + 'package.json']),
                             {prefix + 'skill.md': {'node'}})

    def test_reasoned_prefix_is_stale_when_reader_no_longer_walks_it(self):
        registry = registry_for({'prefix': 'docs/recipes/', 'domains': ['node'], 'reader': READER, 'reason': 'Walk recipes'})
        self.assertEqual(violations(registry, {READER: {'docs/recipes/'}}), [])
        self.assertIn('remove the row', violations(registry, {READER: {'docs/recipes/one.md'}})[0])

    def test_release_assets_and_invalid_paths_cannot_broaden_routing(self):
        for path in ('RELEASE_NOTES.md', 'release-notes/note.md', '.github/pr-assets/sample.md', 'docs/../README.md'):
            with self.subTest(path=path), self.assertRaises(ValueError):
                registry_for({'path': path, 'domains': ['node'], 'reader': READER})

    def test_always_run_detection_does_not_count_scoped_or_partial_modules(self):
        workflow = ("jobs:\n  repository-checks:\n    steps:\n      - name: Contracts\n"
                    "        run: python3 -m unittest scripts.tests.test_a scripts.tests.test_b.SomeTests\n"
                    "  harness-batch-1:\n    steps:\n      - name: Tests\n"
                    "        run: python3 -m unittest scripts.tests.test_c\n")
        self.assertEqual(repo_check_readers(workflow), {'scripts/tests/test_a.py'})

    def test_unreadable_registry_is_not_an_empty_registry(self):
        with patch.object(doc_test_inputs, 'REGISTRY', Path(__file__).with_suffix('.nonexistent.json')):
            with self.assertRaisesRegex(ValueError, 'nonexistent.json'):
                doc_test_inputs.registered_input_domains([GUIDE])
