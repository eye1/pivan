"""Private, bounded monitoring metadata; never a finite/Repair/merge evidence reader."""
from __future__ import annotations

import copy
import hashlib
import json

from branch_health_provider import ADVERSE, Provider, instant
from branch_health_store import require

TTL_SECONDS = 30 * 60
MAX_BYTES = 256 * 1024
MAX_REFS = 64
MAX_WORKFLOWS = 128
MAX_RUNS = 256
RUN_FIELDS = ('id', 'workflow_id', 'event', 'head_branch', 'head_sha', 'run_attempt',
              'path', 'name', 'created_at', 'updated_at', 'status', 'conclusion', 'html_url', 'repository')


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


def fingerprint(run):
    value = {key: copy.deepcopy(run.get(key)) for key in RUN_FIELDS if key != 'repository'}
    value['repository'] = {key: (run.get('repository') or {}).get(key) for key in ('id', 'full_name')}
    return value


class DefinitionMetadata:
    """Current definition/ref bindings; schema1 job-proof metadata is only a miss."""
    def __init__(self, value):
        self.value = value

    @classmethod
    def load(cls, repo, now):
        value = repo.get('monitorMetadata')
        try:
            require(isinstance(value, dict) and set(value) == {
                'schemaVersion', 'repository', 'providerId', 'aliases', 'validatedAt', 'expiresAt',
                'refs', 'workflows', 'integrity'} and type(value['schemaVersion']) is int
                and value['schemaVersion'] == 2 and len(json.dumps(value).encode()) <= MAX_BYTES,
                'definition metadata schema/bounds unavailable')
            require(value['repository'] == repo['repository'] and value['providerId'] == repo['providerId']
                    and type(value['providerId']) is int and value['providerId'] > 0
                    and value['aliases'] == repo.get('aliases', [])
                    and value['integrity'] == digest({k: v for k, v in value.items() if k != 'integrity'}),
                    'definition metadata identity/integrity changed')
            start, end, current = instant(value['validatedAt']), instant(value['expiresAt']), instant(now)
            require(start <= current < end and end - start == TTL_SECONDS, 'definition metadata expired/clock reversed')
            definitions, refs = value['workflows'], value['refs']
            states = {'active', 'deleted', 'disabled_fork', 'disabled_inactivity', 'disabled_manually'}
            require(isinstance(definitions, dict) and len(definitions) <= MAX_WORKFLOWS
                    and all(isinstance(row, dict) and set(row) == {'id', 'name', 'path', 'state'}
                            and type(row['id']) is int and row['id'] > 0 and str(row['id']) == key
                            and isinstance(row['name'], str) and row['name'].strip()
                            and Provider.definition_path(row['path']) and row['state'] in states
                            for key, row in definitions.items()), 'definition metadata malformed')
            known = {row['path'] for row in definitions.values()}
            require(isinstance(refs, dict) and len(refs) <= MAX_REFS
                    and all(isinstance(ref, str) and ref and isinstance(paths, list)
                            and len(paths) == len(set(paths)) and set(paths) <= known
                            for ref, paths in refs.items()), 'definition ref binding malformed')
            bound = {path for paths in refs.values() for path in paths}
            active = [row['path'] for row in definitions.values() if row['state'] == 'active' and row['path'] in bound]
            require(len(active) == len(set(active)), 'protected-ref definition path has ambiguous active IDs')
            return cls(copy.deepcopy(value))
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
            return None

    @classmethod
    def create(cls, repo, refs, workflows, now):
        from datetime import datetime, timezone
        value = {'schemaVersion': 2, 'repository': repo['repository'], 'providerId': repo['providerId'],
                 'aliases': copy.deepcopy(repo.get('aliases', [])), 'validatedAt': now,
                 'expiresAt': datetime.fromtimestamp(instant(now) + TTL_SECONDS, timezone.utc).isoformat(),
                 'refs': refs, 'workflows': workflows, 'integrity': None}
        metadata = cls(value)
        candidate = {**repo, 'monitorMetadata': metadata.persist()}
        require(cls.load(candidate, now) is not None, 'definition inventory identity/binding or capacity unavailable')
        return metadata

    def persist(self):
        self.value['integrity'] = digest({k: v for k, v in self.value.items() if k != 'integrity'})
        require(len(json.dumps(self.value).encode()) <= MAX_BYTES, 'definition metadata over capacity')
        return copy.deepcopy(self.value)


# Retained schema1 detail-cache implementation, not current definition metadata.
# Normal polling uses DefinitionMetadata and treats schema1 as a miss.
class MonitoringMetadata:
    def __init__(self, value, now):
        self.value = value
        self.now = instant(now)
        self.invalid = False

    @classmethod
    def load(cls, repo, now):
        """Malformed optional metadata is a miss, never corrupt durable-fact recovery."""
        value = repo.get('monitorMetadata')
        try:
            require(isinstance(value, dict) and len(json.dumps(value).encode()) <= MAX_BYTES,
                    'monitor metadata exceeds bounds')
            require(set(value) == {'schemaVersion', 'repository', 'providerId', 'aliases', 'validatedAt',
                                   'expiresAt', 'refs', 'workflows', 'runs', 'integrity'}
                    and value['schemaVersion'] == 1 and type(value['schemaVersion']) is int
                    and value['repository'] == repo['repository'] and value['providerId'] == repo['providerId']
                    and type(value['providerId']) is int and value['providerId'] > 0
                    and value['aliases'] == repo.get('aliases', []), 'monitor metadata identity changed')
            require(value['integrity'] == digest({key: item for key, item in value.items() if key != 'integrity'}),
                    'monitor metadata integrity changed')
            start, end, current = instant(value['validatedAt']), instant(value['expiresAt']), instant(now)
            require(start <= current < end and end - start == TTL_SECONDS, 'monitor metadata expired/clock reversed')
            require(isinstance(value['refs'], dict) and len(value['refs']) <= MAX_REFS
                    and all(isinstance(ref, str) and ref and (meta is None or isinstance(meta, dict)
                            and set(meta) == {'classic', 'requirements'}
                            and isinstance(meta['requirements'], list)
                            and all(isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str) and pair[0]
                                    and (pair[1] is None or type(pair[1]) is int and pair[1] > 0)
                                    for pair in meta['requirements'])) for ref, meta in value['refs'].items()),
                    'monitor metadata scope malformed')
            require(isinstance(value['workflows'], dict) and len(value['workflows']) <= MAX_WORKFLOWS
                    and all(key.isdecimal() and int(key) > 0 and isinstance(path, str)
                            and path.startswith('.github/workflows/') for key, path in value['workflows'].items())
                    and isinstance(value['runs'], dict) and len(value['runs']) <= MAX_RUNS,
                    'monitor metadata detail bounds malformed')
            for key, proof in value['runs'].items():
                require(isinstance(proof, dict) and set(proof) == {'fingerprint', 'outcome'}
                        and isinstance(proof['fingerprint'], dict) and set(proof['fingerprint']) == set(RUN_FIELDS)
                        and isinstance(proof['outcome'], str) and len(proof['outcome']) == 64
                        and key == str(proof['fingerprint']['id']), 'monitor run fingerprint malformed')
            return cls(copy.deepcopy(value), now)
        except (ValueError, TypeError, KeyError, AttributeError, OverflowError):
            return None

    @classmethod
    def create(cls, repo, names, now):
        from datetime import datetime, timezone
        if len(names) > MAX_REFS:
            return None  # Cache capacity never narrows actual monitored protection/fairness.
        return cls({'schemaVersion': 1, 'repository': repo['repository'], 'providerId': repo['providerId'],
                    'aliases': copy.deepcopy(repo.get('aliases', [])), 'validatedAt': now,
                    'expiresAt': datetime.fromtimestamp(instant(now) + TTL_SECONDS, timezone.utc).isoformat(),
                    'refs': {name: None for name in sorted(names)}, 'workflows': {}, 'runs': {}, 'integrity': None}, now)

    def bind_run(self, repository, run):
        identity = run.get('repository') or {}
        valid = (repository == self.value['repository'] and identity.get('id') == self.value['providerId']
                 and type(identity.get('id')) is int and str(identity.get('full_name', '')).lower() == repository)
        if not valid:
            self.invalid = True
        require(valid, 'monitor manifest repository identity changed; refresh required')

    def requirements(self, branch, detail):
        cached = self.value['refs'].get(branch)
        if cached is None:
            return None
        if cached['classic'] != detail.get('protection'):
            self.invalid = True
            raise ValueError('monitor classic requirement metadata changed; refresh required')
        return [tuple(pair) for pair in cached['requirements']]

    def remember_requirements(self, branch, detail, requirements):
        self.value['refs'][branch] = {'classic': copy.deepcopy(detail.get('protection')),
                                     'requirements': [list(pair) for pair in requirements]}

    def workflow(self, run):
        path = self.value['workflows'].get(str(run['workflow_id']))
        if path is not None and path != run['path']:
            self.invalid = True
            raise ValueError('monitor workflow path changed; refresh required')
        return path is not None

    def remember_workflow(self, run):
        self.value['workflows'][str(run['workflow_id'])] = run['path']
        if len(self.value['workflows']) > MAX_WORKFLOWS:
            self.invalid = True  # Keep full fresh evidence; decline cache publication, not coverage.

    def reusable(self, run, previous):
        if not previous or not self.workflow(run):
            return False
        saved = self.value['runs'].get(str(run['id']))
        return bool(saved and saved['fingerprint'] == fingerprint(run) and saved['outcome'] == digest(previous)
                    and previous.get('scope') == f"workflow:{run['workflow_id']}"
                    and all(previous.get(field) == run.get(raw) for field, raw in (
                        ('runId', 'id'), ('attempt', 'run_attempt'), ('revision', 'head_sha'),
                        ('path', 'path'), ('createdAt', 'created_at'), ('updatedAt', 'updated_at'), ('url', 'html_url')))
                    and previous.get('name') == (run.get('name') or run['path']))

    def historical_outcome(self, run, previous):
        """Locate original detail proof; reducer annotations are not provider facts."""
        candidates = [*previous.get('outcomes', {}).values(), *previous.get('failures', {}).values(),
                      *previous.get('settled', {}).values(), *reversed(previous.get('history', []))]
        for candidate in candidates:
            if candidate.get('runId') != run['id']:
                continue
            original = {key: value for key, value in candidate.items() if key != 'disposition'}
            # Never trust the disposition, aggregate state, or identity alone.
            # Only the complete payload originally verified by remember can match.
            if self.reusable(run, original):
                return copy.deepcopy(original)
        return None

    def remember(self, run, outcome):
        # Missing/invalid chronology and nonterminal/unknown results are always fresh detail work.
        try:
            chronology = instant(run['created_at']) <= instant(run['updated_at']) <= self.now
        except (ValueError, KeyError, TypeError):
            return
        if not (chronology and run.get('status') == 'completed' and outcome['state'] in {'passed', 'failed'}
                and (run.get('conclusion') == 'success' or run.get('conclusion') in ADVERSE)):
            return
        key = str(run['id'])
        self.value['runs'].pop(key, None)
        self.value['runs'][key] = {'fingerprint': fingerprint(run), 'outcome': digest(outcome)}
        while len(self.value['runs']) > MAX_RUNS:
            del self.value['runs'][next(iter(self.value['runs']))]

    def persist(self):
        self.value['integrity'] = digest({key: item for key, item in self.value.items() if key != 'integrity'})
        require(not self.invalid and len(json.dumps(self.value).encode()) <= MAX_BYTES, 'monitor metadata incomplete or over capacity')
        return copy.deepcopy(self.value)
