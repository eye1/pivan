"""Exact immutable history reuse never replaces fresh exclusion/effect fences."""
from datetime import timedelta
import subprocess

import pytest

from test_task_retention import workspace, retention, git, NOW, proven_close  # noqa: F401
import task_retention_provenance as provenance


def children(monkeypatch):
    calls = []
    original = subprocess.Popen
    def launch(args, *a, **kw):
        calls.append(args)
        return original(args, *a, **kw)
    monkeypatch.setattr(subprocess, 'Popen', launch)
    return calls


def test_repeated_snapshot_reuses_only_history_not_status_or_head(workspace, monkeypatch):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.committed_file.cache_clear()
    calls = children(monkeypatch)
    first = provenance.snapshot(root, [task], scratch=True)
    second = provenance.snapshot(root, [task], scratch=True)
    assert first == second
    assert sum('log' in c for c in calls) == 1
    assert sum('status' in c for c in calls) == 2
    assert sum('rev-parse' in c for c in calls) == 4
    # An uncommitted reopen is an exclusion, never old cached permission.
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    assert str(task.relative_to(root)) in provenance.snapshot(root, [task], scratch=True)['dirty']
    assert sum('log' in c for c in calls) == 1


def test_nonterminal_scratch_never_walks_history(workspace, monkeypatch):
    root, task, scratch = workspace
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    calls = children(monkeypatch)
    result = retention.sweep(root, apply=True, now=NOW)
    assert scratch.exists()
    assert result['counts']['nonterminal'] == 1
    assert not any('log' in c or 'cat-file' in c for c in calls)


@pytest.mark.parametrize('text', ['## Status: mystery\n', '## Status: ✅ Done\n## Status: 🟡 In progress\n'])
def test_ambiguous_or_unknown_status_is_not_an_early_exclusion(workspace, text):
    root, task, _ = workspace
    (task / 'checklist.md').write_text(text)
    with pytest.raises(ValueError):
        retention.plan_scratch(text, None, None, NOW)


def test_same_bytes_reopen_reclose_changes_cached_history(workspace):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    original = (task / 'checklist.md').read_text()
    first = provenance.snapshot(root, [task], scratch=True)
    (task / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'reopen')
    (task / 'checklist.md').write_text(original)
    git(root, 'add', '.')
    git(root, 'commit', '-m', 'same bytes stale reclose')
    second = provenance.snapshot(root, [task], scratch=True)
    assert first['head'] != second['head']
    # Scheduled policy intentionally consumes only the current owner-written date.
    assert retention.plan_scratch(original, None, None, NOW)['state'] == 'eligible'


@pytest.mark.parametrize('mode', ['dirty', 'shallow', 'end-head', 'cancel'])
def test_cached_snapshot_keeps_fresh_refusals(workspace, monkeypatch, mode):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.snapshot(root, [task], scratch=True)
    if mode == 'dirty':
        (task / 'checklist.md').write_text((task / 'checklist.md').read_text().replace('✅ Done', '❌ Cancelled'))
    elif mode == 'shallow':
        original = provenance.git
        def shallow(root, *a, **kw):
            value = original(root, *a, **kw)
            return value.replace('false', 'true') if '--is-shallow-repository' in a else value
        monkeypatch.setattr(provenance, 'git', shallow)
    elif mode == 'end-head':
        original = provenance.prefetch
        def changed(root, requests):
            original(root, requests)
            git(root, 'commit', '--allow-empty', '-m', 'concurrent')
        monkeypatch.setattr(provenance, 'prefetch', changed)
    else:
        import task_retention_progress as progress
        def cancelled(*a, **kw):
            raise ValueError('cancelled')
        monkeypatch.setattr(progress, 'probe_timeout', cancelled)
    if mode in ('dirty', 'shallow'):
        result = provenance.snapshot(root, [task], scratch=True)
        assert result['dirty'] if mode == 'dirty' else result['shallow']
    else:
        with pytest.raises(ValueError):
            provenance.snapshot(root, [task], scratch=True)


def test_history_reuse_keys_scope_and_mode_and_is_bounded(workspace, monkeypatch):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.committed_file.cache_clear()
    calls = children(monkeypatch)
    provenance.snapshot(root, [task], scratch=True)
    provenance.snapshot(root, [task], scratch=False)
    assert sum('log' in c for c in calls) == 2
    monkeypatch.setattr(provenance, 'git', lambda *a, **kw: 'bounded history')
    for n in range(140):
        provenance.history_walk(root, str(n), ['fixture'], '512', reusable=True)
    assert len(provenance._HISTORIES) <= 128
    assert sum(len(raw.encode()) for raw in provenance._HISTORIES.values()) <= 8 * 1024 * 1024
    monkeypatch.setattr(provenance, 'git', lambda *a, **kw: 'x' * (9 * 1024 * 1024))
    provenance.history_walk(root, 'oversized', ['fixture'], '512', reusable=True)
    assert not any(key[1] == 'oversized' for key in provenance._HISTORIES)


@pytest.mark.parametrize('mechanism', ['replacement', 'grafts'])
def test_mutable_history_overrides_disable_reuse(workspace, monkeypatch, mechanism):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.committed_file.cache_clear()
    original_git, original_exists = provenance.git, provenance.os.path.lexists
    def observed(root, *args, **kw):
        value = original_git(root, *args, **kw)
        if mechanism == 'replacement' and '--is-shallow-repository' in args:
            return value + 'a' * 40 + '\n'
        return value
    monkeypatch.setattr(provenance, 'git', observed)
    if mechanism == 'grafts':
        monkeypatch.setattr(provenance.os.path, 'lexists',
            lambda path: True if str(path).endswith('info/grafts') else original_exists(path))
    calls = children(monkeypatch)
    provenance.snapshot(root, [task], scratch=True)
    provenance.snapshot(root, [task], scratch=True)
    assert sum('log' in c for c in calls) == 2


def test_replacement_created_during_cached_snapshot_refuses(workspace, monkeypatch):
    root, task, _ = workspace
    proven_close(root, task, NOW - timedelta(days=8))
    provenance.snapshot(root, [task], scratch=True)
    original = provenance.prefetch
    def replaced(root, requests):
        original(root, requests)
        head = git(root, 'rev-parse', 'HEAD')
        parent = git(root, 'rev-parse', 'HEAD^')
        git(root, 'replace', head, parent)
    monkeypatch.setattr(provenance, 'prefetch', replaced)
    with pytest.raises(ValueError, match='history changed during snapshot'):
        provenance.snapshot(root, [task], scratch=True)
