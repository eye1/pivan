"""Portable coverage for the repo wrapper, independent of Node/Vitest.

All allocation/deletion targets are fixture-owned; never resolve operator roots.
The equivalent Vitest cases remain in taskHelperScripts.test.ts.
"""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

import pytest

from fixture_git import copy_repository_layout


ROOT = Path(__file__).resolve().parents[3]
WRAPPER = ROOT / "scripts/task_worktree.sh"


@pytest.fixture
def fixture(tmp_path):
    home = tmp_path / "home with spaces"
    home.mkdir()
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    repo = workspace / "repos/pivan"
    repo.parent.mkdir(parents=True)
    root = home / "Library/Application Support/com.pivan.app/worktrees"
    env = {
        key: value for key, value in os.environ.items()
        if not key.startswith(("PIVAN_", "GIT_")) and key not in {"BASH_ENV", "ENV"}
    }
    env.update(HOME=str(home), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *map(str, args)], env=env,
                              text=True, capture_output=True, check=True)

    def initial_repository(layout):
        primary = layout / "pivan"
        primary.mkdir()
        # This builder scrubs inherited GIT_* command config. Establish its
        # own synchronous policy before commits can spawn automatic writers.
        for args in (("init", "-b", "main"), ("config", "gc.autoDetach", "false"),
                     ("config", "maintenance.autoDetach", "false"),
                     ("config", "user.name", "Fixture"),
                     ("config", "user.email", "fixture@example.invalid")):
            subprocess.run(["git", "-C", str(primary), *args], env=env, check=True, capture_output=True)
        (primary / "README.md").write_text("fixture\n")
        for args in (("add", "."), ("commit", "-qm", "fixture")):
            subprocess.run(["git", "-C", str(primary), *args], env=env, check=True, capture_output=True)
    if not copy_repository_layout(repo.parent, key="worktree-wrapper", build=initial_repository):
        initial_repository(repo.parent)

    def run(*args):
        return subprocess.run(
            ["/bin/bash", str(WRAPPER), "--harness-root", str(workspace),
             "--repo-path", str(repo), "--root", str(root), "--base", "main",
             "--no-fetch", *map(str, args)],
            cwd=workspace, env=env, text=True, capture_output=True,
        )

    return repo, root, git, run, env


def test_scrubbed_seed_builder_finishes_maintenance_synchronously(fixture):
    _, _, git, _, _ = fixture
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        assert git("config", "--type=bool", "--get", option).stdout.strip() == "false"


def test_dry_run_absolute_spaced_path_and_default_branch_prefix(fixture):
    repo, root, _, run, _ = fixture
    result = run("--dry-run", "--task", "T1009-wrapper")
    assert result.returncode == 0, result.stderr
    assert "Feature branch: e0007-t1009-wrapper" in result.stdout
    assert str(root / "pivan/e0007-t1009-wrapper") in result.stdout
    assert "Would ensure Spotlight marker:" in result.stdout
    assert ".metadata_never_index" in result.stdout
    assert "worktree add -b e0007-t1009-wrapper" in result.stdout
    assert "git -C" in result.stdout
    assert str(repo / "repos/_worktrees") not in result.stdout
    assert not root.exists()


def test_allocation_creates_markers_before_worktree_content(fixture):
    _, root, git, run, _ = fixture
    result = run("--task", "T1009-wrapper")
    assert result.returncode == 0, result.stderr
    worktree = root / "pivan/e0007-t1009-wrapper"
    assert str(worktree) in result.stdout
    assert str(worktree) in git("worktree", "list", "--porcelain").stdout
    for marker in (root / ".metadata_never_index", root / "pivan/.metadata_never_index"):
        assert marker.is_file()
        assert marker.stat().st_mtime_ns <= (worktree / "README.md").stat().st_mtime_ns


def test_supported_cli_worktree_records_real_git_without_mutating_primary(fixture):
    repo, root, git, _, env = fixture
    workspace = repo.parent.parent
    (workspace / "AGENTS.md").write_text("# Fixture workspace\n")
    (workspace / "README.md").write_text("# Fixture workspace\n")
    (workspace / "epics").mkdir()
    before = (git("rev-parse", "HEAD").stdout, (repo / ".git/index").read_bytes())
    result = subprocess.run(
        [sys.executable, str(ROOT / "tools/pivan-harness/cli.py"), "--workspace", str(workspace),
         "task-worktree", "--harness-root", str(workspace), "--repo-path", str(repo),
         "--root", str(root), "--base", "main", "--no-fetch", "--task", "T1406-recording"],
        env=env, cwd=workspace, text=True, capture_output=True, timeout=30)
    assert result.returncode == 0, result.stderr
    records = [json.loads(p.read_text()) for p in (workspace / ".pivan-state-log/git-operations").glob("*.json")]
    assert any(r["category"] == "worktree" and r["exitCode"] == 0 for r in records)
    assert all(r["lifecycle"] == "exited" for r in records)
    assert before == (git("rev-parse", "HEAD").stdout, (repo / ".git/index").read_bytes())
    assert not (repo / ".git/index.lock").exists()


def test_canonical_tasks_with_same_number_allocate_distinct_exclusive_worktrees(fixture):
    repo, root, _, run, env = fixture
    workspace = repo.parent.parent
    tasks = [workspace / f"epics/{epic}/T0208-same-slug" for epic in ("E0001-tools", "E0005-pivan")]
    for task in tasks:
        task.mkdir(parents=True)
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
        result = run("--task", task)
        assert result.returncode == 0, result.stderr
        branch = task.parent.name[:5].lower() + "-t0208-same-slug"
        target = root / "pivan" / branch
        assert target.is_dir(), result.stdout
        admin = subprocess.check_output(["git", "-C", str(target), "rev-parse", "--absolute-git-dir"], env=env, text=True).strip()
        receipt = json.loads((Path(admin) / "pivan-task-owner-v1.json").read_text())
        assert receipt["task"] == task.relative_to(workspace).as_posix()
        assert receipt["exclusive"] is True
        again = run("--task", task)
        assert again.returncode == 0, again.stderr
        assert "Created:       no" in again.stdout
    ambiguous = run("--task", "T0208-same-slug")
    assert ambiguous.returncode != 0
    assert "full task path" in ambiguous.stderr


@pytest.mark.parametrize("choice,expected", [((), "e0001-t0208-owner"), (("--branch-prefix", "chosen-"), "chosen-t0208-owner"), (("--branch", "custom/old"), "custom/old")])
def test_canonical_context_and_explicit_choices_reuse_existing_source(fixture, choice, expected):
    repo, root, git, run, env = fixture
    workspace = repo.parent.parent
    task = workspace / "epics/E0001-tools/T0208-owner"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    env["PIVAN_TASK_PATH"] = str(task)
    first = run("--task", task.name, *choice)
    assert first.returncode == 0, first.stderr
    assert "Branch:        " + expected in first.stdout
    inventory = git("worktree", "list", "--porcelain").stdout
    again = run("--task", task.name)
    assert again.returncode == 0, again.stderr
    assert "Branch:        " + expected in again.stdout
    assert git("worktree", "list", "--porcelain").stdout == inventory
    before = git("show-ref").stdout
    mismatch = run("--task", "T9999-unrelated")
    assert mismatch.returncode != 0 and "contradicts" in mismatch.stderr
    assert git("show-ref").stdout == before
    assert not (root / "pivan/e0007-t9999-unrelated").exists()


def test_unbound_worktree_cannot_be_adopted_by_canonical_task(fixture):
    repo, root, git, run, _ = fixture
    first = run("--branch", "custom-old")
    assert first.returncode == 0, first.stderr
    task = repo.parent.parent / "epics/E0001-tools/T0208-owner"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    before = git("show-ref").stdout
    reuse = run("--task", task, "--branch", "custom-old")
    assert reuse.returncode != 0 and "nonexclusive" in reuse.stderr
    assert git("show-ref").stdout == before
    admin = git("rev-parse", "--git-common-dir").stdout.strip()
    receipts = list((repo / admin / "worktrees").glob("*/pivan-task-owner-v1.json"))
    assert len(receipts) == 1
    assert json.loads(receipts[0].read_text())["exclusive"] is False


def test_explicit_root_overrides_environment(fixture, tmp_path):
    _, _, _, run, env = fixture
    explicit = tmp_path / "explicit worktrees"
    env["PIVAN_WORKTREE_ROOT"] = str(tmp_path / "unused env root")
    result = run("--dry-run", "--task", "T1009-wrapper", "--root", explicit)
    assert result.returncode == 0, result.stderr
    assert str(explicit / "pivan/e0007-t1009-wrapper") in result.stdout
    assert env["PIVAN_WORKTREE_ROOT"] not in result.stdout
    assert "Library/Application Support" not in result.stdout


def primary_snapshot(repo, git):
    return (
        git("rev-parse", "HEAD").stdout,
        git("branch", "--show-current").stdout,
        (repo / ".git/index").read_bytes(),
        {str(path.relative_to(repo)): path.read_bytes()
         for path in repo.rglob("*") if path.is_file() and ".git" not in path.parts},
    )


def test_unrelated_untracked_primary_is_preserved_and_not_inherited(fixture):
    repo, root, git, run, _ = fixture
    for name in ("epics/E0010-fixture/T0019-input/content/input.bin",
                 'epics/E0010-fixture/content/spaces 雪 "quote"\tline\nend.bin'):
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(b"synthetic\x00unrelated\xff")
    before = primary_snapshot(repo, git)
    result = run("--task", "T1009-dirty")
    assert result.returncode == 0, result.stderr
    worktree = root / "pivan/e0007-t1009-dirty"
    assert "untracked=2" in result.stderr
    assert "committed base" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not (worktree / "epics").exists()
    assert subprocess.check_output(["git", "-C", str(worktree), "rev-parse", "HEAD"],
                                   text=True).strip() == before[0].strip()
    for args in ((), ("--check",)):
        result = run("--task", "T1009-dirty", *args)
        assert result.returncode == 0, result.stderr
        assert primary_snapshot(repo, git) == before


@pytest.mark.parametrize("staged", [False, True])
def test_tracked_primary_is_refused_without_allocating(fixture, staged):
    repo, root, git, run, _ = fixture
    (repo / "README.md").write_text("human edit\n")
    (repo / "untracked.txt").write_text("unrelated\n")
    if staged:
        git("add", "README.md")
    before = primary_snapshot(repo, git)
    result = run("--task", "T1009-dirty")
    assert result.returncode != 0
    assert "tracked-unclassified=1" in result.stderr
    assert "README.md" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()
    assert git("show-ref", "--heads").stdout.count("e0007-t1009-dirty") == 0


@pytest.fixture
def leftovers(fixture):
    _, root, git, run, _ = fixture
    parent = root / "pivan"
    parent.mkdir(parents=True)
    registered = parent / "e0007-t0001-active-worktree"
    stale = parent / "e0007-t0002-stale-leftover"
    preserved = parent / "e0007-t0003-preserve-git-dir"
    git("worktree", "add", "-b", registered.name, registered)
    (stale / ".vite").mkdir(parents=True)
    preserved.mkdir()
    (preserved / ".git").write_text("gitdir: /fixture-only/nonexistent\n")
    return parent, registered, stale, preserved, run


def test_list_leftovers_preserves_everything(leftovers):
    parent, registered, stale, preserved, run = leftovers
    result = run("--list-leftovers", "--worktree-root", parent)
    assert result.returncode == 0, result.stderr
    assert "PRESERVE registered: " + registered.name in result.stdout
    assert "LEFTOVER no-git: " + stale.name in result.stdout
    assert "PRESERVE has-git: " + preserved.name in result.stdout
    assert "SUMMARY preserved=2 leftovers=1 deleted=0 skipped=0" in result.stdout
    assert all(path.exists() for path in (registered, stale, preserved))


def test_delete_only_eligible_leftovers(leftovers):
    parent, registered, stale, preserved, run = leftovers
    result = run("--delete-leftovers", "--worktree-root", parent)
    assert result.returncode == 0, result.stderr
    assert "DELETE leftover: " + stale.name in result.stdout
    assert "SUMMARY preserved=2 leftovers=1 deleted=1 skipped=0" in result.stdout
    assert registered.exists() and preserved.exists()
    assert not stale.exists()


def test_ambiguous_child_refuses_all_deletion(leftovers, tmp_path):
    parent, registered, stale, preserved, run = leftovers
    outside = tmp_path / "outside fixture target"
    outside.mkdir()
    sentinel = outside / "keep.txt"
    sentinel.write_text("keep\n")
    (parent / "e0007-t0004-ambiguous-symlink").symlink_to(outside, target_is_directory=True)
    result = run("--delete-leftovers", "--worktree-root", parent)
    assert result.returncode != 0
    assert "SKIP ambiguous-symlink: e0007-t0004-ambiguous-symlink" in result.stdout
    assert "ambiguous worktree-root children were found; refusing deletion" in result.stderr
    assert all(path.exists() for path in (registered, stale, preserved))
    assert sentinel.read_text() == "keep\n"


@pytest.mark.parametrize("helper_state", ["missing", "nonexecutable", "available"])
def test_wrapper_helper_boundary_and_argument_forwarding(fixture, tmp_path, helper_state):
    *_, env = fixture
    root = tmp_path / "copied repo with spaces"
    wrapper = root / "scripts/task_worktree.sh"
    wrapper.parent.mkdir(parents=True)
    shutil.copy2(WRAPPER, wrapper)
    helper = root / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"
    if helper_state != "missing":
        helper.parent.mkdir(parents=True)
        helper.write_text('#!/bin/bash\nprintf "%s\\n" "$@"\nexit 23\n')
        helper.chmod(0o755 if helper_state == "available" else 0o644)
    result = subprocess.run(
        ["/bin/bash", str(wrapper), "--branch", "feature with spaces", "--dry-run"],
        cwd=tmp_path, env=env, text=True, capture_output=True,
    )
    if helper_state == "available":
        assert result.returncode == 23
        assert result.stdout.splitlines() == [
            "--repo", "pivan", "--branch", "feature with spaces", "--dry-run",
        ]
    else:
        assert result.returncode == 1
        assert "canonical task worktree helper is unavailable: " + str(helper) in result.stderr


def operational_workspace(repo, git):
    files = {
        "AGENTS.md": "# rules\n",
        "README.md": "# Workspace\n| [E0010](epics/E0010-fixture/INDEX.md) | active |\n",
        "epics/E0010-fixture/INDEX.md": "# Epic\n| [T0019](T0019-fixture/checklist.md) | active |\n",
        "epics/E0010-fixture/epic.md": "# Epic\n**Status:** active\nHuman rationale\n",
        "epics/E0010-fixture/T0019-fixture/checklist.md": "# Task T0019\n## Status: 🟡 In progress\n",
        "epics/E0010-fixture/T0019-fixture/trace.md": "# Trace\n",
    }
    for name, text in files.items():
        path = repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text)
    git("add", ".")
    git("commit", "-qm", "operational workspace")
    return files


@pytest.mark.parametrize("entry", [WRAPPER, ROOT / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"])
def test_mixed_operational_fixture_smoke(fixture, entry):
    repo, root, git, _, env = fixture
    files = operational_workspace(repo, git)
    # Stage one generated/task boundary, then alter the other boundary too.
    for name in files:
        if name == "AGENTS.md":
            continue
        path = repo / name
        path.write_text(path.read_text().replace("active", "pending") + ("- saved state\n" if name.endswith("trace.md") else ""))
    checklist = repo / "epics/E0010-fixture/T0019-fixture/checklist.md"
    checklist.write_text(checklist.read_text() + "\n## Notes\nSaved operational note\n")
    git("add", "README.md", str(checklist))
    (repo / "README.md").write_text((repo / "README.md").read_text().replace("pending", "done"))
    untracked = repo / "epics/E0010-fixture/content/synthetic.bin"
    untracked.parent.mkdir()
    untracked.write_bytes(b"never copy\x00\xff")
    before = primary_snapshot(repo, git)
    args = ["/bin/bash", str(entry), "--harness-root", str(repo.parent.parent),
            "--repo-path", str(repo), "--root", str(root), "--base", "main", "--no-fetch",
            "--branch", "t1354-smoke"]
    for extra in ([], [], ["--check"]):
        result = subprocess.run(args + extra, env=env, text=True, capture_output=True)
        assert result.returncode == 0, result.stderr
        assert "task-state=2" in result.stderr
        assert "generated-summary=3" in result.stderr
        assert "untracked=1" in result.stderr
        assert primary_snapshot(repo, git) == before
    worktree = root / "pivan/t1354-smoke"
    assert (worktree / "README.md").read_text() == files["README.md"]
    assert (worktree / checklist.relative_to(repo)).read_text() == files[str(checklist.relative_to(repo))]
    assert not (worktree / untracked.relative_to(repo)).exists()


@pytest.mark.parametrize("name", ["README.md", "epics/E0010-fixture/INDEX.md", "epics/E0010-fixture/epic.md"])
@pytest.mark.parametrize("change", ["human", "staged-human-inverse", "delete", "rename"])
def test_summary_ambiguity_is_not_automatically_operational(fixture, name, change):
    repo, root, git, run, _ = fixture
    files = operational_workspace(repo, git)
    path = repo / name
    if change in ("human", "staged-human-inverse"):
        path.write_text(files[name] + "Human prose\n")
        if change == "staged-human-inverse":
            git("add", name)
            path.write_text(files[name])
    elif change == "delete":
        path.unlink()
    else:
        git("mv", name, name + ' snow 雪 -> "quote"\tline\nend')
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-refuse")
    assert result.returncode != 0
    assert "tracked-unclassified=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()
    assert len(result.stderr.splitlines()) < 10
    if change == "rename":
        assert "\\n" in result.stderr and "\\t" in result.stderr


@pytest.mark.parametrize("name", ["epics/E0010-fixture/T0019-fixture/content/output.md",
                                  "epics/E0010-fixture/T0019-fixture/custom.md",
                                  "epics/E0010-fixture/T0019-fixture/plan.md"])
def test_not_every_epic_markdown_path_is_operational(fixture, name):
    repo, root, git, run, _ = fixture
    path = repo / name
    path.parent.mkdir(parents=True)
    path.write_text("not an existing task packet\n")
    git("add", ".")
    git("commit", "-qm", "human document")
    path.write_text("changed\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-refuse")
    assert result.returncode != 0
    assert "tracked-unclassified=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()


@pytest.mark.parametrize("operation", ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply", "sequencer"])
def test_git_operation_cannot_be_overridden(fixture, operation):
    repo, root, git, run, _ = fixture
    marker = repo / ".git" / operation
    if operation.endswith("HEAD"):
        marker.write_text(git("rev-parse", "HEAD").stdout)
    else:
        marker.mkdir()
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-refuse", "--allow-dirty-primary")
    assert result.returncode != 0
    assert "in-progress Git operation: " + operation in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()


def test_unmerged_index_cannot_be_overridden(fixture):
    repo, root, git, run, env = fixture
    blob = git("rev-parse", "HEAD:README.md").stdout.strip()
    subprocess.run(["git", "-C", str(repo), "update-index", "--index-info"],
                   input=f"0 {'0' * 40}\tREADME.md\n100644 {blob} 1\tREADME.md\n100644 {blob} 2\tREADME.md\n",
                   env=env, text=True, check=True)
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-refuse", "--allow-dirty-primary")
    assert result.returncode != 0
    assert "unmerged=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()


@pytest.mark.parametrize("kind", ["direct-root", "aliased-root", "target-symlink", "marker-symlink", "foreign-target"])
def test_write_set_collisions_are_independent_of_dirt_override(fixture, tmp_path, kind):
    repo, root, git, run, _ = fixture
    branch = "t1354-refuse"
    if kind == "direct-root":
        args = ("--root", repo)
    elif kind == "aliased-root":
        alias = tmp_path / "alias"
        alias.symlink_to(repo, target_is_directory=True)
        args = ("--root", alias)
    else:
        (root / "pivan").mkdir(parents=True)
        args = ()
        if kind == "target-symlink":
            (root / "pivan" / branch).symlink_to(repo, target_is_directory=True)
        elif kind == "marker-symlink":
            (root / ".metadata_never_index").symlink_to(repo / "README.md")
        else:
            foreign = root / "pivan" / branch
            foreign.mkdir()
            subprocess.run(["git", "-C", str(foreign), "init", "-b", branch], check=True, capture_output=True)
    before = primary_snapshot(repo, git)
    result = run("--branch", branch, "--allow-dirty-primary", *args)
    assert result.returncode != 0
    assert primary_snapshot(repo, git) == before
    assert "refs/heads/" + branch not in git("show-ref", "--heads").stdout


@pytest.mark.parametrize("state", ["wrong", "detached", "missing-base", "branch-collision", "path-collision"])
def test_independent_branch_base_target_checks(fixture, state, tmp_path):
    repo, root, git, run, _ = fixture
    args = []
    if state == "wrong":
        git("checkout", "-b", "other")
    elif state == "detached":
        git("checkout", "--detach")
    elif state == "missing-base":
        args = ["--base", "missing"]
    elif state == "branch-collision":
        git("worktree", "add", "-b", "t1354-refuse", tmp_path / "elsewhere")
    else:
        (root / "pivan/t1354-refuse").mkdir(parents=True)
        (root / "pivan/t1354-refuse/keep").write_text("keep\n")
    (repo / "unrelated").write_text("keep\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-refuse", "--allow-dirty-primary", *args)
    assert result.returncode != 0
    assert primary_snapshot(repo, git) == before


def test_dirty_feature_reuse_preserves_content_but_check_refuses(fixture):
    repo, root, git, run, _ = fixture
    assert run("--branch", "t1354-reuse").returncode == 0
    path = root / "pivan/t1354-reuse/README.md"
    path.write_text("feature work in progress\n")
    (repo / "unrelated").write_text("keep\n")
    before = primary_snapshot(repo, git)
    assert run("--branch", "t1354-reuse").returncode == 0
    result = run("--branch", "t1354-reuse", "--check")
    assert result.returncode != 0
    assert "existing worktree has uncommitted changes" in result.stderr
    assert path.read_text() == "feature work in progress\n"
    assert primary_snapshot(repo, git) == before


def test_diagnostics_are_bounded_and_check_does_not_allocate(fixture):
    repo, root, git, run, _ = fixture
    for index in range(20):
        (repo / (str(index) + "x" * 220)).write_text("synthetic\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-check", "--check")
    assert result.returncode != 0  # missing feature worktree, not unrelated dirt
    assert "worktree does not exist" in result.stderr
    assert "untracked=20" in result.stderr
    assert "10 additional entries omitted" in result.stderr
    assert max(map(len, result.stderr.splitlines())) < 280
    assert primary_snapshot(repo, git) == before
    assert not root.exists()


def test_explicit_override_remains_explicit_and_committed_base_isolated(fixture):
    repo, root, git, run, _ = fixture
    base = git("rev-parse", "HEAD").stdout.strip()
    (repo / "local-commit.txt").write_text("not in requested base\n")
    git("add", ".")
    git("commit", "-qm", "primary local commit")
    (repo / "README.md").write_text("explained tracked dirt\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-explicit", "--base", base, "--allow-dirty-primary")
    assert result.returncode == 0, result.stderr
    assert "explained dirt accepted" in result.stdout
    assert primary_snapshot(repo, git) == before
    feature = root / "pivan/t1354-explicit"
    assert not (feature / "local-commit.txt").exists()
    assert (feature / "README.md").read_text() == "fixture\n"


@pytest.mark.parametrize("name", ["checklist.md", "plan.md", "trace.md", "tech-spec.md", "friction.md", "kanban.json", ".lock"])
def test_exact_operational_state_additions_and_edits(fixture, name):
    repo, _, git, run, _ = fixture
    operational_workspace(repo, git)
    path = repo / "epics/E0010-fixture/T0019-fixture" / name
    path.write_text("saved state\n")
    git("add", str(path))
    path.write_text("newer saved state\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-state")
    assert result.returncode == 0, result.stderr
    assert "task-state=1" in result.stderr
    assert primary_snapshot(repo, git) == before


def test_tracked_symlink_cannot_be_accepted_as_task_state(fixture):
    repo, root, git, run, _ = fixture
    operational_workspace(repo, git)
    path = repo / "epics/E0010-fixture/T0019-fixture/trace.md"
    path.unlink()
    path.symlink_to(repo / "README.md")
    before_index = (repo / ".git/index").read_bytes()
    result = run("--branch", "t1354-symlink", "--allow-dirty-primary")
    assert result.returncode != 0
    assert "unsafe-path=1" in result.stderr
    assert path.is_symlink()
    assert (repo / ".git/index").read_bytes() == before_index
    assert not root.exists()


def test_workspace_itself_can_be_the_primary(fixture):
    repo, root, git, _, env = fixture
    operational_workspace(repo, git)
    (repo / "epics/E0010-fixture/content").mkdir()
    (repo / "epics/E0010-fixture/content/synthetic").write_text("keep\n")
    (repo / "epics/E0010-fixture/T0019-fixture/trace.md").write_text("saved state\n")
    before = primary_snapshot(repo, git)
    result = subprocess.run(
        ["/bin/bash", str(ROOT / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"),
         "--harness-root", str(repo), "--repo-path", str(repo), "--root", str(root),
         "--base", "main", "--no-fetch", "--branch", "t1354-workspace"],
        env=env, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert primary_snapshot(repo, git) == before
    assert not (root / "pivan/t1354-workspace/epics/E0010-fixture/content").exists()
