from contextlib import contextmanager
from dataclasses import dataclass
import json
from pathlib import Path

import pytest

import git_mutation_lock as locks
import task_base_sync as base_sync
from git_mutation_lock import git_mutation
from harness_kit import (
    HARNESS_ROOT, FakeClock, build_task, build_workspace, cli, git, git_mutation_holder, head, held_writer, init_repository,
    isolated_env, lock_clock_env, lock_clock_waits, repo_catalog_data, repository_record, seeded_remote_checkout, task_metadata,
    write_kanban, write_raw,
)
from task_index_rules import format_task_index_row, make_progress_bar
from task_scratch import task_scratch_path
from task_worktree_owner import NAME, bind, registration_paths
from worktree_paths import normalize_segment


ENTRY = HARNESS_ROOT / "cli.py"
FIXTURE_ENTRY = (HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py", HARNESS_ROOT)
BRANCH = "task-feature"
SECOND = "followup/second"
TRACKING = "refs/remotes/origin/main"
TRACE = "epics/E9999-fixture/T0002-test/trace.md"
INDEX = "epics/E9999-fixture/INDEX.md"
ROW = format_task_index_row("T0002-test", "T0002", make_progress_bar(50), "🟡 In progress") + "\n"


def commit(repo, path, text):
    write_raw(repo / path, text)
    git(repo, "add", "--", path)
    git(repo, "commit", "-m", f"change {path}")
    return head(repo)


def seed(repo):
    write_raw(repo / "shared.txt", "seed\n")
    write_raw(repo / TRACE, "original\n")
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

    def sync(self, *args, explicit=False, relative=False, as_json=True, extra_env=None):
        env = isolated_env({"PIVAN_WORKTREE_ROOT": str(self.worktrees), **(extra_env or {})}, workspace=self.workspace,
                           drop_prefixes=("GIT_",))
        select = ("--repo", self.repo) if explicit else ()
        output = ("--json",) if as_json else ()
        entry = (ENTRY,) if relative else FIXTURE_ENTRY
        return cli(*entry, "task-base-sync", "." if relative else self.task, *output, *select, *args,
                   cwd=self.task if relative else None, env=env, timeout=60)

    def add_second(self, *, base="origin/main", recorded=True):
        segment = normalize_segment(SECOND)
        feature = self.feature.with_name(segment)
        git(self.primary, "worktree", "add", "-b", SECOND, str(feature), "main")
        bind(feature, self.workspace, self.task, created=True)
        alias = self.alias.parent.parent / "source-allocations" / self.repo / segment
        alias.parent.mkdir(parents=True)
        alias.symlink_to(feature, target_is_directory=True)
        if recorded:
            write_kanban(self.task, task_metadata(repositories=[
                repository_record(self.repo, base="origin/main", feature=BRANCH),
                repository_record(self.repo, base=base, feature=SECOND),
            ]))
        return feature, alias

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


def test_committed_index_comparison_distinguishes_generated_rows_from_prose(tmp_path):
    repo = init_repository(tmp_path / "repo", name="Fixture", email="fixture@example.invalid")
    path = "epics/E0001-demo/INDEX.md"
    active = format_task_index_row("T0001-one", "T0001", make_progress_bar(20), "🟡 In progress") + "\n"
    done = format_task_index_row("T0001-one", "T0001", make_progress_bar(100), "✅ Done") + "\n"
    before = commit(repo, path, "# Tasks\n" + active)
    after = commit(repo, path, "# Tasks\n" + done)
    prose = commit(repo, path, "# Tasks\n" + done + "| T0002 | note |\n")
    assert base_sync.generated_lines(repo, before, path) == [active.encode()]
    assert base_sync.generated_lines(repo, prose, path) == [done.encode()]
    assert base_sync.operational_paths(repo, before, after, [path]) == [path]
    assert base_sync.operational_paths(repo, after, prose, [path]) == []


def test_up_to_date_pins_json(world):
    tip = head(world.feature)
    result = assert_status(world.sync(), "up-to-date")
    assert result == dict(status="up-to-date", reason=None, message=None, repo=world.repo,
                          worktree=str(world.feature), branch=BRANCH, base="main", beforeHead=tip, head=tip,
                          baseHead=tip, fetched=True, mergeAttempted=False, dryRun=False, incomingPaths=[], conflictPaths=[],
                          operationalPaths=[], diffCheck=[])


def test_selected_secondary_syncs_its_saved_base_without_touching_default(world):
    second, alias = world.add_second(base="release/stable")
    default = head(world.feature)
    before = head(second)
    tip = commit(world.publisher, "release.txt", "release\n")
    git(world.publisher, "push", "origin", "HEAD:refs/heads/release/stable")
    result = assert_status(world.sync("--branch", SECOND), "fast-forwarded")
    assert (result["branch"], result["worktree"], result["base"]) == (SECOND, str(second), "release/stable")
    assert result["beforeHead"] == before and result["head"] == head(second) == tip
    assert head(world.primary, "origin/release/stable") == tip
    assert head(world.feature) == head(world.primary, f"refs/heads/{BRANCH}") == head(world.primary, TRACKING) == default
    assert world.alias.readlink() == world.feature and alias.readlink() == second
    result = assert_status(world.sync(), "up-to-date")
    assert (result["branch"], result["worktree"], result["head"]) == (BRANCH, str(world.feature), default)


def test_selected_dry_run_without_alias_does_not_fetch_and_reports_target(world):
    second, alias = world.add_second()
    alias.unlink()
    before = head(second)
    tip = world.publish()
    result = assert_status(world.sync("--branch", SECOND, "--dry-run"), "dry-run")
    assert (result["branch"], result["base"], result["worktree"], result["fetched"]) == (SECOND, "main", str(second), False)
    assert head(second) == head(world.primary, TRACKING) == before
    assert git(second, "cat-file", "-e", tip, check=False).returncode != 0
    assert not alias.is_symlink()


@pytest.mark.parametrize("state", ["unknown", "unsaved", "qualified-alias", "default-alias", "wrong-checkout"])
def test_explicit_selection_refuses_before_fetch(world, state):
    before, tip = head(world.feature), world.publish()
    requested = SECOND
    if state == "default-alias":
        requested = BRANCH
        world.alias.unlink()
        world.alias.symlink_to(world.primary)
    elif state != "unknown":
        second, alias = world.add_second(recorded=state != "unsaved")
        if state == "qualified-alias":
            alias.unlink()
            alias.symlink_to(world.feature)
        elif state == "wrong-checkout":
            git(second, "switch", "-c", "unexpected")
    result = assert_status(world.sync("--branch", requested), "refused", 1)
    assert result["reason"] == "selection" and result["fetched"] is False
    assert head(world.feature) == head(world.primary, TRACKING) == before
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


def test_source_repository_can_change_workspace_named_files(world):
    feature = commit(world.feature, TRACE, "ordinary source\n")
    result = assert_status(world.sync(), "up-to-date")
    assert result["head"] == feature and not result["operationalPaths"]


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


@pytest.mark.parametrize(("state", "reason", "branch"), [
    ("untracked", "dirty-worktree", BRANCH), ("staged", "dirty-worktree", BRANCH),
    ("unstaged", "dirty-worktree", BRANCH), ("rebase-merge", "git-in-progress", BRANCH),
    ("CHERRY_PICK_HEAD", "git-in-progress", BRANCH), ("detached", "detached-head", BRANCH),
    ("primary", "primary-checkout", BRANCH), ("base", "base-checkout", BRANCH),
    ("missing-origin", "origin", BRANCH), ("symbolic-tracking", "selection", BRANCH),
    ("merge-options", "merge-options", BRANCH),
    pytest.param("primary", "selection", SECOND, id="selected-primary-alias"),
    pytest.param("merge-options", "merge-options", SECOND, id="selected-branch-merge-options"),
])
def test_refuses_unsafe_state_before_fetch(world, state, reason, branch):
    feature, alias = world.add_second() if branch == SECOND else (world.feature, world.alias)
    tip = world.publish()
    if state == "untracked":
        write_raw(feature / "untracked.txt", "valuable work\n")
    elif state in ("staged", "unstaged"):
        write_raw(feature / "shared.txt", "valuable work\n")
        if state == "staged":
            git(feature, "add", "shared.txt")
    elif state == "rebase-merge":
        (registration_paths(feature)[0] / state).mkdir()
    elif state == "CHERRY_PICK_HEAD":
        write_raw(registration_paths(feature)[0] / state, head(feature) + "\n")
    elif state == "detached":
        git(feature, "switch", "--detach")
    elif state == "primary":
        alias.unlink()
        alias.symlink_to(world.primary)
    elif state == "base":
        git(world.primary, "switch", "--detach")
        git(feature, "switch", "main")
    elif state == "missing-origin":
        git(world.primary, "remote", "remove", "origin")
    elif state == "symbolic-tracking":
        git(world.primary, "symbolic-ref", TRACKING, "refs/remotes/origin/other")
    elif state == "merge-options":
        git(world.primary, "config", f"branch.{branch}.mergeOptions", "--squash")
    before = head(feature)
    args = ("--branch", branch) if branch == SECOND else ()
    result = assert_status(world.sync(*args), "refused", 1)
    assert result["reason"] == reason and result["fetched"] is False
    assert head(feature) == before
    assert git(feature, "cat-file", "-e", tip, check=False).returncode != 0


@pytest.mark.parametrize("race", ["busy", "selection", "owner"])
def test_revalidate_after_releasing_preflight_before_fetch(world, monkeypatch, race):
    tip = world.publish()
    clock = FakeClock()
    monkeypatch.setattr(locks, "time", clock)
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(world.workspace))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(world.worktrees))

    @contextmanager
    def competing_writer(common, *, anchor, wait):
        with held_writer(world.task):
            if race == "busy":
                with git_mutation(common, anchor=anchor, wait=wait):
                    yield
                return
            if race == "selection":
                write_kanban(world.task, task_metadata(repositories=[
                    repository_record(world.repo, base="release/stable", feature=BRANCH),
                ]))
            else:
                receipt = registration_paths(world.feature)[0] / NAME
                receipt.write_text(json.dumps({**json.loads(receipt.read_text()), "exclusive": False}))
        with git_mutation(common, anchor=anchor, wait=wait):
            yield

    monkeypatch.setattr(base_sync, "git_mutation", competing_writer)
    result = base_sync.sync(world.task)
    assert result["status"] == "refused" and not result["fetched"], result
    assert not clock.delays
    if race != "busy":
        assert result["reason"] == "selection", result
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
def test_selected_workspace_allocation_integrates_base_state_in_place(world):
    second, alias = world.add_second()
    default = head(world.feature)
    tip = world.publish(TRACE, "new base state\n")
    result = assert_status(world.sync("--branch", SECOND, explicit=True), "fast-forwarded")
    assert result["incomingPaths"] == [TRACE] and not result["operationalPaths"]
    assert result["fetched"] and head(world.primary, TRACKING) == head(second) == tip
    assert head(world.feature) == default and alias.readlink() == second and world.alias.readlink() == world.feature


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
def test_checkout_changed_during_history_scan_is_not_merged(world, monkeypatch):
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(world.workspace))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(world.worktrees))
    start = head(world.feature)
    tip = world.publish(TRACE, "incoming\n")
    scan = base_sync.feature_state

    def change_branch(root, head, base):
        paths = scan(root, head, base)
        git(root, "switch", "-c", "foreign")
        return paths

    monkeypatch.setattr(base_sync, "feature_state", change_branch)
    result = base_sync.sync(world.task, world.repo)
    assert result["status"] == "refused" and result["fetched"] and not result["mergeAttempted"]
    assert head(world.feature, TRACKING) == tip and head(world.feature) == head(world.feature, BRANCH) == start


def test_base_sync_integrates_after_waiting_for_other_process(world, monkeypatch):
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(world.workspace))
    monkeypatch.setenv("PIVAN_WORKTREE_ROOT", str(world.worktrees))
    tip = world.publish()
    common = registration_paths(world.feature)[1]
    clock = FakeClock()
    with git_mutation_holder(common, world.feature) as child:
        def release(delay):
            FakeClock.sleep(clock, delay)
            with held_writer(world.task):
                child.communicate(timeout=60)
                assert child.returncode == 0

        monkeypatch.setattr(clock, "sleep", release)
        monkeypatch.setattr(locks, "time", clock)
        result = base_sync.sync(world.task)
    assert clock.delays and result["status"] == "fast-forwarded", result
    assert result["fetched"] and head(world.feature, TRACKING) == head(world.feature) == tip


def test_busy_mutation_lock_times_out_without_fetch_or_merge(world, tmp_path):
    before = head(world.feature)
    tip = world.publish()
    clock = tmp_path / "clock"
    with git_mutation(registration_paths(world.feature)[1], anchor=world.feature):
        result = assert_status(world.sync(extra_env=lock_clock_env(clock)), "refused", 1)
    assert lock_clock_waits(clock) == [10.0]
    assert result["reason"] == "git-busy" and not (result["fetched"] or result["mergeAttempted"])
    assert "Nothing was changed" in result["message"] and "same command again" in result["message"]
    assert head(world.feature) == head(world.feature, TRACKING) == before
    assert git(world.feature, "cat-file", "-e", tip, check=False).returncode != 0


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
@pytest.mark.parametrize(("path", "text"), [
    ("epics/E9999-fixture/T0002-test/kanban.json", "{}\n"),
    ("epics/E9999-fixture/T0002-test/.lock", "fixture\n"),
    ("epics/E9999-fixture/epic.md", "# Fixture\n\n**Status:** Active\n"),
    ("README.md", "# Changed prose\n\n| [E0001-example](example) | 10% |\n"),
    (INDEX, "# Changed prose\n\n" + ROW),
])
def test_workspace_feature_state(world, path, text):
    tip = commit(world.feature, path, text)
    result = assert_status(world.sync(explicit=True), "refused", 1)
    assert result["reason"] == "workspace-task-state" and result["operationalPaths"] == [path]
    assert result["incomingPaths"] == [] and not result["mergeAttempted"]
    assert result["head"] == head(world.feature) == tip


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
@pytest.mark.parametrize("change", ["mixed", "reverted", "rename", "delete", "side-parent", "merge-only"])
def test_feature_history_cannot_hide_task_state(world, change):
    root = world.feature
    start = head(root)
    if change == "rename":
        git(root, "mv", TRACE, "renamed.txt")
    elif change == "delete":
        git(root, "rm", TRACE)
    elif change == "side-parent":
        git(root, "switch", "-c", "side")
        commit(root, TRACE, "side state\n")
        git(root, "switch", BRANCH)
        git(root, "merge", "--no-edit", "-s", "ours", "side")
    elif change == "merge-only":
        git(root, "switch", "-c", "side")
        commit(root, "side.txt", "side\n")
        git(root, "switch", BRANCH)
        git(root, "merge", "--no-ff", "--no-commit", "side")
    if change in ("mixed", "reverted", "merge-only"):
        write_raw(root / TRACE, "feature task state\n")
        git(root, "add", TRACE)
    tip = commit(root, "epics/E9999-fixture/repos.json", "{}\n")
    if change == "reverted":
        tip = commit(root, TRACE, "original\n")
    if change in ("side-parent", "reverted"):
        assert not git(root, "diff", start, tip, "--", TRACE).stdout
    base = start if change == "mixed" else world.publish()
    for args in [("--dry-run",), ()]:
        facts = assert_status(world.sync(*args, explicit=True, relative=change == "mixed"), "refused", 1)
        assert facts["reason"] == "workspace-task-state" and facts["operationalPaths"] == [TRACE]
        assert facts["baseHead"] == head(root, TRACKING) == (start if args else base)
        assert facts["fetched"] == (not args) and not facts["mergeAttempted"]
        assert head(root) == facts["head"] == tip
    print(json.dumps({"case": change, "result": facts, "history": git(root, "rev-list", "--parents", f"{base}..HEAD").stdout}))


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
@pytest.mark.parametrize("conflict", [False, True])
def test_summary_prose_and_generated_updates(world, conflict):
    root = world.feature
    feature = commit(root, "README.md", "# Review\n\n| [E0001-example](example) | 0% |\n")
    title = "# Competing" if conflict else "# Starter"
    base = world.publish("README.md", title + "\n\n| [E0001-example](example) | 25% |\n")
    facts = world.sync(explicit=True, relative=True)
    if conflict:
        result = assert_status(facts, "conflicted", 3)
        assert result["conflictPaths"] == ["README.md"] and head(root, "MERGE_HEAD") == base
        assert head(root) == feature and git(root, "ls-files", "-u").stdout
    else:
        result = assert_status(facts, "merged")
        assert (root / "README.md").read_text() == "# Review\n\n| [E0001-example](example) | 25% |\n"
        world.publish(INDEX, ROW)
        assert assert_status(world.sync(explicit=True), "merged")["incomingPaths"] == [INDEX]
        assert (root / INDEX).read_text() == ROW
        assert_status(world.sync(explicit=True), "up-to-date")
    print(json.dumps(result))


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
def test_uncertain_workspace_ancestry_and_missing_preview(world):
    git(world.primary, "update-ref", "-d", TRACKING)
    assert assert_status(world.sync("--dry-run", explicit=True), "refused", 1)["reason"] == "missing-base"
    before = head(world.feature)
    write_raw(registration_paths(world.feature)[1] / "shallow", before + "\n")
    facts = assert_status(world.sync(explicit=True), "refused", 1)
    assert facts["reason"] == "unsupported-history" and not facts["mergeAttempted"]


@pytest.mark.parametrize("world", ["pivan-workspace"], indirect=True)
@pytest.mark.parametrize("path,reason", [("README.md", "workspace-task-state"), ("shared.txt", "feature-changed")])
def test_merge_driver_cannot_silently_discard_updates(world, path, reason):
    root = world.feature
    git(root, "config", "merge.keep.driver", "true")
    commit(root, ".gitattributes", f"{path} merge=keep\n")
    feature = commit(root, path, "# Review\n\n| [E0001-example](example) | 0% |\n")
    base = world.publish(path, "# Incoming\n\n| [E0001-example](example) | 25% |\n")
    result = assert_status(world.sync(explicit=True), "refused", 1)
    assert result["reason"] == reason and result["mergeAttempted"] and result["fetched"]
    assert result["operationalPaths"] == ([path] if path == "README.md" else [])
    assert git(root, "rev-list", "--parents", "-1", "HEAD").stdout.split() == [result["head"], feature, base]
    print(json.dumps(result))
