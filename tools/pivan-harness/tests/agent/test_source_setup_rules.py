from pathlib import Path

import pytest

import source_setup_rules as rules


CATALOG = Path('/workspace/epics/E0001-test/repos.json')
KANBAN = CATALOG.parent / 'T0001-test/kanban.json'
WORKTREE = Path('/worktrees/feature one')
ALIAS = Path('/scratch/source-worktrees/demo')


def row(branch=None, base=None, **extra):
    return dict(name='demo', featureBranch=branch, baseBranch=base, **extra)


@pytest.mark.parametrize('name', ['T0001-feature', 'T9999-feature'])
def test_task_shape(name):
    rules.validate_task_shape(CATALOG.parent / name)


@pytest.mark.parametrize('explicit,names,expected', [
    pytest.param(' other.git ', ['first', 'second'], 'other', id='explicit-wins'),
    pytest.param(None, ['demo'], 'demo', id='single-catalog-repo'),
    pytest.param('', ['demo'], 'demo', id='empty-means-infer'),
])
def test_repository_choice(explicit, names, expected):
    assert rules.choose_repository(explicit, names, CATALOG) == expected


@pytest.mark.parametrize('records,branch,target,expected', [
    pytest.param([], None, None, 'origin/main', id='default-base'),
    pytest.param([row('one', 'release')], None, None, 'release', id='single-saved-base'),
    pytest.param([row('one', 'main'), row('two', 'release')], 'two', None, 'release', id='branch-selected'),
    pytest.param([row('one', 'main')], 'new', None, 'origin/main', id='new-branch'),
    pytest.param([row('one', 'main'), row('two', 'release')], None, Path('../repo/two'), 'release', id='alias-name-selected'),
    pytest.param([row('one', 'main'), row('one', 'main')], 'one', None, 'main', id='identical-saved-bases'),
])
def test_base_choice(records, branch, target, expected):
    assert rules.choose_base(records, branch, target, str.lower) == expected
    assert rules.needs_base_alias(records, branch) == (target is not None)


@pytest.mark.parametrize('records,expected', [
    pytest.param([], [row('one', 'release', deployTarget=None, pullRequests=[])], id='append'),
    pytest.param([{'name': 'demo', 'opaque': 'retained'}],
                 [row('one', 'release', opaque='retained', deployTarget=None, pullRequests=[])], id='fill-sole-incomplete'),
    pytest.param([row(None, None, opaque='retained'), row('one', 'main', deployTarget='saved', pullRequests=[{'number': 1}])],
                 [row(None, None, opaque='retained'), row('one', 'release', deployTarget='saved', pullRequests=[{'number': 1}])],
                 id='exact-row-leaves-unrelated-incomplete-row-and-keeps-pr'),
    pytest.param([row('two', 'stable')], [row('two', 'stable'), row('one', 'release', deployTarget=None, pullRequests=[])],
                 id='append-keeps-existing-branch'),
])
def test_update_repository(records, expected):
    doc = {'schemaVersion': 1, 'repositories': records, 'opaque': {'owner': 'unchanged'}}
    rules.update_repository(doc, KANBAN, repo='demo', base='release', branch='one')
    assert doc == {'schemaVersion': 1, 'repositories': expected, 'opaque': {'owner': 'unchanged'}}


@pytest.mark.parametrize('metadata,expected', [({}, []), ({'repositories': [row('one')]}, [row('one')])])
def test_current_records(metadata, expected):
    assert rules.current_records(metadata) == expected


@pytest.mark.parametrize('matching,named,root,expected', [
    pytest.param([], None, None, False, id='no-existing-allocation'),
    pytest.param([row('one')], None, None, False, id='records-select-current'),
    pytest.param([row('two')], None, None, True, id='records-select-other'),
    pytest.param([row('one'), row('two')], None, None, True, id='records-multiple'),
    pytest.param([row('one'), row('two')], WORKTREE, None, False, id='named-alias-wins'),
    pytest.param([row('one')], Path('../worktrees/feature one'), WORKTREE, True, id='raw-named-target-wins'),
    pytest.param([row('two')], None, WORKTREE, False, id='root-alias-matches'),
    pytest.param([row('two')], None, Path('/elsewhere'), True, id='unrelated-root'),
])
def test_secondary_choice(matching, named, root, expected):
    assert rules.secondary_allocation(matching, 'one', WORKTREE, named, root) is expected


@pytest.mark.parametrize('current,root,expected', [
    (None, False, 'created alias'), (WORKTREE, False, 'reused existing alias'),
    (Path('/other'), True, 'left existing alias for another repo'),
])
def test_alias_outcome(current, root, expected):
    assert rules.alias_outcome(ALIAS, WORKTREE, current, False, root=root) == expected


@pytest.mark.parametrize('repo,expected', [(' Demo.git ', 'demo'), ('Other Repo', 'other-repo-45fc3e8b')])
def test_alias_segment(repo, expected):
    assert rules.source_alias_segment(repo) == expected


@pytest.mark.parametrize('explicit,previous,prefix,name,epic,default,expected', [
    ('other', 'legacy/custom-t9999', None, '', None, '', 'other'),
    ('', 'legacy/custom-t9999', None, '', None, '', 'legacy/custom-t9999'),
    ('', None, None, 't0208-same', 'E0001-tools', '', 'e0001-t0208-same'),
    ('', None, 'chosen-', 't0208-same', 'E0001-tools', '', 'chosen-t0208-same'),
    ('', 'chosen-t0208-same', 'chosen-', 't0208-same', None, '', 'chosen-t0208-same'),
    ('', None, 'chosen-', 'chosen-t0208-same', None, '', 'chosen-t0208-same'),
    ('', None, None, 't9999-unbound', None, 'e0007-', 'e0007-t9999-unbound'),
    ('', None, None, 't9999-unbound', None, '', 't9999-unbound'),
])
def test_branch_name(explicit, previous, prefix, name, epic, default, expected):
    assert rules.needs_branch_name(explicit, previous, prefix) == bool(name)
    assert rules.choose_branch(explicit, previous, prefix, name, epic, default) == expected


@pytest.mark.parametrize('matching,branches,targets,default,explicit,expected', [
    ([], set(), {}, None, '', None),
    ([row('one')], {'one'}, {}, None, '', 'one'),
    ([row('one'), row('two')], {'one', 'two'}, {WORKTREE: 'two'}, 'two', '', 'two'),
    ([row('one'), row('two')], {'one', 'two'}, {WORKTREE: 'two'}, 'two', 'one', 'one'),
    ([row('one')], {'one'}, {}, None, 'new', None),
    ([], {'one'}, {WORKTREE: 'one'}, None, 'one', 'one'),
])
def test_established_verdict(matching, branches, targets, default, explicit, expected):
    assert rules.established_verdict(matching, branches, targets, default, explicit) == expected


def test_recorded_branches():
    assert rules.recorded_branches([row(), row('one'), row('two', pullRequests=[{'number': 1}])]) == {'one', 'two'}


@pytest.mark.parametrize('created', ['', '  Created: no\n'])
def test_worktree_output(created):
    assert rules.parse_worktree_output(f'noise\n  Branch: one  \n Base: release (abcd)\n Worktree: {WORKTREE}\n HEAD: abcd\n' + created) == {
        'branch': 'one', 'base': 'release', 'worktree': str(WORKTREE), 'head': 'abcd',
        **({'created': 'no'} if created else {}),
    }


@pytest.mark.parametrize('repo_path,updated,middle', [
    (None, True, ['Kanban repository metadata refreshed.']),
    ('/primary checkout', False, ['Explicit primary checkout: /primary checkout.',
                                  'Kanban repository metadata skipped because kanban.json is absent.']),
])
def test_trace_bullets(repo_path, updated, middle):
    alias = ALIAS.with_name('demo repo')
    bullets = rules.trace_bullets(repo='demo', base='origin/main', branch='one', worktree_path=WORKTREE,
                                 default_alias_outcome='created alias', named_alias_outcome='reused existing alias',
                                 root_alias=Path('/scratch/source-worktree'), named_alias=alias, secondary=False,
                                 kanban_updated=updated, repo_path=repo_path)
    assert bullets == ['Source setup resolved repo demo, branch one, base origin/main.'] + middle[:-1] + [
        f'Source worktree is {WORKTREE}; root scratch default alias /scratch/source-worktree created alias; named alias {alias} reused existing alias.',
        middle[-1],
        "Next: use git -C '/scratch/source-worktrees/demo repo' status --short --branch for the selected checkout.",
    ]


@pytest.mark.parametrize('decision,args,kwargs,message', [
    (rules.validate_task_shape, (Path('/workspace/E0001-test/T0000-invalid'),), {}, 'task path must be a TNNNN task directory: /workspace/E0001-test/T0000-invalid'),
    (rules.validate_task_shape, (Path('/workspace/invalid/T0001-test'),), {}, 'task parent must be an E000N epic directory: /workspace/invalid'),
    (rules.choose_repository, ('.git', [], CATALOG), {}, '--repo must be nonempty'),
    (rules.choose_repository, (None, [], CATALOG), {}, f'could not resolve a source repo from {CATALOG}; pass --repo <name>'),
    (rules.choose_repository, (None, ['first', 'second'], CATALOG), {}, 'source repo is ambiguous in epic repos.json (first, second); pass --repo <name>'),
    (rules.choose_base, ([row('one'), row('two')], None, None, str.lower), {}, 'ambiguous source default; select an allocation with --branch <literal-branch>'),
    (rules.choose_base, ([row('one', 'main'), row('one', 'release')], 'one', None, str.lower), {}, 'contradictory/malformed established repository bases; reconcile before allocation'),
    (rules.choose_base, ([row('one', [])], 'one', None, str.lower), {}, 'contradictory/malformed established repository bases; reconcile before allocation'),
    (rules.current_records, ({'repositories': ['malformed']},), {}, 'malformed current source repository metadata'),
    (rules.current_records, ({'repositories': {}},), {}, 'malformed current source repository metadata'),
    (rules.current_records, ({},), {'require_schema': True}, 'malformed current source repository metadata'),
    (rules.recorded_branches, ([row(pullRequests=[{'number': 1}])],), {}, 'existing PR association has no source branch; reconcile the exact task/repository'),
    (rules.recorded_branches, ([row([])],), {}, 'malformed established source branch'),
    (rules.recorded_branches, ([row('one'), row('one')],), {}, 'duplicate repository allocation branch; reconcile exact name/branch rows'),
    (rules.established_verdict, ([row('one'), row('two')], {'one', 'two'}, {}, None, ''), {}, 'ambiguous source default; select an allocation with --branch <literal-branch>'),
    (rules.established_verdict, ([], {'one'}, {WORKTREE: 'one', ALIAS: 'one'}, None, ''), {}, 'multiple source worktrees check out the same branch; reconcile the exact allocation'),
    (rules.established_verdict, ([row('one')], {'one', 'two'}, {WORKTREE: 'two'}, 'two', ''), {}, 'source alias branch contradicts current repository metadata'),
    (rules.established_verdict, ([], {'one'}, {WORKTREE: 'one'}, None, 'new'), {}, 'source default is not recorded; run setup without --branch to establish the existing allocation before adding another'),
    (rules.agree_on_default, ('one', 'two'), {}, 'source default aliases disagree for this repository'),
    (rules.choose_branch, ('', 'legacy/custom-t9999', 'chosen-', 't0208-same', 'E0001-tools', ''), {}, 'explicit prefix contradicts established source identity; reconcile before allocation'),
    (rules.alias_outcome, (ALIAS, WORKTREE, Path('/other'), False), {'root': False}, f'alias already points elsewhere: {ALIAS} -> /other; reconcile the exact allocation'),
    (rules.alias_outcome, (ALIAS, WORKTREE, None, True), {'root': True}, f'alias path already exists and is not a symlink: {ALIAS}'),
    (rules.parse_worktree_output, ('Branch: one\n',), {}, 'task-worktree output did not include required fields: base, worktree, head'),
])
def test_operator_wording(decision, args, kwargs, message):
    with pytest.raises(ValueError) as raised:
        decision(*args, **kwargs)
    assert str(raised.value) == message


@pytest.mark.parametrize('metadata', [[], {'schemaVersion': 2}, {'schemaVersion': 1},
                                       {'schemaVersion': 1, 'repositories': ['malformed']},
                                       {'schemaVersion': 1, 'repositories': [row('one'), row('one')]}])
def test_bad_repository_update_is_refused_without_mutating(metadata):
    from copy import deepcopy
    before = deepcopy(metadata)
    with pytest.raises(rules.SetupError):
        rules.update_repository(metadata, KANBAN, repo='demo', base='main', branch='one')
    assert metadata == before


@pytest.mark.parametrize('stderr,stdout,detail', [
    ('', '', 'exit 9'), ('error\n', '', 'error'), ('', 'output\n', 'output'),
    ('error\n', 'a' * 10 + 'b' * 4000 + '\n',
     'error\nResolved allocator facts (effects may be partial; inspect exact target before retry):\n' + 'b' * 4000),
])
def test_allocator_failure_detail(stderr, stdout, detail):
    assert str(rules.worktree_failure(9, stderr, stdout)) == 'task-worktree failed: ' + detail
