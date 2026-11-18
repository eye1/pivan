from __future__ import annotations

import json
import os
import runpy
import stat
import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[4]
CLI = ROOT / "tools" / "pivan-harness" / "cli.py"


def workspace(root: Path, *, repos_md: str) -> tuple[Path, Path]:
    (root / "epics" / "E0005-pivan" / "T0825-model-proof-task-source-setup").mkdir(parents=True)
    (root / "AGENTS.md").write_text("# rules\n", encoding="utf-8")
    (root / "README.md").write_text("# tasks\n", encoding="utf-8")
    epic = root / "epics" / "E0005-pivan"
    epic.joinpath("repos.md").write_text(repos_md, encoding="utf-8")
    task = epic / "T0825-model-proof-task-source-setup"
    task.joinpath("checklist.md").write_text("# Task\n\n## Status: 🟡 In progress\n", encoding="utf-8")
    task.joinpath("trace.md").write_text("# Trace\n", encoding="utf-8")
    return root, task


def fake_worktree_helper(path: Path) -> Path:
    helper = path / "fake-task-worktree.sh"
    helper.write_text(
        """#!/usr/bin/env bash
set -eu
printf '%s\\0' "$@" > "$FAKE_ARGS_PATH.argv"
repo=""
task=""
branch=""
base="origin/main"
while [ $# -gt 0 ]; do
  case "$1" in
    --repo) repo="$2"; shift ;;
    --task) task="$2"; shift ;;
    --branch) branch="$2"; shift ;;
    --base) base="$2"; shift ;;
  esac
  shift
done
if [ -z "$branch" ]; then
  branch=$(printf '%s-%s' "$(basename "$(dirname "$task")" | cut -c 1-5)" "$(basename "$task")" | tr '[:upper:]' '[:lower:]')
fi
mkdir -p "$FAKE_WORKTREE_PATH"
printf '%s\n' "Pivan task worktree ready."
printf '%s\n' "  Branch:        $branch"
printf '%s\n' "  Base:          $base (abc1234)"
printf '%s\n' "  Worktree:      $FAKE_WORKTREE_PATH"
printf '%s\n' "  HEAD:          abc1234"
printf '%s\n' "repo=$repo task=$task branch=$branch base=$base" > "$FAKE_ARGS_PATH"
""",
        encoding="utf-8",
    )
    return helper


def write_kanban(task: Path, **overrides):
    metadata = {
        "schemaVersion": 1,
        "modeType": None,
        "autonomyLevel": None,
        "ownerSession": None,
        "lastUpdated": None,
        "allowedActions": [],
        "forbiddenActions": [],
        "timeBudget": None,
        "stopConditions": [],
        "lanePersona": None,
        "hitlGates": None,
        "currentLane": "Coding",
        "substate": "Running",
        "returnCount": None,
        "targetReturnLane": None,
        "repositories": [],
        "guardrails": [],
        "handoffNextAction": None,
        "handoffResumePrompt": None,
        "handoffEvidence": None,
        "transitions": [],
        "pushback": None,
        "scheduler": None,
        "warnings": [],
        "historicalExecutionEvidence": [],
        **overrides,
    }
    task.joinpath("kanban.json").write_text(json.dumps(metadata) + "\n", encoding="utf-8")


def run_setup(ws: Path, task: Path, env: dict[str, str], *args: str):
    return subprocess.run(
        [sys.executable, str(CLI.parent / "tests/fixtures/fixture_git_cli.py"), str(CLI.parent),
         "--workspace", str(ws), "task-source-setup", str(task), *args],
        cwd=ws,
        env=env,
        text=True,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        check=False,
    )


def test_task_source_setup_resolves_repo_creates_alias_and_updates_state(tmp_path: Path):
    ws, task = workspace(
        tmp_path / "workspace",
        repos_md="""# Repo catalog\n\n| | |\n|---|---|\n| **Repo** | `ai-garmin-connect-trainer` |\n""",
    )
    write_kanban(task, modeType="Dispatcher-managed", autonomyLevel="A3")
    worktree = tmp_path / "real worktree with spaces"
    args_path = tmp_path / "fake-args.txt"
    env = os.environ.copy()
    env.update(
        {
            "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
            "FAKE_WORKTREE_PATH": str(worktree),
            "FAKE_ARGS_PATH": str(args_path),
        }
    )

    result = run_setup(ws, task, env)

    assert result.returncode == 0, result.stderr
    assert "Pivan task source setup ready." in result.stdout
    assert "Repository: ai-garmin-connect-trainer" in result.stdout
    assert str(ws / 'tmp/E0005/T0825/source-worktrees/ai-garmin-connect-trainer') in result.stdout
    assert not (task / 'tmp').exists()
    assert stat.S_IMODE((ws / 'tmp/E0005/T0825').stat().st_mode) == 0o700
    assert (ws / "tmp/E0005/T0825" / "source-worktree").resolve(strict=True) == worktree.resolve(strict=True)
    assert (ws / "tmp/E0005/T0825" / "source-worktrees" / "ai-garmin-connect-trainer").resolve(strict=True) == worktree.resolve(strict=True)
    assert args_path.read_text(encoding="utf-8").strip() == (
        "repo=ai-garmin-connect-trainer "
        f"task={task} "
        "branch=e0005-t0825-model-proof-task-source-setup base=origin/main"
    )
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert kanban["repositories"] == [
        {
            "name": "ai-garmin-connect-trainer",
            "baseBranch": "origin/main",
            "featureBranch": "e0005-t0825-model-proof-task-source-setup",
            "deployTarget": None,
            "pullRequests": [],
        }
    ]
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert "Task source setup" in trace
    assert "Source setup resolved repo ai-garmin-connect-trainer" in trace
    assert f"root scratch default alias {ws}/tmp/E0005/T0825/source-worktree created alias" in trace
    assert f"named alias {ws}/tmp/E0005/T0825/source-worktrees/ai-garmin-connect-trainer created alias" in trace


COMPACT_ROW = (
    '| Source | `pivan`: '
    '`${PIVAN_REPOSITORIES_ROOT:-$HOME/Library/Application Support/com.pivan.app/repositories}/pivan` |\n'
)


@pytest.fixture
def catalog_parser(monkeypatch):
    agent = CLI.parent / "runtime/agent"
    monkeypatch.syspath_prepend(str(agent))
    return runpy.run_path(str(agent / "rh-task-source-setup.py"))["repos_from_catalog"]


@pytest.mark.parametrize("catalog,expected", [
    (COMPACT_ROW, ["pivan"]),
    ("  | Source\t| `another-repo.git` : `inert clone expression` |  \n", ["another-repo"]),
    ("| **Repo** | `legacy.git` |\n", ["legacy"]),
    (COMPACT_ROW * 2 + "| **Repo** | `pivan.git` |\n", ["pivan"]),
    ("| Source | `pivan.git`: `/clone` |\n" + COMPACT_ROW, ["pivan"]),
    (COMPACT_ROW + "| Source | `second`: `/not/read` |\n", ["pivan", "second"]),
    (COMPACT_ROW + "| **Repo** | `legacy` |\n", ["pivan", "legacy"]),
    ("```text\n" + COMPACT_ROW + "| **Repo** | `fake` |\n```\n" + COMPACT_ROW, ["pivan"]),
    ("~~~~markdown\n" + COMPACT_ROW + "~~~\n| **Repo** | `fake` |\n~~~~\n", []),
    ("```text\n" + COMPACT_ROW, []),
    ("Source: `pivan`: `/clone`\nhttps://example.com/pivan.git\n/clone/pivan\n", []),
    ("prose | Source | `pivan`: `/clone` |\n", []),
    ("prose | **Repo** | `pivan` |\n", []),
    ("    | Source | `pivan`: `/clone` |\n", []),
    ("| **Repo** | `pivan` trailing prose |\n", []),
    ("| Source | `/clone/pivan` |\n", []),
    ("| Source | `pivan` |\n", []),
    ("| Source | `pivan`: /clone |\n", []),
    ("| Source | `pivan`: `` |\n", []),
    ("| Source | `pivan`: `/clone` prose |\n", []),
    ("| Source | [pivan](/clone) |\n", []),
    (None, []),
])
def test_catalog_declarations(catalog_parser, tmp_path, catalog, expected):
    if catalog is not None:
        (tmp_path / "repos.md").write_text(catalog, encoding="utf-8")
    assert catalog_parser(tmp_path) == expected


@pytest.mark.parametrize("name", [
    "", " ", ".", "..", ".git", "../pivan", "a/b", "a\\b", "https://host/repo",
    "$HOME", "${REPO}", "$(touch sentinel)", "two names", "-option", "repo..name",
])
@pytest.mark.parametrize("row", ["| Source | `{name}`: `/clone` |\n", "| **Repo** | `{name}` |\n"])
def test_catalog_unsafe_names_are_not_inferred(catalog_parser, tmp_path, name, row):
    (tmp_path / "repos.md").write_text(row.format(name=name), encoding="utf-8")
    assert catalog_parser(tmp_path) == []


@pytest.mark.parametrize("explicit", [False, True])
@pytest.mark.parametrize("shell_clone", [False, True])
def test_compact_catalog_public_cli_success_and_override(tmp_path, explicit, shell_clone):
    # Exact current compact format and an executable-looking but inert clone cell.
    sentinel = tmp_path / "must-not-be-created"
    catalog = f"| Source | `pivan`: `$(touch {sentinel})` |\n" if shell_clone else COMPACT_ROW
    catalog += "| **Repo** | `decoy` |\n" if explicit else ""
    ws, task = workspace(tmp_path / "workspace", repos_md=catalog)
    write_kanban(task, autonomyLevel="A3", scheduler={"runId": "retained"})
    worktree = tmp_path / "compact worktree"
    args_path = tmp_path / "args"
    env = {**os.environ, "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
           "FAKE_WORKTREE_PATH": str(worktree), "FAKE_ARGS_PATH": str(args_path)}
    result = run_setup(ws, task, env, *(["--repo", "pivan.git"] if explicit else []))
    assert result.returncode == 0, result.stderr
    assert "Repository: pivan" in result.stdout
    assert not sentinel.exists()
    argv = Path(str(args_path) + ".argv").read_bytes().decode().split("\0")[:-1]
    assert argv == ["--repo", "pivan", "--harness-root", str(ws), "--base", "origin/main",
                    "--task", str(task)]
    scratch = ws / "tmp/E0005/T0825"
    for alias in (scratch / "source-worktree", scratch / "source-worktrees/pivan"):
        assert alias.resolve(strict=True) == worktree.resolve(strict=True)
    metadata = json.loads((task / "kanban.json").read_text())
    assert metadata["repositories"] == [{"name": "pivan", "baseBranch": "origin/main",
        "featureBranch": "e0005-t0825-model-proof-task-source-setup", "deployTarget": None, "pullRequests": []}]
    assert metadata["scheduler"] == {"runId": "retained"}
    assert metadata["autonomyLevel"] == "A3"
    assert "Source setup resolved repo pivan" in (task / "trace.md").read_text()


@pytest.mark.parametrize("catalog,diagnostic", [
    (COMPACT_ROW + "| Source | `second`: `/clone` |\n", "ambiguous"),
    (COMPACT_ROW + "| **Repo** | `second` |\n", "ambiguous"),
    ("| Source | `../pivan`: `/clone` |\n", "could not resolve"),
    ("| Source | `/clone/pivan` |\n", "could not resolve"),
    ("```\n" + COMPACT_ROW + "```\n", "could not resolve"),
    (None, "could not resolve"),
])
def test_catalog_refusal_does_not_mutate_state_or_aliases(tmp_path, catalog, diagnostic):
    ws, task = workspace(tmp_path / "workspace", repos_md=catalog or "")
    if catalog is None:
        (task.parent / "repos.md").unlink()
    write_kanban(task, autonomyLevel="A3", scheduler={"runId": "retained"})
    scratch = ws / "tmp/E0005/T0825"
    scratch.mkdir(parents=True)
    target = tmp_path / "retained worktree"
    target.mkdir()
    alias = scratch / "source-worktree"
    alias.symlink_to(target)
    sentinel = scratch / "sentinel"
    sentinel.write_bytes(b"retained")
    before = {p: (p.read_bytes(), preserved_entry_metadata(p)) for p in task.iterdir()}
    alias_before = preserved_entry_metadata(alias)
    scratch_before = sorted(scratch.iterdir())
    env = {**os.environ, "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
           "FAKE_WORKTREE_PATH": str(tmp_path / "unused"), "FAKE_ARGS_PATH": str(tmp_path / "args")}
    result = run_setup(ws, task, env)
    assert result.returncode == 1
    assert diagnostic in result.stderr and "pass --repo <name>" in result.stderr
    assert not (tmp_path / "args.argv").exists()
    assert not (tmp_path / "unused").exists()
    assert {p: (p.read_bytes(), preserved_entry_metadata(p)) for p in task.iterdir()} == before
    assert preserved_entry_metadata(alias) == alias_before and alias.readlink() == target
    assert sorted(scratch.iterdir()) == scratch_before and sentinel.read_bytes() == b"retained"


def preserved_entry_metadata(path: Path):
    status = path.lstat()
    # Resolving/reading an entry may update atime (notably Linux symlinks).
    # Still detect replacement, chmod/chown and content changes; targets are
    # asserted separately so this snapshot does not itself read the symlink.
    fields = (
        "st_dev", "st_ino", "st_mode", "st_nlink", "st_uid", "st_gid",
        "st_size", "st_mtime_ns", "st_ctime_ns",
    )
    return tuple(getattr(status, field) for field in fields)


@pytest.mark.parametrize("mode", [0o755, 0o700])
def test_task_source_setup_is_idempotent_for_existing_alias_and_preserves_prs(tmp_path: Path, mode):
    ws, task = workspace(
        tmp_path / "workspace",
        repos_md="| **Repo** | `pivan` |\n",
    )
    worktree = tmp_path / "worktree"
    worktree.mkdir()
    (ws / "tmp/E0005/T0825").mkdir(parents=True)
    scratch = ws / "tmp/E0005/T0825"
    scratch.chmod(mode)
    sentinel = scratch / "sentinel"
    sentinel.write_bytes(b"retained")
    alias = scratch / "source-worktree"
    alias.symlink_to(worktree, target_is_directory=True)
    # Make a legitimate read eligible to advance atime on relatime filesystems,
    # without depending on setup crossing a wall-clock second.
    os.utime(alias, ns=(1_000_000_000, alias.lstat().st_mtime_ns), follow_symlinks=False)
    before = scratch.stat(), preserved_entry_metadata(sentinel), preserved_entry_metadata(alias)
    write_kanban(task, repositories=[{
        "name": "pivan",
        "baseBranch": "old",
        "featureBranch": "custom-branch",
        "deployTarget": "local",
        "pullRequests": [
            {"number": 7, "url": "https://github.com/eye1/pivan/pull/7", "state": "OPEN", "ci": None, "taskLink": None}
        ],
    }])
    env = os.environ.copy()
    env.update(
        {
            "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
            "FAKE_WORKTREE_PATH": str(worktree),
            "FAKE_ARGS_PATH": str(tmp_path / "fake-args.txt"),
        }
    )

    result = run_setup(ws, task, env, "--branch", "custom-branch", "--base", "origin/dev")

    assert result.returncode == 0, result.stderr
    assert stat.S_IMODE(scratch.stat().st_mode) == mode
    assert scratch.stat().st_ino == before[0].st_ino
    assert preserved_entry_metadata(sentinel) == before[1] and sentinel.read_bytes() == b"retained"
    assert preserved_entry_metadata(alias) == before[2]
    assert alias.readlink() == worktree
    # Repeated setup must also preserve the now-existing named alias.
    named = scratch / "source-worktrees/pivan"
    os.utime(named, ns=(1_000_000_000, named.lstat().st_mtime_ns), follow_symlinks=False)
    named_before = preserved_entry_metadata(named)
    again = run_setup(ws, task, env, "--branch", "custom-branch", "--base", "origin/dev")
    assert again.returncode == 0, again.stderr
    assert preserved_entry_metadata(named) == named_before
    assert named.readlink() == worktree
    assert preserved_entry_metadata(alias) == before[2]
    assert preserved_entry_metadata(sentinel) == before[1] and sentinel.read_bytes() == b"retained"
    assert stat.S_IMODE(scratch.stat().st_mode) == mode
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert kanban["repositories"][0]["deployTarget"] == "local"
    assert kanban["repositories"][0]["pullRequests"][0]["number"] == 7
    assert kanban["repositories"][0]["baseBranch"] == "origin/dev"
    assert kanban["repositories"][0]["featureBranch"] == "custom-branch"
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert f"root scratch default alias {ws}/tmp/E0005/T0825/source-worktree reused existing alias" in trace
    assert f"named alias {ws}/tmp/E0005/T0825/source-worktrees/pivan created alias" in trace


def test_task_source_setup_adds_named_alias_without_repointing_existing_default_alias(tmp_path: Path):
    ws, task = workspace(
        tmp_path / "workspace",
        repos_md="""| **Repo** | `pivan` |\n| **Repo** | `pivan-workspace` |\n""",
    )
    first_worktree = tmp_path / "pivan-worktree"
    second_worktree = tmp_path / "workspace-worktree"
    first_worktree.mkdir()
    (ws / "tmp/E0005/T0825").mkdir(parents=True)
    (ws / "tmp/E0005/T0825" / "source-worktree").symlink_to(first_worktree, target_is_directory=True)
    write_kanban(task, repositories=[{
        "name": "pivan",
        "baseBranch": "origin/main",
        "featureBranch": "pivan-branch",
        "deployTarget": None,
        "pullRequests": [],
    }])
    env = os.environ.copy()
    env.update(
        {
            "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
            "FAKE_WORKTREE_PATH": str(second_worktree),
            "FAKE_ARGS_PATH": str(tmp_path / "fake-args.txt"),
        }
    )

    result = run_setup(ws, task, env, "--repo", "pivan-workspace")

    assert result.returncode == 0, result.stderr
    assert (ws / "tmp/E0005/T0825" / "source-worktree").resolve(strict=True) == first_worktree.resolve(strict=True)
    assert (ws / "tmp/E0005/T0825" / "source-worktrees" / "pivan-workspace").resolve(strict=True) == second_worktree.resolve(strict=True)
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert [repository["name"] for repository in kanban["repositories"]] == ["pivan", "pivan-workspace"]
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert "source-worktree left existing alias for another repo" in trace
    assert f"named alias {ws}/tmp/E0005/T0825/source-worktrees/pivan-workspace created alias" in trace


def test_task_source_setup_fails_closed_for_ambiguous_repos(tmp_path: Path):
    ws, task = workspace(
        tmp_path / "workspace",
        repos_md="""| **Repo** | `pivan` |\n| **Repo** | `ai-garmin-connect-trainer` |\n""",
    )
    env = os.environ.copy()
    env.update(
        {
            "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
            "FAKE_WORKTREE_PATH": str(tmp_path / "unused"),
            "FAKE_ARGS_PATH": str(tmp_path / "fake-args.txt"),
        }
    )

    result = run_setup(ws, task, env)

    assert result.returncode == 1
    assert "source repo is ambiguous" in result.stderr
    assert "pass --repo <name>" in result.stderr
    assert not (tmp_path / "fake-args.txt").exists()


@pytest.mark.parametrize("catalog", ["unsupported catalog format\n", None,
    COMPACT_ROW + "| **Repo** | `decoy` |\n"])
def test_explicit_primary_delegates_exact_argv_and_preserves_controls(tmp_path, catalog):
    ws, task = workspace(tmp_path / "workspace", repos_md=catalog or "")
    if catalog is None:
        (task.parent / "repos.md").unlink()
    primary = tmp_path / "authorized primary's (雪) checkout"
    worktree = tmp_path / "feature worktree"
    first = tmp_path / "other repo worktree"
    first.mkdir()
    scratch = ws / "tmp/E0005/T0825"
    scratch.mkdir(parents=True)
    (scratch / "source-worktree").symlink_to(first, target_is_directory=True)
    write_kanban(task, autonomyLevel="A3", hitlGates={"reviewPr": True},
                 scheduler={"runId": "retained"}, transitions=[{"reason": "retained"}],
                 repositories=[{"name": "selected", "baseBranch": "old", "featureBranch": "task/explicit",
                                "deployTarget": "local", "pullRequests": [{"number": 7}]}])
    before = json.loads((task / "kanban.json").read_text())
    args_path = tmp_path / "args"
    env = {**os.environ, "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
           "FAKE_WORKTREE_PATH": str(worktree), "FAKE_ARGS_PATH": str(args_path)}
    for _ in range(2):
        result = run_setup(ws, task, env, "--repo", "selected", "--repo-path", str(primary),
                           "--branch", "task/explicit", "--base", "origin/dev")
        assert result.returncode == 0, result.stderr
        argv = Path(str(args_path) + ".argv").read_bytes().decode().split("\0")[:-1]
        assert argv == ["--repo", "selected", "--harness-root", str(ws), "--base", "origin/dev",
                        "--repo-path", str(primary), "--task", str(task), "--branch", "task/explicit"]
        assert (scratch / "source-worktree").resolve() == first
        assert (scratch / "source-worktrees/selected").resolve() == worktree
        after = json.loads((task / "kanban.json").read_text())
        for key in ("autonomyLevel", "hitlGates", "scheduler", "transitions"):
            assert after[key] == before[key]
        assert after["repositories"] == [{**before["repositories"][0],
                                          "baseBranch": "origin/dev", "featureBranch": "task/explicit"}]
    assert str(primary) in result.stdout
    assert str(primary) in (task / "trace.md").read_text()


@pytest.mark.parametrize("args,diagnostic", [
    (["--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", "", "--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", "   ", "--repo-path", "/absolute/primary"], "--repo-path requires explicit --repo"),
    (["--repo", ".git", "--repo-path", "/absolute/primary"], "--repo must be nonempty"),
    (["--repo", "pivan", "--repo-path", ""], "--repo-path must be a nonempty absolute path"),
    (["--repo", "pivan", "--repo-path", "relative/primary"], "--repo-path must be a nonempty absolute path"),
])
def test_explicit_primary_invalid_arguments_preserve_metadata_and_aliases(tmp_path, args, diagnostic):
    ws, task = workspace(tmp_path / "workspace", repos_md="| **Repo** | `pivan` |\n")
    write_kanban(task)
    before = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()
    env = {**os.environ, "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
           "FAKE_WORKTREE_PATH": str(tmp_path / "unused"), "FAKE_ARGS_PATH": str(tmp_path / "args")}
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0
    assert diagnostic in result.stderr
    assert "source setup ready" not in result.stdout
    assert not (tmp_path / "args.argv").exists()
    assert not (ws / "tmp/E0005/T0825/source-worktree").exists()
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()) == before


def test_explicit_primary_conflicting_named_alias_is_not_repointed(tmp_path):
    ws, task = workspace(tmp_path / "workspace", repos_md="")
    write_kanban(task)
    first = tmp_path / "original worktree"
    first.mkdir()
    aliases = ws / "tmp/E0005/T0825/source-worktrees"
    aliases.mkdir(parents=True)
    (aliases / "selected").symlink_to(first, target_is_directory=True)
    before = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()
    env = {**os.environ, "PIVAN_TASK_WORKTREE_HELPER": str(fake_worktree_helper(tmp_path)),
           "FAKE_WORKTREE_PATH": str(tmp_path / "different worktree"), "FAKE_ARGS_PATH": str(tmp_path / "args")}
    result = run_setup(ws, task, env, "--repo", "selected", "--repo-path", str(tmp_path / "primary"))
    assert result.returncode != 0
    assert "alias already points elsewhere" in result.stderr
    assert "source setup ready" not in result.stdout
    assert (aliases / "selected").resolve() == first
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes()) == before


@pytest.mark.parametrize("decoy", [False, True])
@pytest.mark.parametrize("initial_branch", [None, "t0825-old-source", "custom/no-task-token"])
def test_real_explicit_selected_workspace_primary_success_reuse_and_refusals(tmp_path, decoy, initial_branch):
    ws, task = workspace(tmp_path / "selected workspace's (雪)", repos_md="unsupported catalog\n")
    write_kanban(task, modeType="Dispatcher-managed", autonomyLevel="A3")
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("PIVAN_", "GIT_")) and key not in ("BASH_ENV", "ENV")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               PIVAN_REPOSITORIES_ROOT=str(tmp_path / "repositories"),
               PIVAN_WORKTREE_ROOT=str(tmp_path / "worktrees"))
    def git(*args):
        return subprocess.run(["git", "-C", str(ws), *map(str, args)], env=env,
                              text=True, capture_output=True, check=True)
    git("init", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    (ws / ".gitignore").write_text("tmp/\n.pivan/\n")
    (ws / "source.txt").write_text("selected primary source\n")
    git("add", ".")
    git("commit", "-qm", "base")
    origin = tmp_path / "origin.git"
    git("clone", "--bare", ws, origin)
    git("remote", "add", "origin", origin)
    if decoy:
        clone = tmp_path / "repositories/selected"
        clone.parent.mkdir()
        git("clone", origin, clone)
        (clone / "source.txt").write_text("decoy must not be selected\n")
    dirty = ws / "unrelated.bin"
    dirty.write_bytes(b"preserved\0\xff")
    before = (ws / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout
    args = ("--repo", "selected", "--repo-path", str(ws))
    expected_branch = initial_branch or "e0005-" + task.name.lower()
    for iteration in range(2):
        choice = ("--branch", initial_branch, "--base", "main") if iteration == 0 and initial_branch else ()
        result = run_setup(ws, task, env, *args, *choice)
        assert result.returncode == 0, result.stderr
        alias = ws / "tmp/E0005/T0825/source-worktrees/selected"
        assert alias.is_symlink()
        assert (ws / "tmp/E0005/T0825/source-worktree").resolve() == alias.resolve()
        assert (alias / "source.txt").read_text() == "selected primary source\n"
        assert not (alias / dirty.name).exists()
        assert ((ws / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout) == before
        assert dirty.read_bytes() == b"preserved\0\xff"
        assert git("branch", "--show-current").stdout.strip() == "main"
        metadata = json.loads((task / "kanban.json").read_text())
        assert metadata["repositories"][0]["name"] == "selected"
        assert metadata["repositories"][0]["featureBranch"] == expected_branch
        assert metadata["repositories"][0]["baseBranch"] == ("main" if initial_branch else "origin/main")
        if iteration == 0:
            metadata["repositories"][0]["pullRequests"] = [{"number": 7, "url": "https://github.com/example/selected/pull/7", "state": "OPEN", "ci": "pending", "taskLink": str(task)}]
            (task / "kanban.json").write_text(json.dumps(metadata))
            alias_identity = preserved_entry_metadata(alias)
        else:
            assert metadata["repositories"][0]["pullRequests"][0]["ci"] == "pending"
            assert preserved_entry_metadata(alias) == alias_identity
    retained = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)
    conflict = run_setup(ws, task, env, *args, "--branch", "competing-source")
    assert conflict.returncode == 0, conflict.stderr
    records = json.loads((task / "kanban.json").read_text())["repositories"]
    assert [row["featureBranch"] for row in records] == [expected_branch, "competing-source"]
    assert records[0]["pullRequests"][0]["number"] == 7
    assert os.readlink(alias) == retained[2]
    retained = (task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)
    non_git = tmp_path / "not a repository"
    non_git.mkdir()
    for primary in (tmp_path / "missing", non_git):
        result = run_setup(ws, task, env, "--repo", "selected", "--repo-path", str(primary))
        assert result.returncode != 0
        assert "task-worktree failed:" in result.stderr
        assert f"primary repo is not a git checkout: {primary}" in result.stderr
        assert "source setup ready" not in result.stdout
        assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained
    (ws / "source.txt").write_text("unsafe tracked edit\n")
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0 and "tracked-unclassified=1" in result.stderr
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained
    (ws / "source.txt").write_text("selected primary source\n")
    git("switch", "-c", "wrong-primary")
    result = run_setup(ws, task, env, *args)
    assert result.returncode != 0 and "primary" in result.stderr.lower()
    assert ((task / "kanban.json").read_bytes(), (task / "trace.md").read_bytes(), os.readlink(alias)) == retained


def test_real_source_setup_preserves_untracked_and_forwards_preflight_diagnostics(tmp_path):
    ws, task = workspace(tmp_path / "workspace", repos_md="| **Repo** | `pivan` |\n")
    write_kanban(task, modeType="Dispatcher-managed", autonomyLevel="A3")
    repo = tmp_path / "repositories/pivan"
    repo.mkdir(parents=True)
    env = {key: value for key, value in os.environ.items()
           if not key.startswith(("PIVAN_", "GIT_")) and key not in ("BASH_ENV", "ENV")}
    env.update(GIT_CONFIG_GLOBAL=os.devnull, GIT_CONFIG_NOSYSTEM="1",
               PIVAN_REPOSITORIES_ROOT=str(repo.parent),
               PIVAN_WORKTREE_ROOT=str(tmp_path / "worktrees"))
    def git(*args):
        return subprocess.run(["git", "-C", str(repo), *map(str, args)], env=env,
                              text=True, capture_output=True, check=True)
    git("init", "-b", "main")
    git("config", "user.name", "Fixture")
    git("config", "user.email", "fixture@example.invalid")
    (repo / "source.txt").write_text("committed source\n")
    git("add", ".")
    git("commit", "-qm", "base")
    origin = tmp_path / "origin.git"
    git("clone", "--bare", repo, origin)
    git("remote", "add", "origin", origin)
    dirty = repo / 'unrelated 雪 "quote"\tline\nend.bin'
    dirty.write_bytes(b"synthetic\x00\xff")
    before = ((repo / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout)
    result = run_setup(ws, task, env)
    assert result.returncode == 0, result.stderr
    assert "untracked=1" in result.stderr
    assert "committed base" in result.stderr
    assert "\\n" in result.stderr and "\\t" in result.stderr
    assert dirty.read_bytes() == b"synthetic\x00\xff"
    assert ((repo / ".git/index").read_bytes(), git("rev-parse", "HEAD").stdout) == before
    alias = ws / "tmp/E0005/T0825/source-worktrees/pivan"
    assert alias.is_symlink()
    assert not (alias / dirty.name).exists()
    assert git("branch", "--show-current").stdout.strip() == "main"
    assert json.loads((task / "kanban.json").read_text())["repositories"][0]["featureBranch"] == "e0005-" + task.name.lower()

    # A subsequent tracked ambiguity is actionable and cannot be hidden by setup.
    (repo / "source.txt").write_text("unclassified tracked edit\n")
    result = run_setup(ws, task, env)
    assert result.returncode != 0
    assert "task-worktree failed:" in result.stderr
    assert "tracked-unclassified=1" in result.stderr
    assert "source.txt" in result.stderr
    assert alias.is_symlink()  # preserve earlier partial/successful effects
