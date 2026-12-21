from copy import deepcopy
import json
import shlex
import sys

import pytest
from test_attributed_task_completion import completion_task, snapshot
from test_kanban_v1_extensions import fixture
from harness_kit import HARNESS_ROOT, cli, isolated_env, pull_request_record, repository_record, write_kanban
import kanban_writer as transition
from kanban_transition_rules import pull_request_recovery, repository_for_pull_request
import kanban_pr_record as recorder

URL = "https://github.com/eye1/pivan/pull/42"


def repository(name="pivan", branch="feature", pull_requests=None):
    if pull_requests is None:
        pull_requests = [{**pull_request_record(URL, state="OPEN", ci="failed"), "futureField": {"kept": True}}]
    return repository_record(name, feature=branch, pull_requests=pull_requests)


def seed(task, repositories=None):
    value = fixture()
    value["repositories"] = repositories if repositories is not None else [repository(), repository("other", None, [])]
    value.update(currentLane="Done", substate="Complete")
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("## Status: 🟡 In progress", "## Status: ✅ Done", 1))
    (task / ".lock").unlink(missing_ok=True)
    write_kanban(task, value)
    return value


def invoke(monkeypatch, workspace, *args):
    monkeypatch.setattr(sys, "argv", ["kanban-pr-record", *args])
    return recorder.main(str(workspace))


def run_cli(package, workspace, *args, env_extra=None):
    return cli(package / "cli.py", "--workspace", workspace, *args, env=isolated_env(env_extra), timeout=60)


def test_busy_board_preserves_pr_and_task(completion_task, monkeypatch):
    import git_mutation_lock as locks
    from harness_kit import FakeClock, held_writer
    workspace, task = completion_task
    seed(task)
    board = workspace / 'scratch.noindex/E9999/T0999'
    board.mkdir(parents=True, exist_ok=True)
    before = (task / 'kanban.json').read_bytes()
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    with held_writer(board), pytest.raises(SystemExit):
        invoke(monkeypatch, workspace, str(task), '--pr-url', URL, '--pr-state', 'MERGED')
    assert clock.now == 5
    assert (task / 'kanban.json').read_bytes() == before


def test_state_and_ci_patches_change_only_the_target_pr(completion_task, monkeypatch):
    workspace, task = completion_task
    value = seed(task)
    before = snapshot(task)
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "MERGED",
                  "--pr-ci", "success") == 0
    after = json.loads((task / "kanban.json").read_text())
    expected = deepcopy(value)
    expected["repositories"][0]["pullRequests"][0].update(
        state="MERGED", ci="success", taskLink=str(task))
    assert after == expected
    assert snapshot(task)["checklist.md"] == before["checklist.md"]
    assert snapshot(task).get(".lock") == before.get(".lock")


def test_ci_only_and_state_only_keep_other_saved_fields(completion_task, monkeypatch):
    workspace, task = completion_task
    seed(task)
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-ci", "success") == 0
    record = json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"][0]
    assert record == {"number": 42, "url": URL, "state": "OPEN", "ci": "success", "taskLink": str(task),
                      "futureField": {"kept": True}}
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "MERGED") == 0
    record = json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"][0]
    assert (record["state"], record["ci"]) == ("MERGED", "success")


def test_identical_patch_is_a_no_op(completion_task, monkeypatch):
    workspace, task = completion_task
    seed(task)
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "OPEN") == 0
    path = task / "kanban.json"
    before = path.read_bytes()
    original = path.stat()
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "OPEN") == 0
    assert path.read_bytes() == before
    after = path.stat()
    assert (after.st_ino, after.st_mtime_ns) == (original.st_ino, original.st_mtime_ns)


def test_operator_wording(completion_task, monkeypatch):
    workspace, task = completion_task
    value = seed(task)
    new_url = "https://github.com/eye1/pivan/pull/77"
    before = (task / "kanban.json").read_bytes()
    with pytest.raises(SystemExit) as refused:
        invoke(monkeypatch, workspace, str(task), "--pr-url", new_url)
    assert "a new PR record needs a state" in str(refused.value)
    assert (task / "kanban.json").read_bytes() == before
    assert invoke(monkeypatch, workspace, str(task), "--pr-url", new_url, "--pr-state", "OPEN") == 0
    expected = deepcopy(value)
    expected["repositories"][0]["pullRequests"].append(
        {"number": 77, "url": new_url, "state": "OPEN", "ci": None, "taskLink": str(task)})
    assert json.loads((task / "kanban.json").read_text()) == expected


@pytest.mark.parametrize("failure", ["ambiguous-row", "missing-row", "conflicting-identity",
                                     "non-canonical-url", "missing-kanban", "foreign-workspace"])
def test_refusals_leave_bytes_unchanged(completion_task, monkeypatch, failure):
    workspace, task = completion_task
    url = URL
    repositories = None
    if failure == "ambiguous-row":
        repositories = [repository(branch=None), repository(branch=None)]
    if failure == "missing-row":
        repositories = []
    if failure == "conflicting-identity":
        url = "https://github.com/other/pivan/pull/42"
    if failure == "non-canonical-url":
        url = "https://github.com/eye1/pivan/pull/42/files"
    seed(task, repositories)
    if failure == "missing-kanban":
        (task / "kanban.json").unlink()
    before = snapshot(task)
    target = workspace / "foreign" if failure == "foreign-workspace" else workspace
    if failure == "foreign-workspace":
        (workspace / "foreign").mkdir()
    with pytest.raises(SystemExit):
        invoke(monkeypatch, target, str(task), "--pr-url", url, "--pr-state", "MERGED")
    assert snapshot(task) == before


def test_stale_write_refuses_and_keeps_competing_bytes(completion_task, monkeypatch):
    workspace, task = completion_task
    seed(task)
    real_write = transition.write_metadata
    path = task / "kanban.json"
    competing = json.loads(path.read_text())
    competing["handoffNextAction"] = "written by a competing writer"
    competing_bytes = json.dumps(competing).encode()
    writes = []

    def competitor(target, metadata, **kwargs):
        writes.append(target)
        target.write_bytes(competing_bytes)
        return real_write(target, metadata, **kwargs)

    monkeypatch.setattr(transition, "write_metadata", competitor)
    with pytest.raises(SystemExit):
        invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "MERGED")
    assert writes == [path]
    assert path.read_bytes() == competing_bytes


def test_recovery_command_names_new_command_and_records_after_fix(completion_task, monkeypatch):
    workspace, task = completion_task
    seed(task, [repository(branch=None), repository(branch=None)])
    with pytest.raises(SystemExit):
        invoke(monkeypatch, workspace, str(task), "--pr-url", URL, "--pr-state", "MERGED")
    recovery = pull_request_recovery(task, {"number": 42, "url": URL, "state": "MERGED"}, None, None)
    command = shlex.split(recovery.split(": ", 1)[1].split("; add", 1)[0])
    assert command[:2] == ["pivan-harness", "kanban-pr-record"]
    seed(task)
    result = run_cli(HARNESS_ROOT, workspace, *command[1:])
    assert result.returncode == 0, result.stdout + result.stderr
    saved = json.loads((task / "kanban.json").read_text())["repositories"][0]["pullRequests"][0]
    assert saved["state"] == "MERGED"


def test_cli_dispatches_and_help_names_the_command():
    result = cli(HARNESS_ROOT / "cli.py", "help", "kanban-pr-record", timeout=60)
    assert result.returncode == 0, result.stderr
    assert "--pr-url" in result.stdout and "--pr-state" in result.stdout


@pytest.mark.parametrize("url, expected", [
    ("https://github.com/eye1/pivan/pull/7", 0),
    ("https://github.com/eye1/pivan-workspace/pull/8", 1),
])
def test_shared_branch_rows_resolve_by_pr_url_repository(url, expected):
    rows = [repository("eye1/pivan", "shared", []), repository("eye1/pivan-workspace", "shared", [])]
    metadata = {"repositories": rows}
    pr = {"url": url, "headRefName": "shared"}
    assert repository_for_pull_request(metadata, pr) is rows[expected]


@pytest.mark.parametrize("names", [("eye1/pivan", "eye1/pivan"), ("one", "two")])
def test_shared_branch_rows_without_a_unique_name_match_still_refuse(names):
    rows = [repository(name, "shared", []) for name in names]
    pr = {"url": "https://github.com/eye1/pivan/pull/7", "headRefName": "shared"}
    metadata = {"repositories": rows}
    before = json.dumps(metadata)
    with pytest.raises(ValueError):
        repository_for_pull_request(metadata, pr)
    assert json.dumps(metadata) == before
