"""Actual publisher/summary/producer preservation after overlap lock retirement.

Only native outcome transport is substituted; this is not native startup proof.
"""
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest
from test_rh_create_task_stub import HARNESS_ROOT, git, init_repo_with_remote, run

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "fixtures"))
from task_ready_fixture import finalize

AGENT = HARNESS_ROOT / "runtime/agent"
spec = importlib.util.spec_from_file_location("summary_ready", AGENT / "rh-task-ready.py")
ready = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ready)


@pytest.mark.parametrize("mode", ["normal", "invalid"])
def test_actual_summary_handoff_preserves_one_publication(tmp_path, monkeypatch, mode):
    ws, remote = init_repo_with_remote(tmp_path)
    (ws / "AGENTS.md").write_text("# Disposable summary smoke\n")
    git(ws, "add", "AGENTS.md")
    git(ws, "commit", "-m", "fixture marker")
    git(ws, "push", "origin", "main")
    channel = tmp_path / "channel"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "summary-test", "workspaceRoot": str(ws)}))
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    published = run([sys.executable, str(AGENT / "rh-create-task-stub.py"),
                     "epics/E9999-test-epic", "summary", "--title", "Summary", "--json"], cwd=ws, env=env)
    assert published.returncode == 0, published.stderr
    publication = json.loads(published.stdout)
    task = ws / publication["task_dir"]
    finalize(task)
    event = publication["commit"]
    receipts = list(channel.glob("receipt-*.json"))
    assert len(receipts) == 1
    receipt = receipts[0].read_bytes()
    (channel / "ready-capability.json").write_text('{"taskReady":1,"enabled":true}')
    (channel / f"outcome-{event}.json").write_text('{"status":"started","message":"fixture acknowledgment, not native proof"}')
    monkeypatch.setenv("PIVAN_TASK_CREATED_CHANNEL", str(channel))
    if mode == "invalid":
        with (task.parent / "INDEX.md").open("a") as stream:
            stream.write("| T0001 | duplicate | 0% | 🟡 Not started |\n")
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    real_run = subprocess.run
    calls = []

    def observed_run(argv, **kwargs):
        assert "rh-sync-progress.py" in argv[1]
        calls.append(argv)
        result = real_run(argv, **kwargs)
        (tmp_path / "sync.log").write_bytes(result.stdout + result.stderr)
        return result

    monkeypatch.setattr(ready.subprocess, "run", observed_run)
    if mode == "normal":
        assert ready.handoff(task)["status"] == "started"
    else:
        with pytest.raises(ready.Refusal) as caught:
            ready.handoff(task)
        assert caught.value.reason == "sync-failed"
    monkeypatch.setattr(ready.subprocess, "run", real_run)
    assert len(calls) == 1
    requests = [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]
    assert len(requests) == (1 if mode == "normal" else 0)
    if mode == "normal":
        identity = requests[0].stat().st_ino, requests[0].read_bytes()
        (task / ".lock").touch()
        def forbidden(*args, **kwargs):
            pytest.fail("replay must not sync")
        monkeypatch.setattr(ready.subprocess, "run", forbidden)
        assert ready.handoff(task)["status"] == "started"
        monkeypatch.setattr(ready.subprocess, "run", real_run)
        assert identity == (requests[0].stat().st_ino, requests[0].read_bytes())
    else:
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
    assert receipts[0].read_bytes() == receipt
    assert (channel / "sequence").read_text() == "1"
    assert git(ws, "rev-parse", "HEAD").stdout == head
    assert git(remote, "rev-parse", "main").stdout == remote_head
