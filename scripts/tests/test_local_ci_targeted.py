"""Conservative ownership selection, actual Git integration and fail-fast enrollment."""
import copy
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
from unittest.mock import patch

from scripts import local_ci_targeted as targeted
from scripts.tests import test_local_ci_focused as focused_fixtures

ROOT = Path(__file__).resolve().parents[2]


class TestSelection(unittest.TestCase):
    def test_source_and_test_only_selection_has_adjacent_consumers_and_hosted_full(self):
        for name, owner in targeted.OWNERS.items():
            for path in owner['inputs']:
                with self.subTest(name=name, path=path):
                    decision = targeted.select([path, 'docs/neutral.md'])
                    self.assertEqual(decision['route'], 'targeted-final', decision)
                    self.assertEqual(decision['profile'], owner['domain'])
                    self.assertEqual(decision['hostedChecks'], list(targeted.HOSTED[owner['domain']]))
                    self.assertIn(owner['reason'], decision['rationale'])
                    self.assertTrue(decision['commands'])
        harness = targeted.select(['tools/pivan-harness/runtime/agent/rh-trace.py'])
        self.assertIn('tools/pivan-harness/tests/test_cli.py', harness['commands'][1])
        frontend = targeted.select(['src/features/kanban/model/kanbanVelocityChart.ts'])
        self.assertTrue(any('src/__tests__/kanbanVelocityDialog.test.tsx' in argv for argv in frontend['commands']))

    def test_unknown_mixed_infrastructure_and_saved_exclusions_fail_closed(self):
        trace = targeted.OWNERS['trace']['inputs'][0]
        for unknown in ('src/App.tsx', 'scripts/local-full-ci.sh', 'scripts/local_ci_targeted.py',
                        'package.json', '.github/workflows/ci.yaml', 'src-tauri/Cargo.toml',
                        'tools/pivan-harness/runtime/agent/task_evidence.py', 'unknown.config'):
            result = targeted.select([trace, unknown])
            self.assertEqual(result['route'], 'local-full', result)
            self.assertEqual(result['commands'], [])
        for restrictions in (['macOS-only'], ['explicit full local'], ['selected HITL'], ['failed hosted CI']):
            self.assertEqual(targeted.select([trace], restrictions=restrictions)['route'], 'local-full')
        for files in ([], ['docs/neutral.md'], [trace, targeted.OWNERS['velocity-chart']['inputs'][0]]):
            self.assertEqual(targeted.select(files)['route'], 'local-full')

    def test_task_restrictions_are_structured_and_failure_history_not_erased(self):
        metadata = {'schemaVersion': 3, 'localValidation': {'version': 2, 'requirements': [], 'observations': []}}
        self.assertEqual(targeted.task_restrictions(metadata), [])
        for key, value in (('hitlGates', {'reviewPr': True}), ('forbiddenActions', ['full required']),
                           ('guardrails', [{'status': 'failed'}]), ('scheduler', {'pauseRequested': True}),
                           ('stopConditions', ['saved full route'])):
            self.assertTrue(targeted.task_restrictions({**metadata, key: value}))
        m = copy.deepcopy(metadata)
        m['localValidation']['requirements'] = [{'id': 'f', 'kind': 'focused', 'argv': ['false']},
                                               {'id': 'v', 'kind': 'final-validation', 'argv': ['full']}]
        def observation(sequence, kind, outcome):
            return dict(sequence=sequence, requirementId=kind, outcome=outcome, provenance='worker-report')
        m['localValidation']['observations'] = [observation(1, 'f', 'failed')]
        self.assertTrue(targeted.task_restrictions(m))
        m['localValidation']['observations'] += [observation(2, 'v', 'passed')]
        self.assertEqual(targeted.task_restrictions(m), [])
        m['localValidation']['observations'] += [observation(3, 'f', 'incomplete')]
        self.assertTrue(targeted.task_restrictions(m))

    def test_green_runs_every_command_and_failure_never_runs_later_work(self):
        decision = targeted.select([targeted.OWNERS['trace']['inputs'][0]])
        decision['revision'] = 'head'
        with patch('scripts.local_ci_inputs.source_snapshot', return_value='same'), patch.object(targeted, 'git', return_value='head'):
            with patch.object(targeted.subprocess, 'call', return_value=0) as call:
                self.assertEqual(targeted.execute(decision, ROOT), 0)
                self.assertEqual([c.args[0] for c in call.call_args_list], decision['commands'])
            for status in (37, -15):
                with patch.object(targeted.subprocess, 'call', side_effect=[0, status]) as call:
                    self.assertEqual(targeted.execute(decision, ROOT), 37 if status == 37 else 143)
                    self.assertEqual(call.call_count, 2)
        with patch('scripts.local_ci_inputs.source_snapshot', side_effect=['before', 'changed']), patch.object(targeted.subprocess, 'call', return_value=0):
            self.assertEqual(targeted.execute(decision, ROOT), 3)


class TestGitSelection(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory(prefix='targeted sync ')
        self.addCleanup(temporary.cleanup)
        self.root = Path(temporary.name)
        self.env = {k: v for k, v in os.environ.items() if not k.startswith('GIT_')}
        self.env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM='1')
        self.write('.github/workflows/ci.yaml', (ROOT / '.github/workflows/ci.yaml').read_text())
        for owner in targeted.OWNERS.values():
            for name in owner['inputs']:
                self.write(name, 'base\n')
        self.git('init', '-b', 'main')
        self.git('config', 'user.name', 'Fixture')
        self.git('config', 'user.email', 'fixture@example.invalid')
        self.commit('base')
        self.base = self.git('rev-parse', 'HEAD')
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.git('checkout', '-b', 'feature')
        self.trace = targeted.OWNERS['trace']['inputs'][0]
        self.write(self.trace, 'feature\n')
        self.commit('feature')

    def write(self, name, content):
        path = self.root / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(content)

    def git(self, *args):
        return subprocess.check_output(['git', '-C', str(self.root), *args], env=self.env, text=True, stderr=subprocess.PIPE).strip()

    def commit(self, label):
        self.git('add', '.')
        self.git('commit', '-qm', label)

    def incoming(self, path):
        self.git('checkout', 'main')
        self.write(path, 'incoming\n')
        self.commit('incoming')
        self.git('update-ref', 'refs/remotes/origin/main', 'HEAD')
        self.git('checkout', 'feature')
        self.assertEqual(targeted.plan(self.root, self.base)['route'], 'local-full')
        self.git('merge', '--no-edit', 'origin/main')

    def test_unchanged_and_neutral_sync_rerun_cheap_not_full_without_hiding_feature(self):
        original = targeted.plan(self.root, self.base)
        self.assertEqual(original['route'], 'targeted-final', original)
        self.incoming('docs/neutral.md')
        current = targeted.plan(self.root, self.base)
        self.assertEqual(current['route'], 'targeted-final', current)
        self.assertNotEqual(current['revision'], original['revision'])
        self.assertEqual(current['commands'], original['commands'])
        self.assertIn(self.trace, current['files'])
        self.assertIn('docs/neutral.md', current['files'])
        # A latest-patch/docs-only guess cannot hide original branch behavior.
        self.write('docs/other.md', 'docs\n'); self.commit('docs followup')
        self.assertIn(self.trace, targeted.plan(self.root, self.base)['files'])

    def test_relevant_adjacent_test_enters_basis(self):
        path = 'tools/pivan-harness/tests/agent/test_rh_trace.py'
        self.incoming(path)
        current = targeted.plan(self.root, self.base)
        self.assertEqual(current['route'], 'targeted-final', current)
        self.assertIn(path, current['files'])
        self.assertIn(path, current['commands'][1])

    def test_unknown_incoming_is_not_hidden_by_new_merge_base(self):
        self.incoming('tools/pivan-harness/runtime/agent/task_delivery.py')
        result = targeted.plan(self.root, self.base)
        self.assertEqual(result['profile'], 'harness')
        self.assertEqual(result['route'], 'local-full')
        self.assertIn('tools/pivan-harness/runtime/agent/task_delivery.py', result['files'])

    def test_mixed_incoming_requires_full(self):
        self.incoming('src/features/kanban/model/kanbanVelocityChart.ts')
        self.assertEqual(targeted.plan(self.root, self.base)['profile'], 'full')

    def test_dirty_untracked_staged_and_deleted_inputs_refuse(self):
        for state in ('unstaged', 'staged', 'untracked', 'deleted', 'renamed'):
            with self.subTest(state=state):
                if state == 'untracked':
                    self.write('unknown.config', 'new\n')
                elif state in ('deleted', 'renamed'):
                    if state == 'deleted': (self.root / self.trace).unlink()
                    else: self.git('mv', self.trace, self.trace + '.old')
                else:
                    self.write(self.trace, 'dirty\n')
                    if state == 'staged': self.git('add', '.')
                self.assertEqual(targeted.plan(self.root, self.base)['route'], 'local-full')
                if state in ('deleted', 'renamed'):
                    self.commit('remove owner')
                    self.assertEqual(targeted.plan(self.root, self.base)['route'], 'local-full')
                    self.git('reset', '--hard', 'HEAD~1')
                self.git('reset', '--hard', 'HEAD')
                self.git('clean', '-fd')

    def test_missing_base_unsafe_owner_and_missing_hosted_job_fail_closed(self):
        for base in ('HEAD', '0' * 40):
            self.assertEqual(targeted.plan(self.root, base)['route'], 'local-full')
        self.write(self.trace, 'target_os = "macos"\n'); self.commit('native')
        self.assertEqual(targeted.plan(self.root, self.base)['route'], 'local-full')
        self.git('reset', '--hard', 'HEAD~1')
        workflow = self.root / '.github/workflows/ci.yaml'
        workflow.write_text(workflow.read_text().replace('Harness tooling (Linux)', 'Removed job'))
        self.commit('coverage missing')
        self.assertEqual(targeted.plan(self.root, self.base)['route'], 'local-full')


class TestFailFastPortable(unittest.TestCase):
    setUp = focused_fixtures.TestPortableDiagnostics.setUp
    executable = focused_fixtures.TestPortableDiagnostics.executable
    def test_early_failure_stops_later_tests_but_diagnostic_and_green_keep_enrollment(self):
        driver = self.bin / 'python3.py'
        driver.write_text(__import__('scripts.tests.test_local_ci_toolchain', fromlist=['DRIVER']).DRIVER + '''
if name == "python3" and args[:2] == ["-m", "pytest"] and args[2:] != ["--version"]:
    args[2] = str(root / "test_latency.py")
    args.extend(["-p", "scripts.python_pytest_tier"])
    sys.exit(subprocess.call([sys.executable, *args]) or 37)
''')
        sentinel = self.root / 'later-ran'
        durations = {}
        for diagnostic in (False, True):
            (self.root / 'test_latency.py').write_text(
                'import time\nfrom pathlib import Path\ndef test_early():\n    assert False, "early failure"\n'
                + f'def test_later():\n    time.sleep(0.2)\n    Path({str(sentinel)!r}).touch()\n')
            started = time.monotonic()
            result = subprocess.run(['/bin/bash', 'scripts/local-full-ci.sh', *(['--diagnostic-all'] if diagnostic else [])],
                                    cwd=self.repo, env=dict(self.env, PROFILE='harness', PIVAN_HARNESS_WORKERS='1'), capture_output=True, text=True, timeout=20)
            durations[diagnostic] = time.monotonic() - started
            self.assertEqual(result.returncode, 1, result.stdout + result.stderr)
            self.assertEqual(sentinel.exists(), diagnostic)
            self.assertNotIn('━━━ Native Web Inspector', result.stdout)
            sentinel.unlink(missing_ok=True)
        print('Comparable portable failure durations: ' + json.dumps(durations))
        (self.root / 'test_latency.py').write_text(f'from pathlib import Path\ndef test_green():\n    Path({str(sentinel)!r}).touch()\n')
        result = subprocess.run(['/bin/bash', 'scripts/local-full-ci.sh'], cwd=self.repo,
                                env=dict(self.env, PROFILE='harness', PIVAN_HARNESS_WORKERS='1'), capture_output=True, text=True, timeout=20)
        self.assertEqual(result.returncode, 37, result.stdout + result.stderr)
        self.assertTrue(sentinel.exists())


if __name__ == '__main__':
    unittest.main()
