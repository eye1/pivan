from __future__ import annotations

import copy
import hashlib
import json

from branch_health_provider import Provider, instant
from branch_health_store import require

TTL_SECONDS = 30 * 60
MAX_BYTES = 256 * 1024
MAX_REFS = 64
MAX_WORKFLOWS = 128
MAX_RUNS = 256
def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class DefinitionMetadata:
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
