import copy

import pytest

from branch_health_enrollment import canonical_enrollment, context_key, enroll, repository_name
from branch_health_metadata import MAX_BYTES, MAX_REFS, MAX_WORKFLOWS, DefinitionMetadata, digest
from branch_health_report import snapshot
from branch_health_store_rules import same_directory, validate


WORKSPACE = '/fixture'
REPO = 'example/repo'
ALIAS = 'example/old'
NOW = '2026-11-05T20:00:00Z'
SHA = 'a' * 40
WORKFLOW = {'id': 2, 'name': 'CI', 'path': '.github/workflows/ci.yml', 'state': 'active'}
ASSOCIATION = {'taskPath': 'epics/E0001-test/T0001-test', 'pr': 1, 'base': 'main', 'kind': 'delivery', 'revision': SHA}


def state():
    return {'schemaVersion': 2, 'workspace': WORKSPACE, 'generation': 0, 'repositories': {}, 'tasks': {}}


def repository(name=REPO, **fields):
    return {'repository': name, 'providerId': 1, 'branches': {}, 'contexts': {}, **fields}


def latest_row(verdict='passed'):
    scope = 'workflow:2'
    outcome = {'scope': scope, 'state': verdict, 'revision': SHA, 'runId': 1, 'attempt': 1,
               'name': 'CI', 'path': WORKFLOW['path'], 'url': f'https://github.com/{REPO}/actions/runs/1'}
    return {'context': {'workflowId': 2, 'event': 'push', 'ref': 'main', 'pr': None}, 'current': True,
            'repository': REPO, 'branch': 'main', 'state': verdict, 'revision': SHA, 'checkedAt': NOW,
            'outcomes': {scope: outcome}, 'failures': {scope: outcome} if verdict == 'failed' else {}, 'history': []}


def with_latest(row):
    return {'schemaVersion': 1, 'refs': ['main'], 'notConfigured': {}, 'checkedAt': NOW,
            'rows': {'[2,"main"]': {'runNumber': 1, 'conclusion': 'success', 'row': row}}}


@pytest.mark.parametrize('fields, accepted', [
    pytest.param({'schemaVersion': 1}, False, id='earlier-version'),
    pytest.param({}, True, id='current-v2'),
    pytest.param({'schemaVersion': 99}, False, id='future-version'),
    pytest.param({'workspace': '/other'}, False, id='foreign-workspace'),
    pytest.param({'generation': False}, False, id='non-integer-generation'),
    pytest.param({'cursor': -1}, False, id='negative-cursor'),
    pytest.param({'referenceCursor': -1}, False, id='invalid-reference-cursor'),
    pytest.param({'selectionIncomplete': 1}, False, id='non-boolean-selection'),
    pytest.param({'taskReferenceErrors': {'epics/E0001-test/T0001-test': 'invalid'}}, True, id='bounded-reference-error'),
    pytest.param({'taskReferenceErrors': []}, False, id='reference-error-list'),
    pytest.param({'taskReferenceErrors': {'epics/E0001-test/T0001-test': False}}, False, id='reference-error-type'),
    pytest.param({'taskReferenceErrors': {'epics/E0001-test/T0001-test': 'x' * 301}}, False, id='reference-error-bound'),
    pytest.param({'taskReferenceErrors': {'epics/E0001-test/T0001-test': ''}}, False, id='empty-reference-error'),
])
def test_store_envelope(fields, accepted):
    value = {**state(), **fields}
    if accepted:
        assert validate(value, WORKSPACE) is value
    else:
        with pytest.raises(ValueError):
            validate(value, WORKSPACE)


@pytest.mark.parametrize('damage', ['revision', 'workflow', 'ref', 'attempt', 'url', 'empty', 'duplicate-key', 'passing-without-proof'])
def test_store_rejects_private_latest_damage(damage):
    row = latest_row()
    latest = with_latest(row)
    value = {**state(), 'repositories': {REPO: repository(latestResults=latest)}}
    assert validate(value, WORKSPACE) is value
    outcome = row['outcomes']['workflow:2']
    if damage == 'revision':
        outcome['revision'] = 'b' * 40
    elif damage == 'workflow':
        row['context']['workflowId'] = 3
    elif damage == 'ref':
        row['context']['ref'] = 'foreign'
    elif damage == 'attempt':
        outcome['attempt'] = 0
    elif damage == 'url':
        outcome['url'] = 'https://github.com/foreign/repo/actions/runs/1'
    elif damage == 'empty':
        row['outcomes'] = {}
    elif damage == 'duplicate-key':
        latest['rows']['another-key'] = latest['rows']['[2,"main"]']
    else:
        outcome['state'] = 'pending'
    malformed = copy.deepcopy(value)
    with pytest.raises(ValueError):
        validate(value, WORKSPACE)
    assert value == malformed


@pytest.mark.parametrize('recorded, expected', [([1, 2], True), ([9, 2], True), ([1, 3], False), ([True, 2], False), ([2], False)])
def test_directory_generation_uses_inode_and_well_formed_device(recorded, expected):
    assert same_directory(recorded, [1, 2]) is expected


def metadata():
    repo = repository(aliases=[ALIAS])
    persisted = DefinitionMetadata.create(repo, {'main': [WORKFLOW['path']]}, {'2': WORKFLOW.copy()}, NOW).persist()
    return {**repo, 'monitorMetadata': persisted}


def rehash(cache):
    cache['integrity'] = digest({key: value for key, value in cache.items() if key != 'integrity'})


@pytest.mark.parametrize('now, accepted', [
    (NOW, True), ('2026-11-05T20:29:59Z', True), ('2026-11-05T20:30:00Z', False),
    ('2026-11-05T19:59:59Z', False), ('2026-11-05T20:01:00', False),
])
def test_metadata_validity_window(now, accepted):
    repo = metadata()
    result = DefinitionMetadata.load(repo, now)
    if accepted:
        assert result.value == repo['monitorMetadata'] and result.value is not repo['monitorMetadata']
        assert result.persist() == repo['monitorMetadata']
    else:
        assert result is None


@pytest.mark.parametrize('fields, signed', [
    ({'schemaVersion': 1}, True), ({'schemaVersion': 99}, True), ({'schemaVersion': False}, True),
    ({'providerId': 44}, True), ({'aliases': []}, True), ({'repository': ALIAS}, True),
    ({'expiresAt': '2026-11-05T20:31:00Z'}, True), ({'integrity': 'unverified'}, False),
    ({'workflows': {'2': {**WORKFLOW, 'name': 'unverified name'}}}, False),
    ({'workflows': {'2': {**WORKFLOW, 'path': '.github/workflows/../ci.yml'}}}, True),
    ({'refs': {'main': ['unknown']}}, True),
    ({'refs': {f'ref-{i}': [] for i in range(MAX_REFS + 1)}}, True),
    ({'workflows': {str(i): {**WORKFLOW, 'id': i} for i in range(1, MAX_WORKFLOWS + 2)}}, True),
    ({'workflows': {'2': WORKFLOW, '3': {**WORKFLOW, 'id': 3}}}, True),
    ({'workflows': {'2': {**WORKFLOW, 'name': 'x' * MAX_BYTES}}}, True),
], ids=['legacy', 'future', 'bool', 'provider', 'aliases', 'repository', 'ttl', 'digest', 'tampered',
        'path', 'unbound', 'ref-limit', 'definition-limit', 'ambiguous-active-path', 'byte-limit'])
def test_metadata_rejects_untrusted_cache(fields, signed):
    repo = metadata()
    cache = repo['monitorMetadata']
    cache.update(fields)
    if signed:
        rehash(cache)
    assert DefinitionMetadata.load(repo, NOW) is None


@pytest.mark.parametrize('second_state, wanted', [('disabled_manually', True), ('active', False)])
def test_metadata_create_distinguishes_disabled_from_ambiguous_active(second_state, wanted):
    defs = {'2': WORKFLOW, '3': {**WORKFLOW, 'id': 3, 'state': second_state}}
    if wanted:
        metadata = DefinitionMetadata.create(repository(), {'main': [WORKFLOW['path']]}, defs, NOW)
        assert metadata.value['workflows'] == defs
    else:
        with pytest.raises(ValueError):
            DefinitionMetadata.create(repository(), {'main': [WORKFLOW['path']]}, defs, NOW)


def test_enrollment_keeps_context_id_and_original_receipt_across_aliases():
    value = state()
    receipt = {**ASSOCIATION, 'prUrl': f'https://github.com/{ALIAS}/pull/1'}
    assert enroll(value, ALIAS.upper(), receipt) == ALIAS
    key = context_key(value, ALIAS, receipt)
    assert canonical_enrollment(value, ALIAS, (1, REPO)) == REPO
    canonical = {**receipt, 'prUrl': f'https://github.com/{REPO}/pull/1'}
    assert enroll(value, REPO, canonical) == REPO
    assert enroll(value, ALIAS, receipt) == REPO
    assert context_key(value, REPO, canonical) == key
    assert value['tasks'] == {key: {**receipt, 'repository': REPO, 'result': None}}
    assert value['repositories'][REPO]['aliases'] == [ALIAS]


def alias_state(source_id=1, target_id=1, *, both_observed=False):
    source_row = {**latest_row(), 'repository': ALIAS}
    return {**state(), 'repositories': {
        ALIAS: repository(ALIAS, providerId=source_id, contexts={'source': source_row}),
        REPO: repository(providerId=target_id, branches={'main': latest_row()} if both_observed else {}),
    }}


@pytest.mark.parametrize('source_id, target_id, both_observed', [(None, 1, False), (1, 3, False), (1, 1, True)])
def test_alias_refusal_keeps_both_repositories_and_rows(source_id, target_id, both_observed):
    value = alias_state(source_id, target_id, both_observed=both_observed)
    before = copy.deepcopy(value)
    with pytest.raises(ValueError):
        canonical_enrollment(value, ALIAS, (1, REPO))
    assert value == before


@pytest.mark.parametrize('verdict, incomplete, expected', [
    ('passed', False, (0, 0, 0)), ('failed', False, (1, 0, 0)), ('pending', False, (0, 1, 0)),
    ('unavailable', False, (0, 0, 1)), ('unavailable', True, (0, 0, 2)),
])
def test_snapshot_projects_only_current_facts(verdict, incomplete, expected):
    discarded = {**latest_row('failed'), 'branch': 'retired'}
    repo = repository(branches={'retired': discarded}, monitorMetadata={'private': True},
                      eligibility={'state': 'active'}, latestResults=with_latest(latest_row(verdict)))
    value = {**state(), 'repositories': {REPO: repo}, 'selectionIncomplete': incomplete}
    before = copy.deepcopy(value)
    report = snapshot(value, NOW)
    assert report['summary']['branches'] == 1
    assert tuple(report['summary'][key] for key in ('attention', 'pending', 'unavailable')) == expected
    assert list(report['repositories'][0]['branches']) == ['main']
    assert list(report['repositories'][0]['contexts'].values()) == [latest_row(verdict)]
    assert {'monitorMetadata', 'latestResults'}.isdisjoint(report['repositories'][0])
    assert value == before


def incomplete_passing_branch():
    row = {**latest_row(), 'outcomes': {}}
    return {**state(), 'repositories': {REPO: repository(branches={'main': row})}}


@pytest.mark.parametrize('operation, message', [
    (lambda: validate({**state(), 'schemaVersion': 0}, WORKSPACE), 'unsupported branch-health store version; retain original state'),
    (lambda: validate(state(), '/other'), 'branch-health workspace identity mismatch'),
    (lambda: validate({**state(), 'selectionIncomplete': 1}, WORKSPACE), 'invalid repository selection completeness'),
    (lambda: validate(incomplete_passing_branch(), WORKSPACE), 'passing branch has no complete applicable proof'),
    (lambda: repository_name('example/..'), 'invalid GitHub enrollment repository'),
    (lambda: enroll(state(), REPO, {**ASSOCIATION, 'prUrl': f'https://github.com/{ALIAS}/pull/1'}), 'Task PR URL does not match enrolled repository identity'),
    (lambda: canonical_enrollment(alias_state(None), ALIAS, (1, REPO)), 'Repository alias lacks original provider identity; evidence retained'),
    (lambda: canonical_enrollment(alias_state(1, 2), ALIAS, (1, REPO)), 'Canonical repository identity changed; evidence retained'),
    (lambda: canonical_enrollment(alias_state(both_observed=True), ALIAS, (1, REPO)), 'Canonical repository has independent observed contexts; evidence retained unavailable'),
    (lambda: DefinitionMetadata.create(repository(), {'main': ['missing']}, {'2': WORKFLOW}, NOW), 'definition inventory identity/binding or capacity unavailable'),
    (lambda: DefinitionMetadata.create(repository(), {}, {'2': {**WORKFLOW, 'name': 'x' * MAX_BYTES}}, NOW), 'definition metadata over capacity'),
], ids=['version', 'workspace', 'selection', 'no-passing-proof', 'repo-name', 'pr-url', 'unbound-alias', 'replaced-alias', 'dual-history', 'definition-binding', 'definition-bytes'])
def test_operator_wording(operation, message):
    with pytest.raises(ValueError) as refused:
        operation()
    assert str(refused.value) == message
