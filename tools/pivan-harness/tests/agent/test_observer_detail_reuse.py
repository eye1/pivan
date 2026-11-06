"""Retained explicit-proof transport safety; task-observer cache is retired.

Branch persistence, recency/reuse, interruption and fair budgets are covered at
 their current owner in test_branch_health.py, not by rewriting task alarms.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
from unittest.mock import patch

import pytest
import test_rh_kanban_remote_ci as fixture
from remote_ci_details import Budget, ObservationBudgetExceeded, identity

mod = fixture.mod


def test_offline_fixture_probe_failure_never_falls_back_to_ambient_github(tmp_path, monkeypatch):
    from fixtures import async_ci_native
    provider = tmp_path / '.test-bin/gh'
    provider.parent.mkdir()
    provider.write_text('#!/bin/sh\nexit 2\n')
    provider.chmod(0o755)
    ambient = tmp_path / 'ambient'
    ambient.mkdir()
    marker = tmp_path / 'ambient-selected'
    other = ambient / 'gh'
    other.write_text(f'#!/bin/sh\nprintf selected > "{marker}"\nprintf "gh version 2.98.0\\n"\n')
    other.chmod(0o755)
    monkeypatch.setenv('GH_TOKEN', 'fixture-token-must-not-forward')
    env = async_ci_native.environment(tmp_path)
    assert 'GH_TOKEN' not in env
    env.update(PATH=str(ambient) + os.pathsep + env['PATH'], PIVAN_FIXTURE_GH=str(provider))
    adapter = Path(async_ci_native.__file__).with_name('fixture_managed_tools.py')
    result = subprocess.run([sys.executable, '-I', '-B', str(adapter), 'run', 'gh', '--managed-root',
                             str(tmp_path / 'empty-managed-root'), '--', 'api', 'user'],
                            env=env, text=True, capture_output=True, timeout=10)
    assert result.returncode == 127 and 'No compatible gh' in result.stderr
    assert not marker.exists()


def test_frozen_manifest_projection_preserves_receipts_and_rejects_other_queries():
    from fixtures import real_ci_incidents as incidents
    responses = incidents.load()['responses']
    key = next(key for key in responses if json.loads(key)[:2] == ['run', 'list'])
    original = json.loads(key)
    additive = incidents.manifest_projection(original, current=True)
    assert incidents.query(additive, responses) == responses[key]['data']
    assert incidents.query(original, responses) == incidents.query(additive, responses)
    unknown = additive[:-1] + [additive[-1] + ',actor']
    with pytest.raises(RuntimeError, match='uncaptured provider query'):
        incidents.query(unknown, responses)


def test_explicit_proof_budget_clips_reads_without_retry():
    with patch('remote_ci_details.time.monotonic', return_value=0):
        budget = Budget()
        budget.begin_task()
    with patch.object(mod, '_OBSERVATION_BUDGET', budget), patch('remote_ci_details.time.monotonic', return_value=40), patch.object(
            mod.subprocess, 'run', side_effect=subprocess.TimeoutExpired('gh', 5)) as provider:
        with pytest.raises(ObservationBudgetExceeded, match='provider read budget'):
            mod._gh_json(['api', 'user'])
        assert provider.call_count == 1 and provider.call_args.kwargs['timeout'] == 5
    with patch('remote_ci_details.time.monotonic', return_value=150):
        with pytest.raises(ObservationBudgetExceeded, match='exhausted'):
            budget.timeout()


@pytest.mark.parametrize('field,value', [('attempt', None), ('attempt', 0), ('updatedAt', 'unknown'),
    ('event', 'schedule'), ('url', 'https://github.com/foreign/repo/actions/runs/1')])
def test_incomplete_manifest_never_permits_an_unpinned_attempt(field, value):
    repository = {'owner': 'example', 'name': 'source'}
    run = {'status': 'completed', 'conclusion': 'success', 'event': 'push', 'attempt': 1,
           'databaseId': 1, 'workflowDatabaseId': 2, 'headSha': 'a', 'headBranch': 'main',
           'updatedAt': '2026-11-05T20:00:00Z', 'createdAt': '2026-11-05T19:00:00Z',
           'url': 'https://github.com/example/source/actions/runs/1'}
    assert identity(repository, run, []) is not None
    assert identity(repository, {**run, field: value}, []) is None
