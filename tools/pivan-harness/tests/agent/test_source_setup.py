from pathlib import Path
from types import SimpleNamespace

import pytest

import source_setup as app
import source_setup_io as effects
import task_completion
import task_worktree_owner


WORKSPACE = Path('/workspace')
TASK = WORKSPACE / 'epics/E0001-test/T0001-test'
SCRATCH = WORKSPACE / 'scratch.noindex/E0001/T0001'
WORKTREE = Path('/worktrees/demo/feature')
NAMED_DIR = SCRATCH / 'source-worktrees'
NAMED = NAMED_DIR / 'demo'
ROOT_ALIAS = SCRATCH / 'source-worktree'
METADATA_PATH = TASK / 'kanban.json'
PRIMARY = Path('/primary')
OUTPUT = f'Branch: feature\nBase: origin/main (abcd)\nWorktree: {WORKTREE}\nHEAD: abcd\nCreated: yes\n'


def repo_row(branch, base='origin/main'):
    return dict(name='demo', featureBranch=branch, baseBranch=base)


@pytest.fixture
def scenario(monkeypatch):
    calls = []
    config = SimpleNamespace(allocator=SimpleNamespace(returncode=0, stdout=OUTPUT, stderr='notice\n'),
                             observed_branch='feature', verdict='feature', named=None, root=None,
                             base_metadata={}, allocation_metadata={}, present=True, cas_error=None,
                             trace_error=None)
    observed = SimpleNamespace()

    def record(module, name, inspect):
        def effect(*args, **kwargs):
            calls.append(name)
            return inspect(*args, **kwargs)
        monkeypatch.setattr(module, name, effect)

    def allocate(**kwargs):
        observed.allocation = kwargs
        return config.allocator

    def read_metadata(path):
        assert path == METADATA_PATH
        return config.allocation_metadata if 'run_task_worktree' in calls else config.base_metadata

    def read_alias(path):
        calls[-1] = ('read_alias', path)
        return config.named if path == NAMED else config.root

    def probe_alias(path):
        calls[-1] = ('probe_alias', path)
        return (config.named if path == NAMED else config.root if path == ROOT_ALIAS else None), False

    def create_alias(alias, target):
        assert target == WORKTREE
        calls[-1] = ('create_alias', alias)

    def read_snapshot(path, reader):
        assert path == METADATA_PATH and reader is task_completion.read_regular
        return b'expected', {'schemaVersion': 1, 'repositories': [], 'opaque': 'unchanged'}

    def write_snapshot(path, expected, data, replace):
        assert path == METADATA_PATH and expected == b'expected' and replace is task_completion.replace
        observed.metadata = data
        if config.cas_error:
            raise config.cas_error

    def append_trace(path, **facts):
        assert path == TASK
        observed.trace = facts
        if config.trace_error:
            raise config.trace_error

    def invalidate(workspace, task):
        assert (workspace, task) == (WORKSPACE, TASK)

    def claim(path, task, *, created):
        assert (path, task, created) == (WORKTREE, TASK, True)

    record(app, 'invalidate', invalidate)
    record(effects, 'repos_from_catalog', lambda _: ['demo'])
    record(effects, 'ensure_metadata_not_redirected', lambda _: None)
    record(effects, 'read_metadata', read_metadata)
    record(effects, 'alias_is_link', lambda path: path == NAMED and config.named is not None)
    record(effects, 'read_alias', read_alias)
    record(effects, 'run_task_worktree', allocate)
    record(task_worktree_owner, 'claim_new', claim)
    record(effects, 'selected_primary', lambda *_: PRIMARY)
    record(task_worktree_owner, 'git', lambda *_: config.observed_branch)
    record(app, 'established_branch', lambda *_: config.verdict)
    record(app, 'task_scratch_path', lambda _: SCRATCH)
    record(effects, 'prepare_target', lambda *_: (SCRATCH, WORKTREE))
    record(effects, 'create_alias_directory', lambda *args, **kw: None)
    record(effects, 'probe_alias', probe_alias)
    record(effects, 'create_alias', create_alias)
    record(effects, 'kanban_exists', lambda _: config.present)
    record(effects, 'read_kanban_snapshot', read_snapshot)
    record(effects, 'write_kanban_snapshot', write_snapshot)
    record(effects, 'append_trace', append_trace)
    record(effects, 'source_repository', lambda worktree: 'example/demo' if worktree == WORKTREE else None)

    def check_ci(workspace, task, repository, base):
        observed.ci_target = workspace, task, repository, base

    record(app, 'Snapshot', check_ci)

    def run(**overrides):
        defaults = dict(explicit_repo=None, repo_path=None, branch=None, base=None,
                        allow_dirty_primary=False, warn=lambda value: calls.append(('warning', value)))
        return app.setup(TASK, WORKSPACE, **{**defaults, **overrides})

    return run, config, calls, observed


BEFORE_CHILD = ['invalidate', 'repos_from_catalog', 'ensure_metadata_not_redirected',
                'ensure_metadata_not_redirected', 'read_metadata', 'run_task_worktree']
AFTER_CHILD = [('warning', 'notice'), 'claim_new', 'selected_primary', 'git', 'established_branch',
               'read_metadata', 'task_scratch_path', 'prepare_target', 'create_alias_directory']
DEFAULT_ALIASES = [('probe_alias', NAMED), ('create_alias', NAMED), ('probe_alias', ROOT_ALIAS),
                   ('create_alias', ROOT_ALIAS)]
KANBAN_WRITE = ['kanban_exists', 'read_kanban_snapshot', 'write_kanban_snapshot']
FINISH = ['append_trace', 'source_repository', 'Snapshot', 'task_scratch_path']


def test_first_setup_effect_order_and_facts(scenario):
    run, _, calls, observed = scenario
    assert run() == app.SetupResult('demo', 'feature', 'origin/main', WORKTREE, ROOT_ALIAS, NAMED, False)
    assert calls == BEFORE_CHILD + AFTER_CHILD + DEFAULT_ALIASES + KANBAN_WRITE + FINISH
    assert observed.ci_target == (WORKSPACE, TASK, 'example/demo', 'main')
    assert observed.allocation == dict(task_path=TASK, workspace=WORKSPACE, repo='demo', branch=None,
                                       base='origin/main', repo_path=None, allow_dirty_primary=False)
    assert observed.metadata == {'schemaVersion': 1, 'opaque': 'unchanged', 'repositories': [
        dict(repo_row('feature'), deployTarget=None, pullRequests=[])],
    }
    assert observed.trace == dict(repo='demo', base='origin/main', branch='feature', worktree_path=WORKTREE,
                                  default_alias_outcome='created alias', named_alias_outcome='created alias',
                                  root_alias=ROOT_ALIAS, named_alias=NAMED, secondary=False,
                                  kanban_updated=True, repo_path=None)


def test_explicit_base_skips_saved_base_read_and_dirty_flag_only_forwards(scenario):
    run, config, calls, observed = scenario
    config.base_metadata = 'unreadable'
    run(explicit_repo='demo', repo_path='/requested path', base='release', allow_dirty_primary=True)
    assert calls[:3] == ['invalidate', 'ensure_metadata_not_redirected', 'run_task_worktree']
    assert observed.allocation['base'] == 'release'
    assert observed.allocation['repo_path'] == '/requested path'
    assert observed.allocation['allow_dirty_primary'] is True
    assert observed.trace['base'] == 'origin/main'


def test_named_base_alias_and_secondary_respect_effect_boundaries(scenario):
    run, config, calls, observed = scenario
    config.base_metadata = config.allocation_metadata = {'repositories': [repo_row('feature', 'release'), repo_row('other')]}
    config.named = WORKTREE
    assert run().named_alias == NAMED
    child = calls.index('run_task_worktree')
    assert calls[child - 3:child] == ['task_scratch_path', 'alias_is_link', ('read_alias', NAMED)]
    assert observed.allocation['base'] == 'release'
    assert calls[calls.index('established_branch') + 1:calls.index(('probe_alias', NAMED))] == [
        'read_metadata', 'task_scratch_path', ('read_alias', NAMED), 'prepare_target', 'create_alias_directory',
    ]
    assert calls.count(('read_alias', NAMED)) == 2 and ('read_alias', ROOT_ALIAS) not in calls
    assert observed.trace['named_alias_outcome'] == 'reused existing alias'


def test_secondary_writes_only_allocation_alias(scenario):
    run, config, calls, observed = scenario
    config.allocation_metadata = {'repositories': [repo_row('other')]}
    config.named = Path('/worktrees/demo/other')
    alias = SCRATCH / 'source-allocations/demo/feature'
    result = run(branch='feature')
    assert result.secondary and result.named_alias == alias
    assert ('create_alias', alias) in calls and ('probe_alias', ROOT_ALIAS) not in calls
    assert observed.trace['default_alias_outcome'] == 'left established default unchanged'


@pytest.mark.parametrize('stdout', ['', OUTPUT])
def test_failed_child_stops_without_a_retained_result(scenario, stdout):
    run, config, calls, _ = scenario
    config.allocator = SimpleNamespace(returncode=9, stdout=stdout, stderr='allocator error')
    with pytest.raises(app.SetupFailure) as raised:
        run()
    assert calls == BEFORE_CHILD
    assert raised.value.fields is None
    assert ('Resolved allocator facts' in str(raised.value)) == bool(stdout)


def test_warning_precedes_parsing_and_no_effect_follows_incomplete_fields(scenario):
    run, config, calls, _ = scenario
    config.allocator.stdout = 'Branch: feature\n'
    with pytest.raises(app.SetupFailure) as raised:
        run()
    assert calls == BEFORE_CHILD + [('warning', 'notice')]
    assert raised.value.fields is None


@pytest.mark.parametrize('changed_at', ['git', 'established_branch'])
def test_identity_change_stops_before_alias_or_metadata_effects(scenario, changed_at):
    run, config, calls, _ = scenario
    if changed_at == 'git':
        config.observed_branch = 'other'
    else:
        config.verdict = None
    with pytest.raises(app.SetupFailure) as raised:
        run()
    assert calls == BEFORE_CHILD + AFTER_CHILD[:AFTER_CHILD.index(changed_at) + 1]
    assert raised.value.repo == 'demo' and raised.value.fields['worktree'] == str(WORKTREE)


def test_named_alias_conflict_retains_allocation_and_does_not_touch_root(scenario):
    run, config, calls, _ = scenario
    config.named = Path('/other')
    with pytest.raises(app.SetupFailure) as raised:
        run()
    assert calls == BEFORE_CHILD + AFTER_CHILD + [('probe_alias', NAMED)]
    assert raised.value.fields['branch'] == 'feature'


def test_absent_kanban_is_reported_in_trace_without_write(scenario):
    run, config, calls, observed = scenario
    config.present = False
    assert run().branch == 'feature'
    assert calls == BEFORE_CHILD + AFTER_CHILD + DEFAULT_ALIASES + ['kanban_exists'] + FINISH
    assert observed.trace['kanban_updated'] is False


@pytest.mark.parametrize('where', ['cas_error', 'trace_error'])
def test_partial_failure_is_not_replayed(scenario, where):
    run, config, calls, _ = scenario
    error = ValueError('concurrent write') if where == 'cas_error' else OSError('trace unavailable')
    setattr(config, where, error)
    with pytest.raises(app.SetupFailure) as raised:
        run()
    assert calls == BEFORE_CHILD + AFTER_CHILD + DEFAULT_ALIASES + KANBAN_WRITE + (['append_trace'] if where == 'trace_error' else [])
    assert raised.value.__cause__ is error
    assert raised.value.repo == 'demo' and raised.value.fields['created'] == 'yes'
