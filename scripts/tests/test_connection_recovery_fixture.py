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


def test_a_held_task_worker_turn_ends_with_the_recorded_codex_errors_and_hints(tmp_path):
    root = tmp_path / "fixture"
    driver.prepare(root)
    (root / "connection-task-run").touch()
    (root / "release-connection-task-run").touch()
    process = subprocess.Popen(
        [sys.executable, "-u", str(DRIVER), "--mode", "rpc"],
        env={**os.environ, "HOME": str(root / "home"), "PIVAN_WORKSPACE_ROOT": str(root / "workspace")},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
    )
    watchdog = threading.Timer(10, process.kill)
    watchdog.start()
    try:
        prompt = "You are the single Pivan Kanban task-run session for T0001."
        process.stdin.write(json.dumps({"type": "prompt", "message": prompt, "id": "start"}) + "\n")
        process.stdin.flush()
        events = []
        for line in process.stdout:
            events.append(json.loads(line))
            if [event.get("code") for event in events].count(0) == 3:
                break
        process.stdin.close()
        assert process.wait(timeout=5) == 0
    finally:
        watchdog.cancel()
        process.kill()
    errors = [event["message"]["errorMessage"] for event in events if event["type"] == "message_end"]
    assert errors == list(driver.CONNECTION_FAILURES["openai"])
    assert [event["type"] for event in events].index("agent_settled") < len(events) - 3


def test_only_the_first_delivery_after_the_marker_loses_its_connection(tmp_path):
    root = tmp_path / "fixture"
    driver.prepare(root)
    (root / "connection-delivery").touch()
    process = subprocess.Popen(
        [sys.executable, "-u", str(DRIVER), "--mode", "rpc"],
        env={**os.environ, "HOME": str(root / "home"), "PIVAN_WORKSPACE_ROOT": str(root / "workspace")},
        stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True,
    )
    watchdog = threading.Timer(10, process.kill)
    watchdog.start()

    def turn(message):
        process.stdin.write(json.dumps({"type": "prompt", "message": message, "id": "delivery"}) + "\n")
        process.stdin.flush()
        events = []
        while not events or events[-1]["type"] != "agent_settled":
            events.append(json.loads(process.stdout.readline()))
        return events

    try:
        prompt = "[Pivan session delivery]\nWorker ended."
        dropped = turn(prompt)
        # The wake hints follow settlement and precede the next turn's events.
        read = turn(prompt)
        process.stdin.close()
        assert process.wait(timeout=5) == 0
    finally:
        watchdog.cancel()
        process.kill()
    starts = [event["message"]["content"] for event in dropped if event["type"] == "message_start"]
    assert starts == [prompt]
    errors = [event["message"]["errorMessage"] for event in dropped if event["type"] == "message_end"
              and "errorMessage" in event["message"]]
    assert errors == list(driver.CONNECTION_FAILURES["openai"])
    assert not [event for event in read if event["type"] == "message_end" and "errorMessage" in event["message"]]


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
