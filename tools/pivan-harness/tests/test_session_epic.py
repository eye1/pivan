import json
from pathlib import Path
import subprocess
import sys
import time

import pytest
from task_channel_records import publish

CLI = Path(__file__).resolve().parents[1] / "cli.py"


@pytest.fixture
def workspace(tmp_path, monkeypatch):
    root = tmp_path.resolve()
    for directory in ("epics/E0014-demo", ".agents/skills"):
        (root / directory).mkdir(parents=True)
    for marker in ("README.md", "AGENTS.md"):
        (root / marker).write_text("Fixture\n")
    monkeypatch.setenv("PIVAN_WORKSPACE_ROOT", str(root))
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(root))
    inbox = root / "session-watch-v1"
    inbox.mkdir()
    publish(inbox / "capability.json", {"taskSessionWatch": 1})
    return root


def attach(workspace, epic):
    return subprocess.run([sys.executable, CLI, "session-epic", epic], cwd=workspace,
                          capture_output=True, timeout=60)


@pytest.mark.parametrize(("selection", "outcome"), [
    ("E0014", {"status": "ok", "epicId": "E0014", "epicPath": "/workspace/epics/E0014-demo"}),
    ("E0014-demo", {"status": "rejected", "message": "Fixture refusal"}),
])
def test_attach_submits_the_epic_id_and_maps_the_receipt_to_exit(workspace, selection, outcome):
    inbox = workspace / "session-watch-v1"
    publish(inbox / "session-epic.json", {"sessionEpic": 1})
    with subprocess.Popen([sys.executable, CLI, "session-epic", selection], cwd=workspace,
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE) as runner:
        try:
            deadline = time.monotonic() + 10
            while not (requests := list(inbox.glob("request-*.json"))) and runner.poll() is None:
                assert time.monotonic() < deadline, "session-epic did not submit to the inbox"
                time.sleep(0.02)
            request, = requests
            assert json.loads(request.read_text()) == {"action": "session-epic", "epicId": "E0014"}
            suffix = request.name.removeprefix("request-")
            request.rename(inbox / f"claim-{suffix}")
            publish(inbox / f"outcome-{suffix}", outcome)
            stdout, stderr = runner.communicate(timeout=60)
            assert runner.returncode == (0 if outcome["status"] == "ok" else 1), stderr
            assert json.loads(stdout) == outcome
        finally:
            if runner.poll() is None:
                runner.terminate()


@pytest.mark.parametrize(("selection", "channel", "reason"), [
    ("E0099", True, "existing, unambiguous epic"),
    ("demo", True, "existing, unambiguous epic"),
    ("E0014", True, "matching app/runtime upgrade"),
    ("E0014", False, "live Pivan conversation"),
])
def test_attach_refuses_without_submitting(workspace, monkeypatch, selection, channel, reason):
    if not channel:
        monkeypatch.delenv("PIVAN_TASK_START_CHANNEL")
    result = attach(workspace, selection)
    assert result.returncode == 1, result.stderr
    receipt = json.loads(result.stdout)
    assert receipt["status"] == "rejected"
    assert reason in receipt["message"]
    assert "The epic is unaffected." in receipt["message"]
    assert not list((workspace / "session-watch-v1").glob("request-*.json"))
