#!/usr/bin/env python3
"""Disposable real app/observer driver; only provider JSON is replaced."""
import json
import os
from pathlib import Path
import sys
from unittest.mock import patch

PACKAGE = Path(__file__).resolve().parents[2]
os.environ['PIVAN_HARNESS_RUNTIME_ROOT'] = str(PACKAGE / 'runtime')
sys.path[:0] = [str(PACKAGE), str(PACKAGE / 'runtime/agent'), str(PACKAGE / 'tests'), str(PACKAGE / 'tests/agent')]
import app_interface as app
from fixtures import observer_workload as fixture
from fixtures.observer_workload import VersionedProvider


def setup(root):
    root.mkdir(parents=True, exist_ok=True)
    (root / 'AGENTS.md').write_text('# Disposable observer smoke\n')
    (root / 'README.md').write_text('# Disposable observer smoke\n')
    (root / '.agents/skills').mkdir(parents=True, exist_ok=True)
    fixture.workload(root)


def main():
    if sys.argv[1:2] == ['setup']:
        setup(Path(sys.argv[2]))
        return 0
    request = json.loads(sys.stdin.read())
    root = Path(request['workspace'])
    if not (root / 'epics').exists():
        setup(root)
    provider = VersionedProvider(repaired=(root / 'repair').exists())
    if (root / 'rerun').exists():
        provider.attempt = 2
    load = app.load_domain
    with patch.object(app, 'load_domain', side_effect=lambda name: fixture.mod if name == 'agent/rh-kanban-remote-ci.py' else load(name)), patch.object(
            fixture.mod, '_gh_json', side_effect=provider), patch.object(fixture.mod, 'now_iso', return_value=fixture.NOW), patch.object(
            fixture.mod, 'gh_command', side_effect=AssertionError('observation must never mutate provider')):
        response = app.respond(request, 'fixture')
    proof = dict(details=sum(n for args, n in provider.calls.items() if args[:2] == ('run', 'view')
                             or (args[0] == 'api' and '/jobs?' in args[-1])),
                 lists=sum(n for args, n in provider.calls.items() if args[:2] == ('run', 'list')),
                 accounts=provider.calls[('api', 'user')], attempt=provider.attempt)
    (root / 'tmp/provider-proof.json').write_text(json.dumps(proof))
    print(json.dumps(response))
    return 0 if response['ok'] else 1


if __name__ == '__main__':
    raise SystemExit(main())
