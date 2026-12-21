import json
from pathlib import Path
import subprocess
import sys
import time

import pytest
from task_channel_records import publish

CLI = Path(__file__).resolve().parents[1] / "cli.py"


@pytest.fixture
def inbox(tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(tmp_path.resolve()))
    inbox_dir = tmp_path / "session-watch-v1"
    inbox_dir.mkdir()
    publish(inbox_dir / "capability.json", {"taskSessionWatch": 1})
    return inbox_dir


@pytest.mark.parametrize("body", [b"", b" \t\n", b"\xff", "é".encode() * 128 + b"x"])
def test_notify_refuses_invalid_input_without_submitting(inbox, body):
    publish(inbox / "notify.json", {"sessionNotify": 1})
    result = subprocess.run([sys.executable, CLI, "notify", "--stdin"], cwd=inbox.parent,
                            input=body, capture_output=True, timeout=60)
    assert result.returncode == 1
    receipt = json.loads(result.stdout)
    assert set(receipt) == {"status", "message"}
    assert receipt["status"] == "rejected"
    assert not list(inbox.glob("request-*.json"))


def test_notify_refuses_missing_capability(inbox):
    result = subprocess.run([sys.executable, CLI, "notify", "--stdin"], cwd=inbox.parent,
                            input=b"Fixture only", capture_output=True, timeout=60)
    assert result.returncode == 1
    receipt = json.loads(result.stdout)
    assert receipt["status"] == "rejected"
    assert "matching app/runtime" in receipt["message"]
    assert not list(inbox.glob("request-*.json"))


@pytest.mark.parametrize(("status", "explicit"), [
    ("delivered", False), ("suppressed", True), ("not-permitted", False),
    ("unknown", False), ("rejected", False),
])
def test_notify_sends_once_and_maps_receipt_to_exit(inbox, status, explicit):
    publish(inbox / "notify.json", {"sessionNotify": 1})
    task = inbox.parent / "task" if explicit else None
    session = "fixture-session" if explicit else None
    args = ["--task", "task", "--session", session] if explicit else []
    text = "é" * 128
    with subprocess.Popen([sys.executable, CLI, "notify", "--stdin", *args], cwd=inbox.parent,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as runner:
        try:
            runner.stdin.write(text.encode())
            runner.stdin.close()
            runner.stdin = None
            deadline = time.monotonic() + 10
            while not (requests := list(inbox.glob("request-*.json"))) and runner.poll() is None:
                assert time.monotonic() < deadline, "notify did not submit to the inbox"
                time.sleep(0.02)
            request, = requests
            assert json.loads(request.read_text()) == {
                "action": "notify", "text": text, "task": str(task) if task else None, "session": session,
            }
            suffix = request.name.removeprefix("request-")
            request.rename(inbox / f"claim-{suffix}")
            expected = {"status": status, "message": "Fixture receipt"}
            publish(inbox / f"outcome-{suffix}", expected)
            stdout, stderr = runner.communicate(timeout=60)
            assert runner.returncode == (0 if status == "delivered" else 1), stderr
            assert json.loads(stdout) == expected
            assert {path.name for path in inbox.iterdir()} == {"capability.json", "notify.json"}
        finally:
            if runner.poll() is None:
                runner.terminate()
