"""Portable subprocess smoke: never call real sudo, APT or dpkg."""
import fcntl
import io
import json
import os
import signal
import shlex
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from contextlib import contextmanager, redirect_stdout
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from scripts import prepare_ci_linux_deps as deps

ROOT = Path(__file__).resolve().parents[2]
SOURCE = """Types: deb
URIs: http://azure.archive.ubuntu.com/ubuntu/
Suites: noble noble-updates noble-backports noble-security
Components: main restricted universe multiverse
Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg
"""
REGIONAL_HOSTS = tuple(region + '.ec2.archive.ubuntu.com' for region in (
    'us-east-1', 'us-east-2', 'eu-west-1', 'ap-southeast-2',
))
MIRRORS = (
    'http://azure.archive.ubuntu.com/ubuntu/\tpriority:1\n'
    'https://archive.ubuntu.com/ubuntu/\tpriority:2\n'
    'https://security.ubuntu.com/ubuntu/\tpriority:3\n'
)
MIRROR_SOURCE = SOURCE.replace('http://azure.archive.ubuntu.com/ubuntu/',
                               'mirror+file:/etc/apt/apt-mirrors.txt')
FAKE = '''#!/usr/bin/env python3
import json, os, signal, subprocess, sys, time
from pathlib import Path
name = sys.argv[1]
args = sys.argv[2:]
root = Path(os.environ['FAKE_ROOT'])
scenario = os.environ.get('FAKE_SCENARIO', '')
source = ''
for arg in args:
    if arg.startswith('Dir::Etc::sourceparts='):
        source = '\\n'.join(p.read_text() for p in Path(arg.split('=', 1)[1]).glob('*'))
with (root / 'calls').open('a') as log:
    log.write(json.dumps({'name': name, 'args': args, 'source': source}) + '\\n')
# Enumerate fixture primaries independently of the production host matcher.
primary = any(host in source for host in ('azure.archive.ubuntu.com', 'us-east-1.ec2.archive.ubuntu.com',
    'us-east-2.ec2.archive.ubuntu.com', 'eu-west-1.ec2.archive.ubuntu.com', 'ap-southeast-2.ec2.archive.ubuntu.com'))
ready = Path(os.environ['FAKE_READY'])
child_hang = scenario == 'child-hang' and primary and name == 'apt-get'
if not child_hang:
    ready.write_text('ready')
if name == 'dpkg':
    if scenario == 'dirty': print('package is unpacked but not configured')
    sys.exit(0)
if name == 'dpkg-query':
    print('unpacked' if scenario == 'unpacked' else 'installed')
    sys.exit(0)
if '--no-download' in args:
    if scenario == 'transaction':
        print('Connection timed out during dpkg transaction')
        sys.exit(100)
    if scenario == 'transaction-hang':
        (root / 'transaction-ready').write_text('ready')
        time.sleep(30)
    sys.exit(0)
if scenario == 'child-hang' and primary:
    child = subprocess.Popen([sys.executable, '-c',
        "import fcntl,os,signal,time; from pathlib import Path; "
        "f=Path(os.environ['FAKE_ROOT']).joinpath('child-lock').open('w'); "
        "fcntl.flock(f,fcntl.LOCK_EX); signal.signal(signal.SIGTERM,signal.SIG_IGN); "
        "f.write('ready'); f.flush(); time.sleep(30)"])
    child_ready_by = time.monotonic() + 5
    while not (root / 'child-lock').exists() and time.monotonic() < child_ready_by:
        time.sleep(0.01)
    while (root / 'child-lock').exists() and (root / 'child-lock').read_text() != 'ready' and time.monotonic() < child_ready_by:
        time.sleep(0.01)
    if not (root / 'child-lock').exists() or (root / 'child-lock').read_text() != 'ready':
        sys.exit(2)
    ready.write_text('ready')
    time.sleep(30)
if scenario == 'signature-hang':
    print('NO_PUBKEY followed by stalled transfer', flush=True)
    time.sleep(30)
if scenario == 'slow' or (scenario == 'primary-slow' and primary): time.sleep(30)
if scenario in ('signature', 'missing', 'suite', 'auth', 'hash', 'unknown', 'embedded', 'permission-network', 'permission-file'):
    print({'signature': 'NO_PUBKEY BADSIG Connection timed out',
           'missing': 'Unable to locate package imaginary',
           'suite': '404 repository does not have a Release file',
           'auth': '403 Forbidden https://secret-user:secret-password@example.invalid/private',
           'embedded': 'Downloaded 14032 bytes then Connection timed out',
           'permission-network': 'Permission denied: Could not connect to https://secret-user:secret-password@example.invalid/private',
           'permission-file': 'Permission denied: Could not open ' + next((arg.split('=', 1)[1] for arg in args if arg.startswith('Dir::State::lists=')), '/unattributed') + '/private',
           'hash': 'Hash Sum mismatch',
           'unknown': 'Unclassified fatal failure'}[scenario])
    sys.exit(100)
if scenario == 'both' or (scenario in ('fallback', 'download-fallback') and primary
                         and (scenario == 'fallback' or '--download-only' in args)):
    print('Failed to fetch: Connection timed out')
    sys.exit(100)
'''


class SourceCopyTests(unittest.TestCase):
    def copy(self, text=SOURCE, suffix='.sources', fallback=True, mirrors=None):
        with tempfile.TemporaryDirectory() as temporary:
            path = Path(temporary) / ('ubuntu' + suffix)
            path.write_text(text)
            mirror_file = Path(temporary) / 'apt-mirrors.txt'
            if mirrors is not None:
                mirror_file.write_text(mirrors)
            result = deps.source_copies(path, 'noble', fallback, mirror_file)
            self.assertEqual(path.read_text(), text)
            if mirrors is not None:
                self.assertEqual(mirror_file.read_text(), mirrors)
            return result

    def test_rejection_diagnostics_are_specific_without_echoing_urls_or_credentials(self):
        cases = [
            (SOURCE.replace('azure.archive.ubuntu.com', 'unexpected.ubuntu.com'), 'ubuntu-host-unexpected.ubuntu.com'),
            (SOURCE.replace('/ubuntu/', '/different/'), 'uri-shape'),
            (MIRROR_SOURCE.replace('apt-mirrors.txt', 'different-file'), 'mirror-reference'),
            (SOURCE.replace('Types: deb', 'Types: invalid'), 'fields-or-types'),
            (SOURCE.replace('http://', 'http://secret-user:secret-password@'), 'uri-shape'),
        ]
        for text, detail in cases:
            with self.subTest(detail=detail), self.assertRaises(deps.SetupError) as error:
                self.copy(text, fallback=False)
            self.assertEqual(error.exception.category, 'unsupported-source')
            self.assertEqual(error.exception.detail, detail)
            self.assertNotIn('secret', error.exception.detail)
            self.assertNotIn('://', error.exception.detail)

    def test_primary_preserves_signed_deb822_source(self):
        self.assertEqual(self.copy(fallback=False), SOURCE)

    def test_fallback_splits_security_preserving_every_suite_and_signature(self):
        result = self.copy()
        self.assertEqual(result.count('Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg'), 4)
        for suite in ('noble', 'noble-updates', 'noble-backports', 'noble-security'):
            self.assertIn('Suites: ' + suite + '\n', result)
        security = [block for block in result.split('\n\n') if 'Suites: noble-security' in block][0]
        self.assertIn('URIs: http://security.ubuntu.com/ubuntu/', security)
        self.assertEqual(result.count('URIs: http://archive.ubuntu.com/ubuntu/'), 3)
        self.assertNotIn('azure.archive', result)

    def test_runner_image_mirror_file_primary_and_security_fallback(self):
        # Exact layout from actions/runner-images ubuntu24/20260927.320.
        self.assertEqual(self.copy(MIRROR_SOURCE, fallback=False, mirrors=MIRRORS), SOURCE)
        self.assertEqual(self.copy(MIRROR_SOURCE, mirrors=MIRRORS), self.copy())
        classic = 'deb [signed-by=/key] mirror+file:/etc/apt/apt-mirrors.txt noble-security main\n'
        self.assertIn('security.ubuntu.com', self.copy(classic, '.list', mirrors=MIRRORS))
        self.assertIn('azure.archive.ubuntu.com', self.copy(classic, '.list', False, MIRRORS))

    def test_reported_us_east_2_source_is_supported(self):
        primary = SOURCE.replace('azure.archive.ubuntu.com', 'us-east-2.ec2.archive.ubuntu.com')
        self.assertEqual(self.copy(primary, fallback=False), primary)

    def test_aws_regional_archive_preserves_primary_and_signed_fallback(self):
        key = 'Signed-By:\n -----BEGIN PGP PUBLIC KEY BLOCK-----\n .\n abc\n -----END PGP PUBLIC KEY BLOCK-----\n'
        for host in REGIONAL_HOSTS:
            for scheme in ('http', 'https'):
                with self.subTest(host=host, scheme=scheme):
                    primary = SOURCE.replace('azure.archive.ubuntu.com', host).replace('http:', scheme + ':')
                    primary = primary.replace(SOURCE.splitlines()[-1] + '\n', key)
                    self.assertEqual(self.copy(primary, fallback=False), primary)
                    fallback = self.copy(primary)
                    self.assertEqual(fallback.count(key.rstrip()), 4)
                    self.assertEqual(fallback.count(scheme + '://archive.ubuntu.com/ubuntu/'), 3)
                    self.assertIn(scheme + '://security.ubuntu.com/ubuntu/\nSuites: noble-security', fallback)
                    classic = f'deb [arch=amd64 signed-by=/key] {scheme}://{host}/ubuntu/ noble-security main\n'
                    self.assertEqual(self.copy(classic, '.list', fallback=False), classic)
                    self.assertIn(f'{scheme}://security.ubuntu.com/ubuntu/ noble-security main',
                                  self.copy(classic, '.list'))
                    mirrors = MIRRORS.replace('http://azure.archive.ubuntu.com', scheme + '://' + host)
                    self.assertIn(scheme + '://' + host, self.copy(MIRROR_SOURCE, fallback=False, mirrors=mirrors))
                    self.assertIn('security.ubuntu.com', self.copy(MIRROR_SOURCE, mirrors=mirrors))
                    mirror_classic = classic.replace(f'{scheme}://{host}/ubuntu/', 'mirror+file:/etc/apt/apt-mirrors.txt')
                    self.assertEqual(self.copy(mirror_classic, '.list', False, mirrors), classic)
        for host in ('us-east-2.ec2.archive.ubuntu.com.example.org',
                     'prefix.us-east-2.ec2.archive.ubuntu.com',
                     'us-east-2.ec2.ports.ubuntu.com', 'arbitrary.ubuntu.com'):
            with self.subTest(host=host):
                if host.endswith('.ubuntu.com'):
                    with self.assertRaises(deps.SetupError):
                        self.copy(SOURCE.replace('azure.archive.ubuntu.com', host))
                else:
                    self.assertEqual(self.copy(SOURCE.replace('azure.archive.ubuntu.com', host)), '')

    def test_regional_namespace_requires_one_ascii_dns_label(self):
        for region in ('', 'us-east-0', 'us-east-01', 'us-east', 'us_east-2', 'us--east-2',
                       'us-east-2-extra', 'u-east-2', 'usa-east-2', 'üś-east-2', 'uK-east-2',
                       'aa-' + 'b' * 59 + '-1', 'aa-' + 'b' * 250 + '-1'):
            host = region + '.ec2.archive.ubuntu.com'
            with self.subTest(host=host), self.assertRaises(deps.SetupError) as error:
                self.copy(SOURCE.replace('azure.archive.ubuntu.com', host), fallback=False)
            self.assertEqual(error.exception.category, 'unsupported-source')
            self.assertLessEqual(len(error.exception.detail), len('ubuntu-host-') + 253)
        # Namespace shape, not existence: no DNS/region registry lookup in parsing.
        for region in ('zz-future-123', 'aa-' + 'b' * 58 + '-1', 'US-EAST-2'):
            self.assertTrue(deps.ubuntu_uri(f'https://{region}.ec2.archive.ubuntu.com/ubuntu'))

    def test_regional_hosts_retain_uri_suite_and_trust_refusals(self):
        uri = 'https://us-east-2.ec2.archive.ubuntu.com/ubuntu/'
        invalid_uris = (uri.replace('https:', 'ftp:'), uri.replace('/ubuntu/', '/other/'),
                        uri.replace('us-east-2', 'uK-east-2'),
                        uri.replace('https://', 'https://user:password@'),
                        uri.replace('https://', 'https://@'), uri.replace('.com/', '.com:443/'),
                        uri.replace('.com/', '.com:0/'), uri + '?token=secret', uri + '#secret')
        for invalid in invalid_uris:
            for suffix in ('.sources', '.list'):
                text = (SOURCE.replace('http://azure.archive.ubuntu.com/ubuntu/', invalid)
                        if suffix == '.sources' else f'deb [signed-by=/key] {invalid} noble main\n')
                with self.subTest(uri=invalid, suffix=suffix), self.assertRaises(deps.SetupError) as error:
                    self.copy(text, suffix, fallback=False)
                self.assertEqual(error.exception.category, 'unsupported-source')
                self.assertEqual(error.exception.detail, 'uri-shape')
                self.assertNotIn('secret', error.exception.detail)
            with self.subTest(mirror=invalid), self.assertRaises(deps.SetupError):
                self.copy(MIRROR_SOURCE, mirrors=invalid + ' priority:1\n')
        primary = SOURCE.replace('http://azure.archive.ubuntu.com/ubuntu/', uri)
        for text in (primary + 'Trusted: yes\n', primary + 'Allow-Insecure: yes\n',
                     primary.replace('noble noble-updates', 'jammy noble-updates'),
                     primary.replace(uri, uri + ' https://example.org/ubuntu/')):
            with self.subTest(text=text), self.assertRaises(deps.SetupError):
                self.copy(text, fallback=False)
        with self.assertRaises(deps.SetupError):
            self.copy(f'deb [trusted=yes] {uri} noble main\n', '.list', fallback=False)

    def test_mirror_file_cannot_select_arbitrary_paths_hosts_or_priorities(self):
        cases = [(MIRROR_SOURCE.replace('apt-mirrors.txt', 'other-file'), MIRRORS),
                 (MIRROR_SOURCE, None),
                 (MIRROR_SOURCE, MIRRORS.replace('archive.ubuntu.com', 'example.org')),
                 (MIRROR_SOURCE, MIRRORS.replace('priority:2', 'priority:1')),
                 (MIRROR_SOURCE, 'https://archive.ubuntu.com/ubuntu/ arbitrary:1\n')]
        for source, mirrors in cases:
            with self.subTest(source=source, mirrors=mirrors), self.assertRaises(deps.SetupError):
                self.copy(source, mirrors=mirrors)

    def test_multiline_signing_key_preserved(self):
        key = 'Signed-By:\n -----BEGIN PGP PUBLIC KEY BLOCK-----\n .\n abc\n -----END PGP PUBLIC KEY BLOCK-----\n'
        self.assertEqual(self.copy(SOURCE.replace(SOURCE.splitlines()[-1] + '\n', key)).count(key.rstrip()), 4)

    def test_classic_sources_preserve_options_and_security(self):
        result = self.copy('deb [arch=amd64 signed-by=/key.gpg] https://azure.archive.ubuntu.com/ubuntu noble-security main universe\n', '.list')
        self.assertIn('[arch=amd64 signed-by=/key.gpg]', result)
        self.assertIn('https://security.ubuntu.com/ubuntu/ noble-security main universe', result)

    def test_unrelated_sources_not_selected(self):
        self.assertEqual(self.copy(SOURCE.replace('azure.archive.ubuntu.com/ubuntu/', 'packages.microsoft.com/repos/code')), '')
        self.assertEqual(self.copy('deb https://example.org/packages stable main\n', '.list'), '')

    def test_unsupported_or_unsafe_sources_fail_closed(self):
        cases = [SOURCE.replace('noble noble-updates', 'jammy noble-updates'),
                 SOURCE.replace('azure.archive.ubuntu.com', 'ports.ubuntu.com'),
                 SOURCE.replace('/ubuntu/', '/different/'), SOURCE + 'Trusted: yes\n',
                 SOURCE.replace('Types: deb', 'Types: invalid'),
                 SOURCE.replace('URIs: http://', 'URIs: http://user:password@'),
                 SOURCE.replace('/ubuntu/', '/ubuntu/ https://example.org/ubuntu/'),
                 'not a source entry']
        for text in cases:
            with self.subTest(text=text), self.assertRaises(deps.SetupError):
                self.copy(text)
        with self.assertRaises(deps.SetupError):
            self.copy('deb [trusted=yes] http://archive.ubuntu.com/ubuntu noble main\n', '.list')


class FixtureClock:
    """Exclude only fake-interpreter startup; active operations/cleanup still tick.

    Production keeps its real monotonic clock. Tests use this module-local seam
    so a loaded xdist host cannot consume a simulated network deadline before the
    fake package manager (or its owned child) has even started.
    """
    def __init__(self):
        self.excluded = 0
        self.paused_at = None
        self.lock = threading.Lock()

    def monotonic(self):
        with self.lock:
            return (self.paused_at if self.paused_at is not None else time.monotonic()) - self.excluded

    @contextmanager
    def startup(self):
        with self.lock:
            self.paused_at = time.monotonic()
        try:
            yield
        finally:
            with self.lock:
                self.excluded += time.monotonic() - self.paused_at
                self.paused_at = None


class DependencySetupTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.sources = self.root / 'apt'
        (self.sources / 'sources.list.d').mkdir(parents=True)
        (self.sources / 'sources.list.d/ubuntu.sources').write_text(SOURCE)
        (self.sources / 'sources.list.d/thirdparty.list').write_text('deb https://example.org stable main\n')
        self.state = self.root / 'state'
        (self.state / 'dpkg').mkdir(parents=True)
        (self.state / 'apt/lists').mkdir(parents=True)
        commands = []
        fake = self.root / 'fake.py'
        fake.write_text(FAKE)
        for name in ('apt-get', 'dpkg', 'dpkg-query'):
            executable = self.root / name
            # Use the selected interpreter directly, not a PATH adapter/probe on
            # every short-lived fake process; preserve paths containing spaces.
            executable.write_text('#!/bin/sh\nexec ' + shlex.join([sys.executable, '-I', '-S', '-B', str(fake), name]) + ' "$@"\n')
            executable.chmod(0o755)
            commands.append(str(executable))
        self.clock = FixtureClock()
        clock_patch = patch.object(deps, 'time', SimpleNamespace(monotonic=self.clock.monotonic, sleep=time.sleep))
        clock_patch.start()
        self.addCleanup(clock_patch.stop)
        self.installer = deps.Installer(self.sources, self.state, 'noble', total=10,
                                        attempts=(0.7, 0.7), commands=tuple(commands))
        self.environment = patch.dict(os.environ, {'FAKE_ROOT': str(self.root), 'FAKE_SCENARIO': ''})
        self.environment.start()
        self.addCleanup(self.environment.stop)
        self.real_popen = subprocess.Popen
        self.command_paths = set(commands)
        self.start_count = 0
        process_patch = patch.object(deps.subprocess, 'Popen', self.start_fake)
        process_patch.start()
        self.addCleanup(process_patch.stop)

    def start_fake(self, argv, **kwargs):
        if argv[0] not in self.command_paths:
            return self.real_popen(argv, **kwargs)
        self.start_count += 1
        marker = self.root / f'process-ready-{self.start_count}'
        kwargs['env'] = {**kwargs.get('env', os.environ), 'FAKE_READY': str(marker)}
        with self.clock.startup():
            process = self.real_popen(argv, **kwargs)
            try:
                ready_by = time.monotonic() + 5
                while not marker.exists() and process.poll() is None and time.monotonic() < ready_by:
                    time.sleep(0.01)
                output = kwargs.get('stdout')
                diagnostic = ''
                if not marker.exists() and hasattr(output, 'seek'):
                    offset = output.tell()
                    output.seek(0)
                    diagnostic = output.read().decode(errors='replace')[-1000:]
                    output.seek(offset)
                self.assertTrue(marker.exists(),
                    f'fake package manager must reach readiness within five seconds; exit={process.poll()}; {diagnostic}')
            except BaseException:
                self.installer.process = process
                self.installer.stop_child()
                raise
        return process

    def calls(self, name='apt-get'):
        return [row for line in (self.root / 'calls').read_text().splitlines()
                if (row := json.loads(line))['name'] == name]

    def execute(self, scenario='', category=None):
        os.environ['FAKE_SCENARIO'] = scenario
        if category:
            with self.assertRaises(deps.SetupError) as error:
                self.installer.install()
            self.assertIn(category, error.exception.category)
        else:
            self.installer.install()
        self.assertEqual((self.sources / 'sources.list.d/ubuntu.sources').read_text(), SOURCE)
        self.assertEqual((self.sources / 'sources.list.d/thirdparty.list').read_text(), 'deb https://example.org stable main\n')

    def test_fixture_clock_excludes_only_interpreter_startup(self):
        clock = FixtureClock()
        with patch.object(time, 'monotonic', side_effect=[100, 101, 111, 112]):
            self.assertEqual(clock.monotonic(), 100)
            with clock.startup():
                self.assertEqual(clock.monotonic(), 101)
            self.assertEqual(clock.monotonic(), 102)

    def test_source_refusal_logs_redacted_detail_before_any_package_command(self):
        (self.sources / 'sources.list.d/ubuntu.sources').write_text(
            SOURCE.replace('http://', 'http://secret-user:secret-password@'))
        attempt = self.root / 'diagnostic'
        attempt.mkdir()
        log = io.StringIO()
        with redirect_stdout(log), self.assertRaises(deps.SetupError) as error:
            self.installer.acquire(attempt, 1)
        self.assertEqual(error.exception.category, 'unsupported-source')
        self.assertIn('source=ubuntu.sources category=unsupported-source detail=uri-shape', log.getvalue())
        self.assertNotIn('secret', log.getvalue())
        self.assertNotIn('://', log.getvalue())
        self.assertFalse((self.root / 'calls').exists())

    def test_owned_public_metadata_scratch_is_sandbox_traversable_not_writable(self):
        acquire = self.installer.acquire
        def check_sandbox_access(root, attempt):
            # APT's _apt process must traverse this parent even when APT creates
            # its own sandbox-owned partial directories below it.
            mode = root.parent.stat().st_mode & 0o777
            self.assertEqual(mode, 0o755)
            self.assertEqual(root.parent.stat().st_uid, os.geteuid())
            self.assertEqual(mode & 0o022, 0)
            return acquire(root, attempt)
        with patch.object(self.installer, 'acquire', side_effect=check_sandbox_access):
            self.execute()

    def test_primary_success_network_options_and_package_verification(self):
        self.execute()
        calls = self.calls()
        self.assertEqual(len(calls), 3)
        self.assertIn('--download-only', calls[1]['args'])
        self.assertIn('--no-download', calls[2]['args'])
        for call in calls:
            for option in ('Acquire::http::Timeout=30', 'Acquire::https::Timeout=30',
                           'Acquire::Retries=1', 'APT::Update::Error-Mode=any',
                           'APT::Get::AllowUnauthenticated=false'):
                self.assertIn(option, call['args'])
            self.assertNotIn('example.org', call['source'])
        self.assertEqual(len(self.calls('dpkg-query')), len(deps.PACKAGES))

    def test_real_runner_mirror_layout_uses_only_two_controlled_attempts(self):
        source = self.sources / 'sources.list.d/ubuntu.sources'
        source.write_text(MIRROR_SOURCE)
        mirrors = self.sources / 'apt-mirrors.txt'
        mirrors.write_text(MIRRORS)
        os.environ['FAKE_SCENARIO'] = 'fallback'
        self.installer.install()
        self.assertEqual(sum('update' in row['args'] for row in self.calls()), 2)
        self.assertNotIn('mirror+file:', ''.join(row['source'] for row in self.calls()))
        self.assertEqual(source.read_text(), MIRROR_SOURCE)
        self.assertEqual(mirrors.read_text(), MIRRORS)

    def test_aws_source_acquires_and_verifies_without_mutating_runner(self):
        for host in REGIONAL_HOSTS:
            for scenario in ('', 'fallback', 'download-fallback'):
                with self.subTest(host=host, scenario=scenario):
                    self.check_regional_acquisition(host, scenario)

    def check_regional_acquisition(self, host, scenario):
        source = self.sources / 'sources.list.d/ubuntu.sources'
        primary = SOURCE.replace('azure.archive.ubuntu.com', host)
        source.write_text(primary)
        for mirror in (False, True):
            with self.subTest(mirror=mirror):
                source.write_text(MIRROR_SOURCE if mirror else primary)
                mirrors = MIRRORS.replace('azure.archive.ubuntu.com', host)
                (self.sources / 'apt-mirrors.txt').write_text(mirrors)
                (self.root / 'calls').unlink(missing_ok=True)
                self.installer.deadline = self.clock.monotonic() + 10
                os.environ['FAKE_SCENARIO'] = scenario
                self.installer.install()
                calls = self.calls()
                self.assertEqual(len(calls), (5 if scenario == 'download-fallback' else 4) if scenario else 3)
                self.assertIn(primary.strip(), calls[0]['source'])
                self.assertEqual(sum('update' in row['args'] for row in calls), 2 if scenario else 1)
                self.assertEqual(sum('--no-download' in row['args'] for row in calls), 1)
                if scenario:
                    self.assertIn('http://archive.ubuntu.com/ubuntu/', calls[-1]['source'])
                    self.assertIn('http://security.ubuntu.com/ubuntu/', calls[-1]['source'])
                    self.assertNotIn('ec2.archive.ubuntu.com', calls[-1]['source'])
                self.assertEqual(len(self.calls('dpkg-query')), len(deps.PACKAGES))
                self.assertEqual(source.read_text(), MIRROR_SOURCE if mirror else primary)
                self.assertEqual((self.sources / 'apt-mirrors.txt').read_text(), mirrors)
                self.assertEqual(sum('--download-only' in row['args'] for row in calls),
                                 2 if scenario == 'download-fallback' else 1)
                for row in calls:
                    self.assertIn('Signed-By: /usr/share/keyrings/ubuntu-archive-keyring.gpg', row['source'])
                    self.assertNotIn('example.org', row['source'])
                self.assertEqual((self.sources / 'sources.list.d/thirdparty.list').read_text(),
                                 'deb https://example.org stable main\n')

    def test_regional_trust_failure_never_falls_back(self):
        primary = SOURCE.replace('azure.archive.ubuntu.com', 'us-east-2.ec2.archive.ubuntu.com')
        source = self.sources / 'sources.list.d/ubuntu.sources'
        source.write_text(primary)
        os.environ['FAKE_SCENARIO'] = 'signature'
        with self.assertRaises(deps.SetupError) as error:
            self.installer.install()
        self.assertEqual(error.exception.category, 'fatal-metadata-or-configuration')
        self.assertEqual(len(self.calls()), 1)
        self.assertIn(primary.strip(), self.calls()[0]['source'])
        self.assertEqual(source.read_text(), primary)

    def test_transport_fallback_on_update_and_download(self):
        for scenario in ('fallback', 'download-fallback'):
            with self.subTest(scenario=scenario):
                # Reset fixture calls/deadline between the two independent experiments.
                (self.root / 'calls').unlink(missing_ok=True)
                self.installer.deadline = self.clock.monotonic() + 10
                self.execute(scenario)
                calls = self.calls()
                self.assertEqual(sum('update' in row['args'] for row in calls), 2)
                self.assertEqual(sum('--no-download' in row['args'] for row in calls), 1)
                self.assertIn('security.ubuntu.com', calls[-1]['source'])

    def test_both_mirrors_fail_without_third_attempt_or_mutation(self):
        self.execute('both', 'transport')
        self.assertEqual(len(self.calls()), 2)
        self.assertFalse(any('--no-download' in row['args'] for row in self.calls()))

    def test_fatal_errors_never_fallback(self):
        for scenario in ('signature', 'missing', 'suite', 'auth', 'hash', 'unknown'):
            with self.subTest(scenario=scenario):
                (self.root / 'calls').unlink(missing_ok=True)
                self.execute(scenario, 'command-failure' if scenario == 'unknown' else 'fatal-metadata')
                self.assertEqual(len(self.calls()), 1)

    def test_failure_detail_is_fixed_redacted_and_does_not_change_acceptance(self):
        for scenario, expected in (('auth', 'update-marker-403'),
                                   ('embedded', 'update-marker-403-embedded'),
                                   ('permission-network', 'update-marker-permission-denied-network-unattributed'),
                                   ('permission-file', 'update-marker-permission-denied-file-owned-scratch')):
            with self.subTest(scenario=scenario):
                os.environ['FAKE_SCENARIO'] = scenario
                log = io.StringIO()
                with redirect_stdout(log), self.assertRaises(deps.SetupError) as error:
                    self.installer.install()
                self.assertEqual(error.exception.category, 'fatal-metadata-or-configuration')
                self.assertEqual(error.exception.detail, expected)
                self.assertIn('detail=' + expected, log.getvalue())
                self.assertNotIn('secret', log.getvalue())
                self.assertNotIn('://', log.getvalue())
                self.assertNotIn('/private', log.getvalue())
                # Diagnostic-only: even an embedded numeric match still refuses.
                self.assertFalse(any('--no-download' in row['args'] for row in self.calls()))

    def test_trust_failure_followed_by_stall_never_falls_back(self):
        self.execute('signature-hang', 'fatal-metadata')
        self.assertEqual(len(self.calls()), 1)

    def test_slow_primary_transfer_recovers_once(self):
        self.execute('primary-slow')
        self.assertEqual(sum('update' in row['args'] for row in self.calls()), 2)

    def test_both_attempt_timeouts_fail(self):
        start = self.clock.monotonic()
        self.execute('slow', 'transport-timeout')
        self.assertLess(self.clock.monotonic() - start, 3)
        self.assertEqual(len(self.calls()), 2)

    def test_aggregate_deadline_does_not_reset_between_operations(self):
        # Model two 0.4s operations against one 0.7s budget deterministically.
        # Real subprocesses still run, but host scheduling cannot exhaust the
        # aggregate budget before the second operation has started.
        now = 0.0

        def start_operation(argv, **kwargs):
            nonlocal now
            process = self.start_fake(argv, **kwargs)
            if argv[0] == self.installer.apt:
                now += 0.4
            return process

        self.installer.started = now
        self.installer.deadline = now + deps.CLEANUP_SECONDS + 0.7
        self.installer.attempts = (10, 10)
        with patch.object(deps.time, 'monotonic', side_effect=lambda: now), \
                patch.object(deps.subprocess, 'Popen', side_effect=start_operation):
            self.execute(category='aggregate-deadline')
        self.assertFalse(any('--no-download' in row['args'] for row in self.calls()))
        self.assertEqual(len(self.calls()), 2)
        self.assertTrue(all('azure.archive' in row['source'] for row in self.calls()))

    def test_transaction_error_is_never_retried(self):
        self.execute('transaction', 'package-transaction')
        self.assertEqual(sum('--no-download' in row['args'] for row in self.calls()), 1)
        self.assertEqual(sum('update' in row['args'] for row in self.calls()), 1)

    def test_transaction_timeout_is_never_retried(self):
        original = self.installer.run
        def expire_transaction(argv, until=None):
            if '--no-download' not in argv:
                return original(argv, until)
            # Spawn the real fake process first: its startup is not the short
            # transaction deadline being tested, and can be delayed by xdist.
            process = subprocess.Popen(argv, stdout=subprocess.DEVNULL,
                                       stderr=subprocess.STDOUT, start_new_session=True)
            try:
                ready_by = time.monotonic() + 5
                while not (self.root / 'transaction-ready').exists() and time.monotonic() < ready_by:
                    time.sleep(0.01)
                self.assertTrue((self.root / 'transaction-ready').exists(),
                                'transaction must be running before its timeout is armed')
                self.installer.deadline = self.clock.monotonic() + deps.CLEANUP_SECONDS + 0.2
                with patch.object(deps.subprocess, 'Popen', return_value=process):
                    return original(argv, until)
            finally:
                if process.poll() is None:
                    self.installer.process = process
                    self.installer.stop_child()
        with patch.object(self.installer, 'run', expire_transaction):
            self.execute('transaction-hang', 'package-transaction-aggregate-deadline')
        self.assertEqual(sum('--no-download' in row['args'] for row in self.calls()), 1)

    def test_dirty_state_refused_before_acquisition(self):
        self.execute('dirty', 'unsafe-package-state')
        self.assertEqual(self.calls(), [])

    def test_active_package_lock_refuses_continuation(self):
        marker = self.root / 'lock-ready'
        program = (
            'import fcntl,sys,time; from pathlib import Path; '
            'lock=open(sys.argv[1],"a+"); fcntl.lockf(lock,fcntl.LOCK_EX); '
            'Path(sys.argv[2]).write_text("ready"); time.sleep(10)'
        )
        owner = subprocess.Popen([sys.executable, '-c', program,
                                  str(self.state / 'dpkg/lock'), str(marker)])
        try:
            until = time.monotonic() + 3
            while not marker.exists() and time.monotonic() < until:
                time.sleep(0.01)
            self.assertTrue(marker.exists(), 'fixture lock owner must be ready')
            self.execute(category='unsafe-package-state')
            self.assertFalse((self.root / 'calls').exists())
        finally:
            owner.terminate()
            owner.wait(timeout=2)

    def test_package_availability_is_verified(self):
        self.execute('unpacked', 'package-verification')

    def assert_child_released(self):
        # SIGKILL delivery is asynchronous on Linux: prove actual lock release
        # within a finite cleanup bound, not merely that a signal was sent.
        with (self.root / 'child-lock').open() as lock:
            self.assertEqual(lock.read(), 'ready')
            until = time.monotonic() + 2
            while True:
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    return
                except BlockingIOError:
                    if time.monotonic() >= until:
                        self.fail('owned child retained its lock after bounded SIGKILL cleanup')
                    time.sleep(0.01)

    def test_timeout_kills_term_ignoring_owned_child(self):
        # Keep the exercised two-second deadline, but leave finite headroom for
        # safe fallback/audit/seven package queries under eight-worker contention.
        self.installer.total = deps.CLEANUP_SECONDS + 20
        self.installer.deadline = self.installer.started + self.installer.total
        self.installer.attempts = (2, 2)
        self.execute('child-hang')
        self.assert_child_released()

    def test_cancellation_cleans_owned_children_without_fallback(self):
        os.environ['FAKE_SCENARIO'] = 'child-hang'
        original = signal.signal(signal.SIGALRM, deps.interrupted)
        ready = threading.Event()
        finished = threading.Event()
        def cancel_when_child_ready():
            until = self.clock.monotonic() + 3
            while not finished.is_set() and self.clock.monotonic() < until:
                marker = self.root / 'child-lock'
                if self.installer.process is not None and marker.exists() and marker.read_text() == 'ready':
                    ready.set()
                    os.kill(os.getpid(), signal.SIGALRM)
                    return
                finished.wait(0.01)
        self.installer.attempts = (4, 4)
        sender = threading.Thread(target=cancel_when_child_ready)
        sender.start()
        try:
            with self.assertRaisesRegex(deps.SetupError, 'cancelled'):
                self.installer.install()
        finally:
            finished.set()
            sender.join(timeout=4)
            signal.signal(signal.SIGALRM, original)
        self.assertTrue(ready.is_set(), 'cancellation must reach the live owned child')
        self.assertEqual(len(self.calls()), 1)
        self.assert_child_released()

    def test_wrapper_and_cli_refuse_local_machine(self):
        env = {**os.environ, 'CI': '', 'GITHUB_ACTIONS': ''}
        for argv in (['/bin/bash', str(ROOT / 'scripts/prepare-ci-linux-deps.sh')],
                     [sys.executable, str(ROOT / 'scripts/prepare_ci_linux_deps.py')]):
            result = subprocess.run(argv, env=env, capture_output=True, text=True, timeout=5)
            self.assertNotEqual(result.returncode, 0)
            self.assertIn('requires', result.stderr)


if __name__ == '__main__':
    unittest.main()
