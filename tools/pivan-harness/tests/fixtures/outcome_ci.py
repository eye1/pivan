"""T1465 disposable replay: saved incident facts, explicit synthetic provider DTOs.

outcome_ci_incident.json retains the actual request ID/revisions/run IDs/jobs and
receipt times read from E0011/T0010 on 2026-10-30; local paths are sanitized.
Provider manifests/attempt envelopes and compare responses below are reconstructed
fixture evidence, NOT a fresh provider capture or an exact-checkout certification.
In particular the PR run's provider head is not its tested merge-ref checkout.
No workflow/input trees or same-job replacements are supplied.
"""
import copy
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import real_ci_incidents

TARGET = 'E0011-T0010-codexa-bh-family-adventure-books-feature-6c81892e00b9063b'


def dataset(route='main-only'):
    incident = json.loads(Path(__file__).with_name('outcome_ci_incident.json').read_text())
    request = incident['remoteCi']['activeRequests'][0]
    original, feature, main, nightly = incident['remoteCi']['runHistory']
    branch = request['targetBranch']
    repo = request['repository']
    full_name = f"{repo['owner']}/{repo['name']}"
    prefix = f'repos/{full_name}'
    responses = {}

    def add(args, data):
        responses[json.dumps(real_ci_incidents.manifest_projection(args), separators=(',', ':'))] = {'data': data}

    def provider(entry):
        event = 'push' if entry['branch'] == 'main' else 'pull_request'
        raw = dict(id=entry['runId'], run_attempt=1, repository={'full_name': full_name},
                   head_repository={'full_name': full_name}, html_url=entry['runUrl'],
                   head_sha=entry['headSha'], head_branch=entry['branch'], event=event,
                   workflow_id=401671350, path=request['workflow']['path'], name='CI',
                   status=entry['status'], conclusion=entry['conclusion'],
                   created_at=entry['coverage']['createdAt'])
        jobs = [dict(id=int(check['detailsUrl'].rsplit('/', 1)[-1]), run_id=entry['runId'],
                     run_attempt=1, head_sha=entry['headSha'], head_branch=entry['branch'],
                     workflow_name='CI', name=check['name'], status=check['status'],
                     conclusion=check['conclusion'], html_url=check['detailsUrl']) for check in entry['checks']]
        add(['api', prefix + f"/actions/runs/{entry['runId']}/attempts/1"], raw)
        add(['api', prefix + f"/actions/runs/{entry['runId']}/attempts/1/jobs?per_page=100"],
            {'total_count': len(jobs), 'jobs': jobs})
        for suffix in ([], ['--attempt', '1']):
            add(['run', 'view', str(entry['runId']), '--repo', full_name, '--json', 'jobs', *suffix],
                {'jobs': [{**check, 'url': check['detailsUrl']} for check in entry['checks']]})
        return dict(databaseId=raw['id'], url=raw['html_url'], headSha=raw['head_sha'],
                    headBranch=raw['head_branch'], workflowName='CI', status=raw['status'],
                    conclusion=raw['conclusion'], createdAt=raw['created_at'], attempt=1,
                    workflowDatabaseId=raw['workflow_id'], event=event)

    old_run, feature_run, main_run = [provider(entry) for entry in (original, feature, main)]
    for target_branch, runs in [(branch, [old_run, feature_run] if route == 'feature-only' else [old_run]),
                                ('main', [] if route == 'feature-only' else [main_run])]:
        add(['run', 'list', '--repo', full_name, '--workflow', request['workflow']['path'],
             '--branch', target_branch, '--limit', '20', '--json', real_ci_incidents.CURRENT_MANIFEST_FIELDS], runs)
    add(['api', prefix + f"/compare/{request['requiredSha']}...{feature['headSha']}"], {'status': 'ahead'})
    add(['pr', 'view', '2', '--repo', full_name, '--json',
         'number,url,state,mergedAt,mergeCommit,headRefName,baseRefName,headRefOid,isDraft,reviewDecision,statusCheckRollup'],
        dict(number=2, url=request['pullRequest']['url'], state='MERGED',
             mergedAt='2026-10-30T11:44:00Z', mergeCommit={'oid': main['headSha']},
             headRefName=branch, baseRefName='main', headRefOid=feature['headSha'],
             isDraft=False, reviewDecision='', statusCheckRollup=[]))
    if route == 'feature-only':
        incident['remoteCi']['runHistory'] = [original]
    else:
        incident['remoteCi']['runHistory'] = [original, main, nightly]

    # Separate workflow failure stays actionable, never covered by the target's
    # green workflow. Same task, independent immutable enrollment and raw history.
    sentinel = copy.deepcopy(request)
    sentinel['workflow'] = {'name': 'Unrelated CI', 'path': '.github/workflows/unrelated.yml', 'id': None}
    from terminal_gate_facts import owner
    remote = owner('rh-kanban-remote-ci')
    sentinel['requestId'] = remote.deterministic_request_id(sentinel)
    sentinel['lastObservation']['conclusion'] = 'failure'
    sentinel['lastObservation']['checks'][0]['conclusion'] = 'failure'
    sentinel['lastObservation']['error'] = 'Unrelated failure remains actionable'
    incident['remoteCi']['activeRequests'].append(sentinel)
    incident['remoteCi']['runHistory'].append(remote.history_from_observation(sentinel, sentinel['lastObservation']))
    add(['run', 'list', '--repo', full_name, '--workflow', sentinel['workflow']['path'],
         '--branch', branch, '--limit', '20', '--json', real_ci_incidents.CURRENT_MANIFEST_FIELDS],
        [{**old_run, 'workflowName': 'Unrelated CI'}])
    return {'contracts': {'T0010': incident}, 'responses': responses}


def setup(root, route='main-only'):
    tasks = real_ci_incidents.setup(root, dataset=dataset(route))
    # Generic fixture materializes only disposable state, not historical paths.
    epic = root / 'epics/E0011-family-adventure-books'
    tasks['T0010'].parent.rename(epic)
    task = tasks['T0010'] = epic / 'T0010-incident'
    checklist = task / 'checklist.md'
    checklist.write_text(checklist.read_text().replace('**Epic:** E0005-pivan', '**Epic:** E0011-family-adventure-books'))
    metadata = json.loads((task / 'kanban.json').read_text())
    for request in metadata['remoteCi']['activeRequests']:
        request['taskPath'] = str(task)
        request['epicPath'] = str(task.parent)
    (task / 'kanban.json').write_text(json.dumps(metadata, indent=2) + '\n')
    return tasks


if __name__ == '__main__':
    if sys.argv[1:2] != ['--setup']:
        raise ValueError('expected --setup <disposable workspace> [feature-only|main-only]')
    setup(Path(sys.argv[2]).resolve(strict=True), sys.argv[3] if len(sys.argv) > 3 else 'main-only')
