from __future__ import annotations

import json
import os
import subprocess
import sys
from pathlib import Path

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
  branch=$(printf '%s' "$task" | tr '[:upper:]' '[:lower:]')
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


def run_setup(ws: Path, task: Path, env: dict[str, str], *args: str):
    return subprocess.run(
        [sys.executable, str(CLI), "--workspace", str(ws), "task-source-setup", str(task), *args],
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
    task.joinpath("kanban.json").write_text(
        json.dumps(
            {
                "schemaVersion": 1,
                "modeType": "Dispatcher-managed",
                "autonomyLevel": "A3",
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
            }
        )
        + "\n",
        encoding="utf-8",
    )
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
    assert (ws / "tmp/E0005/T0825" / "source-worktree").resolve(strict=True) == worktree.resolve(strict=True)
    assert (ws / "tmp/E0005/T0825" / "source-worktrees" / "ai-garmin-connect-trainer").resolve(strict=True) == worktree.resolve(strict=True)
    assert args_path.read_text(encoding="utf-8").strip() == (
        "repo=ai-garmin-connect-trainer "
        "task=T0825-model-proof-task-source-setup "
        "branch=t0825-model-proof-task-source-setup base=origin/main"
    )
    kanban = json.loads(task.joinpath("kanban.json").read_text(encoding="utf-8"))
    assert kanban["repositories"] == [
        {
            "name": "ai-garmin-connect-trainer",
            "baseBranch": "origin/main",
            "featureBranch": "t0825-model-proof-task-source-setup",
            "deployTarget": None,
            "pullRequests": [],
        }
    ]
    trace = task.joinpath("trace.md").read_text(encoding="utf-8")
    assert "Task source setup" in trace
    assert "Source setup resolved repo ai-garmin-connect-trainer" in trace
    assert f"root scratch default alias {ws}/tmp/E0005/T0825/source-worktree created alias" in trace
    assert f"named alias {ws}/tmp/E0005/T0825/source-worktrees/ai-garmin-connect-trainer created alias" in trace


def test_task_source_setup_is_idempotent_for_existing_alias_and_preserves_prs(tmp_path: Path):
    ws, task = workspace(
        tmp_path / "workspace",
        repos_md="| **Repo** | `pivan` |\n",
    )
    worktree = tmp_path / "worktree"
    worktree.mkdir()
    (ws / "tmp/E0005/T0825").mkdir(parents=True)
    (ws / "tmp/E0005/T0825" / "source-worktree").symlink_to(worktree, target_is_directory=True)
    task.joinpath("kanban.json").write_text(
        json.dumps(
            {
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
                "repositories": [
                    {
                        "name": "pivan",
                        "baseBranch": "old",
                        "featureBranch": "old",
                        "deployTarget": "local",
                        "pullRequests": [
                            {"number": 7, "url": "https://github.com/eye1/pivan/pull/7", "state": "OPEN", "ci": None, "taskLink": None}
                        ],
                    }
                ],
                "guardrails": [],
                "handoffNextAction": None,
                "handoffResumePrompt": None,
                "handoffEvidence": None,
                "transitions": [],
                "pushback": None,
                "scheduler": None,
                "warnings": [],
                "historicalExecutionEvidence": [],
            }
        )
        + "\n",
        encoding="utf-8",
    )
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
    task.joinpath("kanban.json").write_text(
        json.dumps(
            {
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
                "repositories": [
                    {
                        "name": "pivan",
                        "baseBranch": "origin/main",
                        "featureBranch": "pivan-branch",
                        "deployTarget": None,
                        "pullRequests": [],
                    }
                ],
                "guardrails": [],
                "handoffNextAction": None,
                "handoffResumePrompt": None,
                "handoffEvidence": None,
                "transitions": [],
                "pushback": None,
                "scheduler": None,
                "warnings": [],
                "historicalExecutionEvidence": [],
            }
        )
        + "\n",
        encoding="utf-8",
    )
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
