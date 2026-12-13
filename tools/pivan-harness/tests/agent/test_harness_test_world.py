import json

import pytest

import checklist_rules
import kanban_validation
import repo_catalog
from harness_kit import (
    build_task, build_workspace, cli, fake_gh, pull_request_record, recorded_calls,
    repo_catalog_data, repository_record, run, saved_ci_record, scheduler_record, write_raw,
)
from task_index_rules import find_task_table_bounds


def test_workspace_and_review_task_use_the_real_validators(tmp_path):
    epic = build_workspace(tmp_path, catalog=repo_catalog_data("source", ci_expectations=[saved_ci_record("example/source")]))
    task = epic / "T0001-review"
    pr = pull_request_record("https://github.com/example/source/pull/42", state="merged", ci="success", task=task)
    build_task(task, status="🟡 In progress", lock_owner="tester", items=(("x", "Review change"), (" ", "Record result")),
               metadata=dict(currentLane="Review/PR", substate="Running", scheduler=scheduler_record(runState="running"),
                             repositories=[repository_record("source", feature="review", pull_requests=[pr])]))
    assert (tmp_path / "AGENTS.md").is_file() and (tmp_path / "README.md").is_file()
    assert (epic / "epic.md").is_file() and (task / "trace.md").is_file()
    assert repo_catalog.verify_file(epic / "repos.json") == []
    find_task_table_bounds((epic / "INDEX.md").read_text().splitlines())
    assert "[review](T0001-review/checklist.md)" in (epic / "INDEX.md").read_text()
    checklist = task / "checklist.md"
    assert checklist_rules.verify(checklist.read_text().splitlines(), checklist) == []
    path = task / "kanban.json"
    assert kanban_validation.run(path).warnings == ()
    assert json.loads(path.read_text())["repositories"][0]["pullRequests"] == [pr]


def test_invalid_task_is_not_silently_admitted(tmp_path):
    epic = build_workspace(tmp_path)
    task = epic / "T0001-invalid"
    with pytest.raises(ValueError, match="currentLane"):
        build_task(task, metadata={"currentLane": "Nonexistent"})
    path = write_raw(task / "kanban.json", '{"repositories": []}')
    with pytest.raises(ValueError, match="schema drift"):
        kanban_validation.run(path)


def test_runner_isolates_ambient_bindings_and_records_fake_provider_args(tmp_path, monkeypatch):
    for key in ("PIVAN_TASK_PATH", "PIVAN_WORKSPACE_ROOT", "BASH_ENV", "ENV"):
        monkeypatch.setenv(key, "ambient")
    probe = write_raw(tmp_path / "probe.py", "import json, os\nprint(json.dumps(dict(os.environ)))\n")
    env = cli(probe, cwd=tmp_path, workspace=tmp_path).json
    assert env["PIVAN_WORKSPACE_ROOT"] == str(tmp_path)
    assert env["PATH"] and not {"PIVAN_TASK_PATH", "BASH_ENV", "ENV"} & env.keys()
    log = tmp_path / "calls"
    fake = fake_gh(tmp_path / "bin", "printf '%s\\n' '{\"state\":\"OPEN\"}'\n", log)
    args = ["pr", "view", "branch with spaces", "--json", "state"]
    result = run([fake, *args], cwd=tmp_path, check=True)
    assert json.loads(result.stdout) == {"state": "OPEN"}
    assert recorded_calls(log) == [args]
