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
from scripts.locking_contract import KEY_FIELDS, MANIFEST as LOCK_MANIFEST


def family(layer, *modules, entry=False):
    return {"name": f"{layer}-{modules[0]}", "role": "Fixture family", "layer": layer,
            "entry": entry, "modules": list(modules)}


def row(rule, source, target, **extra):
    return {"rule": rule, "from": source, "to": target, "reason": "Existing fixture dependency", **extra}


def size_record(module, size, reason="Fixture byte count"):
    return {"module": module, "bytes": size, "reason": reason}


def flag_exception(flag, module, reason="Existing fixture exception"):
    return {"flag": flag, "module": module, "reason": reason}


class TestHarnessLayers(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name).resolve()
        self.harness = self.root / layers.HARNESS
        self.harness.mkdir(parents=True)
        self.manifest = self.root / layers.MANIFEST
        self.lock_manifest = self.root / LOCK_MANIFEST
        self.lock_manifest.parent.mkdir()
        self.lock_exceptions()

    def lock_exceptions(self, *rows):
        self.lock_manifest.write_text(json.dumps({"schemaVersion": 1, "exceptions": rows}), encoding="utf-8")

    def lock_sites(self):
        sites = []
        layers.scan_sources(layers.read_modules(self.root), {}, {}, {}, (self.root, sites))
        return sites

    def source(self, name, content=""):
        path = self.harness / f"{name}.py"
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(dedent(content).encode("utf-8"))
        return path

    def declare(self, *families, baseline=(), allowlist=(), sizes=()):
        self.manifest.write_text(json.dumps({"schemaVersion": 3, "families": families, "baseline": baseline,
                                             "flagAllowlist": allowlist, "sizes": sizes}), encoding="utf-8")

    def check(self, code, *findings):
        output = io.StringIO()
        with redirect_stdout(output), redirect_stderr(output):
            result = layers.main(["--root", str(self.root)])
        self.assertEqual(result, code, output.getvalue())
        if code == 1:
            self.assertEqual(len(output.getvalue().splitlines()), len(findings), output.getvalue())
        for finding in findings:
            self.assertIn(finding, output.getvalue())

    def test_separation_finding_fails_guard_outside_the_harness_tree(self):
        self.source("core")
        self.declare(family("domain", "core"))
        (self.root / "scripts" / "production.py").write_text("import pytest\n", encoding="utf-8")
        self.check(1, "python-test-definition: scripts/production.py:1")

    def test_static_and_nested_outward_imports(self):
        self.source("core", """\
            def use():
                from io_adapter import read
        """)
        self.source("io_adapter", "from orchestrate import main\n")
        self.source("orchestrate")
        self.declare(family("domain", "core"), family("adapter", "io_adapter"),
                     family("application", "orchestrate"))
        self.check(1, "direction: core → io_adapter (tools/pivan-harness/core.py:2)",
                   "direction: io_adapter → orchestrate")

    def test_inward_and_peer_domain_adapter_application_imports_are_allowed(self):
        self.source("core", "import rules as other\n")
        self.source("rules")
        self.source("adapter", "from core import data\nimport other_adapter\n")
        self.source("other_adapter")
        self.source("app", "import core, adapter, other_app\n")
        self.source("other_app")
        self.source("shell", "import app, adapter, core\n")
        self.declare(family("domain", "core", "rules"), family("adapter", "adapter", "other_adapter"),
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
        manifest = '{"schemaVersion": 3, "families": [], "baseline": [], "flagAllowlist": [], "sizes": []}'
        for content in (manifest[:-1], manifest.replace('3', 'true', 1), manifest.replace('3', '2', 1),
                        manifest[:-1] + ', "sizes": []}',
                        manifest.replace('"flagAllowlist": [], "sizes": []', '"sizes": [], "flagAllowlist": []')):
            with self.subTest(content=content):
                self.manifest.write_text(content, encoding="utf-8")
                self.check(2, "harness-layers.json")
        self.source("core", "def (\n")
        self.declare(family("domain", "core"))
        self.check(2, "core.py")
        (self.harness / "core.py").write_bytes(b"\xff")
        self.check(2, "core.py")

    def test_sizes_require_records_only_above_shell_threshold(self):
        command = family("shell", "new_command")
        content = "VALUE = 'é" + "x" * 9_986 + "'\r\n"
        self.source("new_command", content)
        self.declare(command)
        self.check(0)
        self.declare(command, sizes=[size_record("new_command", 10_001)])
        self.check(1, "stale size record: new_command is at or below 10000 bytes; remove the record")

        self.source("new_command", content + "\n")
        self.declare(command)
        self.check(1, "missing size record: new_command")
        self.declare(command, sizes=[size_record("new_command", 10_001)])
        self.check(0)

    def test_sizes_ratchet_large_shell_entry_points(self):
        self.source("cli", "\n" * 10_001)
        cli = family("shell", "cli", entry=True)
        self.declare(cli)
        self.check(1, "missing size record: cli")
        for size, diagnostic in [(10_000, "size growth: cli is 10001 bytes, above 10000"), (10_001, ""),
                                 (10_513, ""), (10_514, "stale size record: cli is 10001 bytes, below 10514")]:
            with self.subTest(size=size):
                self.declare(cli, sizes=[size_record("cli", size)])
                if diagnostic:
                    self.check(1, diagnostic)
                else:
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

    def test_report_keeps_measurements_without_targets_and_marks_exceptions(self):
        adapter = self.source("effects", "from argparse import ArgumentParser\ndef perform():\n    print('ok')\n")
        rule = self.source("rule", "def decide():\n    return '" + "é" * 1500 + "'\n")
        effect_body = "def run():\n    perform()\n    return '" + "x" * 8000 + "'\n"
        command = self.source("command", "from effects import perform\n" + effect_body)
        entry = self.source("cli", "from effects import perform\n" + effect_body)
        baseline = [row("direction", "effects", "rule")]
        self.declare(family("adapter", "effects"), family("application", "rule"),
                     family("shell", "command"), family("shell", "cli", entry=True), baseline=baseline,
                     allowlist=[flag_exception("domainInside", "rule")], sizes=[])
        output = io.StringIO()
        with redirect_stdout(output):
            self.assertEqual(layers.main(["--root", str(self.root), "--report", "--json"]), 0)
        report = json.loads(output.getvalue())
        shell_bytes = command.stat().st_size + entry.stat().st_size
        total = shell_bytes + adapter.stat().st_size + rule.stat().st_size
        self.assertEqual(report["productionBytes"], total)
        self.assertEqual(report["layers"]["shell"], {"bytes": shell_bytes, "sharePercent": 100 * shell_bytes / total})
        self.assertEqual(report["baseline"], {"total": 1, "byRule": {"direction": 1}})
        self.assertEqual(report["flags"], {"useCaseInside": {"count": 1, "modules": ["command"], "allowlisted": []},
                                          "domainInside": {"count": 1, "modules": ["rule"], "allowlisted": ["rule"]},
                                          "cliInside": {"count": 1, "modules": ["effects"], "allowlisted": []}})
        with redirect_stdout(io.StringIO()):
            self.assertEqual(layers.main(["--root", str(self.root), "--report"]), 0)

    def test_unallowlisted_flags_fail_even_with_valid_membership_and_sizes(self):
        self.source("command", "def run():\n    print('" + "x" * 8000 + "')\n")
        self.source("rule", "def decide():\n    return '" + "é" * 1500 + "'\n")
        self.source("parser", "from argparse import ArgumentParser\n")
        inner_families = family("application", "rule"), family("adapter", "parser")
        self.declare(*inner_families, family("shell", "command"))
        self.check(1, "Use case inside: command; move the use case to application",
                   "Domain inside: rule; extract the pure rules into domain",
                   "CLI inside: parser; move argument parsing to a shell")
        self.source("command", "")
        self.declare(*inner_families, family("shell", "command"),
                     allowlist=[flag_exception("domainInside", "rule"), flag_exception("cliInside", "parser")])
        self.check(0)

    def test_exception_for_a_different_flag_is_stale_and_does_not_hide_regression(self):
        self.source("parser", "from argparse import ArgumentParser\n")
        self.declare(family("adapter", "parser"), allowlist=[flag_exception("domainInside", "parser")])
        self.check(1, "CLI inside: parser; move argument parsing to a shell",
                   "stale flagAllowlist row: Domain inside: parser is no longer flagged; remove the row")

    def test_flag_allowlist_rejects_malformed_rows_and_disallowed_exceptions(self):
        self.source("parser", "from argparse import ArgumentParser\n")
        valid = flag_exception("cliInside", "parser")
        for rows, diagnostic in (
            ([None], "expected a flag, module stem and non-empty reason"),
            ([{"flag": "cliInside", "module": "parser"}], "non-empty reason"),
            ([{**valid, "reason": " "}], "non-empty reason"),
            ([{**valid, "flag": "other"}], "unknown flag 'other'"),
            ([{**valid, "flag": "useCaseInside"}], "Use case inside does not allow exceptions"),
            ([{**valid, "module": "missing"}], "'missing' is not a production module"),
            ([valid, valid], "duplicate exception for CLI inside: parser"),
        ):
            with self.subTest(rows=rows):
                self.declare(family("adapter", "parser"), allowlist=rows)
                self.check(2, "flagAllowlist row #", diagnostic)

    def test_locking_syntax_and_recognizable_waits_in_standalone_adapter(self):
        self.source("standalone", """\
            import fcntl as fdctl
            import time as clock
            from fcntl import flock as hold_raw, LOCK_NB as no_wait, F_SETLKW as raw_wait
            from agent import git_mutation_lock as locks

            def acquire(fd):
                flags = fdctl.LOCK_EX | no_wait
                hold_raw(
                    fd, flags,
                )
                fdctl.lockf(fd, fdctl.LOCK_EX)
                fdctl.fcntl(fd, raw_wait, record)
                fdctl.fcntl(fd, fdctl.F_SETFD, fdctl.FD_CLOEXEC)
                fdctl.flock(fd, fdctl.LOCK_UN)

            def unbounded_retry(fd):
                while True:
                    try:
                        locks.hold(fd, busy=busy)
                        return
                    except BlockingIOError:
                        clock.sleep(0.01)

            def bounded_retry(fd):
                deadline = clock.monotonic() + 1
                while True:
                    try:
                        locks.hold(fd, busy=busy)
                        return
                    except BlockingIOError:
                        if clock.monotonic() >= deadline:
                            raise

            def infinite_deadline(fd):
                with locks.file_writer(fd, resource, wait=float('inf')):
                    pass
        """)
        self.declare(family("adapter", "standalone"))
        self.assertEqual([(site.scope, site.primitive, site.wait) for site in self.lock_sites()], [
            ("acquire", "fcntl.flock", "immediate"),
            ("acquire", "fcntl.lockf", "unbounded"),
            ("acquire", "fcntl.fcntl", "unbounded"),
            ("unbounded_retry", "shared-adapter", "unbounded"),
            ("infinite_deadline", "shared-adapter", "unbounded"),
        ])
        self.check(1, "direct lock acquisition (fcntl.flock, acquire)",
                   "unbounded locking wait (fcntl.lockf, acquire)", "unbounded locking wait (fcntl.fcntl, acquire)",
                   "unbounded locking wait (shared-adapter, unbounded_retry)",
                   "unbounded locking wait (shared-adapter, infinite_deadline)")

    def test_locking_ignores_claims_strings_comments_and_mutexes_but_not_lockfile_retry(self):
        self.source("tests/test_example", "import fcntl\nfcntl.flock(3, fcntl.LOCK_EX)")
        self.source("worker", """\
            import fcntl
            import os
            from threading import Lock
            Lock().acquire()
            os.open('startup.lock', os.O_CREAT | os.O_EXCL)
            '''fcntl.flock(3, fcntl.LOCK_EX)'''
            # fcntl.lockf(3, fcntl.LOCK_EX)
        """)
        self.declare(family("adapter", "worker"))
        self.check(0)
        self.source("worker", """\
            import os
            while True:
                try:
                    os.open('owner.lock', os.O_CREAT | os.O_EXCL)
                    break
                except FileExistsError:
                    pass
        """)
        self.check(1, "unbounded locking wait (exclusive-create, <module>)")

    def test_locking_exception_does_not_follow_duplicate_moved_or_changed_call(self):
        body = "import fcntl\ndef take(fd):\n    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n"
        path = self.source("standalone", body)
        reference = "tools/pivan-harness/tests/test_fixture.py::test_exclusion"
        self.source("tests/test_fixture", "def test_exclusion():\n    assert True\n")
        self.declare(family("adapter", "standalone"))
        site, = self.lock_sites()
        row = dict(zip(KEY_FIELDS, site.key()), resource="fixture resource", reason="fixture exception",
                   lifetimeOrder="held until fixture exit", test=reference)
        self.lock_exceptions(row)
        self.check(0)
        path.write_text(body.replace("flock(fd,", "flock(\n        fd,"))
        self.check(0)
        path.write_text(body + "\ndef other(fd):\n    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n")
        self.check(1, "standalone.py:6: direct lock acquisition (fcntl.flock, other)")
        path.write_text(body + "    fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)\n")
        self.check(1, "standalone.py:3: direct lock acquisition", "standalone.py:4: direct lock acquisition",
                   "stale locking exception")
        path.write_text(body.replace("def take", "def other"))
        self.check(1, "stale locking exception", "direct lock acquisition (fcntl.flock, other)")
        path.write_text(body.replace(" | fcntl.LOCK_NB", ""))
        self.check(1, "stale locking exception", "unbounded locking wait (fcntl.flock, take)")
        path.write_text("pass\n")
        self.check(1, "stale locking exception")
        self.lock_exceptions()
        self.check(0)

    def test_locking_manifest_and_test_references_fail_closed(self):
        self.source("standalone", "import fcntl\nfcntl.flock(3, fcntl.LOCK_EX | fcntl.LOCK_NB)\n")
        self.source("tests/test_fixture", "def other():\n    pass\n")
        self.declare(family("adapter", "standalone"))
        site, = self.lock_sites()
        row = dict(zip(KEY_FIELDS, site.key()), resource="fixture", reason="fixture rationale",
                   lifetimeOrder="fixture lifetime", test="tools/pivan-harness/tests/test_fixture.py::test_exclusion")
        self.lock_exceptions(row)
        self.check(1, f"unresolved regression test {row['test']}: no unique test with that name")
        for rows, diagnostic in (
            ([row, row], "duplicate exception for the same site"),
            ([{**row, "path": "tools/pivan-harness/*.py"}], "path and scope must name one source site"),
            ([{**row, "wait": "unknown"}], "invalid primitive or wait policy"),
            ([{**row, "lifetimeOrder": " "}], "expected exact site"),
            ([{**row, "test": "../other.py::test_exclusion"}], "exact same-language test path"),
        ):
            with self.subTest(diagnostic=diagnostic):
                self.lock_exceptions(*rows)
                self.check(2, diagnostic)
        self.lock_manifest.write_text('{"schemaVersion":1,"schemaVersion":1,"exceptions":[]}')
        self.check(2, "duplicate JSON field")
        self.lock_manifest.unlink()
        self.check(2, "locking-contract-exceptions.json", "missing or redirected file")

    def test_cli_exit_status_and_source_is_never_imported(self):
        self.source("core", "raise RuntimeError('must not execute the fixture')\n")
        self.declare(family("domain", "core"))
        result = subprocess.run([sys.executable, layers.__file__, "--root", str(self.root)],
                                capture_output=True, text=True, check=False)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertIn("1 modules, 0 baseline violations", result.stdout)


if __name__ == "__main__":
    unittest.main()
