import json
from pathlib import Path
import signal
import subprocess
import sys
import tempfile
import unittest

from scripts.rust_test_timing import Observer, render

ROOT = Path(__file__).resolve().parents[2]
HELPER = ROOT / 'scripts/rust_test_timing.py'


class RustTimingTests(unittest.TestCase):
    def test_cost_belongs_to_window_not_first_buffered_case(self):
        observer = Observer()
        observer.feed(b'Running suite-a\nrunning 3 tests\ntest cheap ... ', 10)
        observer.feed(b'ok\ntest expensive ... ok\ntest ignored ... ignored\n', 12)
        observer.feed(b'test result: ok. 2 passed; 0 failed; 1 ignored;\n', 12.1)
        report = observer.report(3, 0, False)
        self.assertEqual(report['diagnostic_errors'], [])
        self.assertEqual(report['slow_windows'][0]['names'], ['cheap', 'expensive'])
        self.assertEqual(report['slow_windows'][0]['observed_seconds'], 2)
        self.assertEqual(report['suites'][0]['ignored'], 1)

    def test_partial_ansi_fast_same_name_across_binaries_and_filtered_population(self):
        observer = Observer()
        observer.feed(b'Running a\nrunning 1 test\n\x1b[32mtest sha', 1)
        observer.feed(b'red ... ok\x1b[0m\ntest result: ok. 1 passed; 0 failed; 0 ignored; 3 filtered out;\n', 2)
        observer.feed(b'Running b\nrunning 1 test\ntest shared ... ok\ntest result: ok. 1 passed; 0 failed; 0 ignored;\n', 3)
        report = observer.report(4, 0, False)
        self.assertEqual(report['diagnostic_errors'], [])
        self.assertEqual([w['suite'] for w in report['slow_windows']], ['Running a', 'Running b'])
        self.assertIsNone(report['slow_windows'][1]['observed_seconds'])
        self.assertEqual(report['same_read_unavailable_tests'], 1)

    def test_unfinished_and_unknown_output_never_manufacture_a_pass(self):
        observer = Observer()
        observer.feed(b'running 2 tests\ntest first ... ok\ntest unfinished ... ', 1)
        report = observer.report(5, 143, True)
        self.assertFalse(report['suites'][0]['complete'])
        self.assertIn('unfinished', report['pending'])
        self.assertTrue(report['diagnostic_errors'])
        self.assertEqual(report['suites'][0]['ok'], 1)
        observer = Observer()
        observer.feed(b'running 1 test\nunknown result\ntest result: ok. 1 passed; 0 failed; 0 ignored;\n', 1)
        self.assertIn('population differs', observer.errors[0])

    def test_report_is_bounded_and_control_characters_are_not_republished(self):
        observer = Observer()
        observer.feed(b'running 100 tests\n', 0)
        for index in range(100):
            observer.feed(f'test case{index}\x1b[31m ... ok\n'.encode(), index + 1)
        observer.feed(b'test result: ok. 100 passed; 0 failed; 0 ignored;\n', 101)
        report = observer.report(101, 0, False)
        self.assertEqual(len(report['slow_windows']), 20)
        self.assertNotIn('\x1b', render(report))
        report['suites'][0]['identity'] = 'x' * 180
        self.assertIn('complete=True', render(report))
        self.assertLessEqual(max(map(len, render(report).splitlines())), 220)
        observer.feed(b'x' * 65537, 102)
        self.assertEqual(observer.buffer, '')
        self.assertIn('overlong', observer.errors[0])

    def invoke(self, code, *, report=None, filtered_only_in=None):
        args = [sys.executable, str(HELPER)]
        if report is not None:
            args += ['--report', str(report)]
        if filtered_only_in is not None:
            args += ['--filtered-only-in', filtered_only_in]
        return subprocess.run(args + ['--', sys.executable, '-c', code], cwd=ROOT,
                              capture_output=True, timeout=10)

    def test_partition_filter_fails_closed_outside_the_selected_unit_binary(self):
        allowed = 'Running unittests src/lib.rs (target/debug/deps/pivan_lib-0123456789abcdef)'
        other = 'Running unittests src/lib.rs (target/debug/deps/pivan_domain-0123456789abcdef)'
        results = 'running 0 tests\ntest result: ok. 0 passed; 0 failed; 0 ignored; 0 measured;'
        first = f'{allowed}\n{results} 3 filtered out;\n'
        for suite, suffix, diagnostic in (
            (other, ' 0 filtered out;', b''),
            (other, ' 1 filtered out;', b'unexpected filtered tests'),
            ('Doc-tests pivan_lib', ' 1 filtered out;', b'unexpected filtered tests'),
            (other, '', b'missing filtered test count'),
        ):
            with self.subTest(suite=suite, suffix=suffix):
                output = f'{first}{suite}\n{results}{suffix}\n'
                result = self.invoke(f'print({output!r})', filtered_only_in='pivan_lib')
                self.assertEqual(result.returncode, 2 if diagnostic else 0, result.stderr)
                if diagnostic:
                    self.assertIn(diagnostic, result.stderr)

    def test_success_failure_build_failure_spawn_failure_and_report_failure(self):
        with tempfile.TemporaryDirectory() as temp:
            report = Path(temp) / 'report.json'
            output = 'running 1 test\ntest actual ... ok\ntest result: ok. 1 passed; 0 failed; 0 ignored;\n'
            result = self.invoke(f'print({output!r})', report=report)
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertTrue(json.loads(report.read_text())['suites'][0]['complete'])
            self.assertIn(b'test actual ... ok', result.stdout)
            failed = output.replace('... ok', '... FAILED').replace('ok. 1 passed; 0 failed', 'FAILED. 0 passed; 1 failed')
            result = self.invoke(f'import sys; print({failed!r}); sys.exit(101)', report=report)
            self.assertEqual(result.returncode, 101)
            self.assertEqual(json.loads(report.read_text())['suites'][0]['FAILED'], 1)
            self.assertEqual(self.invoke('import sys; sys.exit(42)').returncode, 42)
            self.assertEqual(self.invoke(f'print({output!r})', report=Path(temp) / 'missing' / 'report').returncode, 2)
            self.assertEqual(self.invoke(f'import sys; print({failed!r}); sys.exit(101)', report=Path(temp)).returncode, 101)
        missing = subprocess.run([sys.executable, str(HELPER), '--', '/nonexistent-rust-timing-command'], capture_output=True)
        self.assertEqual(missing.returncode, 127)
        self.assertIn(b'spawn failure', missing.stderr)

    def test_broken_diagnostic_stream_preserves_primary_status(self):
        for status in (0, 101):
            code = '''import sys
from scripts.rust_test_timing import run
class Broken:
    def write(self, text): raise OSError('closed sink')
    def flush(self): raise OSError('closed sink')
sys.stderr = Broken()
output = 'running 0 tests\\ntest result: ok. 0 passed; 0 failed; 0 ignored;\\n'
sys.exit(run([sys.executable, '-c', 'import sys; print(' + repr(output) + '); sys.exit(' + sys.argv[1] + ')']))
'''
            result = subprocess.run([sys.executable, '-c', code, str(status)], cwd=ROOT, capture_output=True)
            self.assertEqual(result.returncode, status or 2, result.stderr)

    def test_cancellation_still_escalates_after_child_closes_output(self):
        code = '''import os, signal
signal.signal(signal.SIGTERM, signal.SIG_IGN)
print('running 1 test', flush=True)
os.close(1)
os.close(2)
signal.pause()
'''
        process = subprocess.Popen([sys.executable, str(HELPER), '--', sys.executable, '-c', code],
                                   stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        try:
            self.assertEqual(process.stdout.readline(), b'running 1 test\n')
            process.send_signal(signal.SIGTERM)
            _, stderr = process.communicate(timeout=8)
            self.assertEqual(process.returncode, 143, stderr)
            self.assertIn(b'complete=False', stderr)
        finally:
            if process.poll() is None:
                process.kill()
            process.communicate()

    def test_unknown_successful_child_is_diagnostic_failure(self):
        result = self.invoke('print("not libtest")')
        self.assertEqual(result.returncode, 2)
        self.assertIn(b'no libtest population', result.stderr)

    def test_cancellation_reaps_owned_group_and_keeps_incomplete_evidence(self):
        with tempfile.TemporaryDirectory() as temp:
            report = Path(temp) / 'report.json'
            code = '''import signal, subprocess, sys
subprocess.Popen([sys.executable, '-c', 'import signal; signal.pause()'])
print('running 1 test', flush=True)
print('test pending ... ', end='', flush=True)
signal.pause()
'''
            process = subprocess.Popen([sys.executable, str(HELPER), '--report', str(report), '--', sys.executable, '-c', code],
                                       stdout=subprocess.PIPE, stderr=subprocess.PIPE)
            try:
                self.assertEqual(process.stdout.readline(), b'running 1 test\n')
                process.send_signal(signal.SIGTERM)
                stdout, stderr = process.communicate(timeout=8)
                self.assertEqual(process.returncode, 143, stderr)
                saved = json.loads(report.read_text())
                self.assertTrue(saved['interrupted'])
                self.assertFalse(saved['suites'][0]['complete'])
                self.assertNotIn('passed=1', stderr.decode())
            finally:
                if process.poll() is None:
                    process.kill()
                process.communicate()


if __name__ == '__main__':
    unittest.main()
