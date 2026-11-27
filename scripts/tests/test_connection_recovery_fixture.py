"""Raw fixture contract, not proof of product admission or real-service recovery."""
import importlib.util
import json
import os
from pathlib import Path
import queue
import subprocess
import sys
import threading

import pytest

DRIVER = Path(__file__).resolve().parents[2] / "src-tauri/test-fixtures/pi_error_rpc_driver.py"
spec = importlib.util.spec_from_file_location("connection_driver", DRIVER)
driver = importlib.util.module_from_spec(spec)
spec.loader.exec_module(driver)


@pytest.mark.parametrize("auto_fail", [False, True])
@pytest.mark.parametrize("scenario", ["connection-recovery", "connection-offline", "connection-healthy", "connection-stopped", "connection-question"])
def test_raw_connection_scenarios_keep_identity_and_emit_only_fixture_hints(tmp_path, scenario, auto_fail):
    root = tmp_path / "fixture"
    driver.prepare(root)
    if auto_fail:
        (root / "connection-auto-fail").touch()
    process = subprocess.Popen(
        [sys.executable, "-u", str(DRIVER), "--mode", "rpc"],
        env={**os.environ, "HOME": str(root / "home"), "PIVAN_WORKSPACE_ROOT": str(root / "workspace")},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True,
    )
    events = queue.Queue()
    reader = threading.Thread(target=lambda: [events.put(json.loads(line)) for line in process.stdout], daemon=True)
    reader.start()

    def send(message, identity):
        process.stdin.write(json.dumps({"type": "prompt", "message": message, "id": identity}) + "\n")
        process.stdin.flush()

    def until(predicate):
        observed = []
        while True:
            event = events.get(timeout=5)
            observed.append(event)
            if predicate(event):
                return observed

    try:
        send(scenario, "operator")
        if scenario == "connection-offline":
            observed = until(lambda event: event.get("type") == "pivan_connection_recovery_fixture_hint" and event.get("code") == 1)
            assert [event["code"] for event in observed if event["type"] == "pivan_connection_recovery_fixture_hint"] == [2, 0, 0, 0, 1]
        elif scenario == "connection-question":
            observed = until(lambda event: event.get("type") == "extension_ui_request")
        else:
            observed = until(lambda event: event.get("type") == "agent_settled")
        assert all(not event["type"].startswith("pi-rpc:") for event in observed)
        settled = next((event for event in observed if event["type"] == "agent_settled"), None)
        if scenario == "connection-question":
            assert settled is None
        else:
            assert settled["aborted"] == (scenario == "connection-stopped")
        assert any(event["type"] == "extension_ui_request" for event in observed) == (scenario == "connection-question")
        history = (root / "last-session-path").read_text()
        if scenario in {"connection-recovery", "connection-offline"}:
            send("Automatic connection recovery: fixture continuation", "automatic")
            continued = until(lambda event: event.get("type") == "agent_settled")
            assert any(event.get("id") == "automatic" and event.get("success") is True for event in continued)
            assert any(event.get("message", {}).get("stopReason") == ("error" if auto_fail else "stop") for event in continued)
        assert (root / "last-session-path").read_text() == history
        processes = [json.loads(line) for line in (root / "processes.jsonl").read_text().splitlines()]
        assert len(processes) == 1 and processes[0]["pid"] == process.pid
    finally:
        process.stdin.close()
        process.wait(timeout=5)
        reader.join(timeout=5)
        assert process.returncode == 0, process.stderr.read()
