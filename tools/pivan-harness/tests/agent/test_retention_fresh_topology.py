"""Compatible topology composition retains independent beginning/end proofs."""
import json
from pathlib import Path
import subprocess

import pytest

from test_task_retention import workspace, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import task_retention_worktrees as worktrees
import task_worktree_owner as ownership


def counted(monkeypatch):
    calls = []
    original = subprocess.Popen
    def launch(argv, *args, **kwargs):
        calls.append(argv)
        return original(argv, *args, **kwargs)
    monkeypatch.setattr(subprocess, 'Popen', launch)
    return calls


def resource_for(resources):
    root, task, scratch, _, _, metadata = resources
    return worktrees.associated(root, task, metadata, scratch)[0]


def test_registration_one_complete_child(resources, monkeypatch):
    _, _, _, _, target, _ = resources
    expected = ownership.registration(target)
    calls = counted(monkeypatch)
    assert ownership.registration(target) == expected
    assert len(calls) == 1
    assert '--absolute-git-dir' in calls[0] and '--git-common-dir' in calls[0]


@pytest.mark.parametrize('echo', ['', '--path-format=absolute\n'])
def test_combined_paths_accept_compatible_option_echo(monkeypatch, echo):
    monkeypatch.setattr(ownership, 'git', lambda *args: echo + '/repo/.git\n/repo\n')
    assert ownership.git_paths(Path('/repo'), '--git-common-dir', '--show-toplevel') == ('/repo/.git', '/repo')


@pytest.mark.parametrize('output', ['', '/repo/.git\n', '/repo/.git\n/repo\nextra\n',
                                    '/repo/.git\n\n', 'relative\n/repo\n',
                                    '--unknown\n/repo/.git\n/repo\n', '/repo/\x00\n/repo\n'])
def test_partial_or_malformed_paths_never_grant_partial_authority(monkeypatch, output):
    monkeypatch.setattr(ownership, 'git', lambda *args: output)
    with pytest.raises(ValueError, match='path'):
        ownership.git_paths(Path('/repo'), '--git-common-dir', '--show-toplevel')


def test_scheduled_inspect_three_children_and_fresh_end(resources, monkeypatch):
    root, task, _, primary, target, _ = resources
    resource = resource_for(resources)
    claims = worktrees.PlanningClaims(root, retention.canonical_tasks(root))
    calls = counted(monkeypatch)
    first = worktrees.inspect(root, task, resource, claims, scheduled=True)
    second = worktrees.inspect(root, task, resource, claims, scheduled=True)
    assert first == second
    assert len(calls) == 6  # two target observations + one primary per boundary
    for offset in (0, 3):
        assert calls[offset][2] == str(target)
        assert calls[offset + 1][2] == str(primary)
        assert calls[offset + 2][2] == str(target)
        assert '--absolute-git-dir' in calls[offset] and '--absolute-git-dir' in calls[offset + 2]


@pytest.mark.parametrize('change', ['receipt', 'common', 'admin', 'partial', 'cancel'])
def test_changes_between_topology_observations_refuse(resources, monkeypatch, change):
    root, task, _, primary, target, _ = resources
    resource = resource_for(resources)
    claims = worktrees.PlanningClaims(root, retention.canonical_tasks(root))
    admin = ownership.registration(target)
    original = ownership.git
    mutated = False
    def git(path, *args):
        nonlocal mutated
        value = original(path, *args)
        if path == primary and not mutated:
            mutated = True
            if change == 'receipt':
                receipt = admin / ownership.NAME
                data = json.loads(receipt.read_text())
                data['createdAt'] = 'changed between observations'
                receipt.write_text(json.dumps(data))
        elif path == target and mutated:
            if change == 'cancel':
                raise ValueError('ownership cancelled')
            fields = value.splitlines()
            if change in ('common', 'admin'):
                fields[1 if change == 'common' else 0] += '-replacement'
                return '\n'.join(fields)
            if change == 'partial':
                return fields[0] + '\n'
        return value
    monkeypatch.setattr(ownership, 'git', git)
    with pytest.raises((ValueError, OSError)):
        worktrees.inspect(root, task, resource, claims, scheduled=True)
    assert mutated and target.exists()


def test_inventory_reobserves_both_primaries(resources, monkeypatch):
    # The inventory may not borrow the preceding sweep's repository identity.
    import task_retention_discovery as discovery
    root, task, _, primary, _, _ = resources
    inventory = discovery.Inventory(root, [task], {})
    calls = counted(monkeypatch)
    for _ in range(2):
        assert inventory.primary(root) == root / '.git'
        assert inventory.primary(primary) == primary / '.git'
    assert len(calls) == 4
    assert all('--show-toplevel' in call and '--git-common-dir' in call for call in calls)


def test_ownership_probe_failure_and_deadline_propagate(resources, monkeypatch):
    _, _, _, _, target, _ = resources
    import task_retention_progress as progress
    def cancelled(*args):
        raise ValueError('ownership cancelled or budget exhausted')
    monkeypatch.setattr(progress, 'probe_timeout', cancelled)
    with pytest.raises(ValueError, match='cancelled or budget'):
        ownership.registration(target)


def test_no_topology_reuse_after_slow_work_or_at_remove(resources, monkeypatch):
    root, task, _, _, target, _ = resources
    resource = resource_for(resources)
    proof = worktrees.inspect(root, task, resource, retention.canonical_tasks(root), scheduled=True)
    called = False
    def late_claim():
        nonlocal called
        if called:
            return
        called = True
        other = task.parent / 'T0002-late'
        other.mkdir()
        (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
        (other / 'kanban.json').write_text(json.dumps({'schemaVersion': 1, 'repositories': [resource['metadata']]}))
    with pytest.raises(ValueError, match='referenced by another'):
        worktrees.remove(root, task, resource, proof, retention.canonical_tasks(root),
                         scheduled=True, before_remove=late_claim)
    assert called and target.exists()
