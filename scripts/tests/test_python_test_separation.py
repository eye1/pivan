from pathlib import Path
import tempfile
from textwrap import dedent
import unittest

from scripts.python_test_separation import violations


class TestPythonTestSeparation(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()

    def write(self, name, source=""):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(dedent(source), encoding="utf-8")

    def assert_violation(self, rule, source, line=1, path="scripts/production.py"):
        self.write(path, source)
        findings = list(violations(self.root, {}))
        self.assertEqual(len(findings), 1, findings)
        self.assertIn(f"{rule}: {path}:{line} ", findings[0])
        self.assertIn("; move ", findings[0])

    def test_definitions_in_production(self):
        for name, source, line in (
            ("pytest", "import pytest as pt", 1),
            ("pytest internals", "from _pytest.config import Config", 1),
            ("unittest", "import unittest", 1),
            ("mock", "from unittest.mock import patch", 1),
            ("nested import", "def use():\n    import pytest", 2),
            ("base", "class Example(SharedTestCase): pass", 1),
            ("aliased base", "from other import BaseTestCase as Base\nclass Example(Base): pass", 2),
            ("qualified base", "class Example(support.CliTestCase): pass", 1),
            ("nested hook is not a plugin", "import pytest\nclass Handler:\n    def pytest_configure(self): pass", 1),
        ):
            with self.subTest(name=name):
                self.assert_violation("python-test-definition", source, line)

    def test_plugin_cannot_define_tests_or_import_unittest(self):
        plugin = "import pytest as pt\ndef pytest_addoption(parser): pass\n"
        for name, body in (
            ("test function", "def test_rule(): pass"),
            ("async test function", "async def test_rule(): pass"),
            ("test class", "class TestRule: pass"),
            ("fixture factory", "@pt.fixture()\ndef data(): pass"),
            ("fixture decorator", "@pt.fixture\ndef data(): pass"),
            ("unittest import", "import unittest.mock"),
            ("pytest internals", "import _pytest.config"),
        ):
            with self.subTest(name=name):
                self.assert_violation("python-test-definition", plugin + body, 4 if body.startswith("@") else 3)

    def test_imports_resolving_only_to_test_code(self):
        self.write("scripts/tests/probe.py")
        self.write("tools/pivan-harness/tests/agent/harness_kit.py")
        self.write("tools/pivan-harness/tests/fixtures/probe.py")
        self.write("scripts/smoke_example.py")
        for source in (
            "import scripts.tests.probe as probe",
            "from scripts import tests",
            "from scripts.tests.probe import data",
            "from .tests import probe",
            "from . import tests",
            "import harness_kit",
            "import fixtures.probe",
            "from scripts import smoke_example",
        ):
            with self.subTest(source=source):
                self.assert_violation("python-test-load", source)

    def test_paths_loaded_in_process(self):
        for name, source, line in (
            ("path insert", 'import sys\nsys.path.insert(0, "tools/pivan-harness/tests/fixtures")', 2),
            ("path append", 'from sys import path as search\nsearch.append("scripts/test_support")', 2),
            ("keyword spec", 'from importlib.util import spec_from_file_location as load\n'
             'load("probe", location="scripts/tests/probe.py")', 2),
            ("joined path in a scoped binding", 'from pathlib import Path\nimport runpy as runner\n'
             'BASE = Path(__file__).parent / "tests"\ndef load():\n'
             '    path = (BASE / "probe.py").resolve()\n    return runner.run_path(str(path))', 6),
            ("known suffix", 'import runpy\nrunpy.run_path(root / "fixtures" / "probe.py")', 2),
            ("os.path join", 'import os, runpy\nrunpy.run_path(os.path.join(root, "fixtures", "probe.py"))', 2),
            ("smoke sibling", 'from pathlib import Path\nimport runpy\n'
             'runpy.run_path(Path(__file__).with_name("smoke_example.py"))', 3),
            ("file loader", 'from importlib.machinery import SourceFileLoader as Loader\n'
             'Loader("probe", "scripts/tests/probe.py").load_module()', 2),
        ):
            with self.subTest(name=name):
                self.assert_violation("python-test-load", source, line)

    def test_module_loaders(self):
        self.write("scripts/tests/probe.py")
        for source, line in (
            ('from importlib import import_module as load\nload("scripts.tests.probe")', 2),
            ('import runpy\nrunpy.run_module(mod_name="scripts.tests.probe")', 2),
            ('__import__("scripts.tests.probe")', 1),
        ):
            with self.subTest(source=source):
                self.assert_violation("python-test-load", source, line)

    def test_dev_smoke_is_production(self):
        self.assert_violation("python-test-definition", "import pytest", path="scripts/dev_smoke_probe.py")

    def test_test_side_sources_can_define_and_load_tests(self):
        for name in (
            "scripts/tests/example.py",
            "scripts/__tests__/example.py",
            "scripts/test-fixtures/example.py",
            "scripts/fixtures/example.py",
            "tools/pivan-harness/test_support/example.py",
            "scripts/conftest.py",
            "scripts/test_probe.py",
            "tools/pivan-harness/probe_test.py",
            "scripts/smoke_simple_kanban.py",
            "scripts/smoke_remote_ci_repair.py",
        ):
            self.write(name, 'import pytest, runpy\nrunpy.run_path("scripts/tests/probe.py")')
        self.assertEqual(list(violations(self.root, {})), [])

    def test_production_helpers_are_not_tests(self):
        self.write("scripts/check-rust-backend-guardrails.py", "def test_attribute(): pass\ndef test_placement(): pass")
        self.write("scripts/check_python_dead_code.py", "def test_only(path): return path.suffix == '.py'")
        self.write("scripts/harness_test_batches.py", "import pytest\ndef pytest_collection_modifyitems(): pass")
        self.write("scripts/fixtures/collision.py")
        self.write("tools/pivan-harness/runtime/collision.py")
        self.write("scripts/production.py", """\
            import collision, runpy, subprocess, sys
            from pathlib import Path
            path = Path('scripts/tests/probe.py')
            subprocess.run(['python3', str(path)])
            runpy.run_path('scripts/tests/../production.py')
            sys.path.append('scripts/test_support_tools')
            def fixture_path():
                return path
        """)
        self.assertEqual(list(violations(self.root, {})), [])
