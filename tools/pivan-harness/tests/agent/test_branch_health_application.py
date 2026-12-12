import copy

import pytest

import branch_health as health
from branch_health_provider import Provider
from test_branch_health import Github, NOW, REPO, row


class PreparedStore:
    def __init__(self, value, effects):
        self.value = copy.deepcopy(value)
        self.effects = effects

    def load(self):
        self.effects.append('load')
        return copy.deepcopy(self.value)

    def update(self, apply):
        self.effects.append('update.enter')
        current = copy.deepcopy(self.value)
        apply(current)
        self.effects.append('update.exit')
        if current != self.value:
            current['generation'] += 1
        self.value = current
        return copy.deepcopy(current)


def prepared_value():
    return {'workspace': '/fixture', 'generation': 0, 'repositories': {}, 'tasks': {}}


@pytest.mark.parametrize('repeat', [False, True])
def test_register_enrolls_inside_the_update(monkeypatch, repeat):
    effects = []
    store = PreparedStore(prepared_value(), effects)
    association = {'taskPath': 'epics/E0001-test/T0001-test', 'kind': 'requested-revision'}
    if repeat:
        health.enroll(store.value, REPO, association)
    original_enroll = health.enroll

    def open_store(workspace):
        assert workspace == '/fixture'
        effects.append('store')
        return store

    def enroll(value, name, request):
        effects.append('enroll')
        return original_enroll(value, name, request)

    monkeypatch.setattr(health, 'Store', open_store)
    monkeypatch.setattr(health, 'enroll', enroll)
    result = health.register('/fixture', REPO, association)
    assert effects == ['store', 'update.enter', 'enroll', 'update.exit']
    assert result['changed'] is not repeat and result['generation'] == int(not repeat)
    assert next(iter(store.value['tasks'])) == result['associationId']


@pytest.mark.parametrize('refused', [False, True], ids=['complete', 'definition-refused'])
def test_observe_orders_prepared_provider_and_store_effects(monkeypatch, refused):
    effects = []
    store = PreparedStore(prepared_value(), effects)
    github = Github()
    prefix = f'repos/{REPO}'
    definitions = prefix + '/actions/workflows?per_page=100&page=1'

    def query(endpoint):
        effects.append(endpoint)
        if refused and endpoint == definitions:
            raise ValueError('synthetic definition refusal')
        return github(endpoint)

    class PreparedProvider(Provider):
        def begin_repository(self):
            effects.append('begin_repository')
            super().begin_repository()

    class Catalog:
        def recheck(self):
            effects.append('catalog.recheck')

    def seed(workspace, value, **kwargs):
        effects.append('seed')
        health.enroll(value, REPO)
        value['seeded'] = True

    def reconcile(workspace, value, now, enroll, **kwargs):
        effects.append('reconcile')
        assert store.value['seeded']
        value['repositories'][REPO]['eligibility'] = {'state': 'active', 'checkedAt': now, 'references': []}

    def catalog_view(workspace, repos, deadline):
        effects.append('catalog.view')
        assert [repo['repository'] for repo in repos] == [REPO]
        return Catalog()

    def no_ci(workspace, repo, *, verified, catalog_view, **kwargs):
        effects.append('catalog.no_ci')
        verified.append(catalog_view)
        return {}

    monkeypatch.setattr(health, 'seed', seed)
    monkeypatch.setattr(health, 'reconcile', reconcile)
    monkeypatch.setattr(health, 'MonitorCatalog', catalog_view)
    monkeypatch.setattr(health, 'no_ci', no_ci)
    report = health._observe(store, '/fixture', PreparedProvider(query), NOW)
    assert effects == [
        'load', 'seed', 'update.enter', 'update.exit', 'reconcile', 'catalog.view', 'begin_repository', prefix,
        'catalog.no_ci', prefix + '/branches?protected=true&per_page=100&page=1', definitions,
        *([] if refused else [prefix + '/contents/.github/workflows?ref=main',
                              prefix + '/actions/workflows/2/runs?branch=main&per_page=25&page=1']),
        'catalog.recheck', 'update.enter', 'update.exit',
    ]
    persisted = store.value['repositories'][REPO]
    assert ('monitorMetadata' in persisted) is not refused
    if refused:
        assert persisted['error'] == 'synthetic definition refusal' and report['summary']['unavailable'] == 1
    else:
        assert row(report)['state'] == 'passed' and persisted['latestResults']['rows']
