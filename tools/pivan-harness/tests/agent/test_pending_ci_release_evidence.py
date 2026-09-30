"""PR #322's evidence projection, not a native completion/consent fixture."""
import copy
import json
from pathlib import Path
import tempfile
import unittest

from test_rh_kanban_terminal_state import mod


class PendingCiReleaseEvidenceTests(unittest.TestCase):
    def setUp(self):
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.task = Path(self.directory.name) / 'epics/E0001-fixture/T0178-repo-path-source-alias-support'
        self.task.mkdir(parents=True)
        self.url = 'https://github.com/eye1/pivan/pull/322'
        self.sha = 'c0f91dec61d6a1248e6d291b68c0a81e7db1236b'
        self.branch = 't0178-repo-path-source-alias-support'
        self.metadata = {
            'modeType': 'Dispatcher-managed',
            'currentLane': 'Review/PR',
            'substate': 'PR open',
            'handoffEvidence': 'PR #322 merged; local validation and smoke passed on c0f91dec.',
            'scheduler': {'runState': 'running', 'lastOutcome': 'PR #322 merged.'},
            'repositories': [{
                'name': 'pivan', 'baseBranch': 'main', 'featureBranch': self.branch,
                'pullRequests': [{'number': 322, 'url': self.url, 'state': 'MERGED', 'taskLink': 'T0178'}],
            }],
            'hitlGates': {'qaManualSmoke': False, 'reviewPr': False, 'deployRelease': False},
            'remoteCi': {'activeRequests': [], 'runHistory': [{
                'epicId': 'E0001', 'taskId': 'T0178',
                'repository': {'owner': 'eye1', 'name': 'pivan'},
                'branch': self.branch, 'headSha': self.sha,
                'requestIds': ['E0001-T0178-eye1-pivan-feature-105266b2d4a7126b'],
                'runId': 36711190806, 'status': 'in_progress', 'conclusion': None,
                'checks': [{'name': 'Harness tooling (Linux)', 'status': 'in_progress', 'conclusion': None}],
            }]},
        }
        self.pr = mod.PrState(
            number='322', url=self.url, state='MERGED', merged=True,
            head_ref_name=self.branch, head_ref_oid=self.sha, base_ref_name='main',
            checks_pending=['Harness tooling (Linux)'],
            pending_check_runs=[mod.CheckRunRef(name='Harness tooling (Linux)', run_id='36711190806')],
            body=(f'## Release notes\n\n- Added `release-notes/unreleased/T0178-repo-path-source-alias-support.md`.\n'
                  f'\n## Pivan task\n\n- Checklist: {self.task}/checklist.md\n'),
        )
        self.checklist = '# Task T0178\n\n## Status: 🟡 In progress\n\n## 👉 What\'s left\n\nFinish canonical close.\n'

    def verify(self, metadata=None, pr=None):
        (self.task / 'kanban.json').write_text(json.dumps(metadata or self.metadata))
        (self.task / 'checklist.md').write_text(self.checklist)
        return mod.verify(self.task / 'kanban.json', self.task / 'checklist.md', [pr or self.pr])

    def test_registered_history_pending_with_linked_release_decision_is_not_operator_work(self):
        result = self.verify()
        self.assertEqual(result.outcome, 'safe-to-continue', result.findings)
        self.assertFalse(any('pending checks' in finding.message for finding in result.findings))

    def test_active_request_release_lookup_requires_exact_originating_source(self):
        metadata = copy.deepcopy(self.metadata)
        history = metadata['remoteCi']['runHistory'][0]
        request = {
            'state': 'pending', 'epicId': history['epicId'], 'taskId': history['taskId'],
            'repository': history['repository'], 'targetBranch': history['branch'],
            'requiredSha': history['headSha'], 'taskPath': str(self.task),
        }
        metadata['remoteCi'] = {'activeRequests': [request], 'runHistory': []}
        self.assertEqual(self.verify(metadata).outcome, 'safe-to-continue')
        for field in ['epicId', 'taskId', 'taskPath', 'targetBranch', 'requiredSha', 'repository']:
            with self.subTest(field=field):
                foreign = copy.deepcopy(metadata)
                foreign['remoteCi']['activeRequests'][0][field] = {} if field == 'repository' else 'foreign'
                self.assertEqual(self.verify(foreign).outcome, 'needs-operator')

    def test_finalizer_base_enrollment_preserves_only_exact_merged_pr_provenance(self):
        metadata = copy.deepcopy(self.metadata)
        metadata['substate'] = 'Done evidence pending'
        metadata['scheduler']['runState'] = 'succeeded'
        pr = copy.deepcopy(self.pr)
        pr.merge_commit = {'oid': 'e' * 40}
        request = {
            'kind': 'base', 'state': 'pending', 'epicId': 'E0001', 'taskId': 'T0178',
            'taskPath': str(self.task), 'repository': {'owner': 'eye1', 'name': 'pivan'},
            'targetBranch': 'main', 'requiredSha': pr.merge_commit['oid'],
            'pullRequest': {'number': 322, 'url': self.url},
        }
        metadata['remoteCi'] = {'activeRequests': [request], 'runHistory': []}
        self.assertEqual(self.verify(metadata, pr).outcome, 'close-eligible')
        for field in ['kind', 'taskPath', 'targetBranch', 'requiredSha', 'pullRequest']:
            with self.subTest(field=field):
                foreign = copy.deepcopy(metadata)
                foreign['remoteCi']['activeRequests'][0][field] = {} if field == 'pullRequest' else 'foreign'
                self.assertEqual(self.verify(foreign, pr).outcome, 'needs-operator')
        pr.merge_commit = None
        self.assertEqual(self.verify(metadata, pr).outcome, 'needs-operator')

    def test_existing_done_declaration_becomes_eligible_not_self_finalized(self):
        metadata = copy.deepcopy(self.metadata)
        metadata['substate'] = 'Done evidence pending'
        metadata['scheduler']['runState'] = 'succeeded'
        result = self.verify(metadata)
        self.assertEqual(result.outcome, 'close-eligible', result.findings)
        self.assertEqual(json.loads((self.task / 'kanban.json').read_text())['currentLane'], 'Review/PR')
        self.assertIn('In progress', (self.task / 'checklist.md').read_text())

    def test_successful_retired_history_covers_stale_pending_pr_snapshot(self):
        metadata = copy.deepcopy(self.metadata)
        history = metadata['remoteCi']['runHistory'][0]
        history['status'] = 'completed'
        history['conclusion'] = 'success'
        history['checks'][0].update(status='completed', conclusion='success')
        self.assertEqual(self.verify(metadata).outcome, 'safe-to-continue')

    def test_linked_release_decision_cannot_replace_native_local_evidence(self):
        metadata = copy.deepcopy(self.metadata)
        metadata['schemaVersion'] = 2
        metadata['substate'] = 'Done evidence pending'
        metadata['scheduler']['runState'] = 'succeeded'
        metadata['localValidation'] = {'version': 1, 'requirements': [], 'observations': [], 'legacyFailure': None}
        result = self.verify(metadata)
        self.assertEqual(result.outcome, 'failed')
        self.assertTrue(any('Local delivery gate' in finding.message for finding in result.findings))

    def test_only_release_decision_is_borrowed_not_local_validation_or_smoke(self):
        for missing in ['local validation', 'smoke']:
            with self.subTest(missing=missing):
                metadata = copy.deepcopy(self.metadata)
                metadata['handoffEvidence'] = 'PR #322 merged; ' + (
                    'smoke passed.' if missing == 'local validation' else 'local validation passed.')
                pr = copy.deepcopy(self.pr)
                pr.body += '\n## Validation\nLocal validation and final smoke passed.\n'
                self.assertEqual(self.verify(metadata, pr).outcome, 'needs-operator')

    def test_foreign_or_unrecorded_release_decision_cannot_admit_pending(self):
        for variant in ['empty', 'foreign-task', 'foreign-url', 'foreign-branch', 'foreign-repo', 'outside-section', 'empty-section']:
            with self.subTest(variant=variant):
                pr = copy.deepcopy(self.pr)
                metadata = copy.deepcopy(self.metadata)
                if variant == 'empty':
                    pr.body = ''
                elif variant == 'foreign-task':
                    pr.body = pr.body.replace(str(self.task), str(self.task.parent / 'T0179-other'))
                elif variant == 'foreign-url':
                    pr.url = 'https://github.com/eye1/pivan/pull/323'
                elif variant == 'foreign-branch':
                    pr.head_ref_name = 'another-task'
                elif variant == 'foreign-repo':
                    metadata['repositories'][0]['name'] = 'other-repo'
                elif variant == 'outside-section':
                    pr.body = pr.body.replace('## Release notes', '## Historical context')
                elif variant == 'empty-section':
                    pr.body = pr.body.replace('## Release notes', '## Release notes\n\n## Historical context')
                self.assertEqual(self.verify(metadata, pr).outcome, 'needs-operator')

    def test_failed_history_or_explicit_policy_stays_gated(self):
        for variant in ['hosted-gate', 'human-gate', 'failed-history', 'unregistered', 'foreign-sha', 'open-pr']:
            with self.subTest(variant=variant):
                metadata = copy.deepcopy(self.metadata)
                pr = copy.deepcopy(self.pr)
                if variant == 'hosted-gate':
                    metadata['stopConditions'] = ['hosted-ci']
                elif variant == 'human-gate':
                    metadata['hitlGates']['reviewPr'] = True
                elif variant == 'failed-history':
                    metadata['remoteCi']['runHistory'][0]['status'] = 'completed'
                    metadata['remoteCi']['runHistory'][0]['conclusion'] = 'failure'
                elif variant == 'unregistered':
                    metadata['remoteCi']['runHistory'] = []
                elif variant == 'foreign-sha':
                    pr.head_ref_oid = 'd' * 40
                elif variant == 'open-pr':
                    pr.merged = False
                    pr.state = 'OPEN'
                self.assertNotIn(self.verify(metadata, pr).outcome, ['safe-to-continue', 'close-eligible'])
