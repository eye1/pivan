import copy
import json
from urllib.parse import parse_qs, urlsplit

import pytest

from test_branch_health import NOW, REPO, SHA, Github, enroll, reference, run, workspace
import branch_health as health
from branch_health_events import current_contexts
from branch_health_provider import LATEST_PAGE_SIZE, Provider
from branch_health_store import Store

DEFINITION = {'id': 2, 'name': 'Current workflow', 'path': '.github/workflows/2.yml', 'state': 'active'}


def execution(number=10, **changes):
    item = run(number=number)
    item.update(run_number=number, updated_at=item['created_at'], head_repository={'id': 1, 'full_name': REPO})
    item.update(changes)
    return item


class LatestGithub(Github):
    def __init__(self):
        super().__init__()
        self.runs = [execution()]
        self.definitions = [copy.deepcopy(DEFINITION)]
        self.paths = None
        self.page_override = None

    def __call__(self, endpoint):
        query = parse_qs(urlsplit(endpoint).query)
        if '/actions/workflows?' in endpoint:
            self.calls.append(endpoint)
            return {'total_count': len(self.definitions), 'workflows': copy.deepcopy(self.definitions)}
        if '/contents/.github/workflows?' in endpoint:
            self.calls.append(endpoint)
            return [{'path': path, 'type': 'file'} for path in (self.paths if self.paths is not None else [d['path'] for d in self.definitions])]
        if '/actions/workflows/' in endpoint and '/runs?' in endpoint:
            self.calls.append(endpoint)
            if self.page_override:
                return self.page_override(endpoint)
            workflow = int(endpoint.split('/actions/workflows/')[1].split('/')[0])
            rows = sorted((copy.deepcopy(r) for r in self.runs if r['workflow_id'] == workflow and r['head_branch'] == query['branch'][0]), key=lambda r: r['run_number'], reverse=True)
            page = int(query.get('page', ['1'])[0])
            size = int(query['per_page'][0])
            return {'total_count': len(rows), 'workflow_runs': rows[(page-1)*size:page*size]}
        return super().__call__(endpoint)


def read(github):
    return Provider(github).latest_run(REPO, 1, 'main', DEFINITION, NOW)


def current(snapshot):
    return [row for repo in snapshot['repositories'] for row in current_contexts(repo)]


def test_latest_reader_uses_current_attempt_not_old_rerun_or_updated_time():
    github = LatestGithub()
    github.runs = [execution(12), execution(11, run_attempt=9, updated_at='2026-11-05T19:59:00Z')]
    assert read(github)['id'] == 12
    assert len(github.calls) == 1
    assert not any(selector in github.calls[0] for selector in ('created=', 'event=', 'status=', 'head_sha='))


def test_latest_reader_pages_through_pr_fork_exclusions():
    github = LatestGithub()
    github.runs = [execution(n, event='pull_request') for n in range(12, 114)] + [execution(11, head_repository={'id': 9, 'full_name': 'foreign/fork'}), execution(10)]
    assert read(github)['id'] == 10
    assert len(github.calls) == (len(github.runs) + LATEST_PAGE_SIZE - 1) // LATEST_PAGE_SIZE


@pytest.mark.parametrize('rows,total', [([execution(10), execution(10)], 2), ([execution(10), execution(11)], 2), ([execution(10)], 2), ([execution(10, run_attempt=0)], 1), ([execution(10, head_repository=None)], 1),
    ([execution(10, head_repository={'id': 1, 'full_name': 'foreign/fork'})], 1),
    ([execution(10, head_repository={'id': 9, 'full_name': REPO})], 1),
    ([execution(10, head_repository={'id': 1, 'full_name': ''})], 1)])
def test_latest_reader_refuses_incomplete_contradictory_or_unbound_page(rows, total):
    github = LatestGithub()
    github.page_override = lambda _: {'total_count': total, 'workflow_runs': rows}
    with pytest.raises(ValueError):
        read(github)


@pytest.mark.parametrize('unbound_ref', [None, '', 123])
def test_leading_non_pr_run_without_positive_ref_cannot_reveal_older_green(unbound_ref):
    github = LatestGithub()
    github.page_override = lambda _: {'total_count': 2, 'workflow_runs': [
        execution(11, event='schedule', head_branch=unbound_ref), execution(10)]}
    with pytest.raises(ValueError, match='ref'):
        read(github)


@pytest.mark.parametrize('retirement', ['disabled_manually', 'removed'])
def test_no_ci_contradiction_is_current_definition_bound_not_retired_run_history(workspace, retirement):
    from test_branch_health_selection import save_no_ci
    task = reference(workspace); save_no_ci(workspace, task)
    github = LatestGithub(); github.runs = [execution(conclusion='failure')]
    if retirement == 'removed':
        github.definitions = []
    else:
        github.definitions[0]['state'] = retirement
    result = health.observe(workspace, provider=Provider(github), now=NOW)
    assert result['summary']['notConfigured'] == 1 and result['summary']['unavailable'] == 0
    assert not current(result)
    assert not any('/runs?' in endpoint for endpoint in github.calls)


def test_obsolete_run_update_attempt_details_do_not_become_current_audit_debt():
    github = LatestGithub()
    github.runs = [execution(11), execution(10, updated_at='2026-11-01T09:10:03Z')]
    assert read(github)['id'] == 11


def test_no_run_is_complete_absence_not_green_or_failure():
    github = LatestGithub(); github.runs = []
    assert read(github) is None


def test_cross_trigger_replaces_red_without_ancestry_and_preserves_legacy(workspace):
    enroll(workspace); github = LatestGithub(); github.runs = [execution(conclusion='failure')]
    legacy = {'repository': REPO, 'branch': 'main', 'revision': SHA, 'state': 'failed', 'failures': {'old': {'scope': 'old', 'state': 'failed', 'revision': SHA}}, 'history': [], 'outcomes': {}}
    Store(workspace).update(lambda value: value['repositories'][REPO]['branches'].update(main=copy.deepcopy(legacy)))
    first = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(first)[0]['state'] == 'failed'
    github.runs.append(execution(11, event='workflow_dispatch', head_sha='b'*40, conclusion='success'))
    second = health.observe(workspace, provider=Provider(github), now=NOW)
    assert len(current(second)) == 1 and current(second)[0]['state'] == 'passed'
    assert second['summary']['attention'] == 0
    assert Store(workspace).load()['repositories'][REPO]['branches']['main'] == legacy
    assert all('/compare/' not in c and '/jobs' not in c and '/check-runs' not in c and '/statuses' not in c for c in github.calls)


@pytest.mark.parametrize('conclusion,state', [(None, 'pending'), ('cancelled', 'unavailable'), ('skipped', 'unavailable'), ('neutral', 'unavailable')])
def test_latest_non_green_replaces_old_red_without_debt(workspace, conclusion, state):
    enroll(workspace); github = LatestGithub(); github.runs = [execution(conclusion='failure')]
    health.observe(workspace, provider=Provider(github), now=NOW)
    github.runs.append(execution(11, conclusion=conclusion, status='in_progress' if conclusion is None else 'completed'))
    result = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(result)[0]['state'] == state
    assert current(result)[0]['failures'] == {} and result['summary']['attention'] == 0


def test_superseded_cancelled_main_run_is_never_failed_repairable_or_passed(workspace):
    enroll(workspace); github = LatestGithub()
    github.runs = [execution(10, conclusion='cancelled')]
    cancelled = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(cancelled)[0]['state'] == 'unavailable'
    assert current(cancelled)[0]['failures'] == {} and cancelled['summary']['attention'] == 0
    github.runs.append(execution(11, head_sha='b'*40, conclusion=None, status='in_progress'))
    pending = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(pending)[0]['state'] == 'pending' and current(pending)[0]['failures'] == {}
    github.runs[-1].update(status='completed', conclusion='success')
    passed = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(passed)[0]['state'] == 'passed' and passed['summary']['attention'] == 0
    github.runs.append(execution(12, head_sha='c'*40, conclusion='failure'))
    failed = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(failed)[0]['state'] == 'failed' and current(failed)[0]['failures']
    assert all('/jobs' not in call for call in github.calls)


def test_refresh_rename_retirement_and_no_run_are_current_not_history(workspace):
    enroll(workspace); github = LatestGithub()
    health.observe(workspace, provider=Provider(github), now=NOW)
    github.definitions[0]['name'] = 'Renamed definition'
    result = health.observe(workspace, provider=Provider(github), now=NOW, refresh_metadata=True)
    assert next(iter(current(result)[0]['outcomes'].values()))['name'] == 'Renamed definition'
    github.definitions[0]['state'] = 'disabled_manually'
    result = health.observe(workspace, provider=Provider(github), now=NOW, refresh_metadata=True)
    assert current(result) == [] and result['summary']['attention'] == 0


def test_warm_restart_reuses_inventory_and_leaves_pending_and_frozen_finite_unchanged(workspace):
    enroll(workspace); github = LatestGithub()
    task = reference(workspace)
    for pr in (1, 2):
        health.register(workspace, REPO, {'taskPath': str(task), 'pr': pr, 'prUrl': f'https://github.com/{REPO}/pull/{pr}', 'base': 'main', 'revision': SHA, 'kind': 'delivery'})
    before = copy.deepcopy(Store(workspace).load()['tasks'])
    health.observe(workspace, provider=Provider(github), now=NOW)
    github.calls.clear()
    result = health.observe(workspace, provider=Provider(github), now=NOW)
    assert current(result)[0]['state'] == 'passed'
    assert Store(workspace).load()['tasks'] == before
    assert len(github.calls) == 1 and '/actions/workflows/2/runs?' in github.calls[0]
    assert 'monitorMetadata' not in json.dumps(result) and 'latestResults' not in json.dumps(result)


@pytest.mark.parametrize('previous_state', ['active', 'disabled_manually'])
def test_recreated_path_needs_unambiguous_active_id_not_guessed_continuity(workspace, previous_state):
    enroll(workspace); github = LatestGithub()
    github.definitions[0]['state'] = previous_state
    github.definitions.append({**DEFINITION, 'id': 3, 'name': 'Replacement definition'})
    github.paths = [DEFINITION['path']]
    github.runs = [execution(conclusion='failure'), execution(11, workflow_id=3)]
    result = health.observe(workspace, provider=Provider(github), now=NOW)
    if previous_state == 'active':
        assert result['summary']['unavailable'] > 0 and not current(result)
    else:
        assert len(current(result)) == 1 and current(result)[0]['context']['workflowId'] == 3
        assert current(result)[0]['state'] == 'passed' and result['summary']['attention'] == 0
        assert next(iter(current(result)[0]['outcomes'].values()))['runId'] == 11


@pytest.mark.parametrize('extra', [
    {'path': '.github/workflows/README.md', 'type': 'file'},
    {'path': '.github/workflows/assets', 'type': 'dir'}])
def test_non_workflow_directory_entries_do_not_remove_valid_definitions(workspace, extra):
    enroll(workspace); github = LatestGithub()
    def query(endpoint):
        value = github(endpoint)
        return value + [extra] if '/contents/.github/workflows?' in endpoint else value
    result = health.observe(workspace, provider=Provider(query), now=NOW)
    assert len(current(result)) == 1 and current(result)[0]['state'] == 'passed'
    assert result['summary']['unavailable'] == 0


@pytest.mark.parametrize('extra', [{'submodule_git_url': 'https://github.com/foreign/repo'}, {'target': '../foreign.yml'}])
def test_file_tag_alone_cannot_bind_symlink_or_legacy_submodule_entry(workspace, extra):
    enroll(workspace); github = LatestGithub()
    def query(endpoint):
        if '/contents/.github/workflows?' in endpoint:
            return [{'path': DEFINITION['path'], 'type': 'file', **extra}]
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(query), now=NOW)
    assert result['summary']['unavailable'] > 0 and not current(result)


def test_malformed_parent_listing_cannot_prove_workflow_directory_absent(workspace):
    enroll(workspace); github = LatestGithub()
    def query(endpoint):
        if '/contents/.github/workflows?' in endpoint:
            raise ValueError('HTTP404 needs positive parent proof')
        if '/contents?ref=' in endpoint:
            return [{}]
        return github(endpoint)
    result = health.observe(workspace, provider=Provider(query), now=NOW)
    assert result['summary']['unavailable'] > 0 and not current(result)


def test_unknown_branch_only_path_refuses_instead_of_guessing_id(workspace):
    enroll(workspace); github = LatestGithub(); github.paths = [DEFINITION['path'], '.github/workflows/branch-only.yml']
    result = health.observe(workspace, provider=Provider(github), now=NOW)
    assert result['summary']['unavailable'] > 0
    assert not current(result)
