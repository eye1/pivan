import json
import os
from pathlib import Path
import subprocess

import pytest

from agent.harness_kit import (
    build_task, build_workspace, cli, git as repo_git, init_repository, isolated_env, run as run_child,
    seeded_remote_checkout, write_raw,
)
from task_worktree_preflight import classify
from task_index_rules import TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, format_task_index_row, make_progress_bar


ROOT = Path(__file__).resolve().parents[3]
HELPER = ROOT / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"


def seed_worktree_primary(repo):
    write_raw(repo / "README.md", "fixture\n")


@pytest.fixture
def fixture(tmp_path):
    home = tmp_path / "home with spaces"
    home.mkdir()
    workspace = tmp_path / "workspace"
    repo, _ = seeded_remote_checkout(workspace / "repos", "pivan", seed_worktree_primary)
    root = home / "Library/Application Support/com.pivan.app/worktrees"
    env = isolated_env(dict(HOME=str(home), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1"),
                       drop_prefixes=("GIT_",))

    def git(*args):
        return repo_git(repo, *map(str, args), env=env)

    def run(*args):
        return run_child(
            ["/bin/bash", str(HELPER), "--repo", "pivan", "--harness-root", str(workspace),
             "--repo-path", str(repo), "--base", "main", *map(str, args)], cwd=workspace, env=env,
        )

    return repo, root, git, run, env


def test_scrubbed_seed_builder_finishes_maintenance_synchronously(fixture):
    _, _, git, _, _ = fixture
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        assert git("config", "--type=bool", "--get", option).stdout.strip() == "false"


def test_allocation_writes_no_spotlight_marker(fixture):
    _, root, git, run, _ = fixture
    result = run("--task", "T1009-helper")
    assert result.returncode == 0, result.stderr
    worktree = root / "pivan/t1009-helper"
    assert str(worktree) in git("worktree", "list", "--porcelain").stdout
    assert sorted(path.name for path in root.iterdir()) == ["pivan"]
    assert sorted(path.name for path in (root / "pivan").iterdir()) == ["t1009-helper"]


def test_supported_cli_worktree_records_real_git_without_mutating_primary(fixture):
    repo, _, git, _, env = fixture
    workspace = repo.parent.parent
    task = build_task(build_workspace(workspace, "E0001-tools") / "T1406-recording")
    before = (git("rev-parse", "HEAD").stdout, (repo / ".git/index").read_bytes())
    result = cli(ROOT / "tools/pivan-harness/cli.py", "--workspace", workspace,
                 "task-source-setup", task, "--repo", "pivan", "--repo-path", repo,
                 env=env, cwd=workspace, timeout=30)
    assert result.returncode == 0, result.stderr
    records = [json.loads(p.read_text()) for p in (workspace / ".pivan-state-log/git-operations").glob("*.json")]
    assert any(r["category"] == "worktree" and r["exitCode"] == 0 for r in records)
    assert all(r["lifecycle"] == "exited" for r in records)
    assert before == (git("rev-parse", "HEAD").stdout, (repo / ".git/index").read_bytes())
    assert not (repo / ".git/index.lock").exists()


def test_canonical_tasks_with_same_number_allocate_distinct_exclusive_worktrees(fixture):
    repo, root, git, run, env = fixture
    workspace = repo.parent.parent
    for epic in ("E0001-tools", "E0005-pivan"):
        task = build_task(build_workspace(workspace, epic) / "T0208-same-slug", status="🟡 In progress")
        result = run("--task", task)
        assert result.returncode == 0, result.stderr
        branch = task.parent.name[:5].lower() + "-t0208-same-slug"
        target = root / "pivan" / branch
        assert target.is_dir(), result.stdout
        admin = repo_git(target, "rev-parse", "--absolute-git-dir", env=env).stdout.strip()
        receipt_path = Path(admin) / "pivan-task-owner-v1.json"
        receipt_bytes = receipt_path.read_bytes()
        receipt = json.loads(receipt_bytes)
        assert receipt["task"] == task.relative_to(workspace).as_posix()
        assert receipt["exclusive"] is True
        inventory = git("worktree", "list", "--porcelain").stdout
        again = run("--task", task)
        assert again.returncode == 0, again.stderr
        assert git("worktree", "list", "--porcelain").stdout == inventory
        assert receipt_path.read_bytes() == receipt_bytes
    ambiguous = run("--task", "T0208-same-slug")
    assert ambiguous.returncode != 0
    assert "full task path" in ambiguous.stderr
    assert git("worktree", "list", "--porcelain").stdout == inventory


@pytest.mark.parametrize("choice,expected", [((), "e0001-t0208-owner"), (("--branch", "custom/old"), "custom/old")])
def test_canonical_context_and_explicit_choices_reuse_existing_source(fixture, choice, expected):
    repo, root, git, run, env = fixture
    workspace = repo.parent.parent
    task = build_task(build_workspace(workspace, "E0001-tools") / "T0208-owner", status="🟡 In progress")
    env["PIVAN_TASK_PATH"] = str(task)
    first = run("--task", task.name, *choice)
    assert first.returncode == 0, first.stderr
    assert git('worktree', 'list', '--porcelain').stdout.splitlines().count(f'branch refs/heads/{expected}') == 1
    inventory = git("worktree", "list", "--porcelain").stdout
    again = run("--task", task.name)
    assert again.returncode == 0, again.stderr
    assert git("worktree", "list", "--porcelain").stdout == inventory
    before = git("show-ref").stdout
    mismatch = run("--task", "T9999-unrelated")
    assert mismatch.returncode != 0 and "contradicts" in mismatch.stderr
    assert git("show-ref").stdout == before
    assert not (root / "pivan/t9999-unrelated").exists()


def test_unbound_worktree_cannot_be_adopted_by_canonical_task(fixture):
    repo, root, git, run, _ = fixture
    first = run("--branch", "custom-old")
    assert first.returncode == 0, first.stderr
    task = build_task(build_workspace(repo.parent.parent, "E0001-tools") / "T0208-owner", status="🟡 In progress")
    before = git("show-ref").stdout
    reuse = run("--task", task, "--branch", "custom-old")
    assert reuse.returncode != 0 and "nonexclusive" in reuse.stderr
    assert git("show-ref").stdout == before
    admin = git("rev-parse", "--git-common-dir").stdout.strip()
    receipts = list((repo / admin / "worktrees").glob("*/pivan-task-owner-v1.json"))
    assert len(receipts) == 1
    assert json.loads(receipts[0].read_text())["exclusive"] is False


def test_worktree_root_environment_and_collision_safe_names(fixture, tmp_path):
    _, default, git, run, env = fixture
    configured = tmp_path / "configured worktrees"
    env["PIVAN_WORKTREE_ROOT"] = str(configured)
    for branch in ("feature/a", "feature-a", "feature/a"):
        result = run("--repo", "km-payment", "--branch", branch)
        assert result.returncode == 0, result.stderr
    targets = sorted(path.name for path in (configured / "km-payment").iterdir())
    assert len(targets) == 2 and targets[0] == "feature-a"
    assert targets[1].startswith("feature-a-")
    assert len(targets[1].removeprefix("feature-a-")) == 8
    inventory = git("worktree", "list", "--porcelain").stdout.splitlines()
    assert f"worktree {configured / 'km-payment' / targets[0]}" in inventory
    assert f"worktree {configured / 'km-payment' / targets[1]}" in inventory
    assert "branch refs/heads/feature-a" in inventory
    assert "branch refs/heads/feature/a" in inventory
    assert not default.exists()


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
    worktree = root / "pivan/t1009-dirty"
    assert "untracked=2" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not (worktree / "epics").exists()
    assert repo_git(worktree, "rev-parse", "HEAD").stdout == before[0]
    result = run("--task", "T1009-dirty")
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
    assert git("show-ref", "--heads").stdout.count("t1009-dirty") == 0


INDEX = "epics/E0010-fixture/INDEX.md"
EMPTY_INDEX = f"# Epic\n{TASK_TABLE_HEADER}\n{TASK_TABLE_SEPARATOR}\n"


def task_index(pct, status):
    row = format_task_index_row("T0019-fixture", "T0019", make_progress_bar(pct), status)
    return EMPTY_INDEX + row + "\n"


ORIGINAL = task_index(25, "🟡 In progress")
DONE = task_index(100, "✅ Done")


def operational_workspace(repo, git, index=ORIGINAL):
    files = {
        "AGENTS.md": "# rules\n",
        "README.md": "# Workspace\n| [E0010](epics/E0010-fixture/INDEX.md) | active |\n",
        INDEX: index,
        "epics/E0010-fixture/epic.md": "# Epic\n**Status:** active\nHuman rationale\n",
        "epics/E0010-fixture/T0019-fixture/checklist.md": "# Task T0019\n## Status: 🟡 In progress\n",
        "epics/E0010-fixture/T0019-fixture/trace.md": "# Trace\n",
    }
    for name, text in files.items():
        write_raw(repo / name, text)
    git("add", ".")
    git("commit", "-qm", "operational workspace")
    return files


def test_mixed_operational_fixture_smoke(fixture):
    repo, root, git, run, _ = fixture
    files = operational_workspace(repo, git)
    for name in ("README.md", "epics/E0010-fixture/epic.md"):
        write_raw(repo / name, files[name].replace("active", "pending"))
    trace = "epics/E0010-fixture/T0019-fixture/trace.md"
    write_raw(repo / trace, files[trace] + "- saved state\n")
    write_raw(repo / INDEX, task_index(50, "🟡 In progress"))
    checklist = repo / "epics/E0010-fixture/T0019-fixture/checklist.md"
    checklist.write_text(checklist.read_text() + "\n## Notes\nSaved operational note\n")
    git("add", "README.md", INDEX, str(checklist))
    write_raw(repo / INDEX, DONE)
    (repo / "README.md").write_text((repo / "README.md").read_text().replace("pending", "done"))
    untracked = repo / "epics/E0010-fixture/content/synthetic.bin"
    untracked.parent.mkdir()
    untracked.write_bytes(b"never copy\x00\xff")
    before = primary_snapshot(repo, git)
    for _ in range(2):
        result = run("--branch", "t1354-smoke")
        assert result.returncode == 0, result.stderr
        assert "task-state=2" in result.stderr
        assert "generated-summary=3" in result.stderr
        assert "untracked=1" in result.stderr
        assert primary_snapshot(repo, git) == before
    worktree = root / "pivan/t1354-smoke"
    assert repo_git(worktree, "rev-parse", "HEAD").stdout == before[0]
    assert (worktree / INDEX).read_text() == files[INDEX]
    assert (worktree / "README.md").read_text() == files["README.md"]
    assert (worktree / checklist.relative_to(repo)).read_text() == files[str(checklist.relative_to(repo))]
    assert not (worktree / untracked.relative_to(repo)).exists()


@pytest.mark.parametrize("change", ["staged-add", "staged-edit", "unstaged-edit", "uncommitted-epic"])
def test_epic_trace_setup_preserves_primary(fixture, change):
    repo, root, git, run, _ = fixture
    operational_workspace(repo, git)
    epic = "epics/E0011-new" if change == "uncommitted-epic" else "epics/E0010-fixture"
    trace = f"{epic}/trace.md"
    original = "# Epic trace\n"
    if change.endswith("-edit"):
        write_raw(repo / trace, original)
        git("add", trace)
        git("commit", "-qm", "committed epic trace")
    if change == "uncommitted-epic":
        write_raw(repo / epic / "epic.md", "# New epic\n")
    write_raw(repo / trace, original + "Run decision\n")
    if change != "unstaged-edit":
        git("add", trace)

    before = primary_snapshot(repo, git)
    result = run("--branch", "epic-trace")
    assert primary_snapshot(repo, git) == before
    if change == "uncommitted-epic":
        assert result.returncode != 0
        assert not root.exists()
        return
    assert result.returncode == 0, result.stderr
    feature_trace = root / "pivan/epic-trace" / trace
    if change == "staged-add":
        assert not feature_trace.exists()
    else:
        assert feature_trace.read_text() == original


def classify_path(repo, name, status, committed_files):
    def probe(root, command, *args):
        assert root == repo
        if command == "rev-parse" and args[0] == "--git-path":
            return f".git/{args[1]}".encode()
        if command == "ls-tree":
            return b"100644 blob" if args[-1] in committed_files else b""
        if command == "show":
            assert args[0] in (f"HEAD:{name}", f":{name}")
            return committed_files[name][0 if args[0].startswith("HEAD:") else 1].encode()
        raise AssertionError((command, args))

    return list(classify(repo, raw_status=f"{status} {name}\0".encode(), git_probe=probe))


@pytest.mark.parametrize("updated, staged", [
    pytest.param(task_index(75, "🟡 In progress"), True, id="staged-progress"),
    pytest.param(task_index(25, "🔴 Blocked — ⛔ E0001/T0001"), False, id="unstaged-status"),
    pytest.param(ORIGINAL + format_task_index_row("T0020-new", "T0020", make_progress_bar(0), "🟡 Not started") + "\n",
                 False, id="unstaged-add"),
    pytest.param(EMPTY_INDEX, True, id="staged-remove"),
])
def test_generated_index_classification(tmp_path, updated, staged):
    write_raw(tmp_path / "AGENTS.md", "# Workspace\n")
    write_raw(tmp_path / INDEX, updated)
    status = "M " if staged else " M"
    assert classify_path(tmp_path, INDEX, status, {INDEX: (ORIGINAL, updated if staged else ORIGINAL)}) == [
        ("generated-summary", status, [INDEX]),
    ]


def classify_checkout(repo, env, monkeypatch):
    with monkeypatch.context() as patch:
        for name in tuple(os.environ):
            if name.startswith("GIT_"):
                patch.delenv(name)
        for name in ("HOME", "GIT_CONFIG_GLOBAL", "GIT_CONFIG_NOSYSTEM"):
            patch.setenv(name, env[name])
        return list(classify(repo))


@pytest.mark.parametrize("committed, staged, working, status", [
    pytest.param(ORIGINAL, DONE.replace("T0019-fixture", "T0020-fixture"), DONE, "MM", id="staged-malformed"),
    pytest.param(ORIGINAL, DONE, DONE.replace("[fixture]", "[wrong]"), "MM", id="unstaged-malformed"),
    pytest.param(ORIGINAL, DONE + "Human note\n", ORIGINAL, "MM", id="mixed-staged-inverse"),
    pytest.param(ORIGINAL, DONE, DONE + "Human note\n", "MM", id="mixed-working"),
    pytest.param(EMPTY_INDEX, EMPTY_INDEX, DONE, " M", id="no-generated-baseline"),
])
def test_index_requires_generated_changes_on_both_sides_of_staging(fixture, monkeypatch, committed, staged, working, status):
    repo, _, git, _, env = fixture
    operational_workspace(repo, git, committed)
    write_raw(repo / INDEX, staged)
    git("add", INDEX)
    write_raw(repo / INDEX, working)
    assert classify_checkout(repo, env, monkeypatch) == [("tracked-unclassified", status, [INDEX])]


RENAME_SUFFIX = ' snow 雪 -> "quote"\tline\nend'


@pytest.mark.parametrize("name, change", [
    (name, change)
    for name in ("README.md", INDEX, "epics/E0010-fixture/epic.md")
    for change in ("human", "staged-human-inverse", "delete", "rename")
    if (name, change) != ("README.md", "rename")
])
def test_summary_ambiguity_is_not_automatically_operational(fixture, monkeypatch, name, change):
    repo, _, git, _, env = fixture
    files = operational_workspace(repo, git)
    path = repo / name
    paths = [name]
    if change == "human":
        path.write_text(files[name] + "Human prose\n")
        status = " M"
    elif change == "staged-human-inverse":
        path.write_text(files[name] + "Human prose\n")
        git("add", name)
        path.write_text(files[name])
        status = "MM"
    elif change == "delete":
        path.unlink()
        status = " D"
    else:
        renamed = name + RENAME_SUFFIX
        git("mv", name, renamed)
        status, paths = "R ", [renamed, name]
    assert classify_checkout(repo, env, monkeypatch) == [("tracked-unclassified", status, paths)]


def test_summary_rename_refuses_allocation_and_escapes_paths(fixture):
    repo, root, git, run, _ = fixture
    operational_workspace(repo, git)
    git("mv", "README.md", "README.md" + RENAME_SUFFIX)
    before = primary_snapshot(repo, git)
    refs = git("show-ref", "--heads").stdout
    result = run("--branch", "t1354-refuse")
    assert result.returncode != 0 and "tracked-unclassified=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists() and git("show-ref", "--heads").stdout == refs
    assert len(result.stderr.splitlines()) < 10
    assert "\\n" in result.stderr and "\\t" in result.stderr


@pytest.mark.parametrize("name", ["epics/E0010-fixture/T0019-fixture/content/output.md",
                                  "epics/E0010-fixture/T0019-fixture/custom.md",
                                  "epics/E0010-fixture/T0019-fixture/plan.md"])
def test_not_every_epic_markdown_path_is_operational(tmp_path, name):
    write_raw(tmp_path / "AGENTS.md", "# Workspace\n")
    write_raw(tmp_path / name, "changed\n")
    assert classify_path(tmp_path, name, " M", {}) == [("tracked-unclassified", " M", [name])]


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


@pytest.mark.parametrize("kind", ["direct-root", "aliased-root", "target-symlink", "foreign-target"])
def test_write_set_collisions_are_independent_of_dirt_override(fixture, tmp_path, kind):
    repo, root, git, run, env = fixture
    branch = "t1354-refuse"
    if kind == "direct-root":
        env["PIVAN_WORKTREE_ROOT"] = str(repo)
    elif kind == "aliased-root":
        alias = tmp_path / "alias"
        alias.symlink_to(repo, target_is_directory=True)
        env["PIVAN_WORKTREE_ROOT"] = str(alias)
    else:
        (root / "pivan").mkdir(parents=True)
        if kind == "target-symlink":
            (root / "pivan" / branch).symlink_to(repo, target_is_directory=True)
        else:
            foreign = root / "pivan" / branch
            init_repository(foreign)
            repo_git(foreign, "symbolic-ref", "HEAD", f"refs/heads/{branch}", env=env)
    before = primary_snapshot(repo, git)
    result = run("--branch", branch, "--allow-dirty-primary")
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


def test_dirty_feature_reuse_preserves_content(fixture):
    repo, root, git, run, _ = fixture
    assert run("--branch", "t1354-reuse").returncode == 0
    path = root / "pivan/t1354-reuse/README.md"
    path.write_text("feature work in progress\n")
    (repo / "unrelated").write_text("keep\n")
    before = primary_snapshot(repo, git)
    assert run("--branch", "t1354-reuse").returncode == 0
    assert path.read_text() == "feature work in progress\n"
    assert primary_snapshot(repo, git) == before


def test_diagnostics_are_bounded_and_tracked_dirt_prevents_allocation(fixture):
    repo, root, git, run, _ = fixture
    for index in range(20):
        (repo / (str(index) + "x" * 220)).write_text("synthetic\n")
    (repo / "README.md").write_text("unexplained tracked edit\n")
    before = primary_snapshot(repo, git)
    result = run("--branch", "t1354-check")
    assert result.returncode != 0
    assert "tracked-unclassified=1" in result.stderr
    assert "untracked=20" in result.stderr
    assert "11 additional entries omitted" in result.stderr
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
    assert primary_snapshot(repo, git) == before
    feature = root / "pivan/t1354-explicit"
    assert not (feature / "local-commit.txt").exists()
    assert (feature / "README.md").read_text() == "fixture\n"


@pytest.mark.parametrize("name", ["checklist.md", "plan.md", "trace.md", "tech-spec.md", "friction.md", "review.md", "kanban.json", ".lock"])
def test_exact_operational_state_additions_and_edits(tmp_path, name):
    folder = "epics/E0010-fixture/T0019-fixture"
    path = f"{folder}/{name}"
    write_raw(tmp_path / "AGENTS.md", "# Workspace\n")
    write_raw(tmp_path / f"{folder}/checklist.md", "# Task\n")
    write_raw(tmp_path / path, "newer saved state\n")
    status = "MM" if name in ("checklist.md", "trace.md") else "AM"
    assert classify_path(tmp_path, path, status, {f"{folder}/checklist.md": ("# Task\n", "# Task\n")}) == [
        ("task-state", status, [path]),
    ]


def test_feature_brief_dirt_is_preserved_without_dirty_override(fixture):
    repo, root, git, run, _ = fixture
    operational_workspace(repo, git)
    brief = Path("epics/E0010-fixture/briefs/feature.md")
    new_brief = brief.with_name("new-feature.md")
    write_raw(repo / brief, "committed brief\n")
    git("add", brief)
    git("commit", "-qm", "seed brief")
    write_raw(repo / brief, "updated brief\n")
    write_raw(repo / new_brief, "new brief\n")
    git("add", new_brief)
    before = primary_snapshot(repo, git)

    result = run("--branch", "feature-brief-dirt")

    assert result.returncode == 0, result.stderr
    assert primary_snapshot(repo, git) == before
    assert (repo / brief).read_text() == "updated brief\n"
    worktree = root / "pivan/feature-brief-dirt"
    assert (worktree / brief).read_text() == "committed brief\n"
    assert not (worktree / new_brief).exists()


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
         "--harness-root", str(repo), "--repo-path", str(repo),
         "--base", "main", "--branch", "t1354-workspace"],
        env=env, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert primary_snapshot(repo, git) == before
    assert not (root / "pivan/t1354-workspace/epics/E0010-fixture/content").exists()
