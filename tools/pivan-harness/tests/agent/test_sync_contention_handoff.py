"""Actual publisher and sync subprocess, with only native outcome transport substituted."""
from contextlib import ExitStack
import importlib.util
import json
import os
from pathlib import Path
import select
import subprocess
import sys

import pytest
import workspace_effects
from test_rh_create_task_stub import HARNESS_ROOT, git, init_repo_with_remote, run

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "fixtures"))
from task_ready_fixture import finalize

AGENT = HARNESS_ROOT / "runtime/agent"
spec = importlib.util.spec_from_file_location("contention_ready", AGENT / "rh-task-ready.py")
ready = importlib.util.module_from_spec(spec)
spec.loader.exec_module(ready)


@pytest.mark.parametrize("mode", ["recover", "exhaust", "invalid"])
def test_actual_contention_handoff_preserves_one_publication(tmp_path, monkeypatch, mode):
    ws, remote = init_repo_with_remote(tmp_path)
    (ws / "AGENTS.md").write_text("# Disposable contention smoke\n")
    git(ws, "add", "AGENTS.md")
    git(ws, "commit", "-m", "fixture marker")
    git(ws, "push", "origin", "main")
    channel = tmp_path / "channel"
    channel.mkdir()
    (channel / "context.json").write_text(json.dumps({"schemaVersion": 1, "origin": "contention-test", "workspaceRoot": str(ws)}))
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(ws), "PIVAN_TASK_CREATED_CHANNEL": str(channel)}
    published = run([sys.executable, str(AGENT / "rh-create-task-stub.py"),
                     "epics/E9999-test-epic", "contention", "--title", "Contention", "--json"], cwd=ws, env=env)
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
    with ExitStack() as held:
        if mode != "invalid":
            held.enter_context(workspace_effects.effect(ws))

        def observed_run(argv, **kwargs):
            # Observe the actual child's first contention diagnostic as a barrier;
            # no synthetic Busy, shortened wait, fake receipt or publication retry.
            assert "rh-sync-progress.py" in argv[1]
            calls.append(argv)
            with subprocess.Popen(argv, cwd=kwargs["cwd"], env=kwargs["env"],
                                  stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as child:
                first = ""
                if mode == "recover":
                    readable, _, _ = select.select([child.stderr], [], [], 12)
                    assert readable, "missing admission barrier"
                    first = child.stderr.readline()
                    assert first == "Summary admission contention: attempt 1/3\n"
                    checklist = task / "checklist.md"
                    checklist.write_text(checklist.read_text().replace("🟡 Not started", "🟡 In progress"))
                    held.close()
                out, err = child.communicate(timeout=20)
                err = first + err
                (tmp_path / "sync.log").write_text(out + err)
                if child.returncode:
                    raise subprocess.CalledProcessError(child.returncode, argv, output=out, stderr=err)
                return subprocess.CompletedProcess(argv, child.returncode, out, err)

        monkeypatch.setattr(ready.subprocess, "run", observed_run)
        if mode == "recover":
            assert ready.handoff(task)["status"] == "started"
        else:
            with pytest.raises(ready.Refusal) as caught:
                ready.handoff(task)
            assert caught.value.reason == "sync-failed"
        monkeypatch.setattr(ready.subprocess, "run", real_run)
    assert len(calls) == 1  # The producer has no second retry budget.
    requests = [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]
    assert len(requests) == (1 if mode == "recover" else 0)
    log = (tmp_path / "sync.log").read_text()
    if mode == "recover":
        assert "recovered: attempt 2/3" in log
        assert "🟡 In progress" in (task.parent / "INDEX.md").read_text()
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
        assert log.count("Summary admission contention:") == (3 if mode == "exhaust" else 0)
    assert receipts[0].read_bytes() == receipt
    assert (channel / "sequence").read_text() == "1"
    assert git(ws, "rev-parse", "HEAD").stdout == head
    assert git(remote, "rev-parse", "main").stdout == remote_head
    (tmp_path / "smoke-result.json").write_text(json.dumps({
        "mode": mode, "publication": event, "producerSyncCalls": len(calls),
        "requests": len(requests), "receiptUnchanged": True, "nativeStartupProven": False,
    }, indent=2))
