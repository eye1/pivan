from contextlib import redirect_stderr, redirect_stdout
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from textwrap import dedent
import unittest

from scripts import check_harness_layers as layers


def family(layer, *modules, entry=False):
    return {"name": f"{layer}-{modules[0]}", "role": "Fixture family", "layer": layer,
            "entry": entry, "modules": list(modules)}


def row(rule, source, target, **extra):
    return {"rule": rule, "from": source, "to": target, "reason": "Existing fixture dependency", **extra}


def size_record(module, size, reason="Fixture byte count"):
    return {"module": module, "bytes": size, "reason": reason}


def milestone(name, **limits):
    return {"name": name, "date": "2026-12-31", "slices": "Slices 1–4",
            "limits": {"shellSharePercent": 100, "baselineRows": 1,
                       "useCaseInside": 1, "domainInside": 1, "cliInside": 1, **limits}}


class TestHarnessLayers(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.harness = self.root / layers.HARNESS
        self.harness.mkdir(parents=True)
        self.manifest = self.root / layers.MANIFEST

    def source(self, name, content=""):
        path = self.harness / f"{name}.py"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(dedent(content).encode("utf-8"))
        return path

    def declare(self, *families, baseline=(), targets=(), sizes=None):
        if sizes is None:
            shell = {stem for item in families if item["layer"] == "shell" for stem in item["modules"]}
            sizes = [size_record(path.stem, path.stat().st_size) for path in layers.python_paths(self.harness)
                     if path.stem in shell]
        self.manifest.write_text(json.dumps({"schemaVersion": 2, "families": families, "baseline": baseline,
                                             "targets": targets, "sizes": sizes}), encoding="utf-8")

    def check(self, code, *findings):
        output = io.StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            result = layers.main(["--root", str(self.root)])
        self.assertEqual(result, code, output.getvalue())
        if code == 1:
            self.assertEqual(len(output.getvalue().splitlines()), len(findings), output.getvalue())
        for finding in findings:
            self.assertIn(finding, output.getvalue())

    def test_static_and_nested_outward_imports(self):
        self.source("core", """\
            import rules as other
            def use():
                from io_adapter import read
        """)
        self.source("rules")
        self.source("io_adapter", "from orchestrate import main\n")
        self.source("orchestrate")
        self.declare(family("domain", "core", "rules"), family("adapter", "io_adapter"),
                     family("application", "orchestrate"))
        self.check(1, "direction: core → rules (tools/pivan-harness/core.py:1)",
                   "direction: core → io_adapter (tools/pivan-harness/core.py:3)",
                   "direction: io_adapter → orchestrate")

    def test_inward_and_peer_adapter_application_imports_are_allowed(self):
        self.source("core")
        self.source("adapter", "from core import data\nimport other_adapter\n")
        self.source("other_adapter")
        self.source("app", "import core, adapter, other_app\n")
        self.source("other_app")
        self.source("shell", "import app, adapter, core\n")
        self.declare(family("domain", "core"), family("adapter", "adapter", "other_adapter"),
                     family("application", "app", "other_app"), family("shell", "shell"))
        self.check(0)

    def test_loads_fixed_paths_in_body_and_module_constants_but_not_child_launches(self):
        self.source("orchestrate", """\
            from importlib.util import spec_from_file_location as spec
            from pathlib import Path
            import subprocess
            RESERVED = Path(__file__).parent / "runtime" / "rh-reserve.py"
            def reserve():
                subprocess.run(["python3", "rh-child.py"])
                path = RESERVED.resolve()
                return spec("reserve", location=path)
        """)
        self.source("nested/rh-reserve")
        self.source("nested/rh-child")
        self.declare(family("application", "orchestrate"), family("shell", "rh-reserve", "rh-child"))
        self.check(1, "direction: orchestrate → rh-reserve (tools/pivan-harness/orchestrate.py:8)")

    def test_runpy_direct_load_and_non_edges(self):
        self.source("rh-caller", """\
            import subprocess
            import sys
            from runpy import run_path as execute_file
            subprocess.run(["python3", "rh-child.py"])
            sys.path.insert(0, "rh-child.py")
            execute_file("subdir/rh-target.py")
        """)
        self.source("rh-child")
        self.source("subdir/rh-target")
        self.declare(family("shell", "rh-caller", "rh-child", "rh-target"))
        self.check(1, "shell-to-shell: rh-caller → rh-target (tools/pivan-harness/rh-caller.py:6)")

    def test_imported_alias_resolves_both_conditional_literals_and_rh_prefix(self):
        self.source("loader", """\
            import importlib.util as tool
            from pathlib import Path
            def lookup(name):
                return tool.spec_from_file_location(name, Path(__file__).with_name(f"{name}.py"))
        """)
        self.source("caller", """\
            def call(flag):
                from loader import lookup as get
                return get(name="ready" if flag else "rh-start")
        """)
        self.source("rh-ready")
        self.source("rh-start")
        self.declare(family("adapter", "loader"), family("application", "caller"),
                     family("shell", "rh-ready", "rh-start"))
        self.check(1, "direction: caller → rh-ready", "direction: caller → rh-start")

    def test_nested_loader_uses_the_enclosing_import_alias(self):
        self.source("orchestrate", """\
            def run():
                from runpy import run_path as execute_file
                def lookup(name):
                    return execute_file(name)
                return lookup("rh-target.py")
        """)
        self.source("rh-target")
        self.declare(family("application", "orchestrate"), family("shell", "rh-target"))
        self.check(1, "direction: orchestrate → rh-target (tools/pivan-harness/orchestrate.py:5)")

    def test_computed_load_fails_closed_and_declared_targets_are_edges(self):
        self.source("loader", """\
            import runpy
            def lookup(name):
                return runpy.run_path(name)
        """)
        self.source("rh-caller", """\
            from loader import lookup as get
            def call(helper):
                return get('rh-' + helper)
        """)
        self.source("rh-target")
        families = family("adapter", "loader"), family("shell", "rh-caller", "rh-target")
        self.declare(*families)
        self.check(1, "computed-load: rh-caller → 'rh-' + helper")
        computed = row("computed-load", "rh-caller", "'rh-' + helper", targets=["rh-target"])
        self.declare(*families, baseline=[computed])
        self.check(1, "shell-to-shell: rh-caller → rh-target")
        self.declare(*families, baseline=[computed, row("shell-to-shell", "rh-caller", "rh-target")])
        self.check(0)

    def test_partially_literal_target_still_fails_for_computed_branch(self):
        self.source("rh-caller", """\
            import runpy
            def call(flag, arg):
                runpy.run_path("rh-target.py" if flag else get_path(arg))
        """)
        self.source("rh-target")
        self.declare(family("shell", "rh-caller", "rh-target"))
        self.check(1, "computed-load: rh-caller → 'rh-target.py' if flag else get_path(arg)",
                   "shell-to-shell: rh-caller → rh-target")

    def test_only_the_two_entries_may_reference_each_other(self):
        self.source("cli", "import app_interface\n")
        self.source("app_interface", """\
            import cli
            import runpy
            runpy.run_path("rh-command.py")
        """)
        self.source("rh-command", "import cli\n")
        self.declare(family("shell", "cli", "app_interface", entry=True), family("shell", "rh-command"))
        self.check(1, "shell-to-shell: app_interface → rh-command", "shell-to-shell: rh-command → cli")
        self.declare(family("shell", "cli", "app_interface", "rh-command", entry=True))
        self.check(2, "only cli and app_interface may be marked")

    def test_domain_effect_imports_and_lexical_calls(self):
        self.source("core", """\
            from datetime import date as Day
            from pathlib import PurePosixPath
            from urllib import parse, request
            import os as host
            import json
            def values():
                return json.loads(PurePosixPath(parse.unquote("file%2Ejson")).name)
            def read(path):
                return path.read_text(), Day.today(), host.environ["HOME"]
            def indirect(path):
                return read(path)
        """)
        self.declare(family("domain", "core"))
        self.check(1, "domain-effect-import: core → os", "domain-effect-import: core → urllib.request",
                   "domain-effect-call: core → read (tools/pivan-harness/core.py:9)")

    def test_pure_value_modules_allowed_and_top_level_clock_is_not(self):
        self.source("core", """\
            from datetime import datetime
            from pathlib import PurePosixPath
            import json, re, hashlib, dataclasses, math, stat, urllib.parse
            VALUE = str(PurePosixPath("x") / "y")
        """)
        self.declare(family("domain", "core"))
        self.check(0)
        self.source("core", "import datetime as dt\nNOW = dt.datetime.now()\n")
        self.check(1, "domain-effect-call: core → <module>")

    def test_ratchet_reports_new_and_stale_together(self):
        self.source("core", "import adapter\n")
        self.source("adapter")
        self.declare(family("domain", "core"), family("adapter", "adapter"),
                     baseline=[row("direction", "core", "old_adapter")])
        self.check(1, "direction: core → adapter", "direction: core → old_adapter "
                   "(tools/pivan-harness/harness-layers.json:1); remove stale baseline row #1")

    def test_missing_multiple_and_unknown_memberships_exclude_tests_and_cache(self):
        self.source("core")
        self.source("nested/unlisted")
        self.source("tests/core", "not valid Python")
        self.source("nested/__pycache__/unlisted", "not valid Python")
        self.declare(family("domain", "core", "absent"), family("adapter", "core"))
        self.check(1, "membership: absent → missing file", "membership: core → multiple declarations",
                   "membership: unlisted → undeclared")

    def test_duplicate_production_stems_exit_two(self):
        self.source("core")
        self.source("nested/core")
        self.declare(family("domain", "core"))
        self.check(2, "duplicate stem core", "nested/core.py")

    def test_malformed_manifest_and_unreadable_source_exit_two(self):
        for content in ('{"schemaVersion": 2',
                        '{"schemaVersion": true, "families": [], "baseline": [], "targets": [], "sizes": []}',
                        '{"schemaVersion": 2, "families": [], "baseline": [], "targets": [], "sizes": [], "sizes": []}',
                        '{"schemaVersion": 2, "families": [], "baseline": [], "sizes": [], "targets": []}'):
            with self.subTest(content=content):
                self.manifest.write_text(content, encoding="utf-8")
                self.check(2, "harness-layers.json")
        self.source("core", "def (\n")
        self.declare(family("domain", "core"))
        self.check(2, "core.py")
        (self.harness / "core.py").write_bytes(b"\xff")
        self.check(2, "core.py")

    def test_sizes_compare_disk_bytes_and_refuse_missing_shell_records(self):
        self.source("cli", "VALUE = 'é'\r\n")
        self.source("new_command")
        cli_family = family("shell", "cli", entry=True)
        command_family = family("shell", "new_command")
        for size, diagnostic in [(13, "size growth: cli is 14 bytes, above 13"),
                                 (15, "stale size record: cli is 14 bytes, below 15")]:
            with self.subTest(size=size):
                self.declare(cli_family, command_family, sizes=[size_record("cli", size)])
                self.check(1, diagnostic, "missing size record: new_command")
        self.declare(cli_family, command_family, sizes=[size_record("cli", 14), size_record("new_command", 0)])
        self.check(0)

    def test_sizes_reject_unknown_and_uncovered_modules_and_allow_retirement(self):
        self.source("repo_catalog", "\n")
        self.source("other_adapter")
        catalog = family("adapter", "repo_catalog")
        other = family("adapter", "other_adapter")
        self.declare(catalog, other, sizes=[size_record("repo_catalog", 0), size_record("other_adapter", 0),
                                            size_record("removed_command", 0)])
        self.check(1, "unknown size record: other_adapter", "stale size record: removed_command",
                   "size growth: repo_catalog")
        self.declare(family("domain", "repo_catalog"), other, sizes=[size_record("repo_catalog", 1)])
        self.check(1, "stale size record: repo_catalog is no longer covered")
        self.declare(catalog, other, sizes=[])
        self.check(0)

    def test_size_records_require_valid_fields_and_unique_modules(self):
        self.source("cli")
        cli = family("shell", "cli", entry=True)
        for invalid in [size_record("cli", 0, " "), size_record("cli", True), size_record("cli", -1),
                        {"module": "cli", "bytes": 0}]:
            with self.subTest(invalid=invalid):
                self.declare(cli, sizes=[invalid])
                self.check(2, "size record for cli")
        self.declare(cli, sizes=[size_record("cli", 0), size_record("cli", 0)])
        self.check(2, "duplicate size record for cli")

    def test_current_tree_passes(self):
        self.assertEqual(layers.main([]), 0)

    def test_report_flags_measures_and_milestone_misses_do_not_gate(self):
        adapter = self.source("effects", "from argparse import ArgumentParser\ndef perform():\n    print('ok')\n")
        rule = self.source("rule", "def decide():\n    return '" + "é" * 1500 + "'\n")
        effect_body = "def run():\n    perform()\n    return '" + "x" * 8000 + "'\n"
        command = self.source("command", "from effects import perform\n" + effect_body)
        entry = self.source("cli", "from effects import perform\n" + effect_body)
        baseline = [row("direction", "effects", "rule")]
        self.declare(family("adapter", "effects"), family("application", "rule"),
                     family("shell", "command"), family("shell", "cli", entry=True), baseline=baseline,
                     targets=[milestone("pass"), milestone("miss", shellSharePercent=0, baselineRows=0,
                                                          useCaseInside=0, domainInside=0, cliInside=0)], sizes=[])
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(layers.main(["--root", str(self.root), "--report", "--json"]), 0)
        report = json.loads(output.getvalue())
        shell_bytes = command.stat().st_size + entry.stat().st_size
        total = shell_bytes + adapter.stat().st_size + rule.stat().st_size
        self.assertEqual(report["productionBytes"], total)
        self.assertEqual(report["layers"]["shell"], {"bytes": shell_bytes, "sharePercent": 100 * shell_bytes / total})
        self.assertEqual(report["baseline"], {"total": 1, "byRule": {"direction": 1}})
        self.assertEqual(report["flags"], {"useCaseInside": {"count": 1, "modules": ["command"]},
                                          "domainInside": {"count": 1, "modules": ["rule"]},
                                          "cliInside": {"count": 1, "modules": ["effects"]}})
        self.assertEqual([(target["status"], target["misses"]) for target in report["targets"]],
                         [("pass", []), ("miss", list(layers.TARGET_MEASURES))])

    def test_missed_target_does_not_fail_check_but_invalid_target_is_an_input_error(self):
        self.source("cli", "\n")
        cli = family("shell", "cli", entry=True)
        self.declare(cli, targets=[milestone("A", shellSharePercent=0)])
        self.check(0)
        self.declare(cli, targets=[milestone("A", shellSharePercent=101)])
        self.check(2, "target A: invalid measure limits")

    def test_cli_exit_status_and_source_is_never_imported(self):
        self.source("core", "raise RuntimeError('must not execute the fixture')\n")
        self.declare(family("domain", "core"))
        result = subprocess.run([sys.executable, layers.__file__, "--root", str(self.root)],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("1 modules, 0 baseline violations", result.stdout)


if __name__ == "__main__":
    unittest.main()
