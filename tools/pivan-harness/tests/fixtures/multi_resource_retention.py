"""Opt-in disposable T1455 production-path measurement; no live roots accepted.

Run manually with --source <checkout-or-revision-marked-archive> --case <new-root>.
Default shape is representative and intentionally expensive, not routine pytest.
Use identical options on both sources. --warm primes BOTH via read-only inspect;
setup/verification are excluded. All deletion targets/origins are created here.
"""
import argparse
from collections import Counter, defaultdict
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
import hashlib
import importlib
import json
import os
from pathlib import Path
import subprocess
import sys
import time
from unittest.mock import patch

parser = argparse.ArgumentParser()
parser.add_argument('--source', type=Path, required=True)
parser.add_argument('--case', type=Path, required=True)
parser.add_argument('--catalog', type=int, default=1990)
parser.add_argument('--scratch', type=int, default=78)
parser.add_argument('--branches', type=int, default=80)
parser.add_argument('--worktrees', type=int, default=7)
parser.add_argument('--noise', type=int, default=32)
parser.add_argument('--warm', action='store_true', help='Unmeasured read-only sweep before the measured sweep, equally on both sources')
args = parser.parse_args()
if (not 1 <= args.catalog <= 9999 or not 0 <= args.noise <= 120
        or any(n < 0 or n > args.catalog for n in (args.scratch, args.branches, args.worktrees))
        or args.worktrees > args.branches):
    parser.error('bounded catalog/history required; resources must fit catalog and worktrees must fit branches')
source, case = args.source.resolve(), args.case.absolute()
if case.exists():
    raise ValueError('case must be new')
case.mkdir(parents=True)
for suffix in ('tools/pivan-harness/runtime/agent', 'tools/pivan-harness/tests/agent', 'tools/pivan-harness'):
    sys.path.insert(0, str(source / suffix))
import task_retention as retention
import task_retention_branches as branches
import task_retention_provenance as provenance
import task_retention_progress as progress
import task_retention_worktrees as worktrees
import task_retention_scheduled as scheduled
import task_completion as completion
from task_worktree_owner import claim_new
from test_rh_kanban_remote_ci import canonical
from task_closure import record
NOW = datetime(2026, 10, 29, 12, tzinfo=timezone.utc)
os.environ.update(PIVAN_REPOSITORIES_ROOT=str(case / 'repositories'),
                  PIVAN_WORKTREE_ROOT=str(case / 'worktrees'),
                  GIT_AUTHOR_DATE='2026-10-20T12:00:00Z', GIT_COMMITTER_DATE='2026-10-20T12:00:00Z')
root, primary, remote = case / 'workspace', case / 'repositories/demo', case / 'origin.git'
def git(path, *cmd):
    return subprocess.run(['git', '-C', str(path), *cmd], capture_output=True, text=True, check=True).stdout.strip()
for repo in (root, primary):
    repo.mkdir(parents=True)
    git(repo, 'init', '-b', 'main')
    git(repo, 'config', 'user.name', 'T1455 fixture')
    git(repo, 'config', 'user.email', 'fixture@example.invalid')
(root / '.gitignore').write_text('tmp/\n.lock\n')
(root / 'AGENTS.md').write_text('Disposable benchmark only\n')
(root / 'README.md').write_text('T1455 fixture\n')
(primary / 'source.txt').write_text('delivered\n')
git(primary, 'add', '.')
git(primary, 'commit', '-m', 'base')
git(case, 'init', '--bare', str(remote))
git(primary, 'remote', 'add', 'origin', str(remote))
git(primary, 'push', 'origin', 'main')
# Same server policy on both sources: the old proactive provider gate and the
# new conditional delete must encounter identical protected refs. Never use a
# removed metadata gate as the only simulated protection.
hook = remote / 'hooks/update'
hook.write_text('#!/bin/sh\ncase "$1:$3" in refs/heads/t0017-*:0000000000000000000000000000000000000000|refs/heads/t0034-*:0000000000000000000000000000000000000000|refs/heads/t0051-*:0000000000000000000000000000000000000000|refs/heads/t0068-*:0000000000000000000000000000000000000000) exit 1;; esac\n')
hook.chmod(0o755)
# Every fixture uses the same source/tree/history/provider inputs. Inode/receipt
# identities are independently rebound to its exact disposable root, not reused.
tasks, metadata = [], []
active = max(args.scratch, args.branches, args.worktrees)
for n in range(1, args.catalog + 1):
    task = root / f'epics/E0005-fixture/T{n:04d}-fixture'
    task.mkdir(parents=True)
    board = canonical()
    board['repositories'] = ([{'name': 'demo', 'baseBranch': 'main', 'featureBranch': f't{n:04d}-fixture',
                               'deployTarget': None, 'pullRequests': []}] if n <= args.branches else [])
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    (task / 'kanban.json').write_text(json.dumps(board, sort_keys=True))
    tasks.append(task)
    metadata.append(board)
git(root, 'add', '.')
git(root, 'commit', '-m', 'active catalog')
for n, (task, board) in enumerate(zip(tasks, metadata), 1):
    if n <= active:
        # Expired, young, reopened and protected siblings, never all-green input.
        status = '🟡 In progress' if n % 13 == 0 else '✅ Done'
        board['currentLane'] = 'Coding' if n % 13 == 0 else 'Done'
        board['substate'] = 'Running' if n % 13 == 0 else 'Closed'
        if n % 13:
            board['transitions'] = [{'fromLane': 'Coding', 'toLane': 'Done',
                'at': (NOW - timedelta(days=6 if n % 11 == 0 else 8)).isoformat(), 'reason': 'fixture close'}]
        text = f'## Status: {status}\n'
        if n % 13:
            text = record(text, ((NOW - timedelta(days=6 if n % 11 == 0 else 8)).isoformat(), f'{n:032x}'))
        (task / 'checklist.md').write_text(text)
        (task / 'kanban.json').write_text(json.dumps(board, sort_keys=True))
    if n <= args.scratch:
        scratch = root / f'tmp/E0005/T{n:04d}'
        scratch.mkdir(parents=True)
        (scratch / 'sentinel').write_text(f'disposable {n}\n')
    if n <= args.branches:
        git(primary, 'branch', f't{n:04d}-fixture')
    if n <= args.worktrees:
        target = case / f'worktrees/demo/t{n:04d}-fixture'
        target.parent.mkdir(parents=True, exist_ok=True)
        git(primary, 'worktree', 'add', str(target), f't{n:04d}-fixture')
        claim_new(target, task, created=True)
git(root, 'add', '.')
git(root, 'commit', '--allow-empty', '-m', 'owner closures')
if args.branches:
    git(primary, 'push', 'origin', *[f't{n:04d}-fixture' for n in range(1, args.branches + 1)])
for change in range(args.noise):
    for task, board in zip(tasks[:active], metadata[:active]):
        board['handoffEvidence'] = f'CI and same-lane noise {change}'
        board['transitions'].append({'fromLane': board['currentLane'], 'toLane': board['currentLane'],
                                     'at': '2026-10-24T12:00:00Z', 'reason': 'same-lane bookkeeping'})
        (task / 'kanban.json').write_text(json.dumps(board, sort_keys=True))
        path = task / 'checklist.md'
        text = path.read_text().split('\n## Notes')[0]
        path.write_text(text + f'\n## Notes\nCI noise {change}\n')
    git(root, 'add', '.')
    git(root, 'commit', '--allow-empty', '-m', f'bookkeeping {change}')
manifest = {'catalog': args.catalog, 'scratch': args.scratch, 'branches': args.branches,
            'worktrees': args.worktrees, 'noise': args.noise, 'now': NOW.isoformat(),
            'workspaceHead': git(root, 'rev-parse', 'HEAD'), 'primaryHead': git(primary, 'rev-parse', 'HEAD'),
            'refs': git(primary, 'show-ref'), 'provider': 'unprotected except n%17==0; open PR n%19==0; 2ms per gh call',
            'filesSha256': hashlib.sha256(b''.join(p.read_bytes() for p in sorted((root / 'epics').rglob('*')) if p.is_file())).hexdigest()}
manifest['inputSha256'] = hashlib.sha256(json.dumps(manifest, sort_keys=True).encode()).hexdigest()
(case / 'manifest.json').write_text(json.dumps(manifest, indent=2))
# Real Git, actual provider parser, fresh mutable scans, and production effects.
# Only unsupported local-origin provider identity/gh transport is deterministic.
original_run = branches.run
head = git(primary, 'rev-parse', 'HEAD')
def provider_run(budget, repo, *cmd, **kwargs):
    if cmd[0] != 'gh':
        return original_run(budget, repo, *cmd, **kwargs)
    budget.timeout()
    time.sleep(.002)
    endpoint = cmd[-1]
    if '/branches/' in endpoint:
        name = endpoint.split('/branches/')[1]
        number = int(name[1:5])
        value = [] if '/rules/' in endpoint else {'name': name, 'protected': number % 17 == 0, 'commit': {'sha': head}}
    elif '/pulls?' in endpoint:
        from urllib.parse import unquote
        number = int(unquote(endpoint.split('head=')[1].split('&')[0]).split(':')[1][1:5])
        value = [{'state': 'open'}] if number % 19 == 0 else []
    else:
        value = {'id': 1, 'full_name': 'fixture/demo', 'default_branch': 'main', 'private': True, 'visibility': 'private'}
    category = ('branch' if '/branches/' in endpoint and '/rules/' not in endpoint else
                'rules' if '/rules/' in endpoint else 'prs' if '/pulls?' in endpoint else 'repository')
    accounting['provider:' + phase() + ':' + category] += 1
    return subprocess.CompletedProcess(cmd, 0, 'HTTP/2.0 200 OK\n\n' + json.dumps(value), '')
accounting = Counter()
# Fixture-only, bounded command/caller attribution at the actual child boundary.
# No production telemetry and no live credentials/paths enter these counters.
launch_sites = Counter()
waits = defaultdict(float)
objects, blob_ids, history_revisions, history_paths = set(), set(), set(), set()
phase_start = time.monotonic()
active_phase, phase_since = 'orchestration', phase_start
phase_seconds = defaultdict(float)
observational_write = False
def phase():
    return active_phase
@contextmanager
def in_phase(name):
    global active_phase, phase_since
    previous = active_phase
    phase_seconds[previous] += time.monotonic() - phase_since
    active_phase, phase_since = name, time.monotonic()
    try:
        yield
    finally:
        phase_seconds[name] += time.monotonic() - phase_since
        active_phase, phase_since = previous, time.monotonic()
def phased(function, name):
    def call(*a, **kw):
        with in_phase(name):
            return function(*a, **kw)
    return call
original_iter = branches.iter_inspect
def iter_inspect(*a, **kw):
    iterator = original_iter(*a, **kw)
    while True:
        with in_phase('origin-planning'):
            try:
                row = next(iterator)
            except StopIteration:
                return
        yield row
original_canonical = retention.canonical_tasks
def canonical_tasks(*a, **kw):
    accounting['taskEnumeration:' + phase()] += 1
    for task in original_canonical(*a, **kw):
        accounting['taskEnumerated:' + phase()] += 1
        yield task
original_claims = worktrees.PlanningClaims.__init__
def planning_claims(self, *a, **kw):
    accounting['localClaimScan:' + phase()] += 1
    return original_claims(self, *a, **kw)
original_file = provenance.committed_file
def committed_file(root, revision, path):
    accounting['historyRequest:' + phase()] += 1
    accounting['historyCacheHit:' + phase()] += (str(root), revision, path) in provenance._FILES
    history_revisions.add(revision)
    history_paths.add(path)
    return original_file(root, revision, path)
original_save = progress.Progress.save
def save(self, *a, **kw):
    global observational_write
    previous, observational_write = observational_write, True
    try:
        return original_save(self, *a, **kw)
    finally:
        observational_write = previous
original_popen = subprocess.Popen
class CountedPopen(original_popen):
    def __init__(self, cmd, *a, **kw):
        self.observed_start = time.monotonic()
        self.observed_phase = phase()
        argsv = list(cmd)
        category = next((x for x in argsv if x in {'show','cat-file','log','status','rev-parse','ls-remote','fetch','push','worktree'}), argsv[0])
        self.observed_category = category
        self.observed_args = argsv
        self.observed_key = self.observed_phase + ':' + category
        accounting['children:' + self.observed_key] += 1
        frame, callers = sys._getframe(1), []
        for _ in range(32):
            if frame is None:
                break
            module = frame.f_globals.get('__name__', '')
            if module.startswith(('task_', 'workspace_effects')):
                callers.append(module + '.' + frame.f_code.co_name)
            frame = frame.f_back
        argv = [str(value).replace(str(case), '<case>').replace(str(source), '<source>') for value in argsv]
        site = json.dumps([self.observed_phase, argv, callers], separators=(',', ':'))
        if site in launch_sites or len(launch_sites) < 4096:
            launch_sites[site] += 1
        else:
            launch_sites['omitted'] += 1
        if category == 'show' and ':' in argsv[-1]:
            objects.add(argsv[-1])
        super().__init__(cmd, *a, **kw)
    def communicate(self, *a, **kw):
        body = kw.get('input', a[0] if a else None)
        if self.observed_category == 'cat-file' and '--batch-check' in self.observed_args and body:
            specs = body.decode().splitlines() if isinstance(body, bytes) else body.splitlines()
            accounting['objectRequests:' + self.observed_phase] += len(specs)
            objects.update(specs)
        result = super().communicate(*a, **kw)
        output = result[0]
        if isinstance(output, str):
            output = output.encode()
        if self.observed_category == 'show' or (self.observed_category == 'cat-file' and 'blob' in self.observed_args):
            accounting['objectRequests:' + self.observed_phase] += 1
            accounting['objectBodyBytes:' + self.observed_phase] += len(output or b'')
            objects.add(self.observed_args[-1])
        elif self.observed_category == 'cat-file' and '--batch' in self.observed_args:
            offset = 0
            while offset < len(output or b''):
                end = output.find(b'\n', offset)
                fields = output[offset:end].split()
                if end < 0 or len(fields) != 3 or fields[1] != b'blob':
                    break  # Keep malformed raw output; production parser owns refusal.
                size = int(fields[2])
                accounting['objectBodyBytes:' + self.observed_phase] += size
                accounting['blobBodies:' + self.observed_phase] += 1
                blob_ids.add(fields[0].decode())
                offset = end + 1 + size + 1
        waits[self.observed_key] += time.monotonic() - self.observed_start
        accounting['childOutputBytes:' + self.observed_key] += sum(len(s.encode() if isinstance(s, str) else s or b'') for s in result)
        return result
original_persist = retention.persist
def persist(fd, value):
    started = time.monotonic()
    accounting['persist:' + phase()] += 1
    accounting['persistKind:' + ('observational' if observational_write else 'mandatory') + ':' + phase()] += 1
    accounting['persistBytes:' + phase()] += len(json.dumps(value).encode())
    original_persist(fd, value)
    waits['persist:' + phase()] += time.monotonic() - started
    # Diagnostic output is outside the measured production ledger and survives
    # interruption; its overhead is included equally in before/after wall time.
    if sum(v for k,v in accounting.items() if k.startswith('persist:')) % 50 == 0:
        (case / 'checkpoint.json').write_text(json.dumps({'accounting': dict(accounting),
            'observedWaitSeconds': dict(waits), 'elapsedSeconds': time.monotonic() - phase_start,
            'progress': value.get('sweepProgress')}, indent=2))
original_read = Path.read_text
def read_text(path, *a, **kw):
    if path.name in ('kanban.json', 'checklist.md') and root in path.parents:
        accounting['metadataRead:' + phase()] += 1
    return original_read(path, *a, **kw)
original_regular = branches.read_regular
def regular(path, *a, **kw):
    accounting['regularRead:' + phase()] += 1
    name = Path(path).name
    accounting['regularReadKind:' + phase() + ':' + (name if name in ('checklist.md', 'kanban.json') else 'other')] += 1
    value = original_regular(path, *a, **kw)
    # Preserve optional absence and count actual returned bytes, not a new stat
    # prerequisite that changes task-writer behavior on missing .lock files.
    accounting['regularReadBytes:' + phase()] += len(value or b'')
    return value
original_catalog = branches.catalog
def catalog(*a, **kw):
    accounting['claimScan:' + phase()] += 1
    return original_catalog(*a, **kw)
original_parse = json.loads
def loads(value, *a, **kw):
    accounting['jsonParse:' + phase()] += 1
    return original_parse(value, *a, **kw)
provenance.committed_file.cache_clear()
source_sha = (source / '.source-revision').read_text().strip() if (source / '.source-revision').exists() else git(source, 'rev-parse', 'HEAD')
source_diff = 'immutable source archive' if (source / '.source-revision').exists() else git(source, 'diff', '--stat')
with patch.object(branches, 'provider_repository', lambda _: 'fixture/demo'), patch.object(branches, 'run', provider_run), \
     patch.object(subprocess, 'Popen', CountedPopen), patch.object(retention, 'persist', persist), \
     patch.object(Path, 'read_text', read_text), patch.object(branches, 'read_regular', regular), \
     patch.object(completion, 'read_regular', regular), \
     patch.object(branches, 'catalog', catalog), patch.object(json, 'loads', loads), \
     patch.object(retention, 'canonical_tasks', canonical_tasks), \
     patch.object(worktrees.PlanningClaims, '__init__', planning_claims), \
     patch.object(provenance, 'committed_file', committed_file), \
     patch.object(progress.Progress, 'save', save), \
     patch.object(branches, 'iter_inspect', iter_inspect), \
     patch.object(retention, 'inspect', phased(retention.inspect, 'scratch-planning')), \
     patch.object(retention, 'apply_candidate', phased(retention.apply_candidate, 'scratch-effect')), \
     patch.object(scheduled, 'inspect', phased(scheduled.inspect, 'worktree-planning')), \
     patch.object(scheduled, 'apply', phased(scheduled.apply, 'worktree-effect')), \
     patch.object(branches, 'apply', phased(branches.apply, 'origin-effect')):
    if args.warm:
        retention.sweep(root, apply=False, now=NOW)
        accounting.clear()
        launch_sites.clear()
        waits.clear()
        objects.clear()
        blob_ids.clear()
        history_revisions.clear()
        history_paths.clear()
    phase_seconds.clear()
    phase_since = started = time.monotonic()
    report = retention.sweep(root, apply=True, now=NOW)
    elapsed = time.monotonic() - started
    phase_seconds[active_phase] += time.monotonic() - phase_since
ledger = retention.read_ledger(root)
result = {'source': source_sha, 'sourceDiff': source_diff, 'python': sys.executable, 'gitVersion': git(source, '--version'), 'cacheMode': 'warm-read-only-sweep' if args.warm else 'cold-interpreter', 'input': manifest, 'seconds': elapsed,
          'accounting': dict(accounting), 'launchSites': dict(launch_sites), 'observedWaitSeconds': dict(waits), 'uniqueShowSpecs': len(objects),
          'uniqueBlobOids': len(blob_ids), 'uniqueHistoryRevisions': len(history_revisions),
          'uniqueHistoryPaths': len(history_paths), 'disjointPhaseSeconds': dict(phase_seconds),
          'progress': ledger['sweepProgress'], 'report': report,
          'preservation': {'localRefsUnchanged': git(primary, 'show-ref') == manifest['refs'],
                           'taskHeadUnchanged': git(root, 'rev-parse', 'HEAD') == manifest['workspaceHead'],
                           'filesUnchanged': hashlib.sha256(b''.join(p.read_bytes() for p in sorted((root / 'epics').rglob('*')) if p.is_file())).hexdigest() == manifest['filesSha256']},
          'limits': 'Cold interpreter/cache. Setup/verification excluded. Provider transport is deterministic fake, 2ms each; Git/fs/proofs/effects real. Popen counts Python-launched children, not Git grandchildren. Output bytes count pipes, not actual disk object bytes. Metadata read APIs and JSON parsers separately counted. Nested wait totals are not network attribution. Fixture receipt/inode/root identities necessarily differ; immutable task/history/ref inputs match.'}
(case / 'measurement.json').write_text(json.dumps(result, indent=2))
print(json.dumps({'seconds': elapsed, 'input': manifest['inputSha256'], 'counts': report['counts'],
                  'children': sum(v for k,v in accounting.items() if k.startswith('children:')),
                  'preservation': result['preservation'], 'artifact': str(case / 'measurement.json')}))
