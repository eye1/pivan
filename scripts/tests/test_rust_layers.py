import contextlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

from scripts import rust_layers

SCRIPT = Path(__file__).resolve().parents[1] / 'check-rust-backend-guardrails.py'
spec = importlib.util.spec_from_file_location('rust_layer_guard', SCRIPT)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)

REASON = 'This fixture measures the native adapter boundary.'
PATH = 'src/lib.rs'
COMMAND = '#[tauri::command]\nfn endpoint() {}\n'


def padded(prefix, size):
    return prefix + ' ' * (size - len(prefix) - 1) + '}'


def workflow(decisions=8, effects=3, size=8000):
    return padded('fn orchestrate() {' + ' if true {}' * decisions + ' env::var("key");' * effects, size)


class RustLayersTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.rust = self.root / 'src-tauri'
        self.src = self.rust / 'src'
        self.core = self.rust / 'crates'
        self.inventory_path = self.rust / 'backend-ownership.json'
        self.inventory = {'schemaVersion': 2, 'owners': []}
        self.manifest = {'schemaVersion': 1, 'flagAllowlist': [], 'sizes': []}
        self.json_file(rust_layers.PRODUCTION_SIZES, {'schemaVersion': 1, 'entries': []})

    def json_file(self, path, data):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(data), encoding='utf-8')

    def source(self, path, content, own=True):
        target = self.rust / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(content.encode('utf-8'))
        unit = guard.unit_of(path)
        if own and not any(unit in entry['units'] for entry in self.inventory['owners']):
            self.inventory['owners'].append(dict(layer=guard.crate_layer(path), capability='fixture',
                                                 role='fixture', units=[unit]))
        return target

    def allow(self, flag='transportInside', path=PATH):
        self.manifest['flagAllowlist'].append(dict(flag=flag, path=path, reason=REASON))

    def pin(self, path=PATH, size=None):
        self.manifest['sizes'].append(dict(path=path, bytes=(self.rust / path).stat().st_size if size is None else size,
                                           reason=REASON))

    def check(self):
        self.json_file(rust_layers.MANIFEST, self.manifest)
        paths = sorted(p for p in self.rust.rglob('*.rs') if not p.is_relative_to(self.rust / 'tests'))
        placement = guard.TestPlacement(paths, [self.src / 'lib.rs'])
        return '\n'.join(rust_layers.check(self.root, placement, self.inventory, guard.unit_of, guard.test_attribute))

    def run_report(self, *args):
        self.json_file(rust_layers.MANIFEST, self.manifest)
        self.source('build.rs', '')
        self.json_file('src-tauri/backend-ownership.json', self.inventory)
        out, err = io.StringIO(), io.StringIO()
        with (patch.multiple(guard, ROOT=self.root, TAURI_SRC=self.src, CORE=self.core,
                             BUILD_RS=self.rust / 'build.rs', OWNERSHIP=self.inventory_path),
              patch.object(guard.subprocess, 'run', side_effect=AssertionError('report invoked a subprocess')),
              contextlib.redirect_stdout(out), contextlib.redirect_stderr(err)):
            result = guard.main(list(args))
        return result, out.getvalue(), err.getvalue()

    def test_flag_hits_allowlisted_hits_and_stale_or_malformed_rows(self):
        cases = (
            ('domainInside', padded('fn pure() {', 3000), padded('fn pure() {', 2999)),
            ('useCaseInside', workflow(), workflow(size=7999)),
            ('transportInside', COMMAND, COMMAND.replace('tauri::command', 'tauri::command_other')),
        )
        for flag, hit, miss in cases:
            with self.subTest(flag=flag):
                self.manifest['flagAllowlist'].clear()
                self.manifest['sizes'].clear()
                self.source(PATH, hit)
                self.assertIn(f'{PATH}: {flag} has no allowance; move the code inward', self.check())
                self.allow(flag)
                self.pin()
                self.assertEqual(self.check(), '')
                self.source(PATH, miss)
                self.manifest['sizes'][0]['bytes'] = len(miss.encode('utf-8'))
                self.assertEqual(self.check(), f'{PATH}: stale {flag} allowance in {rust_layers.MANIFEST}; '
                                 'remove the row in the PR that cleared the flag')
                self.manifest['flagAllowlist'][0]['reason'] = 'TBD concrete reason eventually'
                self.assertRegex(self.check(), r'flagAllowlist row 1 \(src/lib\.rs\): generic reason')

    def test_domain_share_and_command_exclusion(self):
        pure = padded('fn pure() {', 3000)
        for effect_bytes in (9000, 9001):
            with self.subTest(effect_bytes=effect_bytes):
                self.source(PATH, pure + '\n' + padded('fn adapter() { env::var("key");', effect_bytes))
                self.assertEqual('domainInside has no allowance' in self.check(), effect_bytes == 9000)
        self.source(PATH, padded('#[tauri::command]\nfn endpoint() {', 4000))
        self.assertIn('transportInside has no allowance', self.check())
        self.assertNotIn('domainInside', self.check())

    def test_use_case_decision_effect_and_aggregate_boundaries(self):
        for decisions, effects in ((7, 3), (8, 2)):
            with self.subTest(decisions=decisions, effects=effects):
                self.source(PATH, workflow(decisions, effects))
                self.assertEqual(self.check(), '')
        body = ' if true {}' * 8 + ' io(); io(); io(); env::args();'
        self.source(PATH, 'fn io() { fs::read("data"); }\n' + padded('fn assemble() {' + body, 8000))
        self.assertEqual(self.check(), '')
        body += ' env::vars();'
        halves = [padded(f'fn assemble_{i}() {{' + body, 4000) for i in range(2)]
        self.source(PATH, 'fn io() { fs::read("data"); }\n' + '\n'.join(halves))
        self.assertIn('useCaseInside has no allowance', self.check())

    def test_transport_exemptions_do_not_exempt_other_flags(self):
        for path in ('src/transport.rs', 'src/transport/commands.rs', 'crates/pivan-domain/src/lib.rs'):
            self.source(path, COMMAND + padded('fn pure() {', 3000))
        violations = self.check().splitlines()
        self.assertEqual(len(violations), 2)
        self.assertTrue(all('domainInside' in line and 'src/transport' in line for line in violations))

    def test_cfg_test_sources_and_statements_do_not_trigger_flags(self):
        self.source(PATH, '#[cfg(test)] mod tests;\n#[cfg(test)]\n' + COMMAND
                    + '#[cfg(test)]\n' + padded('fn pure() {', 3000)
                    + '\n' + padded('fn assemble() { fs::read("a"); env::args(); env::vars();'
                                    + ' if true {}' * 7 + ' #[cfg(test)] if true {}', 8100))
        test_path = 'src/tests.rs'
        self.source(test_path, COMMAND + padded('fn pure() {', 4000))
        self.assertEqual(self.check(), '')
        self.allow(path=test_path)
        self.pin(test_path)
        violations = self.check()
        self.assertIn('stale transportInside allowance', violations)
        self.assertIn('stale sizes row', violations)

    def test_cohort_growth_shrink_shared_mismatch_and_missing_file(self):
        target = self.source(PATH, COMMAND + ' ' * 513)
        recorded = target.stat().st_size
        self.allow()
        self.pin()
        for padding in (513, 1):
            with self.subTest(padding=padding):
                self.source(PATH, COMMAND + ' ' * padding)
                self.assertEqual(self.check(), '')
        self.source(PATH, COMMAND + ' ' * 514)
        self.assertIn('move the added code inward or raise the record', self.check())
        self.source(PATH, COMMAND)
        self.assertIn('lower the record', self.check())
        self.source(PATH, COMMAND + ' ')
        self.json_file(rust_layers.PRODUCTION_SIZES, {'schemaVersion': 1, 'entries': [
            dict(path='src-tauri/' + PATH, bytes=recorded - 1, reason=REASON),
        ]})
        self.assertIn(f'{rust_layers.MANIFEST} records {recorded} bytes but {rust_layers.PRODUCTION_SIZES}', self.check())
        target.unlink()
        self.assertIn('stale sizes row', self.check())

    def test_one_size_covers_two_flags_and_rows_retire_together(self):
        self.source(PATH, COMMAND + padded('fn pure() {', 3000) + ' ' * 512)
        self.pin()
        self.assertIn('stale sizes row', self.check())
        self.allow()
        self.allow('domainInside')
        self.assertEqual(self.check(), '')
        self.manifest['sizes'].clear()
        self.assertIn('missing sizes row', self.check())
        self.pin()
        self.manifest['flagAllowlist'].remove(self.manifest['flagAllowlist'][0])
        self.source(PATH, padded('fn pure() {', 3000))
        self.assertIn('shrank', self.check())
        self.assertNotIn('stale sizes row', self.check())

    def test_malformed_manifest_and_reasons(self):
        valid_flag = dict(flag='transportInside', path=PATH, reason=REASON)
        valid_size = dict(path=PATH, bytes=len(COMMAND), reason=REASON)
        self.source(PATH, COMMAND)
        for overrides, message in (
            ({'schemaVersion': True}, 'expected schemaVersion 1'),
            ({'schemaVersion': 2}, 'expected schemaVersion 1'),
            ({'extra': []}, 'provide exactly schemaVersion, flagAllowlist, sizes'),
            ({'sizes': {}}, 'sizes must be an array'),
            ({'flagAllowlist': [dict(valid_flag, extra=True)]}, 'flagAllowlist row 1: provide exactly'),
            ({'flagAllowlist': [dict(valid_flag, flag=[])]}, 'flagAllowlist row 1 .*unknown flag'),
            ({'flagAllowlist': [valid_flag, valid_flag]}, 'flagAllowlist row 2 .*duplicate'),
            ({'sizes': [valid_size, valid_size]}, 'sizes row 2 .*duplicate'),
            ({'sizes': [{'path': PATH, 'bytes': 1}]}, 'sizes row 1: provide exactly path, bytes, reason'),
        ):
            with self.subTest(overrides=overrides):
                self.manifest = dict({'schemaVersion': 1, 'flagAllowlist': [valid_flag], 'sizes': [valid_size]}, **overrides)
                self.assertRegex(self.check(), message)
        for path in ('crates/x.rs', '/src/lib.rs', 'src//lib.rs', 'src/./lib.rs', 'src/../lib.rs', 'src/**/*.rs', 'src\\x.rs'):
            with self.subTest(path=path):
                self.manifest = dict(schemaVersion=1, flagAllowlist=[dict(valid_flag, path=path)], sizes=[])
                self.assertRegex(self.check(), r'flagAllowlist row 1: path must be normalized under src/')
        for value in (True, 1.5, '8', -1):
            with self.subTest(bytes=value):
                self.manifest = dict(schemaVersion=1, flagAllowlist=[valid_flag], sizes=[dict(valid_size, bytes=value)])
                self.assertRegex(self.check(), r'sizes row 1 .*bytes must be a non-negative integer')
        for reason in ('', None, 'Existing file.', 'Only three words'):
            with self.subTest(reason=reason):
                self.manifest = dict(schemaVersion=1, flagAllowlist=[valid_flag], sizes=[dict(valid_size, reason=reason)])
                self.assertRegex(self.check(), r'sizes row 1 .*reason')

    def test_json_requires_report(self):
        stderr = io.StringIO()
        with self.assertRaises(SystemExit) as error, contextlib.redirect_stderr(stderr):
            guard.main(['--json'])
        self.assertEqual(error.exception.code, 2)
        self.assertIn('--json requires --report', stderr.getvalue())

    def test_report_rejects_bad_inputs(self):
        self.source(PATH, COMMAND)
        self.inventory['schemaVersion'] = 1
        rc, out, err = self.run_report('--report', '--json')
        self.assertEqual((rc, out), (1, ''))
        self.assertIn('unsupported backend ownership schema', err)
        self.inventory['schemaVersion'] = 2
        self.manifest['sizes'] = 'not rows'
        rc, out, err = self.run_report('--report', '--json')
        self.assertEqual((rc, out), (1, ''))
        self.assertIn(f'{rust_layers.MANIFEST}: sizes must be an array', err)

    def test_report_json_is_stable_and_ignores_gate_findings(self):
        tests = '#[cfg(test)] mod cases;#[cfg(test)] use std::fs::{read, write};'
        fs_test = '#[test] fn reads() { tempfile::tempdir(); }'
        git_test = '#[test] fn git_call() { Command::new("git").output(); }'
        core = 'fn core() {}'
        self.source(PATH, COMMAND + tests)
        self.source('src/cases.rs', fs_test)
        self.source('tests/integration.rs', git_test, own=False)
        self.source('crates/pivan-domain/src/lib.rs', core)
        self.pin(size=1)
        rc, out, err = self.run_report('--report', '--json')
        self.assertEqual((rc, err), (0, ''))
        self.assertEqual(self.run_report('--report', '--json'), (0, out, ''))
        self.assertEqual(json.loads(out), {
            'productionBytes': len(COMMAND) + len(core),
            'testBytes': len(tests) + len(fs_test) + len(git_test),
            'layers': {
                'domain': dict(productionBytes=len(core), sharePercent=25.5, testBytes=0, tests=0, fsTests=0, gitTests=0),
                'application': dict(productionBytes=0, sharePercent=0.0, testBytes=0, tests=0, fsTests=0, gitTests=0),
                'outer': dict(productionBytes=len(COMMAND), sharePercent=74.5, testBytes=len(tests) + len(fs_test), tests=1, fsTests=1, gitTests=0),
                'test': dict(productionBytes=0, sharePercent=0.0, testBytes=len(git_test), tests=1, fsTests=0, gitTests=1),
            },
            'outer': dict(pureFnBytes=len(COMMAND) - 1, effectfulBytes=0, structuralBytes=1),
            'tests': dict(total=2, fs=1, temp=1, git=1, fsFiles=1, gitFiles=1),
            'flags': {'domainInside': dict(count=0, files=[], allowlisted=[]),
                      'useCaseInside': dict(count=0, files=[], allowlisted=[]),
                      'transportInside': dict(count=1, files=[PATH], allowlisted=[])},
            'sizes': {'covered': 1, 'bytes': 1},
        })
        rc, text, err = self.run_report('--report')
        self.assertEqual((rc, err), (0, ''))
        self.assertIn('are estimates', text)
        self.assertIn('transportInside: 1 files, 0 allowlisted', text)
