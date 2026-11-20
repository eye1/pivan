"""Monitor-local identity batching must retain independent fresh trust boundaries."""
import subprocess

import pytest

import branch_health as health
import branch_health_references as references
from test_branch_health import NOW, Provider, observe, reference, workspace
from test_branch_health_latest import LatestGithub
from test_branch_health_selection import save_no_ci


def no_ci_fixture(workspace):
    task = reference(workspace)
    save_no_ci(workspace, task)
    github = LatestGithub()
    github.runs = []
    return task, github


@pytest.mark.parametrize('kind,omits', [('equal-v1', False), ('metadata-v1', False),
                                         ('equal-v2', True), ('mixed', False), ('runtime', False)])
def test_no_ci_cross_catalog_conflicts(workspace, kind, omits):
    from saved_ci_fixtures import catalog, record
    first = reference(workspace)
    second = workspace / 'epics/E0002-other/T0002-reference'
    second.mkdir(parents=True)
    (second / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    value = record(hosted=False, checks=[])
    value['repository'] = 'example/fixture'
    other = dict(value)
    if kind == 'runtime':
        other['origin'] = 'provider-discovered'
    def render(item, legacy):
        if legacy:
            item = {**item, 'acquiredAt': '2026-01-01T00:00:00Z', 'source': 'legacy', 'limitations': ''}
        text = catalog(item)
        return text.replace('"schemaVersion": 2', '"schemaVersion": 1') if legacy else text
    (first.parent / 'repos.json').write_text(render(value, kind in ('equal-v1', 'metadata-v1', 'mixed')))
    second_text = render(other, kind in ('equal-v1', 'metadata-v1'))
    if kind == 'metadata-v1':
        second_text = second_text.replace('"source": "legacy"', '"source": "other"')
    (second.parent / 'repos.json').write_text(second_text)
    subprocess.run(['git', '-C', str(workspace), 'symbolic-ref', 'HEAD', 'refs/heads/main'], check=True, capture_output=True)
    subprocess.run(['git', '-C', str(workspace), 'add', '.'], check=True, capture_output=True)
    subprocess.run(['git', '-C', str(workspace), '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                    'commit', '-qm', 'review catalogs'], check=True, capture_output=True)
    repo = {'repository': 'example/fixture', 'eligibility': {'references': [
        {'taskPath': str(first), 'base': 'main'}, {'taskPath': str(second), 'base': 'main'}]}}
    assert bool(references.no_ci(workspace, repo)) is omits


def test_complete_observation_uses_two_identity_processes_not_six(workspace, monkeypatch):
    _, github = no_ci_fixture(workspace)
    calls = []
    original = subprocess.run

    def counted(args, *positional, **kwargs):
        if args[0] == 'git':
            calls.append(args[3:])
        return original(args, *positional, **kwargs)

    monkeypatch.setattr(subprocess, 'run', counted)
    result = observe(workspace, github)
    assert result['summary']['notConfigured'] == 1
    assert result['summary']['unavailable'] == 0
    assert len(calls) == 9  # Store identity + initial/final four-process catalog proof.
    identity = ['rev-parse', '--show-toplevel', 'HEAD', '--symbolic-full-name', 'HEAD']
    assert calls.count(identity) == 2
    assert sum(call[:2] == ['status', '--porcelain'] for call in calls) == 2
    assert sum(call[:2] == ['cat-file', '--batch-check'] for call in calls) == 2
    assert sum(call[:2] == ['cat-file', '--batch'] for call in calls) == 2
    # A new helper/observation never inherits this proof.
    calls.clear()
    assert observe(workspace, github)['summary']['notConfigured'] == 1
    assert len(calls) == 9


@pytest.mark.parametrize('identity', [
    '', 'only-one-line', '{root}\n{head}',
    '{root}\n{head}\nrefs/heads/main\nextra',
    '{root}/epics\n{head}\nrefs/heads/main',
    '{root}\nnot-a-commit\nrefs/heads/main',
    '{root}\n{head}\nHEAD',
    '{root}\n{head}\nrefs/heads/feature',
])
def test_malformed_or_unsafe_combined_identity_cannot_omit_ci(workspace, monkeypatch, identity):
    _, github = no_ci_fixture(workspace)
    head = subprocess.check_output(['git', '-C', str(workspace), 'rev-parse', 'HEAD'], text=True).strip()
    original = references.git
    calls = []

    def replaced(root, *args, **kwargs):
        if args == ('rev-parse', '--show-toplevel', 'HEAD', '--symbolic-full-name', 'HEAD'):
            calls.append(args)
            return identity.format(root=root, head=head)
        return original(root, *args, **kwargs)

    monkeypatch.setattr(references, 'git', replaced)
    result = observe(workspace, github)
    assert calls
    assert result['summary']['notConfigured'] == 0
    assert result['summary']['branches'] == 0  # Empty runs are not inferred CI=no/green.


@pytest.mark.parametrize('mutation', ['dirty', 'deleted', 'untracked', 'symlink', 'head', 'branch'])
def test_final_fresh_catalog_proof_refuses_changes_after_provider_read(workspace, mutation):
    task, github = no_ci_fixture(workspace)
    catalog = task.parent / 'repos.json'
    changed = []

    def query(endpoint):
        if '/actions/workflows/2/runs?' in endpoint and not changed:
            changed.append(endpoint)
            if mutation == 'dirty':
                catalog.write_text(catalog.read_text() + '\nunreviewed\n')
            elif mutation == 'deleted':
                catalog.unlink()
            elif mutation == 'untracked':
                subprocess.run(['git', '-C', str(workspace), 'rm', '--cached', str(catalog)], check=True, capture_output=True)
            elif mutation == 'symlink':
                target = catalog.with_name('replacement.md')
                catalog.rename(target)
                catalog.symlink_to(target.name)
            elif mutation == 'head':
                subprocess.run(['git', '-C', str(workspace), '-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid',
                                'commit', '--allow-empty', '-qm', 'Changed HEAD during acquisition'], check=True, capture_output=True)
            else:
                subprocess.run(['git', '-C', str(workspace), 'switch', '-qc', 'feature'], check=True, capture_output=True)
        return github(endpoint)

    result = health.observe(workspace, provider=Provider(query), now=NOW)
    assert changed
    assert result['summary']['notConfigured'] == 0
    assert result['summary']['unavailable'] > 0
    assert 'checkedAt' not in result['repositories'][0]['branches']['main']


def test_same_content_replacement_during_bounded_hint_read_refuses(workspace, monkeypatch):
    task, _ = no_ci_fixture(workspace)
    catalog = task.parent / 'repos.json'
    directory = references.os.open(task.parent, references.FLAGS)
    original = references.os.stat

    def replace_before_path_recheck(path, *args, **kwargs):
        if path == 'repos.json' and kwargs.get('dir_fd') == directory:
            replacement = catalog.with_name('replacement.md')
            replacement.write_bytes(catalog.read_bytes())
            replacement.replace(catalog)
        return original(path, *args, **kwargs)

    monkeypatch.setattr(references.os, 'stat', replace_before_path_recheck)
    try:
        with pytest.raises(ValueError, match='changed during read'):
            references.read_file(directory, 'repos.json')
    finally:
        references.os.close(directory)
