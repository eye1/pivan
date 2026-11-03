"""Original precommit identity and cross-origin exclusion, using real Git barriers."""
import fcntl
import json
import os
import re
from pathlib import Path
import subprocess
import sys
import time
from unittest import mock

import pytest

from test_rh_create_task_stub import git, init_repo_with_remote, load_stub_module


def test_actual_prompt_fixture_modes_use_only_operator_idea(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "fixtures"))
    from task_ready_rpc_driver import rough_idea
    prompt = ("mandatory multi-ticket guidance and partial effects\n\n"
              "### Operator additions — rough idea from creation dialog\n\n"
              "```text\nattempt-recovery\n```\n\nEnd of operator additions.\n\n"
              "More mandatory incomplete/proposed guidance")
    idea = rough_idea(prompt)
    assert "attempt-recovery" in idea
    assert not any(word in idea for word in ("multi", "partial", "incomplete", "proposed"))
    assert rough_idea("Operator's rough idea:\nmanual-race\n\nlegacy guidance") == "manual-race"


@pytest.fixture
def attempt_workspace(tmp_path):
    ws, remote = init_repo_with_remote(tmp_path)
    channel = tmp_path / "origin"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({
        "schemaVersion": 1, "origin": "attempt-origin", "workspaceRoot": str(ws)}))
    (channel / "pending-capability.json").write_text(json.dumps({"schemaVersion": 1, "pendingPublication": 1}))
    stub = load_stub_module()
    with mock.patch.dict(os.environ, {"PIVAN_TASK_CREATED_CHANNEL": str(channel), "PIVAN_WORKSPACE_ROOT": str(ws)}), \
         mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        yield stub, ws, remote, channel


def interrupted(stub, ws, mode):
    original = stub.commit_stub
    def barrier(epic, reservation, slug, recovery):
        if mode == "staged":
            (ws / "foreign.txt").write_text("foreign staged bytes\n")
            git(ws, "add", "foreign.txt")
            return original(epic, reservation, slug, recovery)
        if mode == "mixed":
            foreign = ws / "epics/E9999-test-epic/T0099-foreign"
            foreign.mkdir()
            (foreign / "trace.md").write_text("foreign operational state\n")
        git(ws, "add", "README.md", "epics")
        if mode == "source":
            (ws / "source.txt").write_text("not operational\n")
            git(ws, "add", "source.txt")
        git(ws, "commit", "-m", "external operational sync")
        if mode == "remote":
            git(ws, "push", "origin", "HEAD:main")
        raise stub.StubError("barrier: external writer stole helper commit interval")
    with mock.patch.object(stub, "commit_stub", side_effect=barrier):
        return stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 1, allow_pending=True)


@pytest.mark.parametrize("mode", ["local", "remote"])
def test_exact_external_commit_reconciles_without_reservation_or_preparation_loss(attempt_workspace, mode):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, mode)
    assert result["publication"]["state"] == "uncertain"
    assert result["commit"] is None
    path = Path(result["publication"]["requestPath"])
    initial = path.read_bytes()
    task = Path(result["task_dir"])
    before = (task / "checklist.md").read_text()
    (task / "plan.md").write_text("safe preparation survives\n")
    assert not list(channel.glob("receipt-*.json"))
    recovered = stub.reconcile_creation_attempt(path)
    if mode == "local":
        assert recovered["publication"]["state"] == "pending"
        pending = Path(recovered["publication"]["requestPath"])
        assert stub.reconcile_creation_attempt(path)["commit"] == recovered["commit"]
        recovered = stub.reconcile_pending(pending, publish=True, native_origin="attempt-origin")
    assert recovered["publication"]["state"] == "published"
    assert recovered["commit"] == git(remote, "rev-parse", "main").stdout.strip()
    assert "barrier:" in recovered["publication"]["failure"]
    assert (task / "plan.md").read_text() == "safe preparation survives\n"
    assert (task / "checklist.md").read_text() == before
    assert path.read_bytes() == initial
    replay = stub.reconcile_creation_attempt(path)
    assert replay["commit"] == recovered["commit"]
    assert len(list(channel.glob("receipt-*.json"))) == 1
    assert len(list(task.parent.glob("T*-new-task"))) == 1
    assert not list(channel.glob("ready-*.json"))


def test_generic_operational_commit_cannot_authorize_push_of_foreign_state(attempt_workspace):
    stub, ws, remote, channel = attempt_workspace
    before = git(remote, "rev-parse", "main").stdout
    result = interrupted(stub, ws, "mixed")
    path = Path(result["publication"]["requestPath"])
    with pytest.raises(stub.StubError, match="unrelated work"):
        stub.reconcile_creation_attempt(path)
    assert git(remote, "rev-parse", "main").stdout == before
    assert not [p for p in channel.glob("pending-*.json") if p.name != "pending-capability.json"]
    assert not list(channel.glob("receipt-*.json"))
    assert (ws / "epics/E9999-test-epic/T0099-foreign/trace.md").read_text() == "foreign operational state\n"
    # Independently completed sync is publication proof, not new push authority.
    git(ws, "push", "origin", "HEAD:main")
    assert stub.reconcile_creation_attempt(path)["publication"]["state"] == "published"
    assert len(list(channel.glob("receipt-*.json"))) == 1


def test_unmanaged_foreign_staging_is_not_admitted_or_cleaned(attempt_workspace):
    stub, ws, remote, channel = attempt_workspace
    before = git(remote, "rev-parse", "main").stdout
    result = interrupted(stub, ws, "staged")
    assert result["publication"]["state"] == "uncertain"
    assert "unexpected staged paths" in result["publication"]["failure"]
    path = Path(result["publication"]["requestPath"])
    assert stub.reconcile_creation_attempt(path)["publication"]["state"] == "uncertain"
    assert git(ws, "show", ":foreign.txt").stdout == "foreign staged bytes\n"
    assert Path(result["task_dir"]).is_dir()
    assert git(remote, "rev-parse", "main").stdout == before
    assert not list(channel.glob("receipt-*.json"))


@pytest.mark.parametrize("mode", ["source", "mutated", "replaced", "origin", "missing-bound", "missing-prepared"])
def test_mismatch_and_crash_stages_never_adopt_or_publish(attempt_workspace, mode):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, "source" if mode == "source" else "local")
    path = Path(result["publication"]["requestPath"])
    task = Path(result["task_dir"])
    if mode == "mutated":
        # A changed original object cannot be adopted just because fields match.
        git(ws, "reset", "--soft", "HEAD^")
        (task / "trace.md").write_text("foreign original object\n")
        git(ws, "add", "epics")
        git(ws, "commit", "-m", "different external content")
    elif mode == "replaced":
        task.rename(task.with_name("retained-original"))
        task.mkdir()
    elif mode == "origin":
        value = json.loads((channel / "context.json").read_text())
        value["origin"] = "foreign-origin"
        (channel / "context.json").write_text(json.dumps(value))
    elif mode.startswith("missing-"):
        path.with_name(path.stem + "-" + mode[8:] + ".json").unlink()
    before = git(remote, "rev-parse", "main").stdout
    if mode.startswith("missing-"):
        assert stub.reconcile_creation_attempt(path)["publication"]["state"] == "uncertain"
    else:
        with pytest.raises(stub.StubError):
            stub.reconcile_creation_attempt(path)
    assert git(remote, "rev-parse", "main").stdout == before
    assert not list(channel.glob("receipt-*.json"))


def test_attempt_is_durable_before_directory_exposure(attempt_workspace):
    stub, ws, _, channel = attempt_workspace
    reservation = stub.load_reservation_module()
    original = reservation.reserve
    def reserve(epic, slug, *, before_create):
        def observe(value):
            before_create(value)
            records = list((channel / "creation-attempts").glob("attempt-*.json"))
            assert len(records) == 1
            assert json.loads(records[0].read_text())["reservation"] == value
            assert not Path(value["task_dir"]).exists()
        return original(epic, slug, before_create=observe)
    with mock.patch.object(stub, "load_reservation_module", return_value=reservation), \
         mock.patch.object(reservation, "reserve", side_effect=reserve):
        result = stub.create_and_publish(ws / "epics/E9999-test-epic", "new-task", "New Task", 1, allow_pending=True)
    assert result["publication"]["state"] == "published"


def test_simultaneous_different_origins_share_one_mutation_interval(attempt_workspace):
    _, ws, remote, channel = attempt_workspace
    other = channel.with_name("second-origin")
    other.mkdir()
    (other / "context.json").write_text(json.dumps({
        "schemaVersion": 1, "origin": "second-origin", "workspaceRoot": str(ws)}))
    children = []
    with (ws / ".git/pivan-creation-mutation.lock").open("a") as barrier:
        fcntl.flock(barrier, fcntl.LOCK_EX)
        try:
            for origin in (channel, other):
                # Keep interpreter caches out of the workspace whose exact
                # untracked contents we assert, even without local CI's env.
                env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws),
                       "PIVAN_TASK_CREATED_CHANNEL": str(origin), "PYTHONDONTWRITEBYTECODE": "1"}
                children.append(subprocess.Popen([sys.executable, "scripts/agent/rh-create-task-stub.py",
                    "epics/E9999-test-epic", "new-task", "--title", "New Task", "--allow-pending", "--json"],
                    cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True))
            assert not list((ws / "epics/E9999-test-epic").glob("T*-new-task"))
            fcntl.flock(barrier, fcntl.LOCK_UN)
            results = []
            for child in children:
                output, errors = child.communicate(timeout=30)
                assert child.returncode == 0, errors
                results.append(json.loads(output))
            assert {r["task_id"] for r in results} == {"T0001", "T0002"}
            assert git(remote, "rev-list", "--count", "main").stdout.strip() == "3"
            assert git(ws, "diff", "--name-only").stdout == ""
            assert git(ws, "diff", "--cached", "--name-only").stdout == ""
            # The minimal fixture deliberately does not ignore the allocator's
            # legitimate scratch lock; no other untracked content is allowed.
            untracked = git(ws, "ls-files", "--others", "--exclude-standard").stdout.splitlines()
            assert len(untracked) == 1
            assert re.fullmatch(r"tmp/task-id-reservation-locks/E9999-test-epic-[0-9a-f]{24}\.lock", untracked[0])
            for origin in (channel, other):
                assert len(list(origin.glob("receipt-*.json"))) == 1
        finally:
            for child in children:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)


def test_kernel_lock_prevents_second_origin_exposure_and_releases_on_crash(attempt_workspace):
    _, ws, _, channel = attempt_workspace
    lock = ws / ".git/pivan-creation-mutation.lock"
    # Child is a managed writer that dies while holding the exact shared seam.
    code = "import fcntl,sys,time; f=open(sys.argv[1],'a'); fcntl.flock(f,fcntl.LOCK_EX); print('held',flush=True); time.sleep(30)"
    holder = subprocess.Popen([sys.executable, "-c", code, str(lock)], stdout=subprocess.PIPE, text=True)
    creator = None
    try:
        assert holder.stdout.readline().strip() == "held"
        env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
        creator = subprocess.Popen([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                                    "new-task", "--title", "New Task", "--allow-pending", "--json"],
                                   cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
        # Kernel contention itself is deterministic; no publication interval is inferred from a race.
        with lock.open("a") as observer:
            with pytest.raises(BlockingIOError):
                fcntl.flock(observer, fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert not list((ws / "epics/E9999-test-epic").glob("T*-new-task"))
        holder.kill()
        holder.wait(timeout=5)
        output, errors = creator.communicate(timeout=20)
        assert creator.returncode == 0, errors
        assert json.loads(output)["task_id"] == "T0001"
        assert lock.exists()  # Crash recovery never deletes lock names.
    finally:
        if holder.poll() is None:
            holder.kill()
            holder.wait(timeout=5)
        if creator and creator.poll() is None:
            creator.kill()
            creator.wait(timeout=5)
