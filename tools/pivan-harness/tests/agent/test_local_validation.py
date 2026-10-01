"""Journal1 is a strict historical codec, never another delivery engine.

Modern applicability/source/squash/failure/exception controls live in
 test_task_evidence, test_task_delivery, test_delivery_safety and the public
 transition/Git workflow corpus. Historical facts below remain readable intact.
"""
import copy
import json
from pathlib import Path

import pytest
from local_validation import accepted_exceptions, delivery_reasons, validate
from test_checklist_checkpoint import task, checkpoint, bytes_pair


def observed(check, *, outcome='passed', generation=0, revision='a' * 40, request='b' * 64):
    return {'requestId': request, 'requirementId': check, 'taskPath': '/fixture/task', 'runId': 'run-1',
            'rpcSessionId': 'rpc-1', 'sessionPath': '/fixture/session', 'worktree': '/fixture/repo',
            'revision': revision, 'logPath': '/fixture/log', 'observedAt': '2026-09-29T10:00:00Z',
            'failureGeneration': generation, 'outcome': outcome, 'provenance': 'native-execution', 'supersedesLegacy': None}


def metadata():
    return {'schemaVersion': 2, 'scheduler': {'runId': 'run-1', 'piSession': 'rpc-1 cockpit:1', 'piSessionPath': '/fixture/session'},
        'repositories': [{'name': 'fixture', 'baseBranch': 'main'}],
        'localValidation': {'version': 1, 'legacyFailure': None,
            'requirements': [{'id': 'final', 'kind': 'final-validation', 'repository': 'fixture', 'argv': ['sh', 'check.sh']},
                             {'id': 'smoke', 'kind': 'smoke', 'repository': 'fixture', 'argv': ['sh', 'smoke.sh']}],
            'observations': [observed('final'), observed('smoke')]}}


def validation_exception(**updates):
    value = {'version': 1, 'id': 'exception-1', 'kind': 'operator-approved-final-validation-exception',
        'repository': 'fixture', 'requirementId': 'final', 'revision': 'a' * 40,
        'reason': 'deterministic-validation-environment-failure', 'failedObservation': 'f' * 64,
        'operatorApproval': {'source': 'operator-message', 'summary': 'operator explicitly approved no further full local CI rerun', 'recordedAt': '2026-09-29T10:05:00Z'},
        'supportingEvidence': [
            {'kind': 'focused-repeat', 'path': 'tmp/E0005/T1088/repeat.log', 'summary': 'exact failed checks repeated under bad tool selection and passed with managed tools'},
            {'kind': 'tool-selection-proof', 'path': 'tmp/E0005/T1088/tools.log', 'summary': 'native PATH selected unsupported Python/Git; managed Python/Git path passed'}],
        'allowedScopes': ['publication', 'merge-close']}
    value.update(updates)
    return value


@pytest.mark.parametrize('scope', ['publication', 'merge-close'])
@pytest.mark.parametrize('state', ['passed', 'failed', 'incomplete', 'missing', 'new-generation', 'legacy-superseded', 'foreign-task', 'foreign-run', 'foreign-session', 'exception'])
def test_historical_facts_roundtrip_without_new_delivery_authority(scope, state):
    data = metadata()
    journal = data['localValidation']
    if state in ('failed', 'incomplete'):
        journal['observations'][0]['outcome'] = state
    elif state == 'missing':
        journal['observations'].pop()
    elif state == 'new-generation':
        journal['observations'].extend([observed('smoke', outcome='failed', generation=1), observed('smoke', generation=1)])
    elif state == 'legacy-superseded':
        journal['legacyFailure'] = 'c' * 64
        journal['observations'][0]['supersedesLegacy'] = 'c' * 64
    elif state.startswith('foreign-'):
        journal['observations'][0][{'foreign-task':'taskPath', 'foreign-run':'runId', 'foreign-session':'sessionPath'}[state]] = '/foreign'
    elif state == 'exception':
        journal['observations'][0] = observed('final', outcome='failed', request='f' * 64)
        journal['exceptions'] = [validation_exception()]
    before = copy.deepcopy(data)
    validate(journal)
    assert json.loads(json.dumps(journal)) == journal
    reasons = delivery_reasons(data, Path('/fixture/task'), inspect_source=False, scope=scope)
    assert reasons == ['Historical task artifacts are readable, not an executable delivery profile']
    assert accepted_exceptions(data, scope=scope) == []
    assert data == before


def test_strict_versioned_journal_validation():
    base = metadata()['localValidation']
    validate(base)
    for mutation in (lambda j: j.update(unknown=True), lambda j: j.update(version=2),
                     lambda j: j['requirements'].append(copy.deepcopy(j['requirements'][0])),
                     lambda j: j['observations'][0].update(outcome='cancelled'),
                     lambda j: j['observations'][0].update(provenance='native-forged')):
        changed = copy.deepcopy(base)
        mutation(changed)
        with pytest.raises(ValueError):
            validate(changed)


@pytest.mark.parametrize('exception', [
    validation_exception(operatorApproval={'source':'unsupported', 'summary':'explicit approval', 'recordedAt':'2026-09-29T10:05:00Z'}),
    validation_exception(revision='d' * 40),
    validation_exception(reason='source-test-failure'),
    validation_exception(allowedScopes=['publication', 'deploy']),
    validation_exception(supportingEvidence=[{'kind':'diagnostic-log', 'path':'tmp/log', 'summary':'not enough'}]),
])
def test_historical_exception_codec_still_rejects_malformed_scope_or_provenance(exception):
    journal = metadata()['localValidation']
    journal['observations'] = [observed('final', outcome='failed', request='f' * 64), observed('smoke')]
    journal['exceptions'] = [exception]
    with pytest.raises(ValueError):
        validate(journal)


def test_historical_approval_summary_is_not_a_keyword_permission_engine():
    journal = metadata()['localValidation']
    journal['observations'][0] = observed('final', outcome='failed', request='f' * 64)
    journal['exceptions'] = [validation_exception()]
    journal['exceptions'][0]['operatorApproval']['summary'] = 'Retained operator decision, wording immaterial.'
    validate(journal)
    assert journal['observations'][0]['outcome'] == 'failed'


def test_operator_exception_must_cite_related_failed_final_observation():
    journal = metadata()['localValidation']
    journal['observations'] = [observed('focused', outcome='failed', request='f' * 64), observed('smoke')]
    journal['requirements'].append({'id':'focused', 'kind':'focused', 'repository':'fixture', 'argv':['sh','focused.sh']})
    journal['exceptions'] = [validation_exception(requirementId='focused')]
    with pytest.raises(ValueError):
        validate(journal)


def test_historical_failed_observation_survives_refused_checkpoint(task):
    # Historical facts remain readable, but no old checkpoint engine executes.
    path = task / 'kanban.json'
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()['localValidation'])
    data.pop('phaseDeclaredAt', None)
    data['localValidation']['observations'][0]['outcome'] = 'failed'
    path.write_text(json.dumps(data))
    validate(data['localValidation'])
    before = bytes_pair(task)
    with pytest.raises(ValueError, match='Historical task profiles are read-only'):
        checkpoint(task)
    assert bytes_pair(task) == before
    with pytest.raises(ValueError, match='expected-kanban'):
        checkpoint(task, expected_kanban_sha256='stale')
    assert bytes_pair(task) == before


def test_historical_terminal_never_runs_recovery_or_close(task):
    from test_rh_kanban_terminal_state import mod as terminal
    path = task / 'kanban.json'
    data = json.loads(path.read_text())
    data.update(schemaVersion=2, localValidation=metadata()['localValidation'])
    data.pop('phaseDeclaredAt', None)
    for state in ('running', 'failed', 'succeeded'):
        data['scheduler']['runState'] = state
        path.write_text(json.dumps(data))
        before = bytes_pair(task)
        assert terminal.verify(path, task / 'checklist.md').outcome == 'needs-operator'
        assert bytes_pair(task) == before
