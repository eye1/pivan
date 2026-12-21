from collections import defaultdict
from dataclasses import dataclass
import json
from pathlib import Path
import re

REGISTRY = Path(__file__).with_name('doc-test-inputs.json')
DOMAINS = frozenset({'node', 'rust', 'harness'})
PATH = re.compile(r'[\w. -]+(?:/[\w. -]+)*')


@dataclass(frozen=True)
class DocTestInput:
    path: str
    prefix: bool
    domains: frozenset[str]
    reader: str

    def matches(self, path: str) -> bool:
        return is_routable_doc(path) and path.startswith(self.path) if self.prefix else path == self.path


def is_doc_class(path: str) -> bool:
    return path.endswith('.md') or path.startswith(('docs/', 'release-notes/', '.github/pr-assets/'))


def is_neutral_asset(path: str) -> bool:
    return path == 'RELEASE_NOTES.md' or path.startswith(('release-notes/', '.github/pr-assets/'))


def is_routable_doc(path: str) -> bool:
    return is_doc_class(path) and not is_neutral_asset(path)


def repo_path(value: object) -> bool:
    return isinstance(value, str) and PATH.fullmatch(value) is not None and not {'.', '..'}.intersection(value.split('/'))


def load_doc_test_inputs() -> tuple[DocTestInput, ...]:
    try:
        return parse_registry(json.loads(REGISTRY.read_text(encoding='utf-8'), object_pairs_hook=unique_object))
    except (OSError, ValueError) as exc:
        raise ValueError(f'{REGISTRY.name}: {exc}') from exc


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    values: dict[str, object] = {}
    for key, value in pairs:
        if key in values:
            raise ValueError(f'duplicate key {key!r}')
        values[key] = value
    return values


def parse_registry(data: object) -> tuple[DocTestInput, ...]:
    if (not isinstance(data, dict) or set(data) != {'schemaVersion', 'inputs'}
            or type(data['schemaVersion']) is not int or data['schemaVersion'] != 1
            or not isinstance(data['inputs'], list)):
        raise ValueError('unsupported doc-test-input schema; expected schemaVersion 1 and inputs')
    entries = []
    seen = set()
    for index, row in enumerate(data['inputs'], start=1):
        try:
            entry = parse_row(row)
        except ValueError as exc:
            raise ValueError(f'input {index}: {exc}') from exc
        key = (entry.reader, entry.path)
        if key in seen:
            raise ValueError(f'input {index}: duplicate input for {entry.reader}: {entry.path}')
        seen.add(key)
        entries.append(entry)
    return tuple(entries)


def parse_row(row: object) -> DocTestInput:
    if not isinstance(row, dict):
        raise ValueError('expected an input object')
    prefix = 'prefix' in row
    kind = 'prefix' if prefix else 'path'
    expected = {kind, 'domains', 'reader'} | ({'reason'} if prefix else set())
    if set(row) != expected or not repo_path(row.get('reader')):
        raise ValueError('expected a path or reasoned prefix, domains and a repository test reader')
    path, domains = row[kind], row['domains']
    if (not isinstance(path, str) or not repo_path(path.removesuffix('/') if prefix else path)
            or (prefix and (not path.endswith('/') or not isinstance(row['reason'], str) or not row['reason'].strip()))
            or is_neutral_asset(path)):
        raise ValueError('expected an exact repository path or reasoned documentation prefix, not a release note or PR asset')
    if (not isinstance(domains, list) or not domains or any(not isinstance(domain, str) or domain not in DOMAINS
                                                            for domain in domains)
            or len(domains) != len(set(domains))):
        raise ValueError('expected distinct domains from node, rust, harness')
    return DocTestInput(path, prefix, frozenset(domains), row['reader'])


def registered_input_domains(paths: list[str] | tuple[str, ...]) -> dict[str, set[str]]:
    exact = defaultdict(set)
    prefixes = []
    for row in load_doc_test_inputs():
        if row.prefix:
            prefixes.append(row)
        else:
            exact[row.path].update(row.domains)
    return {path: domains for path in paths
            if (domains := exact.get(path, set()) | {domain for row in prefixes if row.matches(path)
                                                    for domain in row.domains})}
