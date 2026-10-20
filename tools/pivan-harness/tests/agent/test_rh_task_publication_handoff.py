"""Connected publication/handoff tests; pytest stays outside shared stdlib fixtures."""
import json
from pathlib import Path
import subprocess
import sys

import pytest

from test_rh_create_task_stub import (
    HARNESS_ROOT,
    git,
    init_repo_with_remote,
    publication_race_environment,
    run,
)


def handoff_requests(channel):
    return [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]


@pytest.mark.parametrize("mode,refusal", [
    ("tip", None), ("descendant", None), ("tip", "no-receipt"),
    ("tip", "disabled"), ("tip", "unavailable"),
])
def test_supported_cli_recovered_publication_handoff(tmp_path, mode, refusal):
    """Real Git recovery + real public helper; fixture outcome is NOT native startup proof."""
    ws, remote = init_repo_with_remote(tmp_path)
    (ws / "AGENTS.md").write_text("# Isolated CLI fixture\n")
    git(ws, "add", "AGENTS.md")
    git(ws, "commit", "-m", "fixture workspace marker")
    git(ws, "push", "origin", "main")
    env = publication_race_environment(tmp_path, ws, mode, source_cli=True)
    # Handoff/receipt identity is the subject; compatible Git stays real but
    # its orthogonal managed-tool policy need not restart for every command.
    cli = [sys.executable, str(HARNESS_ROOT / "tests/fixtures/fixture_git_cli.py"),
           str(HARNESS_ROOT), "--workspace", str(ws)]
    published = run([*cli, "create-task-stub", "epics/E9999-test-epic", "new-task",
                     "--title", "New Task", "--json", "--max-retries", "1"], cwd=ws, env=env)
    assert published.returncode == 0, published.stderr
    publication = json.loads(published.stdout)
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
    checklist = task / "checklist.md"
    checklist.write_text(checklist.read_text().replace("**Task creation state:** creating", "**Task creation state:** finalized"))
    capability = channel / "ready-capability.json"
    capability.write_text(json.dumps({"taskReady": 1, "enabled": refusal != "disabled"}))
    if refusal == "no-receipt":
        receipts[0].unlink()  # Model an externally retained ticket, not authority adoption.
    elif refusal == "unavailable":
        capability.unlink()
    outcome = {"status": "started", "message": "fixture transport acknowledgment only"}
    if refusal is None:
        (channel / f"outcome-{original}.json").write_text(json.dumps(outcome))
    local_head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    channel_before = {p.name: p.read_bytes() for p in channel.iterdir() if p.is_file()}
    result = run([*cli, "task-start", str(task)], cwd=ws, env=env)
    payload = json.loads(result.stdout)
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
        # Once handed off, a lock/editorial changes must not trigger creator writes.
        (task / ".lock").touch()
        checklist.write_text("already handed off\n")
        replay_before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
        replay = run([*cli, "task-start", str(task)], cwd=ws, env=env)
        assert replay.returncode == 0 and json.loads(replay.stdout) == outcome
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


@pytest.mark.parametrize("consumer", ["rust-prepare", "app-smoke-prepare"])
def test_publication_fixture_consumers_work_without_site_packages(tmp_path, consumer):
    # Rust CI and the app smoke driver deliberately need only the standard library.
    # -I ignores ambient Python routing; -S excludes pytest even on developer hosts.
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
    result = subprocess.run(command, capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr
    assert (workspace / "epics/E9999-test-epic/INDEX.md").is_file()
    assert git(workspace, "rev-parse", "HEAD").stdout == git(workspace, "rev-parse", "origin/main").stdout
