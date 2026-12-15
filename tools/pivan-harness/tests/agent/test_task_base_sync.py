from contextlib import contextmanager
from dataclasses import dataclass
import json
from pathlib import Path

import pytest

import git_mutation_lock as locks
import task_base_sync as base_sync
from git_mutation_lock import git_mutation
from harness_kit import (
    HARNESS_ROOT, FakeClock, build_task, build_workspace, cli, git, head, held_writer, isolated_env, repo_catalog_data,
    repository_record, seeded_remote_checkout, task_metadata, write_kanban, write_raw,
)
from task_scratch import task_scratch_path
from task_worktree_owner import NAME, bind, registration_paths


ENTRY = HARNESS_ROOT / "cli.py"
BRANCH = "task-feature"
TRACKING = "refs/remotes/origin/main"


def commit(repo, path, text):
    write_raw(repo / path, text)
    git(repo, "add", "--", path)
    git(repo, "commit", "-m", f"change {path}")
    return head(repo)


def seed(repo):
    write_raw(repo / "shared.txt", "seed\n")
    write_raw(repo / "README.md", "# Starter\n\n| [E0001-example](example) | 0% |\n")


@dataclass
class World:
    workspace: Path
    task: Path
    primary: Path
    worktrees: Path
    feature: Path
    publisher: Path
    alias: Path
    repo: str

    def sync(self, *args, explicit=False, relative=False):
        env = isolated_env({"PIVAN_WORKTREE_ROOT": str(self.worktrees)}, workspace=self.workspace,
                           drop_prefixes=("GIT_",))
        select = ("--repo", self.repo) if explicit else ()
        return cli(ENTRY, "task-base-sync", "." if relative else self.task, "--json", *select, *args,
                   cwd=self.task if relative else None, env=env, timeout=60)

    def publish(self, path="incoming.txt", text="incoming\n"):
        tip = commit(self.publisher, path, text)
        git(self.publisher, "push", "origin", "HEAD")
        return tip


@pytest.fixture
def world(tmp_path, request):
    repo = getattr(request, "param", "demo")
    workspace = tmp_path.resolve() / "workspace"
    catalog = repo_catalog_data() if repo == "pivan-workspace" else repo_catalog_data(repo)
    epic = build_workspace(workspace, catalog=catalog)
    task = epic / "T0999-base-sync"
    build_task(task, metadata=task_metadata(repositories=[repository_record(repo, base="origin/main", feature=BRANCH)]))
    primary, remote = seeded_remote_checkout(tmp_path / "repositories", repo, seed)
    primary = primary.resolve()
    publisher = tmp_path / "publisher"
    git(tmp_path, "clone", str(remote), str(publisher))
    git(publisher, "config", "user.name", "Fixture")
    git(publisher, "config", "user.email", "fixture@example.invalid")
    git(publisher, "config", "commit.gpgsign", "false")
    worktrees = tmp_path.resolve() / "worktrees"
    feature = worktrees / repo / BRANCH
    feature.parent.mkdir(parents=True)
    git(primary, "worktree", "add", "-b", BRANCH, str(feature), "main")
    bind(feature, workspace, task, created=True)
    alias = task_scratch_path(task) / "source-worktrees" / repo
    alias.parent.mkdir(parents=True)
    alias.symlink_to(feature, target_is_directory=True)
    return World(workspace, task, primary, worktrees, feature, publisher, alias, repo)


def assert_status(result, status, code=0):
    assert result.returncode == code, (result.stderr, result.stdout)
    assert result.json["status"] == status, result.json
    return result.json


def test_up_to_date_pins_json(world):
    tip = head(world.feature)
    result = assert_status(world.sync(), "up-to-date")
    assert result == dict(status="up-to-date", reason=None, message=None, repo=world.repo,
                          worktree=str(world.feature), branch=BRANCH, base="main", beforeHead=tip, head=tip,
                          baseHead=tip, fetched=True, dryRun=False, incomingPaths=[], conflictPaths=[],
                          operationalPaths=[], diffCheck=[])


def test_fast_forward_updates_stale_origin_exactly(world):
    before = head(world.feature, TRACKING)
    tip = world.publish("incoming with spaces.txt")
    git(world.publisher, "push", "origin", "HEAD:refs/heads/another")
    assert head(world.feature, TRACKING) == before
    result = assert_status(world.sync(explicit=True), "fast-forwarded")
    assert result["incomingPaths"] == ["incoming with spaces.txt"]
    assert result["beforeHead"] == before
    assert head(world.feature) == head(world.primary, TRACKING) == result["head"] == result["baseHead"] == tip
    assert head(world.primary) == before
    assert git(world.primary, "show-ref", "--verify", "refs/remotes/origin/another", check=False).returncode


def test_caller_relative_task_and_saved_nondefault_base(world):
    write_kanban(world.task, task_metadata(repositories=[
        repository_record(world.repo, base="release/stable", feature=BRANCH),
    ]))
    initial = head(world.feature)
    tip = commit(world.publisher, "release.txt", "release\n")
    git(world.publisher, "push", "origin", "HEAD:refs/heads/release/stable")
    result = assert_status(world.sync(relative=True), "fast-forwarded")
    assert result["base"] == "release/stable" and result["incomingPaths"] == ["release.txt"]
    assert head(world.feature) == head(world.primary, "origin/release/stable") == tip
    assert head(world.primary, TRACKING) == initial


def test_merge_records_new_head_incoming_paths_and_whitespace(world):
    feature_tip = commit(world.feature, "feature.txt", "line with trailing space \n")
    base_tip = world.publish("incoming.txt")
    result = assert_status(world.sync(), "merged")
    assert result["beforeHead"] == feature_tip and result["baseHead"] == base_tip
    assert result["head"] == head(world.feature)
    assert git(world.feature, "rev-list", "--parents", "-n", "1", "HEAD").stdout.split() == [result["head"], feature_tip, base_tip]
    assert result["incomingPaths"] == ["incoming.txt"]
    assert result["diffCheck"] == ["feature.txt:1: trailing whitespace.", "+line with trailing space "]
    assert assert_status(world.sync(), "up-to-date")["incomingPaths"] == []


def test_conflict_leaves_merge_in_place_and_refuses_repeat(world):
    feature_tip = commit(world.feature, "shared.txt", "feature\n")
    base_tip = world.publish("shared.txt", "base\n")
    result = assert_status(world.sync(), "conflicted", 3)
    assert result["head"] == head(world.feature) == feature_tip
    assert result["baseHead"] == head(world.feature, "MERGE_HEAD") == base_tip
    assert result["conflictPaths"] == result["incomingPaths"] == ["shared.txt"]
    assert b"<<<<<<<" in (world.feature / "shared.txt").read_bytes()
    assert assert_status(world.sync(), "refused", 1)["reason"] == "git-in-progress"
    assert head(world.feature, "MERGE_HEAD") == base_tip


def test_dry_run_does_not_fetch_or_merge(world):
    before = head(world.feature)
    tip = world.publish()
    result = assert_status(world.sync("--dry-run"), "dry-run")
    assert result["fetched"] is False and result["dryRun"] is True
    assert result["baseHead"] == result["head"] == result["beforeHead"] == before
    assert head(world.feature) == head(world.feature, TRACKING) == before
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0
    assert not (registration_paths(world.feature)[1] / "pivan-creation-mutation.lock").exists()
    git(world.primary, "update-ref", "-d", TRACKING)
    result = assert_status(world.sync("--dry-run"), "dry-run")
    assert result["baseHead"] is None


@pytest.mark.parametrize(("state", "reason"), [
    ("untracked", "dirty-worktree"), ("staged", "dirty-worktree"), ("unstaged", "dirty-worktree"),
    ("rebase-merge", "git-in-progress"), ("CHERRY_PICK_HEAD", "git-in-progress"),
    ("detached", "detached-head"), ("primary", "primary-checkout"), ("base", "base-checkout"),
    ("missing-origin", "origin"), ("symbolic-tracking", "selection"), ("merge-options", "merge-options"),
])
def test_refuses_unsafe_state_before_fetch(world, state, reason):
    tip = world.publish()
    if state == "untracked":
        write_raw(world.feature / "untracked.txt", "valuable work\n")
    elif state in ("staged", "unstaged"):
        write_raw(world.feature / "shared.txt", "valuable work\n")
        if state == "staged":
            git(world.feature, "add", "shared.txt")
    elif state == "rebase-merge":
        (registration_paths(world.feature)[0] / state).mkdir()
    elif state == "CHERRY_PICK_HEAD":
        write_raw(registration_paths(world.feature)[0] / state, head(world.feature) + "\n")
    elif state == "detached":
        git(world.feature, "switch", "--detach")
    elif state == "primary":
        world.alias.unlink()
        world.alias.symlink_to(world.primary)
    elif state == "base":
        git(world.primary, "switch", "--detach")
        git(world.feature, "switch", "main")
    elif state == "missing-origin":
        git(world.primary, "remote", "remove", "origin")
    elif state == "symbolic-tracking":
        git(world.primary, "symbolic-ref", TRACKING, "refs/remotes/origin/other")
    elif state == "merge-options":
        git(world.primary, "config", f"branch.{BRANCH}.mergeOptions", "--squash")
    before = head(world.feature)
    result = assert_status(world.sync(), "refused", 1)
    assert result["reason"] == reason and result["fetched"] is False
    assert head(world.feature) == before
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


@pytest.mark.parametrize("race", ["busy", "selection", "owner"])
def test_revalidate_after_releasing_preflight_before_fetch(world, monkeypatch, race):
    tip = world.publish()
    clock = FakeClock()
    monkeypatch.setattr(locks, "time", clock)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(world.workspace))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(world.worktrees))

    @contextmanager
    def competing_writer(common, *, anchor):
        with held_writer(world.task):
            if race == "busy":
                with git_mutation(common, anchor=anchor):
                    yield
                return
            if race == "selection":
                write_kanban(world.task, task_metadata(repositories=[
                    repository_record(world.repo, base="release/stable", feature=BRANCH),
                ]))
            else:
                receipt = registration_paths(world.feature)[0] / NAME
                receipt.write_text(json.dumps({**json.loads(receipt.read_text()), "exclusive": False}))
        with git_mutation(common, anchor=anchor):
            yield

    monkeypatch.setattr(base_sync, "git_mutation", competing_writer)
    result = base_sync.sync(world.task)
    assert result["status"] == "refused" and not result["fetched"], result
    assert not clock.delays
    if race == "busy":
        assert "Task folder is busy" in result["message"]
    else:
        assert result["reason"] == "selection", result
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


def test_busy_mutation_lock_refuses_fetch(world):
    tip = world.publish()
    with git_mutation(registration_paths(world.feature)[1], anchor=world.feature):
        result = assert_status(world.sync(), "refused", 1)
    assert result["reason"] == "git-busy" and result["fetched"] is False
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
@pytest.mark.parametrize(("path", "text", "blocked"), [
    ("epics/E9999-fixture/T0002-test/kanban.json", "{}\n", True),
    ("epics/E9999-fixture/T0002-test/.lock", "fixture\n", True),
    ("epics/E9999-fixture/epic.md", "# Fixture\n\n**Status:** Active\n", True),
    ("README.md", "# Starter\n\n| [E0001-example](example) | 10% |\n", True),
    ("README.md", "# Updated prose\n\n| [E0001-example](example) | 0% |\n", False),
])
def test_workspace_operational_intake(world, path, text, blocked):
    before = head(world.feature)
    tip = world.publish(path, text)
    result = assert_status(world.sync(explicit=True), "refused" if blocked else "fast-forwarded", 1 if blocked else 0)
    assert result["incomingPaths"] == [path]
    assert head(world.feature, TRACKING) == tip and result["fetched"] is True
    assert head(world.feature) == (before if blocked else tip)
    assert result["operationalPaths"] == ([path] if blocked else [])
    assert result["reason"] == ("workspace-task-state" if blocked else None)
