"""Original-attempt model observations: native-bound exact history, real Git recovery."""
import fcntl
import json
import os
from pathlib import Path
from unittest import mock

import pytest

from test_rh_create_task_stub import create_stub, git, init_repo_with_remote, load_stub_module, run


def history(ws, model="actual/model", *, extra=()):
    provider, identity = model.split("/", 1)
    return [
        {"type": "session", "id": "header", "cwd": str(ws)},
        {"type": "model_change", "id": "selected", "parentId": None, "provider": "requested", "modelId": "override"},
        {"type": "message", "id": "assistant", "parentId": "selected", "message": {"role": "assistant", "provider": provider, "model": identity}},
        *extra,
    ]


def guided_context(root, ws):
    channel = root / "origin-model-test"
    channel.mkdir()
    session = root / f"guided-create-{channel.name}.jsonl"
    context = {"schemaVersion": 1, "origin": channel.name, "workspaceRoot": str(ws), "sessionPath": str(session)}
    (channel / "context.json").write_text(json.dumps(context))
    (channel / "planner-history.json").write_text(json.dumps(context))
    owner = (channel / "owner.lock").open("w")
    fcntl.flock(owner, fcntl.LOCK_EX | fcntl.LOCK_NB)
    session.write_text("".join(json.dumps(entry) + "\n" for entry in history(ws)))
    return channel, session, owner


def snapshot(stub, ws, channel):
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.dict(os.environ, {"PIVAN_TASK_CREATED_CHANNEL": str(channel)}):
        return stub.publication_planner_model()


@pytest.mark.parametrize("model", ["default/actual", "override/applied", "fallback/actual", "p/model.v2+(preview)/variant:latest"])
def test_actual_assistant_beats_requested_or_settings(tmp_path, model):
    channel, session, owner = guided_context(tmp_path, tmp_path)
    session.write_text("".join(json.dumps(entry) + "\n" for entry in history(tmp_path, model)))
    with mock.patch.dict(os.environ, {"PI_MODEL": "false/requested", "PIVAN_MODEL": "false/default"}):
        assert snapshot(load_stub_module(), tmp_path, channel) == model


def test_current_branch_model_switch_not_foreign_branch(tmp_path):
    channel, session, owner = guided_context(tmp_path, tmp_path)
    entries = history(tmp_path, extra=[
        {"type": "model_change", "id": "switch", "parentId": "assistant", "provider": "p", "modelId": "switched"},
        {"type": "model_change", "id": "foreign", "parentId": "assistant", "provider": "foreign", "modelId": "other"},
        {"type": "session_info", "id": "leaf", "parentId": "switch", "name": "ordinary name"},
    ])
    session.write_text("".join(json.dumps(entry) + "\n" for entry in entries))
    assert snapshot(load_stub_module(), tmp_path, channel) == "p/switched"


@pytest.mark.parametrize("damage", ["workspace", "origin", "session", "header", "symlink", "parent-symlink", "context-symlink", "partial", "missing-parent", "cycle", "duplicate", "requested-only", "invalid-model", "malformed", "inactive", "unbound", "invalidated"])
def test_unavailable_foreign_or_incomplete_evidence_is_unknown(tmp_path, damage):
    channel, session, owner = guided_context(tmp_path, tmp_path)
    context_path = channel / "context.json"
    context = json.loads(context_path.read_text())
    entries = history(tmp_path)
    if damage in {"workspace", "origin", "session"}:
        context[{"workspace": "workspaceRoot", "origin": "origin", "session": "sessionPath"}[damage]] = "foreign"
        context_path.write_text(json.dumps(context))
    elif damage == "header":
        entries[0]["cwd"] = "/foreign"
    elif damage == "symlink":
        real = tmp_path / "other.jsonl"
        session.rename(real)
        session.symlink_to(real)
    elif damage == "parent-symlink":
        link = tmp_path / "link"
        link.symlink_to(tmp_path, target_is_directory=True)
        context["sessionPath"] = str(link / session.name)
        context_path.write_text(json.dumps(context))
    elif damage == "context-symlink":
        real = tmp_path / "other-context.json"
        context_path.rename(real)
        context_path.symlink_to(real)
    elif damage == "partial":
        session.write_text(session.read_text().rstrip("\n"))
    elif damage == "missing-parent":
        entries[-1]["parentId"] = "missing"
    elif damage == "cycle":
        entries[-1]["parentId"] = "assistant"
    elif damage == "duplicate":
        entries.append(entries[-1])
    elif damage == "requested-only":
        entries.pop()
    elif damage == "invalid-model":
        entries[-1]["message"]["model"] = "not an identity"
    elif damage == "malformed":
        session.write_text("not json\n")
    elif damage == "inactive":
        owner.close()
    elif damage in {"unbound", "invalidated"}:
        (channel / "planner-history.json").unlink()
    if damage in {"header", "missing-parent", "cycle", "duplicate", "requested-only", "invalid-model"}:
        session.write_text("".join(json.dumps(entry) + "\n" for entry in entries))
    assert snapshot(load_stub_module(), tmp_path, channel) is None


def test_standalone_has_no_ambient_provenance():
    with mock.patch.dict(os.environ, {}, clear=True):
        assert load_stub_module().publication_planner_model() is None


def test_retries_reuse_exact_snapshot_before_later_model_switch():
    stub = load_stub_module()
    recovery = stub.PushFailed(base_sha="old", reservation={"task_id": "T0001"}, commit_sha="original", push=stub.CommandResult([], 1, "", "moved"))
    with mock.patch.object(stub, "ensure_on_main"), \
         mock.patch.object(stub, "creator_name_from_git_config", return_value="Test"), \
         mock.patch.object(stub, "publication_planner_model", side_effect=["p/original", "p/later"]) as capture, \
         mock.patch.object(stub, "publish_once", side_effect=[recovery, {"task_id": "T0002", "commit": "published"}]) as publish, \
         mock.patch.object(stub, "fresh_remote_publication", return_value=("new", False)), \
         mock.patch.object(stub, "run", return_value=stub.CommandResult([], 0, "new", "")), \
         mock.patch.object(stub, "reset_unpublished"), mock.patch.object(stub, "notify_task_created"):
        stub.publish_with_retries(Path("epic"), "slug", "Title", 2)
        assert capture.call_count == 1
        assert [call.kwargs["planner_model"] for call in publish.call_args_list] == ["p/original", "p/original"]


def test_publication_delayed_delivery_replay_and_independent_tickets(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    channel, session, owner = guided_context(tmp_path, ws)
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    first = create_stub(ws, env=env)
    assert first.returncode == 0, first.stderr
    first = json.loads(first.stdout)
    session.write_text("".join(json.dumps(entry) + "\n" for entry in history(ws, "p/later")))
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.dict(os.environ, env):
        stub.notify_task_created(first)  # delivery after a switch cannot replace the committed observation
    second = run([os.sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "second-task", "--title", "Second", "--json"], cwd=ws, env=env)
    assert second.returncode == 0, second.stderr
    second = json.loads(second.stdout)
    for result, model in [(first, "actual/model"), (second, "p/later")]:
        content = json.loads(git(remote, "show", f'{result["commit"]}:{Path(result["task_dir"]).relative_to(ws).as_posix()}/kanban.json').stdout)
        assert content["plannerModel"] == model
    assert len(list(channel.glob("receipt-*.json"))) == 2


def test_pending_original_object_survives_new_session_model_and_reconciliation(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    channel, session, owner = guided_context(tmp_path, ws)
    hook = ws / ".git/hooks/pre-push"
    hook.write_text("#!/bin/sh\nexit 1\n")
    hook.chmod(0o755)
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    process = run([os.sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic", "new-task", "--title", "Pending", "--json", "--allow-pending", "--max-retries", "1"], cwd=ws, env=env)
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    assert not list(channel.glob("receipt-*.json"))  # pending preparation is not published evidence
    session.write_text("".join(json.dumps(entry) + "\n" for entry in history(ws, "p/later")))
    hook.unlink()  # exact fixture-owned rejection hook only
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"), mock.patch.dict(os.environ, env), mock.patch.object(stub, "publication_planner_model", side_effect=AssertionError("must not resample")):
        for _ in range(2):
            replay = stub.reconcile_pending(Path(result["publication"]["requestPath"]), publish=True, native_origin=channel.name)
            assert replay["commit"] == result["commit"]
    content = json.loads(git(remote, "show", f'{result["commit"]}:{Path(result["task_dir"]).relative_to(ws).as_posix()}/kanban.json').stdout)
    assert content["plannerModel"] == "actual/model"
    assert len(list(channel.glob("receipt-*.json"))) == 1
