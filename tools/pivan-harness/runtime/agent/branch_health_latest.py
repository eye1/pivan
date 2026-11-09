"""Definition/ref latest reporting only; never historical or delivered-revision proof."""
from __future__ import annotations

import copy
import json
import time
from urllib.parse import quote

from branch_health_events import context_key
from branch_health_monitor import MAX_RUNS
from branch_health_provider import ADVERSE, LATEST_PAGE_SIZE, MISSING, PENDING, PROVIDER_ERRORS
from branch_health_store import require


def winner_key(workflow, ref):
    return json.dumps([workflow, ref], separators=(',', ':'))


def execution_row(repository, ref, definition, run, now):
    state = ('pending' if run['status'] in PENDING else 'passed'
             if run['status'] == 'completed' and run['conclusion'] == 'success' else 'failed'
             if run['status'] == 'completed' and run['conclusion'] in ADVERSE else 'unavailable')
    outcome = {'scope': f"workflow:{definition['id']}", 'name': definition['name'], 'path': definition['path'],
               'state': state, 'revision': run['head_sha'], 'runId': run['id'], 'attempt': run['run_attempt'],
               'url': run['html_url'], 'createdAt': run['created_at'], 'updatedAt': run['updated_at'],
               'reason': '' if state != 'unavailable' else 'Latest workflow execution is not successful'}
    row = {'repository': repository, 'branch': ref, 'state': state, 'revision': run['head_sha'],
           'context': {'workflowId': definition['id'], 'event': run['event'], 'ref': ref, 'pr': None},
           'current': True, 'checkedAt': now, 'attemptedAt': now, 'outcomes': {outcome['scope']: outcome},
           'failures': {outcome['scope']: copy.deepcopy(outcome)} if state == 'failed' else {},
           'history': [], 'error': None, 'recoveryPending': False}
    return {'runNumber': run['run_number'], 'conclusion': run['conclusion'], 'row': row}


def observe_latest_repository(repository, repo, provider, metadata, configured, now):
    refs, definitions = metadata.value['refs'], metadata.value['workflows']
    previous = repo.get('latestResults', {}).get('rows', {})
    latest = {'schemaVersion': 1, 'refs': sorted(refs), 'rows': {}, 'notConfigured': {}, 'checkedAt': now}
    pairs = [(ref, definition) for ref, paths in sorted(refs.items()) for definition in definitions.values()
             if definition['state'] == 'active' and definition['path'] in paths]
    require(len(pairs) <= MAX_RUNS, 'Latest definition/ref result capacity exceeded; no truncated coverage')
    endpoints = {winner_key(definition['id'], ref):
                 f"repos/{repository}/actions/workflows/{definition['id']}/runs?branch={quote(ref, safe='')}&per_page={LATEST_PAGE_SIZE}&page=1"
                 for ref, definition in pairs}
    # Existing six-endpoint group, at most three independent latest manifest reads.
    # Actual-HTTP receipts showed fresh sequential I/O dominating after catalog reuse.
    first_pages = {}
    errors, refused_refs, executed_refs = [], set(), set()
    for offset in range(0, len(pairs), 6):
        group = [endpoints[winner_key(definition['id'], ref)] for ref, definition in pairs[offset:offset+6]]
        if time.monotonic() < min(provider.deadline, provider.quantum):
            first_pages.update(provider.acquire(group, latest=True))
    for ref, definition in pairs:
        key = winner_key(definition['id'], ref)
        before = previous.get(key)
        try:
            run = provider.latest_run(repository, repo['providerId'], ref, definition, now,
                                      first=first_pages.get(endpoints[key], MISSING))
            if run is None:
                continue  # Complete absence is not a failing or successful obligation.
            if before:
                old = next(iter(before['row']['outcomes'].values()))
                require(run['run_number'] >= before['runNumber']
                        and (run['run_number'] != before['runNumber'] or run['id'] == old['runId'])
                        and (run['id'] != old['runId'] or run['run_attempt'] >= old['attempt']),
                        'Latest execution chronology/attempt regressed; unavailable')
                require(run['id'] != old['runId'] or all((
                    run['head_sha'] == old['revision'], run['path'] == old['path'],
                    run['created_at'] == old['createdAt'], run['event'] == before['row']['context']['event'])),
                    'Latest run immutable identity changed; unavailable')
                require(run['id'] != old['runId'] or run['run_attempt'] != old['attempt']
                        or before['conclusion'] is None or run['conclusion'] == before['conclusion'],
                        'Completed latest attempt changed conclusion without a new attempt; unavailable')
            latest['rows'][key] = execution_row(repository, ref, definition, run, now)
            executed_refs.add(ref)
        except PROVIDER_ERRORS as error:
            errors.append(str(error)[:300])
            refused_refs.add(ref)
            if before:
                retained = copy.deepcopy(before)
                retained['row'].update(state='unavailable', error=str(error)[:500], attemptedAt=now,
                                       recoveryPending=False)
                latest['rows'][key] = retained  # Original check time, not failed attempt time.
    for ref in set(refs) & set(configured):
        if ref in executed_refs:
            errors.append('Saved CI=no contradicts current Actions workflow evidence; reconcile exact setup')
        elif ref not in refused_refs:
            # Omission authority is the independently proven catalog, never an
            # empty manifest. Contradictions use the same current definition/ref
            # reader, not a repository-wide scan of retired run history.
            latest['notConfigured'][ref] = copy.deepcopy(configured[ref])
    repo['latestResults'] = latest
    repo['discoveredAt'] = metadata.value['validatedAt']
    repo['error'] = '; '.join(dict.fromkeys(errors))[:500] or None
    repo.pop('eventError', None)  # Old event scheduling is not a current observation.
    return not errors


def project_latest(repo):
    """Replace only the public projection; legacy store subtrees stay byte-for-value."""
    latest = repo.pop('latestResults', None)
    if latest is None:
        refs = [name for name, row in repo['branches'].items() if not row.get('detached')]
        latest = {'refs': refs, 'rows': {}, 'notConfigured': {}}
        if repo.get('eligibility', {}).get('state') == 'active':
            repo['error'] = repo.get('error') or 'Latest workflow executions not observed yet'
    repo['branches'] = {ref: {'repository': repo['repository'], 'branch': ref, 'state': 'unavailable',
                             'current': False, 'revision': None, 'outcomes': {}, 'failures': {}, 'history': [],
                             'error': None} for ref in latest['refs']}
    for ref, configuration in latest['notConfigured'].items():
        repo['branches'][ref].update(state='not-configured', configuration=configuration)
    repo['contexts'] = {context_key(entry['row']['context']): entry['row'] for entry in latest['rows'].values()}
    repo.pop('monitorMetadata', None)
    repo.pop('eventError', None)
    return repo


def unavailable_latest(repo, error, now):
    repo['error'] = str(error)[:500]
    for entry in repo.get('latestResults', {}).get('rows', {}).values():
        entry['row'].update(state='unavailable', error=repo['error'], attemptedAt=now, recoveryPending=False)
