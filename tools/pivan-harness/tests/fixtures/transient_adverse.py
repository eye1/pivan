"""Synthetic partial snapshots over a sanitized rerun provider replay."""
import copy
import gzip
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fixtures import current_ci_cohort, successful_reruns


def dataset(*, sentinels=False):
    data = successful_reruns.load()
    ci = data['contracts']['T1372']['remoteCi']
    for receipt in [*(r['lastObservation'] for r in ci['activeRequests']), *ci['runHistory']]:
        receipt.update(status='in_progress', conclusion=None)
        receipt['checks'] = copy.deepcopy(receipt['checks'][:2])
        receipt['checks'][1].update(status='in_progress', conclusion=None)
    # The saved last observation is nullable while retained history explicitly
    # identifies the old attempt, as in the reported incident shape.
    for receipt in ci['runHistory']:
        receipt['attempt'] = 1
    with gzip.open(Path(__file__).with_name('t1569_partial_adverse.json.gz'), 'rt') as stream:
        original = json.load(stream)
    data['contracts'].update(original['contracts'])
    data['responses'].update(original['responses'])
    if sentinels:
        ci['activeRequests'].append(data['unrelatedRequest'])
        data['contracts']['T0998'] = data['sentinelContract']
    return data


def setup(root, *, sentinels=False):
    return current_ci_cohort.setup(root, dataset=dataset(sentinels=sentinels))


def projection():
    """Fresh public observer output for the unchanged widget, never a green mock."""
    import subprocess
    import tempfile
    from fixtures import async_ci_native
    with tempfile.TemporaryDirectory(prefix='pivan-transient-projection-') as directory:
        root = Path(directory)
        setup(root, sentinels=True)
        command = [sys.executable, '-S', str(async_ci_native.__file__), '--provider-cli',
                   'kanban-remote-ci', 'observe', '--workspace', str(root)]
        result = subprocess.run(command, cwd=root, env=async_ci_native.environment(root),
                                capture_output=True, text=True, timeout=60, check=True)
        raw = json.loads(result.stdout)
        print(json.dumps({'checkedAt': '2026-11-04T20:00:00Z', 'workspaceRoot': str(root),
                          'state': 'failed', 'summary': 'Source-bound observer replay', 'active': raw['active'],
                          'resolved': raw['resolved'], 'failed': raw['failed'], 'unavailable': raw['unavailable'],
                          'mergePending': raw['mergePending'], 'changedTasks': raw['changed'], 'raw': raw, 'error': None}))


if __name__ == '__main__':
    if sys.argv[1:] == ['--projection']:
        projection()
    elif sys.argv[1:2] in (['--setup'], ['--setup-smoke']):
        setup(Path(sys.argv[2]).resolve(strict=True), sentinels=sys.argv[1] == '--setup-smoke')
    else:
        raise ValueError('expected --projection or --setup[ -smoke] <disposable workspace>')
