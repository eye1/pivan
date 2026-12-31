import fcntl
import shlex
import shutil
import json

import pytest

import task_completion
import task_finalize
from harness_kit import HARNESS_ROOT, build_task, cli, isolated_env, snapshot as snapshot
from task_closure import fact
from test_rh_task_finalize import make_workspace

FIXTURE_CLI = HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"


@pytest.fixture
def completion_task(tmp_path):
    task = make_workspace(tmp_path)
    (tmp_path / ".agents/skills").mkdir(parents=True)
    return tmp_path, task


def public_finalize(workspace, task, *arguments, synthetic_channels=None, env=None):
    return cli(FIXTURE_CLI, HARNESS_ROOT, "--workspace", workspace, "task-finalize", task, *arguments,
               cwd=workspace, env=isolated_env({**(synthetic_channels or {}), **(env or {})}), timeout=30)


def test_explicit_completion_preserves_accepted_observations(completion_task):
    workspace, task = completion_task
    board = task / "kanban.json"
    metadata = json.loads(board.read_text())
    metadata["handoffEvidence"] = "Local validation failed; human review remains pending."
    metadata["hitlGates"]["reviewPr"] = True
    metadata["handoffNextAction"] = "PR remains open; separately authorized delivery is still outstanding."
    saved = {"number": 12, "url": "https://github.com/fixture/repo/pull/12",
             "state": "open", "ci": "unknown", "taskLink": str(task)}
    metadata["repositories"] = [{"name": "repo", "baseBranch": "main", "featureBranch": "feature",
                                 "deployTarget": None, "pullRequests": [saved]}]
    board.write_text(json.dumps(metadata))
    pr = workspace / "pr.json"
    pr.write_text(json.dumps({**saved, "state": "OPEN"}))
    reports = {"terminal-evidence.json": b'{"original": broken report\n',
               "terminal-readiness.json": b'{"original": unsupported selector\n'}
    for name, raw in reports.items():
        (task / name).write_bytes(raw)

    result = task_finalize.finalize(task_finalize.resolve_context(task), close_authorized=True,
                                    current_owner="tester", pr_json=pr)
    assert (result.outcome, result.accepted_by) == ("finalized", "tester"), result.blockers
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    after = json.loads(board.read_text())
    assert task_completion.close_delta_only(metadata, after)
    assert after["handoffNextAction"] == metadata["handoffNextAction"]
    assert after["handoffEvidence"].startswith(metadata["handoffEvidence"])
    assert {name: (task / name).read_bytes() for name in reports} == reports


def test_public_completion_creates_verified_notes(completion_task):
    workspace, task = completion_task
    checklist = task / "checklist.md"
    original = checklist.read_text().split("\n\n## Notes\n", 1)[0] + "\n"
    checklist.write_text(original.replace("[x] Fixture", "[ ] Fixture"))
    before = json.loads((task / "kanban.json").read_text())
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode == 0, result.stdout + result.stderr
    lines = result.stdout.splitlines()
    assert lines[0] == "RESULT: finalized"
    assert [line for line in lines if line.startswith(("CHECKLIST:", "WARN:"))] == lines[-2:]
    assert lines[-2].startswith("CHECKLIST: 0/1 ticked; next 1/1")
    assert lines[-1].startswith("WARN: 1 checklist item(s) remain unchecked")
    text = checklist.read_text()
    assert "## Status: ✅ Done" in text and "[ ] Fixture work complete." in text
    assert text.count("## Notes\n") == 1
    assert text.index("## Notes\n") > text.index("### Phase 1")
    assert text.endswith("Task completion accepted by tester.\n")
    assert json.loads((task / "kanban.json").read_text())["scheduler"] == before["scheduler"]
    verify = cli(HARNESS_ROOT / "runtime/agent/rh-checklist.py", "verify", checklist)
    assert verify.returncode == 0, verify.stdout + verify.stderr
    validation = cli(FIXTURE_CLI, HARNESS_ROOT, "--workspace", workspace, "validate-harness", "--scope", task,
                     cwd=workspace, timeout=60)
    assert validation.returncode == 0, validation.stdout + validation.stderr
    closed = snapshot(task)
    repeated = public_finalize(workspace, task, "--close-authorized", "--judgment", "Different judgment")
    assert repeated.returncode == 0, repeated.stdout + repeated.stderr
    assert snapshot(task) == closed


def test_public_cancel_records_closure_without_completing_work(completion_task):
    workspace, task = completion_task
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("[x] Fixture", "[ ] Fixture"))
    dependent = task.parent / "T0998-dependent"
    build_task(dependent, status="🔴 Blocked", items=((" ", "Dependent work."),))
    blocked = dependent / "checklist.md"
    blocked.write_text(blocked.read_text().replace("## Status: 🔴 Blocked\n",
                        "## Status: 🔴 Blocked\n\nBlocked by: E9999/T0999 — prerequisite\n"))
    saved_dependent = blocked.read_bytes()
    board = task / "kanban.json"
    before = json.loads(board.read_text())
    before["successor"] = str(dependent.relative_to(workspace))
    board.write_text(json.dumps(before))

    original = snapshot(task)
    bypass = cli(FIXTURE_CLI, HARNESS_ROOT, "--workspace", workspace, "kanban-transition", task,
                 "--lane", "Cancelled", "--substate", "Cancelled", "--run-state", "idle",
                 "--next-action", "Nothing remains.", "--evidence", "Work withdrawn.", cwd=workspace)
    assert bypass.returncode != 0 and snapshot(task) == original

    args = ("--cancel", "--judgment", "Work withdrawn.", "--next-action", "Nothing remains.")
    unauthorized = public_finalize(workspace, task, *args)
    assert unauthorized.returncode == 2
    assert (task / ".lock").exists() and fact(checklist.read_text()) is None

    result = public_finalize(workspace, task, "--close-authorized", *args, env={
        "HOME": str(workspace), "PIVAN_REPOSITORIES_ROOT": str(workspace / "repositories"),
        "PIVAN_WORKTREE_ROOT": str(workspace / "worktrees"),
    })
    assert result.returncode == 0, result.stdout + result.stderr
    assert ("## Status: ❌ Cancelled" in checklist.read_text()
            and "[ ] Fixture work complete." in checklist.read_text())
    assert "Task cancellation accepted by tester. Judgment: Work withdrawn." in checklist.read_text()
    saved = json.loads(board.read_text())
    assert (saved["currentLane"], saved["substate"]) == ("Cancelled", "Cancelled")
    assert saved["scheduler"] == before["scheduler"]
    assert saved["successor"] == before["successor"]
    assert saved["handoffNextAction"] == "Nothing remains."
    assert saved["transitions"][-1]["at"] == fact(checklist.read_text())[0]
    assert blocked.read_bytes() == saved_dependent
    row = next(line for line in (task.parent / "INDEX.md").read_text().splitlines() if "T0999" in line)
    assert "❌ Cancelled" in row
    assert not (task / ".lock").exists()


@pytest.mark.parametrize("copied_package,worker", [(False, None), (True, "failed")])
def test_close_then_descriptive_bookkeeping_public_cli(completion_task, tmp_path, copied_package, worker):
    workspace, task = completion_task
    package = HARNESS_ROOT
    if copied_package:
        package = tmp_path / "copied package"
        shutil.copytree(HARNESS_ROOT, package, ignore=shutil.ignore_patterns("tests", "__pycache__", ".pytest_cache"))
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    if worker is None:
        metadata["scheduler"] = None
    else:
        metadata["scheduler"].update(runState=worker, pauseRequested=True, stopRequested=True,
                                     sessionCostUsd=0.4, lastOutcome="Original worker result")
    metadata["handoffNextAction"] = "Run the finalizer."
    metadata["ownerSession"] = "original-owner"
    metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature",
        "deployTarget": None, "pullRequests": [{"number": 12, "url": "https://github.com/fixture/repo/pull/12",
            "state": "open", "ci": "failure", "taskLink": str(task)}]}]
    metadata["successor"] = "epics/E9999-fixture/T0998-successor"
    path.write_text(json.dumps(metadata))
    def invoke(command, *args):
        return cli(FIXTURE_CLI, package, "--workspace", workspace, command, task, *args, cwd=workspace, timeout=30)
    closed = invoke("task-finalize", "--close-authorized", "--judgment", "Fixture lifecycle accepted.")
    assert closed.returncode == 0, closed.stdout + closed.stderr
    assert not (task / ".lock").exists()
    before = json.loads(path.read_text())
    assert "Task completion accepted by tester" in before["handoffEvidence"]
    assert before["handoffNextAction"] == "Run the finalizer."
    def protected_snapshot():
        return {str(p.relative_to(workspace)): (p.read_bytes(), p.stat().st_ino, p.stat().st_mtime_ns)
                for p in workspace.rglob("*") if p.is_file() and
                (p.parent == task or p.name in {"INDEX.md", "README.md", "epic.md"}) and p != path}
    protected = protected_snapshot()
    for flags in ([], ["--lane", "Done", "--substate", "Complete"]):
        result = invoke("kanban-transition", "--bookkeeping", "--next-action", "Native settlement only.",
                        "--evidence", "Descriptive update; original failures and open PR retained.", *flags)
        assert result.returncode == 0, result.stdout + result.stderr
        saved = json.loads(path.read_text())
        allowed = {"lastUpdated", "handoffNextAction", "handoffEvidence", "transitions"}
        assert {k: v for k, v in saved.items() if k not in allowed} == {k: v for k, v in before.items() if k not in allowed}
        assert saved["transitions"][:-1] == before["transitions"]
        assert saved["handoffEvidence"] == before["handoffEvidence"] + "\nDescriptive update; original failures and open PR retained."
        change = saved["transitions"][-1]
        assert (change["phase"], change["fromLane"], change["toLane"]) == (None, "Done", "Done")
        assert protected_snapshot() == protected
        assert not (task / ".lock").exists()
        before = saved
    for flags in (["--lane", "Coding"], ["--substate", "Done evidence pending"], ["--phase", "done"],
                  ["--run-state", "succeeded"], ["--last-outcome", "success"], ["--repo", "fixture"]):
        original = (path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns)
        refused = invoke("kanban-transition", "--bookkeeping", "--next-action", "No movement.", "--evidence", "Refuse.", *flags)
        assert refused.returncode != 0
        assert (path.read_bytes(), path.stat().st_ino, path.stat().st_mtime_ns) == original
        assert protected_snapshot() == protected


def test_public_finalize_next_action_retry(completion_task):
    workspace, task = completion_task
    action = "No remaining action."
    args = ["--close-authorized", "--next-action", action]
    closed = public_finalize(workspace, task, *args)
    assert closed.returncode == 0, closed.stdout + closed.stderr
    path = task / "kanban.json"
    path.write_text(json.dumps(json.loads(path.read_text())))
    before = snapshot(task)
    repeated = public_finalize(workspace, task, *args)
    assert repeated.returncode == 0, repeated.stdout + repeated.stderr
    assert snapshot(task) == before
    for flags in ([], ["--dry-run"]):
        conflict = public_finalize(workspace, task, "--close-authorized", "--next-action", action + " ", *flags)
        assert conflict.returncode == 3, conflict.stdout + conflict.stderr
        assert "RESULT: blocked" in conflict.stdout
        assert "Lifecycle preexisting: yes" in conflict.stdout
        assert "kanban-transition --bookkeeping" in conflict.stdout
        assert snapshot(task) == before


def test_public_finalize_next_action_recovers_missing_kanban_tail(completion_task):
    workspace, task = completion_task
    checklist = task / "checklist.md"
    assert task_finalize.set_checklist_closed(checklist, actor="first caller", judgment="Original close judgment.")
    before = checklist.read_bytes()
    closed_at, _ = fact(before.decode("utf-8"))
    action = "Reconcile the remaining accepted obligation."
    result = public_finalize(workspace, task, "--close-authorized", "--next-action", action)
    assert result.returncode == 0, result.stdout + result.stderr
    assert checklist.read_bytes() == before
    metadata = json.loads((task / "kanban.json").read_text())
    assert metadata["currentLane"] == "Done"
    assert metadata["handoffNextAction"] == action
    assert metadata["transitions"][-1]["at"] == closed_at
    assert "first caller" in metadata["handoffEvidence"]
    assert "Original close judgment." in metadata["handoffEvidence"]
    assert not (task / ".lock").exists()


@pytest.mark.parametrize("channels,worker,next_action", [
    ("start", "running", None),
    ("both", "failed", None),
    ("both", "running", "  Accepted follow-up — verify the report.\n  Owner: tester  "),
])
def test_public_finalize_large_history_original_binding(completion_task, channels, worker, next_action):
    from fixtures.task_completion_workspace import add_metadata_history
    wire = json.loads((HARNESS_ROOT / "tests/fixtures/task-successor-v1.json").read_text())
    workspace, task = completion_task
    target = task.parent / "T0998-successor"
    target.mkdir()
    channel = workspace / "synthetic-channel"
    channel.mkdir()
    metadata = add_metadata_history(task)
    metadata["scheduler"].update(runState=worker, piSessionPath="/synthetic/session.jsonl")
    metadata["futureField"] = {"retained": "original unknown field"}
    metadata["repositories"] = [{"name": "fixture", "baseBranch": "main", "featureBranch": "feature",
        "deployTarget": None, "pullRequests": [{"number": 12, "url": "https://github.com/fixture/repo/pull/12",
            "state": "open", "ci": "failure", "taskLink": str(task)}]}]
    metadata["historicalExecutionEvidence"] = [{"field": "lastOutcome", "value": "failure", "reason": "synthetic CI observation"}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    start_binding = {"schemaVersion": 1, "workspaceRoot": str(workspace), "rpcSessionId": "synthetic-rpc",
                     "taskPath": str(task), "runId": metadata["scheduler"]["runId"],
                     "sessionPath": metadata["scheduler"]["piSessionPath"]}
    successor_binding = {**wire["binding"], "workspaceRoot": str(workspace), "predecessor": str(task),
                         "successor": str(target), "runId": start_binding["runId"],
                         "sessionPath": start_binding["sessionPath"]}
    for key in ("predecessor", "successor"):
        info = (task if key == "predecessor" else target).stat()
        successor_binding[key + "Identity"] = f"{info.st_dev}:{info.st_ino}"
    env = {}
    publications = []
    if channels in {"start", "both"}:
        (channel / "start-context.json").write_text(json.dumps(start_binding))
        env["PIVAN_TASK_START_CHANNEL"] = str(channel)
        publications.append(("start-completion.json", start_binding))
    if channels in {"successor", "both"}:
        for name in ("context.json", "request.json"):
            (channel / name).write_text(json.dumps(successor_binding))
        env["PIVAN_TASK_SUCCESSOR_CHANNEL"] = str(channel)
        publications.append(("completion.json", successor_binding))
    args = ["--close-authorized"] + (["--next-action", next_action] if next_action is not None else [])
    result = public_finalize(workspace, task, *args, synthetic_channels=env)
    assert result.returncode == 0, result.stdout + result.stderr
    after = json.loads((task / "kanban.json").read_text())
    assert after["currentLane"] == "Done" and after["substate"] == "Complete"
    assert after["handoffNextAction"] == (metadata["handoffNextAction"] if next_action is None else next_action)
    assert after["transitions"][-1].get("nextAction") == next_action
    assert task_completion.close_delta_only(metadata, after)
    assert not task_completion.close_delta_only(metadata, {**after, "handoffNextAction": "A later correction."})
    for key in ("futureField", "repositories", "guardrails"):
        assert after[key] == metadata[key]
    if worker == "running":
        assert after["scheduler"] == {**metadata["scheduler"], "runState": "idle"}
        assert after["historicalExecutionEvidence"][:-1] == metadata["historicalExecutionEvidence"]
        assert after["historicalExecutionEvidence"][-1]["value"] == metadata["scheduler"]
    else:
        assert after["scheduler"] == metadata["scheduler"]
        assert after["historicalExecutionEvidence"] == metadata["historicalExecutionEvidence"]
    assert after["transitions"][:len(metadata["transitions"])] == metadata["transitions"]
    assert not (task / ".lock").exists()
    for name, binding in publications:
        assert json.loads((channel / name).read_text()) == binding
    original = {name: ((channel / name).read_bytes(), (channel / name).stat().st_ino) for name, _ in publications}
    repeated = public_finalize(workspace, task, *args, synthetic_channels=env)
    assert repeated.returncode == 0, repeated.stdout + repeated.stderr
    assert original == {name: ((channel / name).read_bytes(), (channel / name).stat().st_ino) for name, _ in publications}


@pytest.mark.parametrize("case", ["stop", "pause", "run", "session", "conflict", "dry-run", "foreign-lock", "overflow"])
def test_public_large_history_refusal_preserves_facts(completion_task, case):
    from fixtures.task_completion_workspace import add_metadata_history
    workspace, task = completion_task
    metadata = add_metadata_history(task)
    metadata["scheduler"].update(runState="failed", piSessionPath="/synthetic/original.jsonl")
    channel = workspace / "synthetic-channel"
    channel.mkdir()
    binding = {"schemaVersion": 1, "workspaceRoot": str(workspace), "rpcSessionId": "synthetic-rpc",
               "taskPath": str(task), "runId": metadata["scheduler"]["runId"],
               "sessionPath": metadata["scheduler"]["piSessionPath"]}
    if case in {"stop", "pause"}:
        metadata["scheduler"][case + "Requested"] = True
    elif case in {"run", "session"}:
        binding["runId" if case == "run" else "sessionPath"] = "foreign"
    elif case == "conflict":
        (channel / "start-completion.json").write_text(json.dumps({**binding, "runId": "foreign"}))
    elif case == "foreign-lock":
        (task / ".lock").write_text('{"owner":"another-worker"}')
    elif case == "overflow":
        metadata["futureField"] = "x" * 1048576
    (task / "kanban.json").write_text(json.dumps(metadata))
    (channel / "start-context.json").write_text(json.dumps(binding))
    protected = {p.name: p.read_bytes() for p in channel.iterdir()}
    before = snapshot(task)
    args = ["--close-authorized"] + (["--dry-run"] if case == "dry-run" else [])
    result = public_finalize(workspace, task, *args, synthetic_channels={"PIVAN_TASK_START_CHANNEL": str(channel)})
    assert {p.name: p.read_bytes() for p in channel.iterdir()} == protected
    if case in {"dry-run", "foreign-lock", "overflow"}:
        assert result.returncode == (0 if case == "dry-run" else 3), result.stdout + result.stderr
        assert snapshot(task) == before
    else:
        assert result.returncode == 2, result.stdout + result.stderr
        assert "RESULT: finalized-partial" in result.stdout
        assert not (task / ".lock").exists()
        after = json.loads((task / "kanban.json").read_text())
        assert after["currentLane"] == "Done" and after["substate"] == "Complete"
        assert after["scheduler"] == metadata["scheduler"]
        assert after["transitions"][:len(metadata["transitions"])] == metadata["transitions"]


@pytest.mark.parametrize("lock_name", ["remote-ci-operation.lock", "remote-ci-control.lock"])
def test_busy_enrollment_public_close_and_explicit_recovery(completion_task, lock_name):
    workspace, task = completion_task
    path = task / "kanban.json"
    before = json.loads(path.read_text())
    before["futureField"] = {"opaque": ["retain"]}
    before["stopConditions"] = ["hosted-ci"]
    path.write_text(json.dumps(before))
    pr = workspace / "merged-pr.json"
    pr.write_text(json.dumps({
        "number": 12, "url": "https://github.com/fixture/repo/pull/12", "state": "MERGED",
        "headRefName": "feature", "headRefOid": "a" * 40, "baseRefName": "main",
        "mergeCommit": {"oid": "b" * 40},
        "statusCheckRollup": [{"name": "tests", "workflowName": "CI"}],
    }))
    channel = workspace / "synthetic-channel"
    channel.mkdir()
    binding = {"schemaVersion": 1, "workspaceRoot": str(workspace), "rpcSessionId": "synthetic-rpc",
               "taskPath": str(task), "runId": before["scheduler"]["runId"], "sessionPath": "/synthetic/session.jsonl"}
    before["scheduler"]["piSessionPath"] = binding["sessionPath"]
    path.write_text(json.dumps(before))
    (channel / "start-context.json").write_text(json.dumps(binding))
    env = {"PIVAN_TASK_START_CHANNEL": str(channel)}
    scratch = workspace / "scratch.noindex/E9999/T0999"
    scratch.mkdir(parents=True, exist_ok=True)
    lock = scratch / lock_name
    with lock.open("a+") as holder:
        fcntl.flock(holder, fcntl.LOCK_EX | fcntl.LOCK_NB)
        inode = lock.stat().st_ino
        result = public_finalize(workspace, task, "--close-authorized", "--pr-json", str(pr), synthetic_channels=env)
        assert result.returncode == 2, result.stdout + result.stderr
        assert "RESULT: finalized-partial" in result.stdout
        assert "Pending/refused tail: remote-CI enrollment" in result.stdout
        assert "remote CI enrollment busy" in result.stdout
        assert "Traceback" not in result.stdout + result.stderr
        assert "holder releases" in result.stdout and "current" in result.stdout
        recovery = f"pivan-harness task-finalize {shlex.quote(str(task))} --close-authorized --pr-json {shlex.quote(str(pr))}"
        assert recovery in result.stdout
        closed = (task / "checklist.md").read_bytes()
        after = json.loads(path.read_text())
        assert "remoteCi" not in after
        assert (task / ".lock").exists()
        assert lock.stat().st_ino == inode
        assert not (channel / "start-completion.json").exists()
    for key in ("scheduler", "hitlGates", "repositories", "futureField", "historicalExecutionEvidence"):
        assert after[key] == before[key]
    assert after["currentLane"] == "Done" and after["substate"] == "Complete"
    recovered = public_finalize(workspace, task, "--close-authorized", "--pr-json", str(pr), synthetic_channels=env)
    assert recovered.returncode == 0, recovered.stdout + recovered.stderr
    assert "Lifecycle preexisting: yes" in recovered.stdout
    assert (task / "checklist.md").read_bytes() == closed
    assert not (task / ".lock").exists()
    saved = json.loads(path.read_text())
    assert len(saved["remoteCi"]["activeRequests"]) == 1
    assert saved["remoteCi"]["activeRequests"][0]["kind"] == "base"
    assert saved["remoteCi"]["activeRequests"][0]["state"] == "pending"
    assert saved["remoteCi"]["runHistory"] == []
    assert saved["transitions"] == after["transitions"]
    publication = channel / "start-completion.json"
    original = (publication.read_bytes(), publication.stat().st_ino)
    repeated = public_finalize(workspace, task, "--close-authorized", "--pr-json", str(pr), synthetic_channels=env)
    assert repeated.returncode == 0, repeated.stdout + repeated.stderr
    assert json.loads(path.read_text()) == saved
    assert (task / "checklist.md").read_bytes() == closed
    assert (publication.read_bytes(), publication.stat().st_ino) == original
    assert lock.stat().st_ino == inode
