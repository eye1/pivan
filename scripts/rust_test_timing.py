#!/usr/bin/env python3
"""Observe serial libtest output windows, never infer individual buffered timings.

The child retains ordinary libtest capture and runs once. A window groups every
completion delivered in one pipe read; its elapsed time includes dispatch/output
latency. Coalesced names share a cost, not fabricated per-test durations.
"""
from __future__ import annotations

import argparse
import codecs
import hashlib
import json
import os
import platform
import re
import selectors
import signal
import subprocess
import sys
import time
from pathlib import Path

ANSI = re.compile(r"\x1b\[[0-?]*[ -/]*[@-~]")
ROW = re.compile(r"^test (.+?) \.\.\. (ok|FAILED|ignored)(?:,.*)?$")
RESULT = re.compile(r"^test result: (?:ok|FAILED)\. (\d+) passed; (\d+) failed; (\d+) ignored;")
FILTERED = re.compile(r"; (\d+) filtered out;")
LIMIT = 20


def safe(text):
    return ''.join(c for c in ANSI.sub('', text) if c.isprintable())[:180]


class Observer:

    def __init__(self, filtered_only_in=None):
        self.filtered_binary = (re.compile(r'/' + re.escape(filtered_only_in) + r'-[0-9a-f]{16}(?:\.exe)?\)$')
                                if filtered_only_in else None)
        self.filter_allowed = False
        self.buffer = ''
        self.decoder = codecs.getincrementaldecoder('utf-8')(errors='replace')
        self.suites = []
        self.current = None
        self.identity = 'unidentified'
        self.boundary = None
        self.windows = []
        self.errors = []
        self.unavailable = 0
        self.window_count = 0
        self.finished = None

    def error(self, message):
        if message not in self.errors and len(self.errors) < LIMIT:
            self.errors.append(message)

    def feed(self, data, now):
        self.buffer += self.decoder.decode(data)
        lines = self.buffer.split('\n')
        self.buffer = lines.pop()
        if len(self.buffer) > 65536:
            self.error('overlong/unknown output; attribution incomplete')
            self.buffer = ''
        completed = []
        suite_for_window = self.current
        for raw in lines:
            line = ANSI.sub('', raw).strip()
            if line.startswith('Running ') or line.startswith('Doc-tests '):
                self.identity = safe(line)
                self.filter_allowed = bool(self.filtered_binary and line.startswith('Running unittests ')
                                           and self.filtered_binary.search(line))
            if line.startswith('Finished '):
                self.finished = safe(line)
            running = re.fullmatch(r'running (\d+) tests?', line)
            if running:
                self.flush_window(completed, now, suite_for_window)
                completed = []
                if self.current is not None:
                    self.error('new suite before previous result')
                if len(self.suites) >= 128:
                    self.error('suite limit exceeded')
                    continue
                self.current = {'identity': self.identity, 'selected': int(running[1]),
                                'ok': 0, 'FAILED': 0, 'ignored': 0, 'complete': False,
                                'started': now, 'observed_seconds': None}
                self.suites.append(self.current)
                suite_for_window = self.current
                self.boundary = now
            row = ROW.fullmatch(line)
            if row and self.current is not None:
                name, outcome = row.groups()
                self.current[outcome] += 1
                completed.append((safe(name), outcome))
            result = RESULT.match(line)
            if result and self.current is not None:
                self.flush_window(completed, now, suite_for_window)
                completed = []
                counts = tuple(self.current[k] for k in ('ok', 'FAILED', 'ignored'))
                if counts != tuple(map(int, result.groups())) or sum(counts) != self.current['selected']:
                    self.error('observed population differs from harness summary')
                if self.filtered_binary:
                    filtered = FILTERED.search(line)
                    if not filtered:
                        self.error('missing filtered test count: ' + self.identity)
                    elif int(filtered[1]) and not self.filter_allowed:
                        self.error('unexpected filtered tests outside the partitioned binary: ' + self.identity)
                self.current['complete'] = True
                self.current['observed_seconds'] = max(0, now - self.current['started'])
                self.current = None
                suite_for_window = None
                self.boundary = None
        self.flush_window(completed, now, suite_for_window)

    def flush_window(self, completed, now, suite):
        if not completed or suite is None:
            return
        names = [name for name, outcome in completed if outcome != 'ignored']
        elapsed = None if self.boundary is None or now == self.boundary else max(0, now - self.boundary)
        self.boundary = now
        if not names:
            return
        self.window_count += 1
        if elapsed is None:
            self.unavailable += len(names)
        record = {'suite': suite['identity'], 'names': names[:8], 'population': len(names),
                  'family_id': hashlib.sha256('\0'.join(names).encode()).hexdigest()[:12],
                  'observed_seconds': elapsed}
        self.windows.append(record)
        self.windows.sort(key=lambda w: (-(w['observed_seconds'] or 0), w['suite'], w['family_id']))
        del self.windows[LIMIT:]

    def report(self, elapsed, status, interrupted):
        self.buffer += self.decoder.decode(b'', final=True)
        pending = None
        if self.current is not None:
            pending = safe(self.buffer) if self.buffer.startswith('test ') else 'unavailable'
        if not self.suites:
            self.error('no libtest population observed (build/spawn failure or unsupported output)')
        if self.current is not None or self.buffer.strip():
            self.error('unfinished output/suite; no completed duration for pending work')
        return {'method': 'monotonic serial output windows; coalesced completions share one interval',
                'limits': 'Includes dispatch/pipe latency; not native per-test timings. Startup/build/gaps cannot be disjointly assigned. Same-read work is unavailable, not zero.',
                'total_seconds': elapsed, 'child_status': status, 'interrupted': interrupted,
                'cargo_preparation': self.finished, 'suites': self.suites,
                'windows_observed': self.window_count, 'same_read_unavailable_tests': self.unavailable,
                'slow_windows': self.windows, 'pending': pending, 'diagnostic_errors': self.errors}


def render(report):
    lines = ['Rust test-cost attribution', report['method'], report['limits'],
             f"child_status={report['child_status']} interrupted={report['interrupted']} total={report['total_seconds']:.3f}s",
             f"windows={report['windows_observed']} same-read-unavailable={report['same_read_unavailable_tests']}"]
    if report.get('environment'):
        lines.extend(f'{key}={safe(str(value))}' for key, value in report['environment'].items())
    if report['cargo_preparation']:
        lines.append(report['cargo_preparation'])
    for suite in report['suites']:
        observed = suite['ok'] + suite['FAILED'] + suite['ignored']
        lines.append(suite['identity'])
        lines.append(f"  selected={suite['selected']} observed={observed} passed={suite['ok']} failed={suite['FAILED']} ignored={suite['ignored']} complete={suite['complete']} observed-suite={suite['observed_seconds']}")
    for window in report['slow_windows']:
        value = window['observed_seconds']
        cost = 'unavailable' if value is None else ('<0.001s' if value < 0.001 else f'{value:.3f}s')
        lines.append(f"{cost} family={window['family_id']} n={window['population']} {window['suite']}")
        lines.extend(f'  {name}' for name in window['names'])
        if window['population'] > len(window['names']):
            lines.append('  additional coalesced names omitted; no individual allocation')
    if report['pending']:
        lines.append('incomplete: ' + report['pending'])
    lines.extend('diagnostic incomplete: ' + error for error in report['diagnostic_errors'])
    return '\n'.join(line[:220] for line in lines) + '\n'


def run(command, report_path=None, *, filtered_only_in=None):
    observer = Observer(filtered_only_in)
    started = time.monotonic()
    interrupted = 0
    child = None
    deadline = None

    def cancel(signum, _frame):
        nonlocal interrupted, deadline
        if not interrupted:
            interrupted = signum
            deadline = time.monotonic() + 3
            if child is not None:
                try:
                    os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass

    previous = {sig: signal.signal(sig, cancel) for sig in (signal.SIGINT, signal.SIGTERM, signal.SIGHUP)}
    try:
        try:
            child = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
                                     start_new_session=True)
        except OSError as exc:
            observer.error('spawn failure: ' + type(exc).__name__)
            status = 127
        else:
            if interrupted:
                try:
                    os.killpg(child.pid, signal.SIGTERM)
                except ProcessLookupError:
                    pass
            with selectors.DefaultSelector() as selector:
                selector.register(child.stdout, selectors.EVENT_READ)
                while selector.get_map() or child.poll() is None:
                    if deadline is not None and time.monotonic() >= deadline:
                        try:
                            os.killpg(child.pid, signal.SIGKILL)
                        except ProcessLookupError:
                            pass
                        deadline = None
                    for key, _ in selector.select(timeout=0.1):
                        data = os.read(key.fd, 65536)
                        if not data:
                            selector.unregister(key.fileobj)
                            continue
                        sys.stdout.buffer.write(data)
                        sys.stdout.buffer.flush()
                        observer.feed(data, time.monotonic())
            status = child.wait()
            child.stdout.close()
        status = 128 + interrupted if interrupted else (128 - status if status < 0 else status)
        report = observer.report(time.monotonic() - started, status, bool(interrupted))
        report['environment'] = {'platform': platform.platform(), 'run': os.environ.get('GITHUB_RUN_ID'),
                                 'attempt': os.environ.get('GITHUB_RUN_ATTEMPT'),
                                 'source': os.environ.get('GITHUB_SHA'), 'cache_warmth': 'unavailable'}
        text = render(report)
        diagnostic_failed = bool(report['diagnostic_errors'])
        try:
            sys.stderr.write(text)
            sys.stderr.flush()
            if report_path:
                Path(report_path).write_text(json.dumps(report, indent=2) + '\n')
            summary = os.environ.get('GITHUB_STEP_SUMMARY')
            if summary:
                with open(summary, 'a') as output:
                    output.write('\n```text\n' + text + '```\n')
        except OSError as exc:
            diagnostic_failed = True
            try:
                sys.stderr.write('Rust timing report write failure: ' + type(exc).__name__ + '\n')
                sys.stderr.flush()
            except OSError:
                sys.stderr = open(os.devnull, 'w')
        return status or (2 if diagnostic_failed else 0)
    finally:
        if child is not None and child.poll() is None:
            os.killpg(child.pid, signal.SIGKILL)
            child.wait()
        for sig, handler in previous.items():
            signal.signal(sig, handler)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--report', help='optional bounded JSON evidence path')
    parser.add_argument('--filtered-only-in', metavar='UNIT_TEST_BINARY',
                        help='refuse filtered tests in any other harness')
    parser.add_argument('command', nargs=argparse.REMAINDER)
    args = parser.parse_args()
    command = args.command
    if not command or command[0] != '--' or len(command) < 2:
        parser.error('explicit command required after --; use ordinary serial libtest output')
    return run(command[1:], args.report, filtered_only_in=args.filtered_only_in)


if __name__ == '__main__':
    sys.exit(main())
