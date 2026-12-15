import json
from pathlib import Path
import sys

import pytest

from harness_kit import (
    CLASSIFICATION, EPIC, HARNESS_ROOT, finalize_stub_checklist, git, handoff_requests, held_writer, init_repo_with_remote,
    publication_cli, publication_race_environment, ready_capability, run, start_outcome,
)


@pytest.mark.parametrize("mode,refusal", [
    ("tip", None), ("descendant", None), ("tip", "no-receipt"),
    ("tip", "disabled"), ("tip", "unavailable"),
])
def test_supported_cli_recovered_publication_handoff(tmp_path, mode, refusal):
    ws, remote = init_repo_with_remote(tmp_path)
    env = publication_race_environment(tmp_path, ws, mode, source_cli=True)
    published = publication_cli(ws, env, "create-task-stub", f"epics/{EPIC}", "new-task", *CLASSIFICATION,
                                "--title", "New Task", "--json", "--max-retries", "1")
    assert published.returncode == 0, published.stderr
    publication = published.json
    original = (tmp_path / "attempted").read_text().strip()
    assert publication["commit"] == original
    assert publication["attempts"][0]["result"] == "already-published"
    task = ws / publication["task_dir"]
    assert publication["task_id"] == "T0001"
    channel = tmp_path / "channel"
    receipts = list(channel.glob("receipt-*.json"))
    assert len(receipts) == 1
    receipt_bytes = receipts[0].read_bytes()
    assert json.loads(receipt_bytes)["eventId"] == original
    assert (channel / "sequence").read_text() == "1"
    checklist = finalize_stub_checklist(task)
    capability = ready_capability(channel, enabled=refusal != "disabled")
    if refusal == "no-receipt":
        receipts[0].unlink()
    elif refusal == "unavailable":
        capability.unlink()
    if refusal is None:
        outcome = start_outcome(channel, original)
    local_head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    channel_before = {p.name: p.read_bytes() for p in channel.iterdir() if p.is_file()}
    result = publication_cli(ws, env, "task-start", task)
    payload = result.json
    assert result.stderr == ""
    if refusal:
        assert result.returncode == 1
        assert payload["reason"] == {"no-receipt": "publication-missing", "disabled": "autostart-disabled", "unavailable": "capability-unavailable"}[refusal]
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
        assert {p.name: p.read_bytes() for p in channel.iterdir() if p.is_file()} == channel_before
        assert not handoff_requests(channel)
    else:
        assert result.returncode == 0 and payload == outcome
        requests = handoff_requests(channel)
        assert len(requests) == 1
        request = requests[0]
        assert json.loads(request.read_text())["publicationId"] == original
        request_identity = (request.stat().st_ino, request.read_bytes())
        (task / ".lock").touch()
        checklist.write_text("already handed off\n")
        replay_before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
        replay = publication_cli(ws, env, "task-start", task)
        assert replay.returncode == 0 and replay.json == outcome
        assert (request.stat().st_ino, request.read_bytes()) == request_identity
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == replay_before
        assert receipts[0].read_bytes() == receipt_bytes
        assert (channel / "sequence").read_text() == "1"
    assert git(ws, "rev-parse", "HEAD").stdout == local_head
    assert git(remote, "rev-parse", "main").stdout == remote_head
    assert len(list((task.parent).glob("T*-new-task"))) == 1
    (tmp_path / "smoke-result.json").write_text(json.dumps({
        "scenario": {"recovery": mode, "refusal": refusal}, "publication": original,
        "result": payload, "requests": len(handoff_requests(channel)),
        "nativeStartupProven": False, "gitAndReceiptIdentityPreserved": True,
    }, indent=2))


def test_legacy_producer_refuses_idle_and_bounds_creator_without_duplicate_sync(tmp_path, monkeypatch):
    import git_mutation_lock as locks
    import task_ready
    from harness_kit import FakeClock, build_task, build_workspace, channel
    task = build_task(build_workspace(tmp_path) / 'T0001-task')
    origin = channel(tmp_path, tmp_path, 'fixture')
    ready_capability(origin)
    event = 'a' * 40
    relative = task.relative_to(tmp_path).as_posix()
    (origin / 'receipt-1.json').write_text(json.dumps({'origin': 'fixture', 'eventId': event, 'taskPath': relative}))
    path = origin / 'ready-producer.lock'
    path.touch()
    clock = FakeClock()
    monkeypatch.setattr(locks, 'time', clock)
    monkeypatch.setattr(task_ready, 'sync_creator_progress', lambda *_: pytest.fail('duplicated sync'))
    with held_writer(path):
        assert task_ready.produce_on_idle(origin, task, tmp_path, 'fixture', event) == {'status': 'unavailable'}
        assert not clock.delays
        with pytest.raises(task_ready.Refusal) as failure:
            task_ready.produce(origin, task)
        assert failure.value.reason == 'handoff-busy' and clock.now == locks.COMMAND
        assert not handoff_requests(origin)
        result = origin / f'outcome-{event}.json'
        result.write_text('{"status":"claimed"}')
        assert task_ready.produce_on_idle(origin, task, tmp_path, 'fixture', event) == {'status': 'retained'}
        assert not handoff_requests(origin) and json.loads(result.read_text()) == {'status': 'claimed'}


@pytest.mark.parametrize("consumer", ["rust-prepare", "app-smoke-prepare"])
def test_publication_fixture_consumers_work_without_site_packages(tmp_path, consumer):
    if consumer == "rust-prepare":
        command = [sys.executable, "-I", "-S", "-c",
                   "import sys; from pathlib import Path; sys.path.insert(0, sys.argv[1]); "
                   "from test_rh_create_task_stub import init_repo_with_remote; "
                   "init_repo_with_remote(Path(sys.argv[2]))",
                   str(Path(__file__).parent), str(tmp_path)]
        workspace = tmp_path / "ws"
    else:
        root = tmp_path / "smoke"
        command = [sys.executable, "-I", "-S",
                   str(HARNESS_ROOT / "tests/fixtures/task_created_rpc_driver.py"),
                   "--prepare", str(root)]
        workspace = root / "scenario/ws"
    result = run(command, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert (workspace / "epics/E9999-test-epic/INDEX.md").is_file()
    assert git(workspace, "rev-parse", "HEAD").stdout == git(workspace, "rev-parse", "origin/main").stdout
