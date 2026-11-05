"""Synthetic T1608 oracle, not live T1601 state or a provider capture.

Reconstructs its zero-job cancellation -> executable failure -> renamed/conditional
success shape, including creation before the older cancellation's update. No
recognized workflow/classifier tree is supplied. Existing unrelated sentinels stay.
"""
import copy
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import current_ci_cohort, real_ci_incidents, workflow_startup

CANCELLED = 39450892732
FAILED = 39452000000
SUCCESS = 39453555508


def dataset(stage='recovered'):
    data = json.loads(json.dumps(workflow_startup.load()).replace('T1378', 'T1608')
                      .replace('Validate', 'CI').replace('validate.yml', 'ci.yaml'))
    from terminal_gate_facts import owner
    remote = owner('rh-kanban-remote-ci')
    metadata = data['contracts']['T1608']
    request = metadata['remoteCi']['activeRequests'][0]
    old_id = request['requestId']
    request['requestId'] = remote.deterministic_request_id(request)
    request['lastObservation']['conclusion'] = 'cancelled'
    for receipt in metadata['remoteCi']['runHistory']:
        receipt['requestIds'] = [request['requestId'] if rid == old_id else rid for rid in receipt['requestIds']]
        receipt['conclusion'] = 'cancelled'
    responses = data['responses']

    def add(args, value):
        responses[json.dumps(real_ci_incidents.manifest_projection(args), separators=(',', ':'))] = {'data': value}

    listing = next(response['data'] for key, response in responses.items()
                   if json.loads(key)[:2] == ['run', 'list'] and '--branch' in json.loads(key)
                   and json.loads(key)[json.loads(key).index('--branch') + 1] == 'main')
    success, cancelled = listing
    prefix = f"repos/{request['repository']['owner']}/{request['repository']['name']}"
    for key, response in responses.items():
        args, raw = json.loads(key), response['data']
        if args[:1] == ['api'] and '/actions/runs/' in args[-1] and 'jobs?' not in args[-1]:
            raw['name'] = 'CI'
            if raw['id'] == CANCELLED:
                raw['conclusion'] = 'cancelled'
                raw['updated_at'] = '2026-10-20T15:50:01Z'
    cancelled.update(workflowName='CI', conclusion='cancelled', updatedAt='2026-10-20T15:50:01Z')
    success['workflowName'] = 'CI'
    failure = {**cancelled, 'databaseId': FAILED, 'url': cancelled['url'].rsplit('/', 1)[0] + f'/{FAILED}',
               'headSha': 'intermediate-revision', 'conclusion': 'failure',
               'createdAt': '2026-10-20T15:50:00Z', 'updatedAt': '2026-10-20T15:55:00Z'}
    failed_raw = copy.deepcopy(responses[json.dumps(['api', prefix + f'/actions/runs/{CANCELLED}'], separators=(',', ':'))]['data'])
    failed_raw.update(id=FAILED, html_url=failure['url'], head_sha=failure['headSha'], conclusion='failure',
                      created_at=failure['createdAt'], updated_at=failure['updatedAt'])
    failed_job = dict(id=7001, run_id=FAILED, run_attempt=1, head_sha=failure['headSha'], head_branch='main',
                      workflow_name='CI', name='Previous frontend shard', status='completed', conclusion='failure',
                      html_url=failure['url'] + '/job/7001')
    for suffix in ('', '/attempts/1'):
        add(['api', prefix + f'/actions/runs/{FAILED}' + suffix], failed_raw)
    add(['api', prefix + f'/actions/runs/{FAILED}/attempts/1/jobs?per_page=100'], {'total_count': 1, 'jobs': [failed_job]})
    add(['run', 'view', str(FAILED), '--repo', 'example-org/startup-fixture', '--json', 'jobs', '--attempt', '1'],
        {'jobs': [{**failed_job, 'url': failed_job['html_url']}]})
    add(['api', prefix + f"/compare/{request['requiredSha']}...{failure['headSha']}"], {'status': 'ahead'})
    # Explicitly unsupported fingerprints prove the independent coverage boundary
    # still refuses these trees; alarm retirement must not query them at all.
    add(['api', prefix + f"/git/trees/{request['requiredSha']}?recursive=1"],
        {'truncated': False, 'tree': [{'path': '.github/workflows/ci.yaml', 'type': 'blob', 'sha': 'unrecognized-workflow'}]})
    # The later workflow succeeds with a renamed job and legitimate conditional skip.
    for key, response in responses.items():
        args, raw = json.loads(key), response['data']
        if str(SUCCESS) not in ' '.join(args) or not isinstance(raw, dict) or 'jobs' not in raw:
            continue
        raw['jobs'][0]['name'] = 'Recomposed frontend checks'
        if 'total_count' in raw:
            raw['jobs'][0]['workflow_name'] = 'CI'
            skipped = {**raw['jobs'][0], 'id': 7003, 'name': 'Conditional harness', 'conclusion': 'skipped',
                       'html_url': success['url'] + '/job/7003'}
            raw['jobs'].append(skipped)
            raw['total_count'] = 2
        else:
            raw['jobs'].append({'name': 'Conditional harness', 'status': 'completed', 'conclusion': 'skipped',
                                'url': success['url'] + '/job/7003'})
    if stage in ('cancelled-pending', 'failure-pending'):
        success.update(status='in_progress', conclusion=None)
        add(['run', 'view', str(SUCCESS), '--repo', 'example-org/startup-fixture', '--json', 'jobs'], {'jobs': []})
    listing[:] = [success, *([failure] if stage != 'cancelled-pending' else []), cancelled]
    if stage == 'later-regression':
        later = {**failure, 'databaseId': 39454000000, 'url': failure['url'].rsplit('/', 1)[0] + '/39454000000',
                 'createdAt': '2026-10-20T19:00:00Z'}
        listing.insert(0, later)
        add(['run', 'view', str(later['databaseId']), '--repo', 'example-org/startup-fixture', '--json', 'jobs', '--attempt', '1'],
            {'jobs': [{**failed_job, 'url': later['url'] + '/job/8001'}]})
    data['contracts'].update(data['sentinelContracts'])
    return data


def setup(root, *, data=None):
    return current_ci_cohort.setup(root, dataset=dataset() if data is None else data)


def projection():
    """Actual public process output for unchanged status/repair readers."""
    import subprocess
    import tempfile
    from fixtures import async_ci_native
    with tempfile.TemporaryDirectory(prefix='pivan-superseded-main-projection-') as directory:
        root = Path(directory)
        tasks = setup(root)
        command = [sys.executable, '-S', str(async_ci_native.__file__), '--provider-cli',
                   'kanban-remote-ci', 'observe', '--workspace', str(root)]
        result = subprocess.run(command, cwd=root, env=async_ci_native.environment(root),
                                capture_output=True, text=True, timeout=60, check=True)
        raw = json.loads(result.stdout)
        snapshot = {'checkedAt': '2026-11-05T15:00:00Z', 'workspaceRoot': str(root),
                    'state': 'failed', 'summary': 'Synthetic source-bound alarm replay, not current main health',
                    'active': raw['active'], 'resolved': raw['resolved'], 'failed': raw['failed'],
                    'unavailable': raw['unavailable'], 'mergePending': raw['mergePending'],
                    'changedTasks': raw['changed'], 'raw': raw, 'error': None}
        metadata = json.loads((tasks['T1608'] / 'kanban.json').read_text())
        print(json.dumps({'snapshot': snapshot, 'remote': metadata['remoteCi']}))


if __name__ == '__main__':
    if sys.argv[1:] == ['--projection']:
        projection()
    elif sys.argv[1:2] == ['--setup']:
        setup(Path(sys.argv[2]).resolve(strict=True))
    else:
        raise ValueError('expected --projection or --setup <disposable workspace>')
