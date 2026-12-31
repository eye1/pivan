import fcntl
import json
import os
from pathlib import Path
import re
import subprocess
import sys
from unittest import mock

import pytest
from harness_kit import (CLASSIFICATION, EPIC, KINDS, StubWorkspace, git, head, pending_capability, receipts,
                         tool_env)
from harness_kit import channel as origin_channel
import task_stub_publication as publication
from task_stub_rules import StubError

CREATE = [sys.executable, "scripts/agent/rh-create-task-stub.py", f"epics/{EPIC}", "new-task", *CLASSIFICATION,
          "--title", "New Task", "--allow-pending", "--json"]


def test_actual_prompt_fixture_modes_use_only_operator_idea(monkeypatch):
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "fixtures"))
    from task_ready_rpc_driver import rough_idea
    idea = rough_idea("mandatory multi-ticket guidance and partial effects\n\n### Operator additions — rough idea from "
                      "creation dialog\n\n```text\nrename fixtures\n```\n\nEnd of operator additions.\n\n"
                      "More mandatory incomplete/proposed guidance")
    assert "rename fixtures" in idea and not any(w in idea for w in ("multi", "partial", "incomplete", "proposed"))
    assert rough_idea("Operator's rough idea:\nmanual-race\n\nlegacy guidance") == "manual-race"


@pytest.fixture
def attempt_workspace(tmp_path):
    world = StubWorkspace(tmp_path.resolve())
    channel = origin_channel(world.root, world.ws, "attempt-origin", "origin")
    pending_capability(channel)
    with mock.patch.dict(os.environ, {"PIVAN_TASK_CREATED_CHANNEL": str(channel), "PIVAN_WORKSPACE_ROOT": str(world.ws)}):
        yield world.stub, world.ws, world.remote, channel


def interrupted(stub, ws, mode):
    original = stub.commit_stub
    def barrier(epic, reservation, slug, recovery):
        if mode == "staged":
            (ws / "foreign.txt").write_text("foreign staged bytes\n")
            git(ws, "add", "foreign.txt")
            return original(epic, reservation, slug, recovery)
        if mode == "mixed":
            (ws / f"epics/{EPIC}/T0099-foreign").mkdir()
            (ws / f"epics/{EPIC}/T0099-foreign/trace.md").write_text("foreign operational state\n")
        if mode == "sync":
            for name in ("T0099-foreign/trace.md", "T0099-foreign/plan.md", "decisions.md", "notes.md"):
                path = ws / f"epics/{EPIC}" / name
                path.parent.mkdir(exist_ok=True)
                path.write_text("carried by the same sync commit\n")
        git(ws, "add", "README.md", "epics")
        if mode == "source":
            (ws / "source.txt").write_text("not operational\n")
            git(ws, "add", "source.txt")
        git(ws, "commit", "-m", "external operational sync")
        if mode in ("remote", "sync"):
            git(ws, "push", "origin", "HEAD:main")
        raise StubError("barrier: external writer stole helper commit interval")
    with mock.patch.object(stub, "commit_stub", side_effect=barrier):
        return stub.create_and_publish(ws / f"epics/{EPIC}", "new-task", "New Task", 1,
                                       classification=KINDS, allow_pending=True)


@pytest.mark.parametrize("mode", ["local", "remote"])
def test_exact_external_commit_reconciles_without_reservation_or_preparation_loss(attempt_workspace, mode):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, mode)
    assert (result["publication"]["state"], result["commit"]) == ("uncertain", None)
    path, task = Path(result["publication"]["requestPath"]), Path(result["task_dir"])
    initial, before = path.read_bytes(), (task / "checklist.md").read_text()
    (task / "plan.md").write_text("safe preparation survives\n")
    assert not receipts(channel)
    recovered = stub.reconcile_creation_attempt(path)
    if mode == "local":
        assert recovered["publication"]["state"] == "pending"
        assert stub.reconcile_creation_attempt(path)["commit"] == recovered["commit"]
        recovered = stub.reconcile_pending(Path(recovered["publication"]["requestPath"]), publish=True,
                                           native_origin="attempt-origin")
    assert recovered["publication"]["state"] == "published" and recovered["commit"] == head(remote, "main")
    assert "barrier:" in recovered["publication"]["failure"]
    assert (task / "plan.md").read_text() == "safe preparation survives\n" and (task / "checklist.md").read_text() == before
    assert path.read_bytes() == initial and stub.reconcile_creation_attempt(path)["commit"] == recovered["commit"]
    assert len(receipts(channel)) == 1 and len(list(task.parent.glob("T*-new-task"))) == 1
    assert not list(channel.glob("ready-*.json"))


def test_generic_operational_commit_cannot_authorize_push_of_foreign_state(attempt_workspace):
    stub, ws, remote, channel = attempt_workspace
    before = head(remote, "main")
    path = Path(interrupted(stub, ws, "mixed")["publication"]["requestPath"])
    with pytest.raises(StubError):
        stub.reconcile_creation_attempt(path)
    assert head(remote, "main") == before and not receipts(channel)
    assert not [p for p in channel.glob("pending-*.json") if p.name != "pending-capability.json"]
    assert (ws / f"epics/{EPIC}/T0099-foreign/trace.md").read_text() == "foreign operational state\n"
    git(ws, "push", "origin", "HEAD:main")
    assert stub.reconcile_creation_attempt(path)["publication"]["state"] == "published" and len(receipts(channel)) == 1


def test_foreign_staging_stays_staged_and_out_of_the_ticket_commit(attempt_workspace):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, "staged")
    assert result["publication"]["state"] == "published", result
    assert git(ws, "diff", "--cached", "--name-only").stdout == "foreign.txt\n"
    assert git(ws, "show", ":foreign.txt").stdout == "foreign staged bytes\n"
    assert "foreign.txt" not in git(remote, "ls-tree", "-r", "--name-only", "main").stdout
    assert head(remote, "main") == result["commit"] and len(receipts(channel)) == 1


def test_ticket_carried_by_a_later_sync_commit_reconciles_to_one_receipt(attempt_workspace):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, "sync")
    path = Path(result["publication"]["requestPath"])
    for _ in range(2):
        recovered = stub.reconcile_creation_attempt(path)
        assert recovered["publication"]["state"] == "published"
        assert recovered["commit"] == head(remote, "main")
    assert_one_receipt_for(channel, head(remote, "main"))


def clone_of(remote):
    other = remote.parent / "replay-clone"
    git(remote.parent, "clone", str(remote), str(other))
    for key, value in (("user.name", "Other"), ("user.email", "other@example.com")):
        git(other, "config", key, value)
    return other


def replay_onto_advanced_remote(ws, remote, *, edit=None):
    other = clone_of(remote)
    (other / "reviewed.txt").write_text("merged pull request\n")
    git(other, "add", "reviewed.txt")
    git(other, "commit", "-m", "reviewed change")
    git(other, "fetch", str(ws), "main")
    for commit in git(other, "rev-list", "--reverse", "origin/main..FETCH_HEAD").stdout.split():
        git(other, "cherry-pick", commit)
    if edit:
        edit(other)
    git(other, "push", "origin", "main")
    return head(other)


def operational_commit_before_creation(ws):
    task = ws / f"epics/{EPIC}/T0098-earlier"
    task.mkdir()
    (task / "trace.md").write_text("earlier operational state\n")
    git(ws, "add", "epics")
    git(ws, "commit", "-m", "earlier sync")


def align_like_sync(ws):
    git(ws, "fetch", "origin", "main")
    git(ws, "reset", "--keep", "origin/main")


def assert_one_receipt_for(channel, commit):
    assert [receipt["commit"] for receipt in receipts(channel)] == [commit]


@pytest.mark.parametrize("earlier,aligned", [(False, False), (True, False), (True, True)])
def test_replayed_ticket_reconciles_an_attempt_record(attempt_workspace, earlier, aligned):
    stub, ws, remote, channel = attempt_workspace
    if earlier:
        operational_commit_before_creation(ws)
    path = Path(interrupted(stub, ws, "local")["publication"]["requestPath"])
    original = head(ws)
    replayed = replay_onto_advanced_remote(ws, remote)
    assert replayed != original
    if aligned:
        align_like_sync(ws)
    for _ in range(2):
        recovered = stub.reconcile_creation_attempt(path)
        assert recovered["publication"]["state"] == "published" and recovered["commit"] == replayed
    assert_one_receipt_for(channel, replayed)


@pytest.mark.parametrize("aligned", [False, True])
def test_replayed_ticket_reconciles_a_pending_record(attempt_workspace, aligned):
    stub, ws, remote, channel = attempt_workspace
    attempt = Path(interrupted(stub, ws, "local")["publication"]["requestPath"])
    pending = stub.reconcile_creation_attempt(attempt)
    assert pending["publication"]["state"] == "pending"
    request = Path(pending["publication"]["requestPath"])
    replayed = replay_onto_advanced_remote(ws, remote)
    if aligned:
        align_like_sync(ws)
    for _ in range(2):
        recovered = stub.reconcile_pending(request, publish=True, native_origin="attempt-origin")
        assert recovered["publication"]["state"] == "published" and recovered["commit"] == replayed
        assert recovered["publication"]["requestId"] == pending["commit"] != replayed
    assert stub.reconcile_creation_attempt(attempt)["commit"] == replayed
    assert head(remote, "main") == replayed
    assert_one_receipt_for(channel, replayed)


def change_original_plan(task):
    def edit(other):
        (other / task / "plan.md").write_text("rewritten during replay\n")
        git(other, "add", "epics")
        git(other, "commit", "--amend", "--no-edit")
    return edit


def add_the_ticket_twice(task):
    def edit(other):
        original = head(other)
        git(other, "rm", "-r", "--quiet", str(task))
        git(other, "commit", "-m", "remove")
        git(other, "checkout", original, "--", str(task))
        git(other, "commit", "-m", "add again")
    return edit


@pytest.mark.parametrize("record", ["attempt", "pending"])
@pytest.mark.parametrize("damage", [change_original_plan, add_the_ticket_twice])
def test_replayed_ticket_that_differs_or_repeats_leaves_no_receipt(attempt_workspace, record, damage):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, "local")
    path = Path(result["publication"]["requestPath"])
    if record == "pending":
        path = Path(stub.reconcile_creation_attempt(path)["publication"]["requestPath"])
    task = Path(result["task_dir"]).relative_to(ws)
    pushed = replay_onto_advanced_remote(ws, remote, edit=damage(task))
    with pytest.raises(StubError):
        stub.reconcile(path)
    assert head(remote, "main") == pushed and not receipts(channel)


@pytest.mark.parametrize("mode", ["source", "mutated", "replaced", "origin", "missing-bound", "missing-prepared"])
def test_mismatch_and_crash_stages_never_adopt_or_publish(attempt_workspace, mode):
    stub, ws, remote, channel = attempt_workspace
    result = interrupted(stub, ws, "source" if mode == "source" else "local")
    path, task = Path(result["publication"]["requestPath"]), Path(result["task_dir"])
    if mode == "mutated":
        git(ws, "reset", "--soft", "HEAD^")
        (task / "trace.md").write_text("foreign original object\n")
        git(ws, "add", "epics")
        git(ws, "commit", "-m", "different external content")
    elif mode == "replaced":
        task.rename(task.with_name("retained-original"))
        task.mkdir()
    elif mode == "origin":
        (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "foreign-origin", "workspaceRoot": str(ws)}))
    elif mode.startswith("missing-"):
        path.with_name(path.stem + "-" + mode[8:] + ".json").unlink()
    before = head(remote, "main")
    if mode.startswith("missing-"):
        assert stub.reconcile_creation_attempt(path)["publication"]["state"] == "uncertain"
    else:
        with pytest.raises(StubError):
            stub.reconcile_creation_attempt(path)
    assert head(remote, "main") == before and not receipts(channel)


def test_attempt_is_durable_before_directory_exposure(attempt_workspace):
    stub, ws, _, channel = attempt_workspace
    original = publication.reserve
    def reserve(epic, slug, *, workspace, before_create):
        def observe(value):
            before_create(value)
            [record] = list((channel / "creation-attempts").glob("attempt-*.json"))
            assert json.loads(record.read_text())["reservation"] == value and not Path(value["task_dir"]).exists()
        with mock.patch.dict(os.environ, {"PIVAN_WORKSPACE_ROOT": str(ws.parent)}):
            return original(epic, slug, workspace=workspace, before_create=observe)
    with mock.patch.object(publication, "reserve", side_effect=reserve):
        result = stub.create_and_publish(ws / f"epics/{EPIC}", "new-task", "New Task", 1,
                                         classification=KINDS, allow_pending=True)
    assert result["publication"]["state"] == "published", result
    assert len(list((ws / "scratch.noindex/task-id-reservation-locks").glob(f"{EPIC}-*.lock"))) == 1
    assert not (ws.parent / "scratch.noindex/task-id-reservation-locks").exists()


def spawn(ws, origin):
    env = tool_env(ws.parent, ws, origin, PYTHONDONTWRITEBYTECODE="1")
    return subprocess.Popen(CREATE, cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)


def test_simultaneous_different_origins_share_one_mutation_interval(attempt_workspace):
    _, ws, remote, channel = attempt_workspace
    other = origin_channel(channel.parent, ws, "second-origin", "second-origin")
    children = []
    with (ws / ".git/pivan-creation-mutation.lock").open("a") as barrier:
        fcntl.flock(barrier, fcntl.LOCK_EX)
        try:
            children = [spawn(ws, origin) for origin in (channel, other)]
            assert not list((ws / f"epics/{EPIC}").glob("T*-new-task"))
            fcntl.flock(barrier, fcntl.LOCK_UN)
            outputs = [child.communicate(timeout=30) for child in children]
            assert all(child.returncode == 0 for child in children), outputs
            assert {json.loads(out)["task_id"] for out, _ in outputs} == {"T0001", "T0002"}
            assert git(remote, "rev-list", "--count", "main").stdout.strip() == "3"
            assert git(ws, "diff", "--name-only").stdout == git(ws, "diff", "--cached", "--name-only").stdout == ""
            [untracked] = git(ws, "ls-files", "--others", "--exclude-standard").stdout.splitlines()
            assert re.fullmatch(rf"scratch.noindex/task-id-reservation-locks/{EPIC}-[0-9a-f]{{24}}\.lock", untracked)
            assert [len(receipts(origin)) for origin in (channel, other)] == [1, 1]
        finally:
            for child in children:
                if child.poll() is None:
                    child.kill()
                    child.wait(timeout=5)


def test_kernel_lock_prevents_second_origin_exposure_and_releases_on_crash(attempt_workspace):
    _, ws, _, channel = attempt_workspace
    lock = ws / ".git/pivan-creation-mutation.lock"
    code = "import fcntl,sys,time; f=open(sys.argv[1],'a'); fcntl.flock(f,fcntl.LOCK_EX); print('held',flush=True); time.sleep(30)"
    holder = subprocess.Popen([sys.executable, "-c", code, str(lock)], stdout=subprocess.PIPE, text=True)
    creator = None
    try:
        assert holder.stdout.readline().strip() == "held"
        creator = spawn(ws, channel)
        with lock.open("a") as observer, pytest.raises(BlockingIOError):
            fcntl.flock(observer, fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert not list((ws / f"epics/{EPIC}").glob("T*-new-task"))
        holder.kill()
        holder.wait(timeout=5)
        output, errors = creator.communicate(timeout=20)
        assert creator.returncode == 0 and json.loads(output)["task_id"] == "T0001", errors
        assert lock.exists()
    finally:
        for process in (holder, creator):
            if process and process.poll() is None:
                process.kill()
                process.wait(timeout=5)
