import json
import os
import shutil
import subprocess
import sys

import pytest
from fixtures.task_ready_fixture import finalize
from harness_kit import HARNESS_ROOT, git, init_repo_with_remote, run
from task_ready import verify

AGENT = HARNESS_ROOT / "runtime/agent"


@pytest.mark.parametrize("mode", ["normal", "invalid"])
def test_actual_summary_handoff_preserves_one_publication(tmp_path, mode):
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
                     "epics/E9999-test-epic", "summary", "--work-type", "  Fixture change  ", "--area", "Kanban & CI", "--title", "Summary", "--json"], cwd=ws, env=env)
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
    if mode == "invalid":
        with (task.parent / "INDEX.md").open("a") as stream:
            stream.write("| T0001 | duplicate | 0% | 🟡 Not started |\n")
    before = {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()}
    head = git(ws, "rev-parse", "HEAD").stdout
    remote_head = git(remote, "rev-parse", "main").stdout
    agent = tmp_path / "runtime/agent"
    shutil.copytree(AGENT, agent, ignore=shutil.ignore_patterns("__pycache__"))
    sync_call_log = tmp_path / "sync-calls"
    sync = agent / "rh-sync-progress.py"
    sync.rename(agent / "actual-sync.py")
    sync.write_text(
        "from pathlib import Path\nfrom runpy import run_path\n"
        f"with Path({str(sync_call_log)!r}).open('a') as log:\n    log.write('sync\\n')\n"
        "run_path(str(Path(__file__).with_name('actual-sync.py')), run_name='__main__')\n"
    )
    command = [sys.executable, str(agent / "rh-task-start.py"), str(task)]
    if mode == "normal":
        with subprocess.Popen(command, cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as first:
            with subprocess.Popen(command, cwd=ws, env=env, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True) as second:
                for process in (first, second):
                    stdout, stderr = process.communicate(timeout=10)
                    assert process.returncode == 0 and not stderr
                    assert json.loads(stdout)["status"] == "started"
    else:
        failed = run(command, cwd=ws, env=env)
        assert failed.returncode == 1 and not failed.stderr
        assert json.loads(failed.stdout)["reason"] == "sync-failed"
    assert sync_call_log.read_text().splitlines() == ["sync"]
    requests = [p for p in channel.glob("ready-*.json") if p.name != "ready-capability.json"]
    assert len(requests) == (1 if mode == "normal" else 0)
    if mode == "normal":
        identity = requests[0].stat().st_ino, requests[0].read_bytes()
        assert json.loads(identity[1])["digest"] == verify(task, ws)
        (task / ".lock").touch()
        replay = run(command, cwd=ws, env=env)
        assert replay.returncode == 0 and not replay.stderr
        assert json.loads(replay.stdout)["status"] == "started"
        assert sync_call_log.read_text().splitlines() == ["sync"]
        assert identity == (requests[0].stat().st_ino, requests[0].read_bytes())
    else:
        assert {str(p.relative_to(ws)): p.read_bytes() for p in (ws / "epics").rglob("*") if p.is_file()} == before
    assert receipts[0].read_bytes() == receipt
    assert (channel / "sequence").read_text() == "1"
    assert git(ws, "rev-parse", "HEAD").stdout == head
    assert git(remote, "rev-parse", "main").stdout == remote_head
