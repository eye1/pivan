"""Delegated merge consumes real v3 source facts; only provider transport is fake."""
import json
import subprocess

import pytest
from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer, merged_source, git
from test_rh_kanban_remote_ci import mod as remote


@pytest.mark.parametrize('gate', [None, 'stop', 'pause', 'foreign-head', 'failed-local', 'missing-facts', 'selected-human'])
def test_runner_uses_shared_merge_assessment_and_checked_provider_command(fixture, monkeypatch, gate):
    folder, repo, _ = fixture
    metadata, merged = merged_source(fixture)
    # Qualify real feature checks first; retain squash commit but do not expose
    # it as delivered until the provider transport fixture confirms merge.
    git(repo, 'update-ref', 'refs/remotes/origin/main', git(repo, 'rev-parse', 'HEAD^'))
    metadata['repositories'][0]['pullRequests'][0]['state'] = 'OPEN'
    metadata.update(modeType='Dispatcher-managed', autonomyLevel='A3')
    metadata['scheduler']['runState'] = 'failed'  # physical history is not eligibility
    opened = {**merged, 'state':'OPEN', 'mergeCommit':None, 'mergedAt':None}
    request = remote.build_request(kanban_path=folder/'kanban.json', owner='fixture', name='fixture', repo_label='fixture',
        kind='feature', workflow={'name':'CI','path':'.github/workflows/ci.yaml','id':None}, required_checks=['Tests'],
        target_branch='feature', target_ref='refs/heads/feature', required_sha=opened['headRefOid'],
        pull_request={'number':7,'url':opened['url']}, registered_at='2026-10-01T12:00:00Z', state='merge-pending')
    metadata['remoteCi'] = {'activeRequests':[request], 'runHistory':[]}
    if gate in ('stop', 'pause'):
        metadata['scheduler'][gate+'Requested'] = True
    elif gate == 'foreign-head':
        opened['headRefOid'] = 'f' * 40
    elif gate == 'failed-local':
        metadata['localValidation']['observations'][0]['outcome'] = 'failed'
    elif gate == 'missing-facts':
        (folder/'state'/'delivery-facts.json').unlink()
    elif gate == 'selected-human':
        metadata['hitlGates']['reviewPr'] = True
    (folder/'kanban.json').write_text(json.dumps(metadata))
    history = json.loads(json.dumps(metadata['localValidation']))
    calls = []
    def query(_request):
        return merged if calls else opened
    def command(args):
        assert args == ['pr', 'merge', '7', '--repo', 'fixture/fixture', '--squash', '--match-head-commit', merged['headRefOid']]
        calls.append(args)
        git(repo, 'update-ref', 'refs/remotes/origin/main', merged['mergeCommit']['oid'])
        return subprocess.CompletedProcess(args, 0, 'merged', '')
    monkeypatch.setattr(remote, 'pr_view_for_request', query)
    monkeypatch.setattr(remote, 'gh_command', command)
    before = (folder/'kanban.json').read_bytes()
    if gate:
        with pytest.raises(RuntimeError):
            remote.process_merge_pending_request(folder/'kanban.json', metadata, request, [])
        assert calls == []
    else:
        outcome, base, retained = remote.process_merge_pending_request(folder/'kanban.json', metadata, request, [])
        assert outcome == 'merged' and len(calls) == 1
        assert base['kind'] == 'base' and base['requiredSha'] == merged['mergeCommit']['oid']
        assert retained == []
        # A read-only provider replay reconciles the merged proof, never issues
        # another mutation merely because request history still says pending.
        assert remote.process_merge_pending_request(folder/'kanban.json', metadata, request, [])[0] == 'merged'
        assert len(calls) == 1
    assert (folder/'kanban.json').read_bytes() == before
    assert metadata['localValidation'] == history
    assert metadata['scheduler']['runState'] == 'failed'
