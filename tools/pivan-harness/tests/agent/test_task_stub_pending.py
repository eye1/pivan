import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
from unittest import mock

import pytest
from checklist_goal import goal_text
from harness_kit import (
    EPIC, KINDS, StubWorkspace, cli, create_stub, executable, git, head, held_writer, pending_capability,
    publication_race_environment, receipts, write_raw,
)

ORIGIN = "publication-race"

from task_stub_git import CommandResult, CommitSafetyError
from task_stub_rules import StubError


class Pending(StubWorkspace):
    def __init__(self, root):
        super().__init__(root)
        self.channel = root / "channel"

    def create(self, mode, expected, *args, capable=False, **env):
        environment = {**publication_race_environment(self.root, self.ws, mode), **env}
        if capable:
            pending_capability(self.channel)
        result = create_stub(self.ws, "--allow-pending", "--max-retries", "1", *args, env=environment)
        assert result.returncode == expected, result.stderr
        return result.json

    def attempted(self):
        return (self.root / "attempted").read_text().strip()

    def reconcile(self, path, run=None, **kwargs):
        with mock.patch.object(self.stub, "run", side_effect=run or self.real_run):
            return self.stub.reconcile_pending(path, **kwargs)

    def publish(self, path, run=None, origin=ORIGIN):
        return self.reconcile(path, run, publish=True, native_origin=origin)


@pytest.fixture
def pending(tmp_path):
    return Pending(tmp_path.resolve())


@pytest.mark.parametrize("mode", ["local-head", "local-edit", "local-staged", "local-summary", "local-untracked", "local-ignored"])
def test_remote_proof_does_not_require_local_alignment(pending, mode):
    result = pending.create(mode, 0)
    publication = result["publication"]
    assert result["commit"] == pending.attempted() == head(pending.remote, "main")
    assert (publication["state"], publication["localAlignment"]) == ("published", "preserved")
    assert "fixture: push result failed" in publication["failure"] and len(receipts(pending.channel)) == 1
    if mode == "local-head":
        assert head(pending.ws) != pending.attempted()
    if mode == "local-staged":
        assert git(pending.ws, "show", f":epics/{EPIC}/T0001-new-task/trace.md").stdout == "concurrent task work\n"
    if mode == "local-summary":
        assert (pending.ws / f"epics/{EPIC}/INDEX.md").read_text() == "concurrent summary work\n"


def test_failed_push_retains_typed_safe_local_identity_without_success_receipt(pending):
    before = head(pending.remote, "main")
    result = pending.create("rejected", 2)
    publication = result["publication"]
    assert (publication["state"], publication["owner"], publication["handoff"], result["push_status"]) == (
        "pending", "creator", "unsupported", "pending")
    assert head(pending.remote, "main") == before and receipts(pending.channel) == []
    request = json.loads(Path(publication["requestPath"]).read_text())
    assert (request["requestId"], request["origin"], request["result"]["task_dir"]) == (
        result["commit"], ORIGIN, result["task_dir"])
    assert result["commit"] == pending.attempted()
    assert len(list((pending.ws / f"epics/{EPIC}").glob("T*-new-task"))) == 1


def test_pending_sequence_timeout_observes_original_push_without_replay(pending, monkeypatch):
    import git_mutation_lock as locks
    from harness_kit import FakeClock
    result = pending.create('rejected', 2, capable=True)
    path = Path(result['publication']['requestPath'])
    sequence = pending.channel / 'sequence.lock'
    sequence.touch()
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    pushes = []
    def record(args, **kwargs):
        if args[:2] == ['git', 'push']:
            pushes.append(args)
        return pending.real_run(args, **kwargs)
    with held_writer(sequence):
        assert pending.publish(path, record)['publication']['state'] == 'published'
        assert clock.now == locks.COMMAND and not receipts(pending.channel)
    for _ in range(2):
        assert pending.publish(path, record)['commit'] == result['commit']
    assert len(pushes) == 1 and head(pending.remote, 'main') == result['commit']
    assert [(r['sequence'], r['eventId']) for r in receipts(pending.channel)] == [(1, result['commit'])]


def test_native_single_effect_preserves_preparation_and_reconciles_same_request(pending):
    brief = "Keep the original outcome through pending publication."
    result = pending.create("rejected", 2, "--brief", brief, capable=True, PIVAN_HARNESS_VERSION="2.7.0-creator")
    assert result["publication"]["handoff"] == "unknown"
    path = Path(result["publication"]["requestPath"])
    original_request = path.read_bytes()
    task = pending.ws / result["task_dir"]
    assert goal_text((task / "checklist.md").read_text()).strip() == brief
    for replacement in ("", "Replace the brief."):
        refused = cli("scripts/agent/rh-create-task-stub.py", "--reconcile", path, "--brief", replacement,
                      "--json", cwd=pending.ws)
        assert refused.returncode == 1 and not refused.stdout
    trace = task / "trace.md"
    trace.write_text(trace.read_text() + "\nsafe pending preparation\n")
    git(pending.ws, "add", str(trace))
    git(pending.ws, "commit", "-m", "concurrent operational preparation")
    local = head(pending.ws)
    with mock.patch.dict(os.environ, {"PIVAN_HARNESS_VERSION": "9.0.0"}):
        assert pending.reconcile(path)["publication"]["state"] == "pending"
        published = pending.publish(path)
        assert published["publication"]["state"] == "published" and pending.publish(path)["commit"] == published["commit"]
    assert head(pending.remote, "main") == result["commit"] and head(pending.ws) == local
    assert "safe pending preparation" in trace.read_text() and path.read_bytes() == original_request
    published_task = f"main:{task.relative_to(pending.ws).as_posix()}"
    assert goal_text(git(pending.remote, "show", f"{published_task}/checklist.md").stdout).strip() == brief
    remote_metadata = json.loads(git(pending.remote, "show", f"{published_task}/kanban.json").stdout)
    assert remote_metadata["createdWithPivanVersion"] == "2.7.0-creator"
    assert remote_metadata["classification"] == {"workType": "  Fixture change  ", "area": "Kanban & CI"}
    assert json.loads((task / "kanban.json").read_text())["classification"] == remote_metadata["classification"]
    assert [r["eventId"] for r in receipts(pending.channel)] == [result["commit"]]
    assert len(list(pending.channel.glob("pending-claim-*.json"))) == 1 and not list(pending.channel.glob("ready-*.json"))


@pytest.mark.parametrize("mode", ["unknown", "refused", "lost-response"])
def test_single_publication_effect_outcomes(pending, mode):
    result = pending.create("rejected", 2)
    path = Path(result["publication"]["requestPath"])
    before, pushes = head(pending.remote, "main"), []
    hook = pending.ws / ".git/hooks/pre-push"
    if mode == "refused":
        executable(hook, "echo 'fixture protection refusal' >&2\nexit 1\n")
    def push(args, **kwargs):
        if args[:2] != ["git", "push"]:
            return pending.real_run(args, **kwargs)
        pushes.append(args)
        if mode == "unknown":
            raise OSError("unknown process observation")
        outcome = pending.real_run(args, **kwargs)
        if mode == "lost-response":
            assert outcome.returncode == 0
            return CommandResult(args, 1, "", "native response lost after accepted push")
        return outcome
    if mode == "unknown":
        with pytest.raises(OSError, match="unknown process"):
            pending.publish(path, push)
    first = pending.publish(path, push)
    hook.unlink(missing_ok=True)
    replay = pending.publish(path, push)
    assert len(pushes) == 1
    if mode == "lost-response":
        assert first["publication"]["state"] == "published" and replay["commit"] == result["commit"]
        assert first["publication"]["reconciliationFailure"] == "native response lost after accepted push"
        assert [r["eventId"] for r in receipts(pending.channel)] == [result["commit"]]
        return
    expected = {"unknown": "unknown", "refused": "refused"}[mode]
    assert first["publication"]["handoff"] == replay["publication"]["handoff"] == expected
    if mode == "refused":
        assert "fixture protection refusal" in first["publication"]["failure"] and first["publication"]["owner"] == "creator"
    assert head(pending.remote, "main") == before and receipts(pending.channel) == []


@pytest.mark.parametrize("lost", ["commit", "snapshot"])
def test_lost_commit_or_snapshot_is_uncertain_not_pending(pending, lost):
    before = head(pending.remote, "main")
    def lost_commit(args, **kwargs):
        outcome = pending.real_run(args, **kwargs)
        if args[:2] == ["git", "commit"]:
            raise OSError("commit response lost")
        return outcome
    patches = {"notify_task_created": mock.DEFAULT}
    if lost == "commit":
        patches["run"] = mock.Mock(side_effect=lost_commit)
    else:
        patches["verify_publication_snapshot"] = mock.Mock(side_effect=CommitSafetyError("snapshot changed"))
    with mock.patch.multiple(pending.stub, **patches) as patched:
        result = pending.stub.publish_with_retries(pending.ws / f"epics/{EPIC}", "new-task", "New Task", 1,
                                                   classification=KINDS, allow_pending=True)
    patched["notify_task_created"].assert_not_called()
    assert result["publication"]["state"] == "uncertain" and head(pending.remote, "main") == before
    assert result["commit"] == (None if lost == "commit" else head(pending.ws))
    assert (pending.ws / f"epics/{EPIC}/T0001-new-task/checklist.md").is_file()


def test_unlanded_noncollision_movement_retains_pending_without_reset(pending):
    result = pending.create("unlanded", 2)
    assert result["publication"]["state"] == "pending" and len(result["attempts"]) == 1
    assert result["commit"] == head(pending.ws) == pending.attempted()
    before = head(pending.remote, "main")
    with pytest.raises(StubError, match="diverged"):
        pending.publish(Path(result["publication"]["requestPath"]))
    assert head(pending.remote, "main") == before
    assert not list(pending.channel.glob("pending-claim-*.json")) and receipts(pending.channel) == []


@pytest.mark.parametrize("reason", ["foreign-origin", "replaced-directory", "remote-collision", "paused"])
def test_pending_refusals_never_push_or_renumber(pending, reason):
    result = pending.create("rejected", 2)
    path, task = Path(result["publication"]["requestPath"]), pending.ws / result["task_dir"]
    if reason == "replaced-directory":
        task.rename(task.with_name("original-task"))
        shutil.copytree(task.with_name("original-task"), task)
    elif reason == "paused":
        write_raw(task / "kanban.json", json.dumps({"scheduler": {"pauseRequested": "now"}}))
    elif reason == "remote-collision":
        pending.push_from_clone({f"epics/{EPIC}/T0001-other/checklist.md": "other identity\n"})
    before = head(pending.remote, "main")
    with pytest.raises(StubError):
        pending.publish(path, origin="other" if reason == "foreign-origin" else ORIGIN)
    assert head(pending.remote, "main") == before and receipts(pending.channel) == []
    assert list(task.parent.glob("T0002-*")) == []


@pytest.mark.parametrize("mode", ["fetch-failed", "ancestry-failed", "deleted", "replaced", "same-path"])
def test_unknown_remote_or_identity_is_not_pending_success(pending, mode):
    result = pending.create(mode, 3)
    assert result["publication"]["state"] == "uncertain"
    assert result["publication"]["originalFailure"] == "fixture: push result failed"
    assert receipts(pending.channel) == [] and result["commit"] == pending.attempted()


def test_git_mutation_alone_orders_pending_publication_and_crash_releases(pending):
    result = pending.create("rejected", 2, capable=True)
    path = Path(result["publication"]["requestPath"])
    code = ("import fcntl,sys; f=open(sys.argv[1],'a'); fcntl.flock(f,fcntl.LOCK_EX); "
            "print('held',flush=True); sys.stdin.readline()")
    holder = subprocess.Popen([sys.executable, "-c", code, str(pending.ws / ".git/pivan-creation-mutation.lock")],
                              stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True)
    try:
        assert holder.stdout.readline().strip() == "held"
        busy = pending.publish(path)
        assert busy["publication"]["handoff"] == "not-admitted"
        assert not list(pending.channel.glob("pending-claim-*.json")) and not receipts(pending.channel)
        assert head(pending.remote, "main") != result["commit"]
    finally:
        holder.kill()
        holder.wait(60)
    published = pending.publish(path)
    assert published["publication"]["state"] == "published" and head(pending.remote, "main") == result["commit"]
    assert [r["eventId"] for r in receipts(pending.channel)] == [result["commit"]]
    assert not (pending.channel / "publication.lock").exists()
