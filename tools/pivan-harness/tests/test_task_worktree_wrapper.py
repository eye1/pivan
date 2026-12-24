import json
import os
from pathlib import Path
import shutil
import subprocess

import pytest

from agent.harness_kit import build_task, build_workspace, cli, git as repo_git, isolated_env, run as run_child, write_raw
from fixture_git import copy_repository_layout
from task_index_rules import TASK_TABLE_HEADER, TASK_TABLE_SEPARATOR, format_task_index_row, make_progress_bar


ROOT = Path(__file__).resolve().parents[3]
HELPER = ROOT / "tools/pivan-harness/runtime/agent/rh-task-worktree.sh"


@pytest.fixture
def fixture(tmp_path):
    home = tmp_path / "home with spaces"
    home.mkdir()
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    repo = workspace / "repos/pivan"
    repo.parent.mkdir(parents=True)
    root = home / "Library/Application Support/com.pivan.app/worktrees"
    env = {key: value for key, value in isolated_env().items() if not key.startswith("GIT_")}
    env.update(HOME=str(home), GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1")

    def git(*args):
        return repo_git(repo, *map(str, args), env=env)

    def initial_repository(layout):
        primary = layout / "pivan"
        primary.mkdir()
        for args in (("init", "-b", "main"), ("config", "gc.autoDetach", "false"),
                     ("config", "maintenance.autoDetach", "false"),
                     ("config", "user.name", "Fixture"),
                     ("config", "user.email", "fixture@example.invalid")):
            repo_git(primary, *args, env=env)
        write_raw(primary / "README.md", "fixture\n")
        repo_git(primary, "add", ".", env=env)
        repo_git(primary, "commit", "-qm", "fixture", env=env)
    if not copy_repository_layout(repo.parent, key="worktree-helper", build=initial_repository):
        initial_repository(repo.parent)

    def run(*args):
        return run_child(
            ["/bin/bash", str(HELPER), "--repo", "pivan", "--harness-root", str(workspace),
             "--repo-path", str(repo), "--root", str(root), "--base", "main",
             "--no-fetch", *map(str, args)], cwd=workspace, env=env,
        )

    return repo, root, git, run, env


def test_scrubbed_seed_builder_finishes_maintenance_synchronously(fixture):
    _, _, git, _, _ = fixture
    for option in ("gc.autoDetach", "maintenance.autoDetach"):
        assert git("config", "--type=bool", "--get", option).stdout.strip() == "false"


def test_dry_run_absolute_spaced_path_and_default_branch_prefix(fixture):
    _, root, _, run, _ = fixture
    result = run("--dry-run", "--task", "T1009-helper")
    assert result.returncode == 0, result.stderr
    assert "Feature branch: t1009-helper" in result.stdout
    assert str(root / "pivan/t1009-helper") in result.stdout
    assert "worktree add -b t1009-helper" in result.stdout
    assert "git -C" in result.stdout
    assert not root.exists()


def test_allocation_writes_no_spotlight_marker(fixture):
    _, root, git, run, _ = fixture
    result = run("--task", "T1009-helper")
    assert result.returncode == 0, result.stderr
    worktree = root / "pivan/t1009-helper"
    assert str(worktree) in git("worktree", "list", "--porcelain").stdout
    assert sorted(path.name for path in root.iterdir()) == ["pivan"]
    assert sorted(path.name for path in (root / "pivan").iterdir()) == ["t1009-helper"]


def fixture_cli(workspace):
    import shutil
    package = workspace.parent / "fixture harness package"
    if not package.exists():
        shutil.copytree(ROOT / "tools/pivan-harness", package,
                        ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
        cli = package / "cli.py"
        cli.write_text(cli.read_text().replace(
            "COMMANDS = {\n", "COMMANDS = {\n    'fixture-task-worktree': 'agent/rh-task-worktree.sh',\n", 1))
    return package / "cli.py"


def test_supported_cli_worktree_records_real_git_without_mutating_primary(fixture):
    repo, root, git, _, env = fixture
    workspace = repo.parent.parent
    (workspace / "AGENTS.md").write_text("# Fixture workspace\n")
    (workspace / "README.md").write_text("# Fixture workspace\n")
    (workspace / "epics").mkdir()
    before = (git("rev-parse", "HEAD").stdout, (repo / ".git/index").read_bytes())
    result = cli(fixture_cli(workspace), "--workspace", workspace,
                 "fixture-task-worktree", "--harness-root", workspace, "--repo-path", repo,
                 "--root", root, "--base", "main", "--no-fetch", "--task", "T1406-recording",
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
        admin = subprocess.check_output(["git", "-C", str(target), "rev-parse", "--absolute-git-dir"], env=env, text=True).strip()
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


@pytest.mark.parametrize("choice,expected", [((), "e0001-t0208-owner"), (("--branch-prefix", "chosen-"), "chosen-t0208-owner"), (("--branch", "custom/old"), "custom/old")])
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


def test_explicit_root_overrides_environment(fixture, tmp_path):
    _, default, git, run, env = fixture
    explicit = tmp_path / "explicit worktrees"
    unused = tmp_path / "unused env root"
    env["PIVAN_WORKTREE_ROOT"] = str(unused)
    result = run("--task", "T1009-helper", "--root", explicit)
    assert result.returncode == 0, result.stderr
    target = explicit / "pivan/t1009-helper"
    assert target.is_dir()
    inventory = git("worktree", "list", "--porcelain").stdout.splitlines()
    assert f"worktree {target.resolve()}" in inventory
    assert "branch refs/heads/t1009-helper" in inventory
    assert not unused.exists() and not default.exists()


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
    assert git("show-ref", "--heads").stdout.count("t1009-dirty") == 0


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
    result = run("--list-leftovers")
    assert result.returncode == 0, result.stderr
    assert "PRESERVE registered: " + registered.name in result.stdout
    assert "LEFTOVER no-git: " + stale.name in result.stdout
    assert "PRESERVE has-git: " + preserved.name in result.stdout
    assert "SUMMARY preserved=2 leftovers=1 deleted=0 skipped=0" in result.stdout
    assert all(path.exists() for path in (registered, stale, preserved))


def test_delete_leftovers_option_is_removed(leftovers):
    parent, registered, stale, preserved, run = leftovers
    for option in ("--delete-leftovers", "--worktree-root"):
        result = run(option, str(parent)) if option == "--worktree-root" else run(option)
        assert result.returncode != 0
    assert all(path.exists() for path in (registered, stale, preserved))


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
    for extra in ([], [], ["--check"]):
        result = run("--branch", "t1354-smoke", *extra)
        assert result.returncode == 0, result.stderr
        assert "task-state=2" in result.stderr
        assert "generated-summary=3" in result.stderr
        assert "untracked=1" in result.stderr
        assert primary_snapshot(repo, git) == before
    worktree = root / "pivan/t1354-smoke"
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


@pytest.mark.parametrize("updated, staged", [
    pytest.param(task_index(75, "🟡 In progress"), True, id="staged-progress"),
    pytest.param(task_index(25, "🔴 Blocked — ⛔ E0001/T0001"), False, id="unstaged-status"),
    pytest.param(ORIGINAL + format_task_index_row("T0020-new", "T0020", make_progress_bar(0), "🟡 Not started") + "\n",
                 False, id="unstaged-add"),
    pytest.param(EMPTY_INDEX, True, id="staged-remove"),
])
def test_generated_index_setup(fixture, updated, staged):
    repo, root, git, run, env = fixture
    operational_workspace(repo, git)
    write_raw(repo / INDEX, updated)
    if staged:
        git("add", INDEX)
    before = primary_snapshot(repo, git)
    result = run("--branch", "generated-index")
    assert result.returncode == 0, result.stderr
    assert "generated-summary=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    feature = root / "pivan/generated-index"
    assert repo_git(feature, "rev-parse", "HEAD", env=env).stdout == before[0]
    assert (feature / INDEX).read_text() == ORIGINAL


@pytest.mark.parametrize("committed, staged, working", [
    pytest.param(ORIGINAL, DONE.replace("T0019-fixture", "T0020-fixture"), DONE, id="staged-malformed"),
    pytest.param(ORIGINAL, DONE, DONE.replace("[fixture]", "[wrong]"), id="unstaged-malformed"),
    pytest.param(ORIGINAL, DONE + "Human note\n", ORIGINAL, id="mixed-staged-inverse"),
    pytest.param(ORIGINAL, DONE, DONE + "Human note\n", id="mixed-working"),
    pytest.param(EMPTY_INDEX, EMPTY_INDEX, DONE, id="no-generated-baseline"),
])
def test_index_requires_generated_changes_on_both_sides_of_staging(fixture, committed, staged, working):
    repo, root, git, run, _ = fixture
    operational_workspace(repo, git, committed)
    write_raw(repo / INDEX, staged)
    git("add", INDEX)
    write_raw(repo / INDEX, working)
    before = primary_snapshot(repo, git)
    result = run("--branch", "unsafe-index")
    assert result.returncode != 0 and "tracked-unclassified=1" in result.stderr
    assert primary_snapshot(repo, git) == before
    assert not root.exists()


@pytest.mark.parametrize("name", ["README.md", INDEX, "epics/E0010-fixture/epic.md"])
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


@pytest.mark.parametrize("kind", ["direct-root", "aliased-root", "target-symlink", "foreign-target"])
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
    assert result.returncode != 0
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
         "--harness-root", str(repo), "--repo-path", str(repo), "--root", str(root),
         "--base", "main", "--no-fetch", "--branch", "t1354-workspace"],
        env=env, text=True, capture_output=True)
    assert result.returncode == 0, result.stderr
    assert primary_snapshot(repo, git) == before
    assert not (root / "pivan/t1354-workspace/epics/E0010-fixture/content").exists()
