"""T1459: current closure authority and bounded task-name association."""
from datetime import timedelta
from unittest.mock import patch

import pytest

from test_task_retention import NOW, retention, workspace  # noqa: F401
import task_retention_policy as policy
import task_retention_branches as branches
from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
import task_retention_worktrees as worktrees
import subprocess
import json


def closed(at, status="✅ Done"):
    return f"## Status: {status}\n**Closed at:** {policy.iso(at)}\n"


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("seconds", [21600, 172800, 604800])
def test_elapsed_boundary_without_closure_id_or_board(status, seconds):
    text = closed(NOW - timedelta(seconds=seconds), status)
    assert policy.current_closure(text, NOW, seconds)["state"] == "eligible"
    assert policy.current_closure(text, NOW - timedelta(microseconds=1), seconds)["state"] == "retained"


@pytest.mark.parametrize("suffix", ["", "**Closed at:** bad\n", "**Closed at:** 2026-01-01T00:00:00\n",
    "**Closed at:** 2099-01-01T00:00:00Z\n", "**Closed at:** 2020-01-01T00:00:00Z\n**Closed at:** 2020-01-01T00:00:00Z\n"])
def test_missing_malformed_duplicate_future_date_retains(suffix):
    with pytest.raises(ValueError):
        policy.current_closure("## Status: ✅ Done\n" + suffix, NOW, 21600)


def test_open_status_ignores_leftover_date():
    assert policy.current_closure(closed(NOW - timedelta(days=40), "🟡 In progress"), NOW, 21600)["state"] == "nonterminal"


@pytest.mark.parametrize("text", ["", "## Status: Done\n", "## Status: ✅ Done\n## Status: ✅ Done\n"])
def test_ambiguous_status_retains(text):
    with pytest.raises(ValueError):
        policy.current_closure(text, NOW, 604800)


def test_scheduled_read_requires_neither_git_nor_kanban(workspace):
    root, task, _ = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(days=8)))
    (task / "kanban.json").write_text("invalid unrelated board")
    with patch.object(retention, "snapshot", side_effect=AssertionError("history forbidden")):
        text, metadata, _ = retention.read_task(root, task, NOW, scheduled=True)
    assert metadata is None
    assert policy.current_closure(text, NOW, 604800)["state"] == "eligible"


@pytest.mark.parametrize("name,expected", [("t1459-feature", {"T1459"}), ("feature/T1459/old", {"T1459"}),
    ("unrelatedt1459", set()), ("t14590", set()), ("t1459word", set()),
    ("t1459-t1460", {"T1459", "T1460"}), ("x" * 1018 + "-t1459word", set())])
def test_delimited_task_name(name, expected):
    assert branches.task_tokens(name) == expected


@pytest.mark.parametrize("status", ["✅ Done", "❌ Cancelled"])
@pytest.mark.parametrize("age", [172800, 604799.999999, 604800, 604800.000001])
def test_scratch_specific_duration_preserves_adjacent_policies(status, age):
    text = closed(NOW, status)
    now = NOW + timedelta(seconds=age)
    decision = policy.plan_scratch(text, None, "unused", now)
    assert decision["state"] == ("eligible" if age >= 604800 else "retained")
    assert decision["eligibleAt"] == policy.iso(NOW + timedelta(days=7))
    disposable = policy.plan_scratch(text, None, "unused", now, category="disposable")
    assert disposable["state"] == "eligible"
    assert disposable["eligibleAt"] == policy.iso(NOW + timedelta(hours=6))
    assert policy.plan_worktree(text, None, "unused", None, now)[0]["state"] == "eligible"
    assert policy.WORKTREE_RETENTION.total_seconds() == 21600
    assert branches.AGE_SECONDS == 604800
    assert policy.RETENTION.total_seconds() == 604800
    assert policy.plan_clock.__kwdefaults__["retention"] == timedelta(days=7)
    assert policy.current_closure(text, now, branches.AGE_SECONDS)["state"] == ("eligible" if age >= 604800 else "retained")


@pytest.mark.parametrize("status", ["🟡 Not started", "🟡 In progress", "🔴 Blocked"])
def test_scratch_nonterminal_old_closure_retains(status):
    assert policy.plan_scratch(closed(NOW - timedelta(days=30), status), None, None, NOW)["state"] == "nonterminal"


@pytest.mark.parametrize("suffix", ["", "**Closed at:** bad\n", "**Closed at:** 2026-01-01T00:00:00\n",
    "**Closed at:** 2099-01-01T00:00:00Z\n", "**Closed at:** 2020-01-01T00:00:00Z\n**Closed at:** 2020-01-01T00:00:00Z\n"])
def test_scratch_missing_malformed_duplicate_future_date_retains(suffix):
    with pytest.raises(ValueError):
        policy.plan_scratch("## Status: ✅ Done\n" + suffix, None, None, NOW)


def test_six_hour_disposable_expiry_preserves_default_and_origin(branch_fixture):
    _, root, task, primary, _, _, _ = branch_fixture
    from test_task_retention import git
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=6)))
    from task_scratch_categories import resolve
    disposable = resolve(task, "disposable", create=True)
    refs = git(primary, "show-ref")
    result = retention.sweep(root, apply=True, now=NOW)
    assert (root / "tmp/E0005/T0001").exists() and not disposable.exists(), result
    origin = [row for row in result["items"] if row.get("resource") == "origin-branch"]
    assert len(origin) == 1 and origin[0]["state"] == "retained", result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert git(primary, "show-ref") == refs
    assert result["nextSweepSeconds"] == 3600
    assert result["effectivePolicy"] == {"worktreeSeconds": 21600, "disposableScratchSeconds": 21600,
                                         "evidenceScratchSeconds": 604800, "originBranchSeconds": 604800}
    assert "captured effectivePolicy" in result["eligibility"]


def test_whole_sweep_child_provider_and_single_observation_ceilings(branch_fixture, monkeypatch):
    _, _, task, _, *_ = branch_fixture
    launches, providers, scans, reads = [], [], [], []
    popen, api, constructor, reader = subprocess.Popen, branches.api, worktrees.PlanningClaims.__init__, retention.read_task
    def launch(argv, *args, **kwargs):
        launches.append(list(argv))
        return popen(argv, *args, **kwargs)
    def provider(*args):
        providers.append(args[-1])
        return api(*args)
    def claims(*args, **kwargs):
        scans.append(True)
        return constructor(*args, **kwargs)
    def read(root, selected, *args, **kwargs):
        reads.append(selected)
        return reader(root, selected, *args, **kwargs)
    monkeypatch.setattr(subprocess, 'Popen', launch)
    monkeypatch.setattr(branches, 'api', provider)
    monkeypatch.setattr(worktrees.PlanningClaims, '__init__', claims)
    monkeypatch.setattr(retention, 'read_task', read)
    assert rows(branch_fixture, apply=True)[0]['state'] == 'deleted'
    assert len(launches) <= 20, launches
    assert not any(any(word in argv for word in ('log', 'show', 'cat-file', 'status', 'fetch', 'merge-base')) for argv in launches)
    assert providers == ['repos/example/demo'] and scans == [True] and reads == [task]


@pytest.mark.parametrize('fault', ['missing', 'duplicate', 'future'])
def test_physical_missing_or_invalid_date_has_no_fallback_grace(resources, fault):
    root, task, _, _, target, _ = resources
    date = policy.iso(NOW + timedelta(days=100)) if fault == 'future' else policy.iso(NOW - timedelta(days=90))
    text = '## Status: ✅ Done\n'
    if fault != 'missing':
        text += '**Closed at:** ' + date + '\n'
    if fault == 'duplicate':
        text += '**Closed at:** ' + date + '\n'
    (task / 'checklist.md').write_text(text)
    for days in (0, 30):
        result = retention.sweep(root, apply=True, now=NOW + timedelta(days=days))
        assert target.exists() and not any(row.get('target') == str(target) and row['state'] == 'deleted' for row in result['items'])


@pytest.mark.parametrize('branch', ['t0001-t0002', 'prefix-t0001word', 'unrelatedt0001', 't00010-foreign'])
def test_ambiguous_or_embedded_name_without_exact_claim_retains(branch_fixture, branch):
    _, _, _, primary, *_ = branch_fixture
    from test_task_retention import git
    git(primary, 'branch', branch)
    git(primary, 'push', 'origin', branch)
    result = rows(branch_fixture, apply=True)
    assert not any(row.get('ref') == 'refs/heads/' + branch and row['state'] == 'deleted' for row in result)
    assert git(primary, 'ls-remote', 'origin', 'refs/heads/' + branch)


@pytest.mark.parametrize('kind', ['fifo', 'oversized'])
def test_current_metadata_read_is_bounded_and_nonblocking(workspace, kind):
    import os
    root, task, _ = workspace
    path = task / 'kanban.json'
    path.unlink(missing_ok=True)
    if kind == 'fifo':
        os.mkfifo(path)
    else:
        path.write_text('x' * (1024 * 1024 + 1))
    with pytest.raises(ValueError):
        worktrees.read_references(root, task)


def test_incomplete_current_alias_inventory_preserves_physical_target(resources):
    root, task, scratch, _, target, _ = resources
    named = scratch / 'source-worktrees'
    for number in range(4096):
        (named / f'alias-{number}').symlink_to(target)
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=6))
    assert target.exists()
    assert any('source-alias inventory bound exhausted' in row.get('reason', '') for row in result['items']), result


@pytest.mark.parametrize('competing_explicit', [False, True])
def test_exact_record_wins_over_incidental_name_not_explicit_claim(branch_fixture, competing_explicit):
    _, _, task, primary, _, metadata, _ = branch_fixture
    from test_task_retention import git
    git(primary, 'branch', 't0002-conflict')
    git(primary, 'push', 'origin', 't0002-conflict')
    metadata['repositories'][0]['featureBranch'] = 't0002-conflict'
    (task / 'kanban.json').write_text(json.dumps(metadata))
    other = task.parent / 'T0002-named'
    other.mkdir()
    (other / 'checklist.md').write_text('## Status: 🟡 In progress\n')
    # An incidental name is not an owner; an actual competing exact record is.
    if competing_explicit:
        (other / 'kanban.json').write_text(json.dumps(metadata))
    before = git(primary, 'show-ref'), (primary / '.git/config').read_bytes(), (task / 'kanban.json').read_bytes()
    result = rows(branch_fixture, apply=True)
    assert any(row.get('ref') == 'refs/heads/t0002-conflict' and row['state'] == 'deleted' for row in result) is (not competing_explicit), result
    assert bool(git(primary, 'ls-remote', 'origin', 'refs/heads/t0002-conflict')) is competing_explicit
    assert before == (git(primary, 'show-ref'), (primary / '.git/config').read_bytes(), (task / 'kanban.json').read_bytes())
