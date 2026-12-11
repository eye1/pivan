from copy import deepcopy
import fcntl
import shlex
import shutil
import json
import os
import subprocess
import sys

import pytest

from test_rh_task_finalize import HARNESS_ROOT, make_workspace, mod


@pytest.fixture
def completion_task(tmp_path):
    task = make_workspace(tmp_path)
    (tmp_path / ".agents" / "skills").mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(tmp_path)], check=True)
    subprocess.run(["git", "-C", str(tmp_path), "config", "user.name", "tester"], check=True)
    return tmp_path, task


def public_finalize(workspace, task, *arguments, synthetic_channels=None):
    env = {key: value for key, value in os.environ.items()
           if key not in {"PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL",
                          "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_PATH"}}
    env.update(synthetic_channels or {})
    return subprocess.run(
        [sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"), str(HARNESS_ROOT),
         "--workspace", str(workspace), "task-finalize", str(task), *arguments],
        cwd=workspace, env=env, capture_output=True, text=True, timeout=30,
    )


def snapshot(task):
    return {path.name: path.read_bytes() for path in task.iterdir() if path.is_file()}


@pytest.mark.parametrize("observation", [
    "absent-report", "malformed-report", "malformed-selector",
    "unchecked-work", "failed-test", "open-pr", "pending-human-review",
])
def test_explicit_completion_preserves_accepted_observations(completion_task, observation):
    workspace, task = completion_task
    metadata = json.loads((task / "kanban.json").read_text())
    arguments = ["--close-authorized"]
    if observation == "malformed-report":
        (task / "terminal-evidence.json").write_bytes(b'{"original": broken report\n')
    elif observation == "malformed-selector":
        (task / "terminal-readiness.json").write_bytes(b'{"original": unsupported selector\n')
    elif observation == "unchecked-work":
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace("[x] Fixture", "[ ] Fixture"))
    elif observation == "failed-test":
        metadata["handoffEvidence"] = "Local validation failed; operator accepts lifecycle completion with repair still outstanding."
    elif observation == "pending-human-review":
        metadata["hitlGates"]["reviewPr"] = True
        metadata["handoffEvidence"] = "Human review remains pending, not a validation failure; explicit lifecycle disposition only."
    elif observation == "open-pr":
        saved = {"number": 12, "url": "https://github.com/fixture/repo/pull/12",
                 "state": "open", "ci": "unknown", "taskLink": str(task)}
        metadata["repositories"] = [{"name": "repo", "baseBranch": "main",
                                     "featureBranch": "feature", "deployTarget": None,
                                     "pullRequests": [saved]}]
        metadata["handoffNextAction"] = "PR remains open; separately authorized delivery is still outstanding."
        pr = workspace / "pr.json"
        pr.write_text(json.dumps({"number": 12, "url": saved["url"], "state": "OPEN",
                                 "headRefName": "feature", "headRefOid": "a" * 40,
                                 "baseRefName": "main", "statusCheckRollup": []}))
        arguments.extend(["--pr-json", str(pr)])
    (task / "kanban.json").write_text(json.dumps(metadata))
    before = snapshot(task)
    result = public_finalize(workspace, task, *arguments)
    assert result.returncode == 0, result.stdout + result.stderr
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    after = json.loads((task / "kanban.json").read_text())
    assert after["currentLane"] == "Done"
    assert after["substate"] == "Complete"
    assert after["scheduler"] == metadata["scheduler"]
    for key in ("repositories", "hitlGates", "guardrails", "historicalExecutionEvidence"):
        assert after[key] == metadata[key]
    for name in ("terminal-evidence.json", "terminal-readiness.json"):
        if name in before:
            assert (task / name).read_bytes() == before[name]
        else:
            assert not (task / name).exists()
    if observation == "unchecked-work":
        assert "[ ] Fixture work complete." in (task / "checklist.md").read_text()
    if observation == "open-pr":
        assert after["handoffNextAction"] == metadata["handoffNextAction"]
    assert "tester" in json.dumps(after["transitions"]) + result.stdout


@pytest.mark.parametrize("worker", ["queued", "preflight", "starting", "running", "pausing", "stopping", "handoff-writing"])
@pytest.mark.parametrize("already_done", [False, True])
def test_lifecycle_writer_settles_active_worker_without_inventing_an_outcome(completion_task, worker, already_done):
    _, task = completion_task
    path = task / "kanban.json"
    if already_done:
        mod.set_kanban_done(path)
    metadata = json.loads(path.read_text())
    metadata["scheduler"].update(runState=worker, lastOutcome="Original worker observation", extra={"kept": True})
    metadata["ownerSession"] = "legacy-owner"
    original = deepcopy(metadata["scheduler"])
    entry = {"field": "scheduler", "value": original,
             "reason": "Active worker observation retained at task closure; not a worker outcome."}
    if already_done:
        metadata["historicalExecutionEvidence"].append(entry)
    path.write_text(json.dumps(metadata))

    assert mod.set_kanban_done(path)
    after = json.loads(path.read_text())
    assert after["scheduler"] == {**original, "runState": "idle"}
    assert after["ownerSession"] is None
    assert after["historicalExecutionEvidence"].count(entry) == 1
    assert mod.task_completion.close_delta_only(metadata, after)
    assert not mod.task_completion.close_delta_only(metadata, {**after, "ownerSession": "different-owner"})
    assert not mod.task_completion.close_delta_only(metadata, {**after, "scheduler": {**after["scheduler"], "stopRequested": True}})
    persisted = path.read_bytes()
    assert not mod.set_kanban_done(path)
    assert path.read_bytes() == persisted


@pytest.mark.parametrize("worker", ["idle", "succeeded", "failed", "blocked", "needs-operator", "timeout", "cancelled", None, "no-scheduler"])
def test_lifecycle_writer_keeps_non_active_worker_observations(completion_task, worker):
    _, task = completion_task
    path = task / "kanban.json"
    metadata = json.loads(path.read_text())
    if worker == "no-scheduler":
        del metadata["scheduler"]
    else:
        metadata["scheduler"].update(runState=worker, lastOutcome="Original worker observation")
    metadata["ownerSession"] = "legacy-owner"
    path.write_text(json.dumps(metadata))
    mod.set_kanban_done(path)
    after = json.loads(path.read_text())
    assert ("scheduler" in after) == ("scheduler" in metadata)
    assert json.dumps(after.get("scheduler"), ensure_ascii=False) == json.dumps(metadata.get("scheduler"), ensure_ascii=False)
    assert after["ownerSession"] is None
    assert after["historicalExecutionEvidence"] == metadata["historicalExecutionEvidence"]


def test_refused_close_without_attribution_authority_is_byte_exact(completion_task):
    workspace, task = completion_task
    before = snapshot(task)
    result = public_finalize(workspace, task)
    assert result.returncode != 0
    assert snapshot(task) == before


def test_foreign_owner_cannot_mutate_completion(completion_task):
    workspace, task = completion_task
    lock = task / ".lock"
    lock.write_text(json.dumps({"owner": "another-worker", "started": "2026-10-07T08:00:00Z"}))
    before = snapshot(task)
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode != 0
    assert "owned by another-worker" in result.stdout + result.stderr
    assert snapshot(task) == before


@pytest.mark.parametrize("ending", ["\n", "", "\n\n## Outputs\n\n- [x] fixture output\n"])
@pytest.mark.parametrize("judgment", [None, "Accepted   despite\n  pending work"])
def test_public_completion_creates_notes_after_last_section(completion_task, ending, judgment):
    workspace, task = completion_task
    checklist = task / "checklist.md"
    original = checklist.read_text().split("\n\n## Notes\n", 1)[0] + ending
    original = original.replace("**Epic:** E9999-fixture", "**Epic:** E9999-fixture\n**Created at:** 2026-01-01T00:00:00Z")
    checklist.write_text(original)
    before = json.loads((task / "kanban.json").read_text())
    args = ["--close-authorized"] + (["--judgment", judgment] if judgment else [])
    result = public_finalize(workspace, task, *args)
    assert result.returncode == 0, result.stdout + result.stderr
    text = checklist.read_text()
    assert text.count("## Notes\n") == 1
    assert text.index("## Notes\n") > text.index("### Phase 1")
    if "## Outputs" in original:
        assert text.index("## Notes\n") > text.index("## Outputs")
    expected = "Task completion accepted by tester."
    if judgment:
        expected += " Judgment: Accepted despite pending work"
    assert text.endswith(expected + "\n")
    assert json.loads((task / "kanban.json").read_text())["scheduler"] == before["scheduler"]
    verify = subprocess.run([sys.executable, str(HARNESS_ROOT / "runtime/agent/rh-checklist.py"),
                             "verify", str(checklist)], capture_output=True, text=True)
    assert verify.returncode == 0, verify.stdout + verify.stderr
    if ending == "\n" and judgment is None:
        env = {key: value for key, value in os.environ.items()
               if key not in {"PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL",
                              "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_PATH"}}
        validation = subprocess.run([sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"),
                                     str(HARNESS_ROOT), "--workspace", str(workspace), "validate-harness",
                                     "--scope", str(task)], cwd=workspace, env=env,
                                    capture_output=True, text=True, timeout=60)
        assert validation.returncode == 0, validation.stdout + validation.stderr
    closed = checklist.read_bytes()
    repeated = public_finalize(workspace, task, "--close-authorized", "--judgment", "Different judgment")
    assert repeated.returncode == 0, repeated.stdout + repeated.stderr
    assert checklist.read_bytes() == closed


@pytest.mark.parametrize("notes", ["", "Existing notes.  \n\n", "Existing notes without final newline"])
def test_public_completion_preserves_existing_notes_bytes(completion_task, notes):
    workspace, task = completion_task
    checklist = task / "checklist.md"
    prefix = checklist.read_text().split("## Notes\n", 1)[0]
    checklist.write_text(prefix + "## Notes\n" + notes)
    result = public_finalize(workspace, task, "--close-authorized")
    assert result.returncode == 0, result.stdout + result.stderr
    text = checklist.read_text()
    assert text.count("## Notes\n") == 1
    assert ("## Notes\n" + notes) in text
    assert text.endswith("Task completion accepted by tester.\n")
    verify = subprocess.run([sys.executable, str(HARNESS_ROOT / "runtime/agent/rh-checklist.py"),
                             "verify", str(checklist)], capture_output=True, text=True)
    assert verify.returncode == 0, verify.stdout + verify.stderr


def test_repeated_completion_does_not_duplicate_lifecycle_effects(completion_task):
    workspace, task = completion_task
    first = public_finalize(workspace, task, "--close-authorized")
    assert first.returncode == 0, first.stdout + first.stderr
    before = snapshot(task)
    second = public_finalize(workspace, task, "--close-authorized")
    assert second.returncode == 0, second.stdout + second.stderr
    assert snapshot(task) == before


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
    env = {k: v for k, v in os.environ.items() if k not in {
        "PIVAN_TASK_START_CHANNEL", "PIVAN_TASK_SUCCESSOR_CHANNEL", "PIVAN_TASK_CREATED_CHANNEL", "PIVAN_TASK_PATH"}}
    def invoke(command, *args):
        return subprocess.run([sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"),
                               str(package), "--workspace", str(workspace), command, str(task), *args], cwd=workspace, env=env,
                              capture_output=True, text=True, timeout=30)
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
        assert saved["handoffEvidence"].startswith(before["handoffEvidence"])
        assert saved["transitions"][-1]["reason"].startswith("bookkeeping — ")
        assert saved["transitions"][-1]["fromLane"] == saved["transitions"][-1]["toLane"] == "Done"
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
    assert mod.set_checklist_done(checklist, actor="first caller", judgment="Original close judgment.")
    before = checklist.read_bytes()
    closed_at, _ = mod.fact(before.decode("utf-8"))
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
    assert "RESULT: finalized" in result.stdout
    after = json.loads((task / "kanban.json").read_text())
    assert after["currentLane"] == "Done" and after["substate"] == "Complete"
    assert after["handoffNextAction"] == (metadata["handoffNextAction"] if next_action is None else next_action)
    assert after["transitions"][-1].get("nextAction") == next_action
    assert mod.task_completion.close_delta_only(metadata, after)
    assert not mod.task_completion.close_delta_only(metadata, {**after, "handoffNextAction": "A later correction."})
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
    assert "Lifecycle written this invocation: no" in recovered.stdout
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


def test_failed_tail_reports_persisted_completion_not_failed_lifecycle(completion_task):
    workspace, task = completion_task
    (task.parent / "INDEX.md").write_text("# Broken index\n")
    result = public_finalize(workspace, task, "--close-authorized")
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert (task / ".lock").exists()
    assert "RESULT: failed" not in result.stdout
    assert "partial" in result.stdout.lower() or "persisted" in result.stdout.lower()
