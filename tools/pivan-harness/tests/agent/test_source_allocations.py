"""Source-qualified managed allocation smoke against disposable real Git/scheduler fixtures."""
from datetime import timedelta
import json
import os
from pathlib import Path

import pytest

from test_task_retention import workspace, retention, NOW, git  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_terminal_worktree_retention import close
from test_rh_task_source_setup import run_setup
import task_worktree_owner as ownership


def setup(resources, *args):
    root, task, _, primary, _, _ = resources
    (root / "AGENTS.md").write_text("# Synthetic workspace\n")
    (root / "README.md").write_text("# Synthetic workspace\n")
    if not (task / "trace.md").exists():
        (task / "trace.md").write_text("# Trace\n")
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("PIVAN_", "GIT_")) and key not in ("BASH_ENV", "ENV")}
    env.update(PIVAN_REPOSITORIES_ROOT=str(primary.parent),
               PIVAN_WORKTREE_ROOT=str(Path(os.environ["PIVAN_WORKTREE_ROOT"])),
               GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")
    return run_setup(root, task, env, "--repo", "demo", *args)


def reopen(resources):
    _, task, _, _, _, metadata = resources
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    metadata["currentLane"] = "Coding"
    (task / "kanban.json").write_text(json.dumps(metadata))


@pytest.mark.parametrize("remote_only", [False, True])
def test_scheduler_disposed_alias_recovery_exact_head_and_repeat(resources, remote_only):
    root, task, scratch, primary, target, metadata = resources
    # A real feature-only commit ensures main substitution cannot satisfy this smoke.
    (target / "feature-only").write_text("surviving feature history\n")
    git(target, "add", ".")
    git(target, "commit", "-m", "feature-only")
    head = git(target, "rev-parse", "HEAD")
    git(target, "push", "origin", "HEAD:refs/heads/t0001-feature")
    metadata["repositories"][0]["pullRequests"] = [{"number": 7, "state": "MERGED"}]
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists(), result
    assert (scratch / "source-worktree").is_symlink()
    assert not (scratch / "source-worktree").exists()
    if remote_only:
        git(primary, "branch", "-D", "t0001-feature")
        git(primary, "update-ref", "-d", "refs/remotes/origin/t0001-feature")
    reopen(resources)
    for _ in range(2):
        restored = setup(resources)
        assert restored.returncode == 0, restored.stderr
        assert git(target, "rev-parse", "HEAD") == head
        assert (target / "feature-only").read_text() == "surviving feature history\n"
        assert (scratch / "source-worktree").resolve(strict=True) == target
        assert ownership.owner(target)["exclusive"] is True
        assert json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"] == metadata["repositories"][0]["pullRequests"]


def test_explicit_two_allocations_preserve_default_prs_and_retention_claims(resources):
    root, task, scratch, primary, target, metadata = resources
    reopen(resources)
    metadata["repositories"][0]["pullRequests"] = [{"number": 7, "state": "MERGED", "opaque": "retained"}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    default_link = os.readlink(scratch / "source-worktree")
    receipt = (ownership.registration(target) / ownership.NAME).read_bytes()
    for _ in range(2):
        result = setup(resources, "--branch", "second-allocation")
        assert result.returncode == 0, result.stderr
    second = target.parent / "second-allocation"
    assert git(second, "branch", "--show-current") == "second-allocation"
    assert ownership.owner(second)["task"] == ownership.owner(target)["task"]
    assert (ownership.registration(target) / ownership.NAME).read_bytes() == receipt
    assert os.readlink(scratch / "source-worktree") == default_link
    assert (scratch / "source-worktrees/demo").resolve() == target
    records = json.loads((task / "kanban.json").read_text())["repositories"]
    assert [row["featureBranch"] for row in records] == ["t0001-feature", "second-allocation"]
    assert records[0]["pullRequests"] == metadata["repositories"][0]["pullRequests"]
    assert records[1]["pullRequests"] == []
    default = setup(resources)
    assert default.returncode == 0 and "Branch:     t0001-feature" in default.stdout, default.stderr
    # Normal physical-first scheduler discovery: both are protected while open,
    # and independently eligible after canonical closure (no live cleanup).
    inspected = retention.sweep(root, now=NOW)
    assert target.exists() and second.exists(), inspected
    closed = json.loads((task / "kanban.json").read_text())
    close(root, task, closed, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists() and not second.exists(), result


def test_unproven_dangling_alias_refuses_without_creating_competitor(resources):
    _, task, scratch, primary, target, _ = resources
    reopen(resources)
    alias = scratch / "source-worktrees/demo"
    alias.unlink()
    alias.symlink_to(target.parent / "unknown-absent")
    before = (task / "kanban.json").read_bytes(), git(primary, "show-ref")
    result = setup(resources)
    assert result.returncode != 0
    assert "absent source alias" in result.stderr
    assert ((task / "kanban.json").read_bytes(), git(primary, "show-ref")) == before
    assert os.readlink(alias) == str(target.parent / "unknown-absent")


@pytest.mark.parametrize("alias_case", ["root-only", "named-only", "both", "other-repo-default"])
def test_recovery_alias_shapes_and_other_repository_default_preserved(resources, alias_case):
    root, task, scratch, _, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists(), result
    if alias_case == "root-only":
        (scratch / "source-worktrees/demo").unlink()
    elif alias_case == "named-only":
        (scratch / "source-worktree").unlink()
    elif alias_case == "other-repo-default":
        other = root / "another-repository"
        other_primary = root / "another-primary"
        other_primary.mkdir()
        git(other_primary, "init", "-b", "main")
        git(other_primary, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "commit", "--allow-empty", "-m", "base")
        git(other_primary, "worktree", "add", "-b", "other-feature", str(other))
        (scratch / "source-worktree").unlink()
        (scratch / "source-worktree").symlink_to(other)
        # A root alias from another actual common Git dir must be left alone.
    reopen(resources)
    restored = setup(resources)
    assert restored.returncode == 0, restored.stderr
    assert (scratch / "source-worktrees/demo").resolve(strict=True) == target
    if alias_case == "other-repo-default":
        assert (scratch / "source-worktree").resolve() == other
    else:
        assert (scratch / "source-worktree").resolve() == target


@pytest.mark.parametrize("change", ["nonexclusive", "foreign", "replacement", "redirected-parent", "metadata-symlink"])
def test_unsafe_existing_allocation_is_preserved(resources, change):
    _, task, scratch, primary, target, metadata = resources
    reopen(resources)
    receipt_path = ownership.registration(target) / ownership.NAME
    if change in ("nonexclusive", "foreign"):
        value = json.loads(receipt_path.read_text())
        value["exclusive" if change == "nonexclusive" else "task"] = False if change == "nonexclusive" else "epics/E0005-demo/T0002-foreign"
        receipt_path.write_text(json.dumps(value))
    elif change == "replacement":
        target.rename(target.with_name("original-target"))
        target.mkdir()
        (target / "sentinel").write_text("replacement must survive")
    elif change == "redirected-parent":
        aliases = scratch / "source-worktrees"
        aliases.rename(scratch / "saved-aliases")
        aliases.symlink_to(scratch / "saved-aliases")
    else:
        path = task / "kanban.json"
        path.rename(task / "saved-kanban.json")
        path.symlink_to(task / "saved-kanban.json")
    before = (task / "kanban.json").read_bytes(), git(primary, "show-ref"), receipt_path.read_bytes() if receipt_path.exists() else None
    result = setup(resources)
    assert result.returncode != 0
    assert ((task / "kanban.json").read_bytes(), git(primary, "show-ref"), receipt_path.read_bytes() if receipt_path.exists() else None) == before
    if change == "replacement":
        assert (target / "sentinel").read_text() == "replacement must survive"


def test_absent_registration_residue_refuses_without_prune(resources):
    import shutil
    _, task, _, primary, target, _ = resources
    reopen(resources)
    admin = ownership.registration(target)
    receipt = (admin / ownership.NAME).read_bytes()
    shutil.rmtree(target)  # disposable crash fixture, never live cleanup
    before = (task / "kanban.json").read_bytes(), git(primary, "show-ref")
    result = setup(resources)
    assert result.returncode != 0 and "absent worktree registration remains" in result.stderr
    assert admin.is_dir() and (admin / ownership.NAME).read_bytes() == receipt
    assert ((task / "kanban.json").read_bytes(), git(primary, "show-ref")) == before
    assert not target.exists()


def test_interrupted_after_git_allocation_retries_same_owner_without_history_loss(resources, monkeypatch):
    import runpy
    from task_scratch_categories import scratch_lease
    root, task, scratch, primary, target, metadata = resources
    reopen(resources)
    # Exercise the actual orchestration with an injected post-alias trace failure.
    agent = Path(ownership.__file__).parent
    module = runpy.run_path(str(agent / "rh-task-source-setup.py"))
    original = module["setup"].__globals__["append_trace"]
    def interrupted(*args, **kwargs):
        raise OSError("fixture interruption after allocation publication")
    module["setup"].__globals__["append_trace"] = interrupted
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    monkeypatch.setenv("PIVAN_TASK_PATH", str(task))
    (root / "AGENTS.md").write_text("# Synthetic workspace\n")
    (root / "README.md").write_text("# Synthetic workspace\n")
    args = [str(task), "--repo", "demo", "--branch", "interrupted-branch"]
    with scratch_lease(task, root, operation="test setup"):
        assert module["setup"](args) == 1
    second = target.parent / "interrupted-branch"
    receipt = ownership.owner(second)
    module["setup"].__globals__["append_trace"] = original
    (task / "trace.md").write_text("# Trace\n")
    result = setup(resources, "--branch", "interrupted-branch")
    assert result.returncode == 0, result.stderr
    assert ownership.owner(second) == receipt
    assert [row["featureBranch"] for row in json.loads((task / "kanban.json").read_text())["repositories"]] == ["t0001-feature", "interrupted-branch"]
    assert (scratch / "source-worktree").resolve() == target


def test_concurrent_task_transaction_refuses_then_reuses(resources):
    import fcntl
    _, task, _, _, _, _ = resources
    reopen(resources)
    fd = os.open(task, os.O_RDONLY | os.O_DIRECTORY)
    try:
        fcntl.flock(fd, fcntl.LOCK_EX | fcntl.LOCK_NB)
        result = setup(resources)
        assert result.returncode != 0 and "source setup busy" in result.stderr
    finally:
        os.close(fd)
    assert setup(resources).returncode == 0


@pytest.mark.parametrize("mode", ["missing", "diverged"])
def test_recovery_never_substitutes_main_or_discards_divergent_heads(resources, mode):
    root, task, _, primary, target, metadata = resources
    close(root, task, metadata, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists(), result
    original = git(primary, "rev-parse", "t0001-feature")
    if mode == "missing":
        git(primary, "branch", "-D", "t0001-feature")
        git(primary, "push", "origin", ":refs/heads/t0001-feature")
    else:
        tree = git(primary, "rev-parse", "main^{tree}")
        local = git(primary, "commit-tree", tree, "-p", original, "-m", "local side")
        remote = git(primary, "commit-tree", tree, "-p", original, "-m", "remote side")
        git(primary, "push", "origin", remote + ":refs/heads/t0001-feature")
        git(primary, "update-ref", "refs/heads/t0001-feature", local)
    reopen(resources)
    before = (task / "kanban.json").read_bytes(), git(primary, "show-ref", "--heads")
    result = setup(resources)
    expected = "ref is absent locally and on origin" if mode == "missing" else "heads diverge"
    assert result.returncode != 0 and expected in result.stderr
    assert not target.exists()
    assert ((task / "kanban.json").read_bytes(), git(primary, "show-ref", "--heads")) == before


def test_missing_default_with_multiple_allocations_never_promotes_selection(resources):
    _, task, scratch, _, target, _ = resources
    reopen(resources)
    assert setup(resources, "--branch", "second-allocation").returncode == 0
    for alias in (scratch / "source-worktree", scratch / "source-worktrees/demo"):
        alias.unlink()  # fixture models independent alias/scratch expiry
    before = (task / "kanban.json").read_bytes()
    result = setup(resources)
    assert result.returncode != 0 and "ambiguous source default" in result.stderr
    assert (task / "kanban.json").read_bytes() == before
    for branch in ("t0001-feature", "second-allocation"):
        selected = setup(resources, "--branch", branch)
        assert selected.returncode == 0, selected.stderr
        assert not (scratch / "source-worktree").exists()
        assert not (scratch / "source-worktrees/demo").exists()
    assert target.exists() and (target.parent / "second-allocation").exists()


def test_secondary_competing_base_claim_preserves_only_that_allocation(resources):
    root, task, scratch, primary, target, metadata = resources
    reopen(resources)
    assert setup(resources, "--branch", "second-allocation").returncode == 0
    second = target.parent / "second-allocation"
    other = task.parent / "T0002-competing"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (other / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": [
        {"name": "demo", "baseBranch": "second-allocation", "featureBranch": "unrelated"}
    ]}))
    closed = json.loads((task / "kanban.json").read_text())
    close(root, task, closed, NOW - timedelta(hours=7))
    result = retention.sweep(root, apply=True, now=NOW)
    assert not target.exists() and second.exists(), result
    assert ownership.owner(second)["exclusive"] is True


def test_allocation_branch_normalization_is_collision_safe(resources):
    _, task, scratch, _, target, _ = resources
    reopen(resources)
    branches = ("Alternative/Upper", "alternative-upper")
    for branch in branches:
        result = setup(resources, "--branch", branch)
        assert result.returncode == 0, result.stderr
    aliases = list((scratch / "source-allocations/demo").iterdir())
    assert len(aliases) == 2 and len({alias.resolve() for alias in aliases}) == 2
    assert {git(alias, "branch", "--show-current") for alias in aliases} == set(branches)
    assert (scratch / "source-worktrees/demo").resolve() == target
    assert len(json.loads((task / "kanban.json").read_text())["repositories"]) == 3
