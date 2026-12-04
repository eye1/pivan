import json
import os
from pathlib import Path
import tempfile
from unittest import mock

import pytest

from test_rh_create_task_stub import git, init_repo_with_remote, load_stub_module, publication_race_environment, run


@pytest.fixture
def pending_workspace():
    with tempfile.TemporaryDirectory(prefix="pending publication ") as name:
        root = Path(name).resolve()
        ws, remote = init_repo_with_remote(root)
        yield root, ws, remote


def create(ws, env):
    import sys
    return run([sys.executable, "scripts/agent/rh-create-task-stub.py", "epics/E9999-test-epic",
                "new-task", "--work-type", "  Fixture change  ", "--area", "Kanban & CI", "--title", "New Task", "--json", "--allow-pending", "--max-retries", "1"], cwd=ws, env=env)


@pytest.mark.parametrize("mode", ["local-head", "local-edit", "local-staged", "local-summary", "local-untracked", "local-ignored"])
def test_remote_proof_does_not_require_local_alignment(pending_workspace, mode):
    root, ws, remote = pending_workspace
    process = create(ws, publication_race_environment(root, ws, mode))
    assert process.returncode == 0, process.stderr
    result = json.loads(process.stdout)
    original = (root / "attempted").read_text().strip()
    assert result["commit"] == original == git(remote, "rev-parse", "main").stdout.strip()
    assert result["publication"]["state"] == "published"
    assert result["publication"]["localAlignment"] == "preserved"
    assert "fixture: push result failed" in result["publication"]["failure"]
    assert len(list((root / "channel").glob("receipt-*.json"))) == 1
    if mode == "local-head":
        assert git(ws, "rev-parse", "HEAD").stdout.strip() != original
        assert "concurrent operational progress" in (ws / result["task_dir"] / "trace.md").read_text()
    if mode == "local-staged":
        assert git(ws, "show", ":epics/E9999-test-epic/T0001-new-task/trace.md").stdout == "concurrent task work\n"
    if mode == "local-summary":
        assert (ws / "epics/E9999-test-epic/INDEX.md").read_text() == "concurrent summary work\n"


def test_failed_push_retains_typed_safe_local_identity_without_success_receipt(pending_workspace):
    root, ws, remote = pending_workspace
    env = publication_race_environment(root, ws, "rejected")
    before = git(remote, "rev-parse", "main").stdout
    process = create(ws, env)
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    publication = result["publication"]
    assert publication["state"] == "pending"
    assert publication["owner"] == "creator"
    assert publication["handoff"] == "unsupported"
    assert result["push_status"] == "pending"
    assert git(remote, "rev-parse", "main").stdout == before
    assert list((root / "channel").glob("receipt-*.json")) == []
    request = json.loads(Path(publication["requestPath"]).read_text())
    assert request["requestId"] == result["commit"] == (root / "attempted").read_text()
    assert request["origin"] == "publication-race"
    assert request["result"]["task_dir"] == result["task_dir"]
    assert len(list((ws / "epics/E9999-test-epic").glob("T*-new-task"))) == 1


def test_native_single_effect_preserves_preparation_and_reconciles_same_request(pending_workspace):
    root, ws, remote = pending_workspace
    env = publication_race_environment(root, ws, "rejected")
    env["PIVAN_HARNESS_VERSION"] = "2.7.0-creator"
    (root / "channel/pending-capability.json").write_text(json.dumps({"schemaVersion": 1, "pendingPublication": 1}))
    process = create(ws, env)
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    assert result["publication"]["handoff"] == "unknown"
    path = Path(result["publication"]["requestPath"])
    original_request = path.read_bytes()
    task = ws / result["task_dir"]
    trace = task / "trace.md"
    trace.write_text(trace.read_text() + "\nsafe pending preparation\n")
    git(ws, "add", str(trace))
    git(ws, "commit", "-m", "concurrent operational preparation")
    head = git(ws, "rev-parse", "HEAD").stdout
    stub = load_stub_module()
    with mock.patch.dict(os.environ, {"PIVAN_HARNESS_VERSION": "9.0.0"}), \
         mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        observed = stub.reconcile_pending(path)
        assert observed["publication"]["state"] == "pending"
        published = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
        assert published["publication"]["state"] == "published"
        assert git(remote, "rev-parse", "main").stdout.strip() == result["commit"]
        assert git(ws, "rev-parse", "HEAD").stdout == head
        assert "safe pending preparation" in trace.read_text()
        assert path.read_bytes() == original_request
        replay = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
        assert replay["commit"] == published["commit"]
        assert json.loads((task / "kanban.json").read_text())["createdWithPivanVersion"] == "2.7.0-creator"
        remote_metadata = json.loads(git(remote, "show", f"main:{task.relative_to(ws).as_posix()}/kanban.json").stdout)
        assert remote_metadata["createdWithPivanVersion"] == "2.7.0-creator"
        assert remote_metadata["classification"] == {"workType": "  Fixture change  ", "area": "Kanban & CI"}
        assert json.loads((task / "kanban.json").read_text())["classification"] == remote_metadata["classification"]
        assert "firstImplementationPivanVersion" not in remote_metadata
    receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
    assert [r["eventId"] for r in receipts] == [result["commit"]]
    assert len(list((root / "channel").glob("pending-claim-*.json"))) == 1
    assert list((root / "channel").glob("ready-*.json")) == []


def test_unknown_effect_does_not_push_again(pending_workspace):
    root, ws, _ = pending_workspace
    process = create(ws, publication_race_environment(root, ws, "rejected"))
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    path = Path(result["publication"]["requestPath"])
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        actual = stub.run
        pushes = []
        def unknown(args, **kwargs):
            if args[:2] == ["git", "push"]:
                pushes.append(args)
                raise OSError("unknown process observation")
            return actual(args, **kwargs)
        with mock.patch.object(stub, "run", side_effect=unknown):
            with pytest.raises(OSError, match="unknown process"):
                stub.reconcile_pending(path, publish=True, native_origin="publication-race")
            observed = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
            assert observed["publication"]["handoff"] == "unknown"
            assert len(pushes) == 1
    assert list((root / "channel").glob("receipt-*.json")) == []


def test_unknown_commit_is_not_safe_pending(pending_workspace):
    _, ws, _ = pending_workspace
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        actual = stub.run
        def lost_commit(args, **kwargs):
            result = actual(args, **kwargs)
            if args[:2] == ["git", "commit"]:
                raise OSError("commit response lost")
            return result
        with mock.patch.object(stub, "run", side_effect=lost_commit), mock.patch.object(stub, "notify_task_created") as notify:
            result = stub.publish_with_retries(ws / "epics/E9999-test-epic", "new-task", "New Task", 1, classification={"workType": "test", "area": "kanban"}, allow_pending=True)
        assert result["publication"]["state"] == "uncertain"
        assert result["commit"] is None
        notify.assert_not_called()
        assert (ws / "epics/E9999-test-epic/T0001-new-task/checklist.md").is_file()


def test_lost_publication_snapshot_retains_known_commit_without_pushing(pending_workspace):
    _, ws, remote = pending_workspace
    before = git(remote, "rev-parse", "main").stdout
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"), \
         mock.patch.object(stub, "verify_publication_snapshot", side_effect=stub.CommitSafetyError("snapshot changed")), \
         mock.patch.object(stub, "notify_task_created") as notify:
        result = stub.publish_with_retries(ws / "epics/E9999-test-epic", "new-task", "New Task", 1, classification={"workType": "test", "area": "kanban"}, allow_pending=True)
    assert result["publication"]["state"] == "uncertain"
    assert result["commit"] == result["publication"]["requestId"] == git(ws, "rev-parse", "HEAD").stdout.strip()
    assert git(remote, "rev-parse", "main").stdout == before
    notify.assert_not_called()


def test_unlanded_noncollision_movement_retains_pending_without_reset(pending_workspace):
    root, ws, remote = pending_workspace
    process = create(ws, publication_race_environment(root, ws, "unlanded"))
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    assert result["publication"]["state"] == "pending"
    assert result["commit"] == git(ws, "rev-parse", "HEAD").stdout.strip() == (root / "attempted").read_text()
    assert len(result["attempts"]) == 1
    path = Path(result["publication"]["requestPath"])
    stub = load_stub_module()
    before = git(remote, "rev-parse", "main").stdout
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        with pytest.raises(stub.StubError, match="diverged"):
            stub.reconcile_pending(path, publish=True, native_origin="publication-race")
    assert git(remote, "rev-parse", "main").stdout == before
    assert list((root / "channel").glob("pending-claim-*.json")) == []
    assert list((root / "channel").glob("receipt-*.json")) == []


def test_native_failed_response_recovers_fresh_remote_proof(pending_workspace):
    root, ws, _ = pending_workspace
    process = create(ws, publication_race_environment(root, ws, "rejected"))
    assert process.returncode == 2, process.stderr
    retained = json.loads(process.stdout)
    path = Path(retained["publication"]["requestPath"])
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        actual = stub.run
        pushes = []
        def lost_response(args, **kwargs):
            result = actual(args, **kwargs)
            if args[:2] == ["git", "push"]:
                pushes.append(args)
                assert result.returncode == 0
                return stub.CommandResult(args, 1, "", "native response lost after accepted push")
            return result
        with mock.patch.object(stub, "run", side_effect=lost_response):
            result = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
    assert result["publication"]["state"] == "published"
    assert result["publication"]["reconciliationFailure"] == "native response lost after accepted push"
    assert len(pushes) == 1
    receipts = [json.loads(p.read_text()) for p in (root / "channel").glob("receipt-*.json")]
    assert [receipt["eventId"] for receipt in receipts] == [retained["commit"]]


@pytest.mark.parametrize("reason", ["foreign-origin", "replaced-directory", "remote-collision", "paused"])
def test_pending_refusals_never_push_or_renumber(pending_workspace, reason):
    root, ws, remote = pending_workspace
    process = create(ws, publication_race_environment(root, ws, "rejected"))
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    path = Path(result["publication"]["requestPath"])
    task = ws / result["task_dir"]
    origin = "publication-race"
    if reason == "foreign-origin":
        origin = "other"
    elif reason == "replaced-directory":
        task.rename(task.with_name("original-task"))
        import shutil
        shutil.copytree(task.with_name("original-task"), task)
    elif reason == "paused":
        (task / "kanban.json").write_text(json.dumps({"scheduler": {"pauseRequested": "now"}}))
    else:
        other = root / "competitor"
        git(root, "clone", str(remote), str(other))
        git(other, "config", "user.name", "Other")
        git(other, "config", "user.email", "other@example.com")
        collision = other / "epics/E9999-test-epic/T0001-other"
        collision.mkdir()
        (collision / "checklist.md").write_text("other identity\n")
        git(other, "add", ".")
        git(other, "commit", "-m", "independent reservation")
        git(other, "push", "origin", "main")
    before = git(remote, "rev-parse", "main").stdout
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        with pytest.raises(stub.StubError):
            stub.reconcile_pending(path, publish=True, native_origin=origin)
    assert git(remote, "rev-parse", "main").stdout == before
    assert list((root / "channel").glob("receipt-*.json")) == []
    assert list(task.parent.glob("T0002-*")) == []


@pytest.mark.parametrize("mode", ["fetch-failed", "ancestry-failed", "deleted", "replaced", "same-path"])
def test_unknown_remote_or_identity_is_not_pending_success(pending_workspace, mode):
    root, ws, _ = pending_workspace
    process = create(ws, publication_race_environment(root, ws, mode))
    assert process.returncode == 3, process.stderr
    result = json.loads(process.stdout)
    assert result["publication"]["state"] == "uncertain"
    assert result["publication"]["originalFailure"] == "fixture: push result failed"
    assert list((root / "channel").glob("receipt-*.json")) == []
    assert result["commit"] == (root / "attempted").read_text()


def test_known_native_refusal_remains_creator_owned_without_replay(pending_workspace):
    root, ws, remote = pending_workspace
    process = create(ws, publication_race_environment(root, ws, "rejected"))
    assert process.returncode == 2, process.stderr
    result = json.loads(process.stdout)
    path = Path(result["publication"]["requestPath"])
    hook = ws / ".git/hooks/pre-push"
    hook.write_text("#!/bin/sh\necho 'fixture protection refusal' >&2\nexit 1\n")
    hook.chmod(0o755)
    before = git(remote, "rev-parse", "main").stdout
    stub = load_stub_module()
    with mock.patch.object(stub, "WORKSPACE", ws), mock.patch.object(stub, "README", ws / "README.md"):
        refused = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
        assert refused["publication"]["handoff"] == "refused"
        assert refused["publication"]["owner"] == "creator"
        assert "fixture protection refusal" in refused["publication"]["failure"]
        hook.unlink()
        replay = stub.reconcile_pending(path, publish=True, native_origin="publication-race")
        assert replay["publication"]["handoff"] == "refused"
        assert git(remote, "rev-parse", "main").stdout == before
    assert list((root / "channel").glob("receipt-*.json")) == []
