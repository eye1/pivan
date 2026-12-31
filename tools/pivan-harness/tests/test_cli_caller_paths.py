from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from agent.harness_kit import (
    build_task, build_workspace, cli as invoke, git, isolated_env, repository_record, run,
)
from caller_paths import resolve_relative

PACKAGE = Path(__file__).resolve().parents[1]
CLI = PACKAGE / "cli.py"
TASK_NAME = "T0001-fixture"
EPIC = "E0005-pivan"


@pytest.fixture(autouse=True)
def home(tmp_path, monkeypatch):
    monkeypatch.setenv("HOME", str(tmp_path / "home"))


@pytest.fixture
def world(tmp_path):
    ws = tmp_path / "workspace"
    build_workspace(ws, EPIC)
    task = ws / "epics" / EPIC / TASK_NAME
    build_task(task, status="🟡 In progress")
    return ws, task


def harness(ws, *args, cwd, **options):
    return invoke(CLI, "--workspace", ws, *args, cwd=cwd, env=isolated_env(), **options)


def test_checklist_verify_list_and_check_from_task_folder(world):
    ws, task = world
    verified = harness(ws, "checklist", "verify", "checklist.md", cwd=task)
    assert verified.returncode == 0, verified.stderr
    listed = harness(ws, "checklist", "list", "checklist.md", cwd=task)
    assert listed.returncode == 0 and "1/1" in listed.stdout, listed.stderr
    checked = harness(ws, "checklist", "check", "checklist.md", "1/1", cwd=task)
    assert checked.returncode == 0, checked.stderr
    assert "- [x]" in (task / "checklist.md").read_text()


def test_trace_append_from_task_folder_and_body_file(world):
    ws, task = world
    (task / "body.txt").write_text("- from a body file\n")
    result = harness(ws, "trace", "append", "trace.md", "--bullet", "caller relative", cwd=task)
    assert result.returncode == 0, result.stderr
    result = harness(ws, "trace", "append", "trace.md", "--body-file", "body.txt", cwd=task)
    assert result.returncode == 0, result.stderr
    text = (task / "trace.md").read_text()
    assert "- caller relative" in text and "- from a body file" in text


def test_workspace_relative_path_still_works_from_workspace_root(world):
    ws, task = world
    rel = f"epics/{EPIC}/{TASK_NAME}/checklist.md"
    assert harness(ws, "checklist", "verify", rel, cwd=ws).returncode == 0
    from_elsewhere = harness(ws, "checklist", "verify", rel, cwd=task)
    assert from_elsewhere.returncode == 0, from_elsewhere.stderr


def test_caller_wins_when_both_exist(world):
    ws, task = world
    (ws / "checklist.md").write_text("not a checklist\n")
    assert harness(ws, "checklist", "verify", "checklist.md", cwd=task).returncode == 0
    assert harness(ws, "checklist", "verify", "checklist.md", cwd=ws).returncode == 1


def test_missing_path_error_names_resolved_caller_path(world):
    ws, task = world
    result = harness(ws, "checklist", "verify", "nope.md", cwd=task)
    assert result.returncode == 1 and str(task / "nope.md") in result.stderr
    trace = harness(ws, "trace", "append", "missing/trace.md", "--bullet", "x", cwd=task)
    assert trace.returncode == 1 and str(task / "missing" / "trace.md") in trace.stderr


def test_absolute_paths_are_unchanged(world, tmp_path):
    ws, task = world
    result = harness(ws, "checklist", "verify", task / "checklist.md", cwd=tmp_path)
    assert result.returncode == 0, result.stderr


def test_directory_commands_accept_caller_relative_task(world):
    ws, task = world
    epic = task.parent
    lint = harness(ws, "plan-checklist-lint", ".", cwd=task)
    assert lint.returncode == 0, lint.stderr
    values = harness(ws, "kanban-classification-values", ".", "--json", cwd=epic)
    assert values.returncode == 0, values.stderr
    assert json.loads(values.stdout)["workType"]


def test_kanban_transition_and_lock_from_task_folder(world):
    ws, task = world
    moved = harness(ws, "kanban-transition", ".", "--bookkeeping", "--next-action", "keep going", "--evidence", "caller-relative", cwd=task)
    assert moved.returncode == 0, moved.stderr + moved.stdout
    assert "keep going" in (task / "kanban.json").read_text()
    locked = harness(ws, "lock", ".lock", cwd=task)
    assert locked.returncode == 0, locked.stderr
    assert (task / ".lock").is_file()


def test_task_create_session_input_relative_to_caller(world, tmp_path):
    ws, _ = world
    folder = ws / "artifacts" / "E0005" / "idea"
    folder.mkdir(parents=True)
    (folder / "task-create-request.json").write_text(json.dumps({"epicId": "E0005", "idea": "x"}))
    env = isolated_env({"PIVAN_TASK_START_CHANNEL": str(tmp_path / "no-channel")})
    missing = invoke(CLI, "--workspace", ws, "task-create-session", "--input", "absent.json", cwd=folder, env=env)
    assert missing.returncode == 1 and str(folder / "absent.json") in missing.stdout
    observe = ["--request-id", "f" * 32, "--observe"]
    present = invoke(CLI, "--workspace", ws, "task-create-session", "--input", "task-create-request.json", *observe, cwd=folder, env=env)
    stdin = run([sys.executable, CLI, "--workspace", ws, "task-create-session", "--input", "-", *observe], cwd=folder,
                env=env, input=(folder / "task-create-request.json").read_text())
    assert present.json == json.loads(stdin.stdout)
    assert present.json["status"] == "rejected" and "creator channel" in present.json["message"]


def test_inherited_invoker_directory_does_not_leak_into_dispatch(world, tmp_path):
    ws, task = world
    elsewhere = tmp_path / "elsewhere"
    elsewhere.mkdir()
    (elsewhere / "checklist.md").write_text("not a checklist\n")
    env = isolated_env({"PIVAN_INVOKER_CWD": str(elsewhere)})
    result = invoke(CLI, "--workspace", ws, "checklist", "verify", "checklist.md", cwd=task, env=env)
    assert result.returncode == 0, result.stderr


def test_resolver_unit_rules(tmp_path):
    caller, workspace = tmp_path / "caller", tmp_path / "ws"
    (caller / "sub").mkdir(parents=True)
    (workspace / "only-ws").mkdir(parents=True)
    (workspace / "only-ws" / "f.md").write_text("x")
    assert resolve_relative("only-ws/f.md", caller, workspace) == workspace / "only-ws/f.md"
    assert resolve_relative("sub/new.md", caller, workspace) == caller / "sub/new.md"
    assert resolve_relative("../caller/sub", caller, workspace) == caller / "sub"
    assert resolve_relative("nothing.md", caller, workspace) == caller / "nothing.md"
    assert resolve_relative(str(workspace), caller, workspace) == workspace
    (caller / "only-ws").mkdir()
    (caller / "only-ws" / "f.md").write_text("y")
    assert resolve_relative("only-ws/f.md", caller, workspace) == caller / "only-ws/f.md"
    (workspace / "to-create").mkdir()
    assert resolve_relative("to-create/new.md", caller, workspace) == caller / "to-create/new.md"
    assert resolve_relative("to-create/new.md", caller, workspace, for_creation=True) == workspace / "to-create/new.md"
    (caller / "linked").symlink_to(workspace / "to-create", target_is_directory=True)
    assert resolve_relative("linked/../only-ws/f.md", caller, workspace) == caller / "linked/../only-ws/f.md"


def test_first_decision_log_append_uses_existing_caller_parent(world):
    ws, task = world
    result = harness(ws, "trace", "append", "decisions.md", "--bullet", "first entry", cwd=task.parent)
    assert result.returncode == 0, result.stderr
    assert "- first entry" in (task.parent / "decisions.md").read_text()
    assert not (ws / "decisions.md").exists()


@pytest.mark.parametrize("args,expected", [
    (("repo-catalog", "verify", "repos.json"), ""),
    (("kanban-json-validate", "T0001-fixture/kanban.json"), "files: 1"),
    (("task-scratch", "path", "T0001-fixture"), "scratch.noindex/E0005/T0001"),
    (("task-start", "T0001-fixture"), "No request was published"),
    (("task-finalize", "T0001-fixture", "--dry-run"), "RESULT: needs-operator"),
    (("task-reopen", "T0001-fixture", "--dry-run", "--reason", "fixture", "--item", "fixture"), "In-progress task"),
    (("task-source-setup", "T0001-fixture", "--repo-path", "."), "requires explicit --repo"),
])
def test_existing_epic_relative_targets_reach_command(world, args, expected):
    ws, task = world
    relative = harness(ws, *args, cwd=task.parent)
    absolute_args = [str(task.parent / arg) if arg in {"T0001-fixture", "T0001-fixture/kanban.json", "repos.json", "."}
                     else arg for arg in args]
    absolute = harness(ws, *absolute_args, cwd=ws)
    assert (relative.returncode, relative.stdout, relative.stderr) == (absolute.returncode, absolute.stdout, absolute.stderr)
    assert expected in relative.stdout + relative.stderr
    if args[0] == "repo-catalog":
        assert relative.returncode == 0


def test_pr_state_commands_use_caller_relative_kanban_path(world):
    ws, task = world
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["repositories"] = [repository_record("fixture", feature="fixture-branch")]
    (task / "kanban.json").write_text(json.dumps(metadata))
    url = "https://github.com/example/fixture/pull/42"
    recorded = harness(ws, "kanban-pr-record", "kanban.json", "--pr-url", url, "--pr-state", "OPEN", cwd=task)
    assert recorded.returncode == 0, recorded.stderr
    cleared = harness(ws, "kanban-pr-disposition", "kanban.json", "--repo", "fixture", "--pr-number", "42", "--clear", cwd=task)
    assert cleared.returncode == 0, cleared.stderr
    assert json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"][0]["url"] == url


def test_local_scanner_uses_session_file_in_callers_directory(world):
    ws, task = world
    (task / "session.jsonl").write_text('{"type":"session","id":"fixture"}\n')
    result = harness(ws, "pi-session-friction-scan", "--session-file", "session.jsonl", "--no-friction-files", "--min-tools", "0", cwd=task)
    assert result.returncode == 0, result.stderr


def test_source_and_screenshot_arguments_in_smoke_evidence(world):
    ws, task = world
    source = task / "fixture-source"
    source.mkdir()
    git(source, "init", "-q", "-b", "main")
    git(source, "-c", "user.name=Tester", "-c", "user.email=test@example.test", "commit", "--allow-empty", "-qm", "fixture")
    (source / "screenshot.png").write_bytes(b"not an image")
    result = harness(ws, "smoke-evidence", "--source-worktree", "fixture-source", "--task", "T0001", "--task-path", ".",
                     "--label", "fixture", "--analysis", "fixture", "--screenshot", "fixture-source/screenshot.png", "--dry-run", cwd=task)
    assert result.returncode == 1 and "invalid/oversized screenshot" in result.stderr, result.stderr


def test_delivery_commands_report_missing_caller_paths_without_contacting_provider(world):
    ws, task = world
    wait = harness(ws, "task-ci-wait", "--repository", "example/fixture", "--base", "main", "--pr", "1",
                   "--head", "f" * 40, "--task", "not-a-task", cwd=task)
    assert wait.json["outcome"] == "unknown-scope"
    assert str(task / "not-a-task") in wait.json["reason"]
    merge = harness(ws, "task-pr-merge", "--repo", "no-checkout", "--pr", "1", "--head", "f" * 40,
                    "--squash", cwd=task)
    assert merge.json["merge"]["status"] == "not-merged"
    assert str(task / "no-checkout") in merge.json["merge"]["reason"]


def test_create_epic_loads_caller_relative_sections(world):
    ws, task = world
    git(ws, "init", "-qb", "main")
    git(ws, "config", "user.name", "Tester")
    (task / "goal.md").write_text("Fixture goal.\n")
    result = harness(ws, "create-epic", "new-epic", "--title", "Fixture", "--kind", "initiative",
                     "--goal-file", "goal.md", "--why-file", "missing.md", "--scope-file", "scope.md", cwd=task)
    assert result.returncode == 1 and str(task / "missing.md") in result.stderr, result.stderr


def test_create_task_stub_uses_a_caller_relative_epic(world):
    ws, task = world
    result = harness(ws, "create-task-stub", ".", "fixture", "--title", "Fixture",
                     "--work-type", "fix", "--area", "fixture", cwd=task.parent)
    assert result.returncode == 1 and "git" in result.stderr.lower(), result.stderr


def test_bootstrap_paths_are_caller_relative(world):
    ws, task = world
    result = harness(ws, "bootstrap", "--gui-path", "fixture-source", "--app-path", "Fixture.app", cwd=task)
    assert f"GUI source path:    {task / 'fixture-source'}" in result.stdout
    assert f"Installed GUI app:  {task / 'Fixture.app'}" in result.stdout
