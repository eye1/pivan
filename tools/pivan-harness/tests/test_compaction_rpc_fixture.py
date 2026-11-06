"""Raw fixture conformance; the app/native mapper is exercised separately by smoke."""
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading

import pytest

DRIVER = Path(__file__).resolve().parents[3] / "src-tauri/test-fixtures/pi_error_rpc_driver.py"


@pytest.fixture
def rpc(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi error smoke workspace\n")
    home = tmp_path / "home"
    home.mkdir()
    process = subprocess.Popen(
        [sys.executable, "-B", str(DRIVER)], stdin=subprocess.PIPE, stdout=subprocess.PIPE,
        stderr=subprocess.PIPE, text=True,
        env={**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)},
    )
    events = queue.Queue()

    def read():
        for line in process.stdout:
            events.put(json.loads(line))

    reader = threading.Thread(target=read, daemon=True)
    reader.start()

    def send(command):
        process.stdin.write(json.dumps(command) + "\n")
        process.stdin.flush()

    def until(kind):
        seen = []
        for _ in range(30):
            event = events.get(timeout=10)
            seen.append(event)
            if event["type"] == kind:
                return seen
        pytest.fail(f"No {kind}: {seen}")

    yield tmp_path, send, until
    process.stdin.close()
    process.wait(timeout=10)
    reader.join(timeout=1)
    assert process.returncode == 0, process.stderr.read()


@pytest.mark.parametrize("mode", ["success", "failure", "cancel"])
def test_manual_end_precedes_correlated_response_without_run_settlement(rpc, mode):
    root, send, until = rpc
    (root / "compaction-mode").write_text(mode)
    send({"type": "compact", "id": "compact-1"})
    events = until("response")
    assert [event["type"] for event in events] == ["compaction_start", "compaction_end", "response"]
    end, response = events[1:]
    assert end["reason"] == "manual"
    assert end["aborted"] == (mode == "cancel")
    assert ("result" in end) == (mode == "success")
    assert ("errorMessage" in end) == (mode == "failure")
    assert response["id"] == "compact-1"
    assert response["success"] == (mode == "success")
    send({"type": "get_state", "id": "probe"})
    state = until("response")[-1]["data"]
    assert state["isStreaming"] is False
    assert state["isCompacting"] is False
    assert state["pendingMessageCount"] == 0


@pytest.mark.parametrize("mode", ["auto", "failure", "cancel"])
def test_automatic_outcome_keeps_work_active_until_release(rpc, mode):
    root, send, until = rpc
    send({"type": "prompt", "id": "prompt-1", "message": f"compaction-{mode}"})
    events = until("compaction_end")
    assert events[-1]["willRetry"] is True
    assert events[-1]["aborted"] == (mode == "cancel")
    send({"type": "get_state", "id": "active-probe"})
    assert until("response")[-1]["data"]["isStreaming"] is True
    (root / "release-auto-compaction").touch()
    assert until("agent_settled")[-1]["type"] == "agent_settled"
