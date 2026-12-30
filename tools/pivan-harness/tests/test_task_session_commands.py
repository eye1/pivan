import json
from pathlib import Path
import subprocess
import sys
import time

import pytest
from task_channel_records import publish

SHELL = Path(__file__).resolve().parents[1] / "runtime/agent/rh-task-subscriptions.py"
CLOSE = SHELL.with_name("rh-task-session-close.py")
DUTY = SHELL.with_name("rh-duty.py")


@pytest.mark.parametrize(("command", "args", "body", "action", "status"), [
    ("task-subscriptions", [], "", {"action": "list"}, "ok"),
    ("task-subscribe", ["task"], "", {"action": "subscribe"}, "ok"),
    ("task-unsubscribe", ["task"], "", {"action": "unsubscribe"}, "ok"),
    ("task-message", ["task", "--role", "planning", "--stdin"], "Keep the agreed scope.\n",
     {"action": "message", "role": "planning", "text": "Keep the agreed scope.\n"}, "ok"),
    ("task-message", ["task", "--stdin"], "Keep the agreed scope.",
     {"action": "message", "role": None, "text": "Keep the agreed scope."}, "rejected"),
    ("task-message", ["--creator", "a" * 32, "--stdin"], "Questionnaire answers:\nFixture only",
     {"action": "message", "creatorRequestId": "a" * 32, "role": None, "text": "Questionnaire answers:\nFixture only"}, "ok"),
    ("task-session-close", ["task", "--role", "implementation"], "", {"action": "close", "role": "implementation"}, "closed"),
    ("task-session-close", ["task", "--role", "review"], "", {"action": "close", "role": "review"}, "closed"),
    ("task-session-close", ["task", "--replaced"], "", {"action": "close-replaced", "transcript": None}, "closed"),
    ("task-session-close", ["task", "--replaced", "--transcript", "/a path/old.jsonl"], "",
     {"action": "close-replaced", "transcript": "/a path/old.jsonl"}, "closed"),
    ("task-session-close", ["--creator", "a" * 32], "", {"action": "close", "creatorRequestId": "a" * 32}, "refused"),
    ("task-session-close", ["task"], "", {"action": "close", "role": None}, "unknown"),
    ("duty", ["list"], "", {"action": "duty-list"}, "ok"),
    ("duty", ["repair", "100"], "", {"action": "duty-repair", "runId": 100}, "ok"),
    ("duty", ["decline", "101", "--reason", "Fixed on main"], "",
     {"action": "duty-decline", "runId": 101, "reason": "Fixed on main"}, "ok"),
])
def test_session_watch_shell_submits_to_live_origin(tmp_path, monkeypatch, command, args, body, action, status):
    origin = tmp_path.resolve() / "session-initial"
    origin.mkdir()
    renewed = origin.parent / "session-renewed"
    renewed.mkdir()
    publish(origin / "create-revoked.json", {"revoked": True, "successor": str(renewed)})
    inbox = renewed / "session-watch-v1"
    inbox.mkdir()
    publish(inbox / "capability.json", {"taskSessionWatch": 1})
    markers = {"capability.json"}
    if action["action"] == "close":
        publish(inbox / "session-close.json", {"sessionClose": 1})
        markers.add("session-close.json")
    if action["action"] == "close-replaced":
        publish(inbox / "session-close-replaced.json", {"sessionCloseReplaced": 1})
        markers.add("session-close-replaced.json")
    if command == "duty":
        publish(inbox / "duty.json", {"dutySession": 1})
        markers.add("duty.json")
    if "creatorRequestId" in action:
        publish(inbox / "creator-message.json", {"creatorMessage": 1})
        markers.add("creator-message.json")
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(origin))
    monkeypatch.setenv("PIVAN_INVOKER_CWD", str(tmp_path.resolve()))
    entry = {"task-session-close": [str(CLOSE)], "duty": [str(DUTY)]}.get(command, [str(SHELL), command])
    with subprocess.Popen([sys.executable, *entry, *args], text=True, cwd=tmp_path,
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as runner:
        try:
            runner.stdin.write(body)
            runner.stdin.close()
            runner.stdin = None
            deadline = time.monotonic() + 5
            paths = []
            while not paths and runner.poll() is None and time.monotonic() < deadline:
                paths = list(inbox.glob("request-*.json"))
                if not paths:
                    time.sleep(0.02)
            assert len(paths) == 1
            request = paths[0]
            expected = {**action, **({"task": str(tmp_path.resolve() / "task")} if args and args[0] == "task" else {})}
            assert json.loads(request.read_text()) == expected
            name = request.name.removeprefix("request-")
            request.rename(inbox / f"claim-{name}")
            outcome = {"status": status}
            if command == "task-message" and status == "ok":
                outcome.update(delivery="queued", route="steer" if "--creator" in args else "prompt")
            if status == "rejected":
                outcome["message"] = "Only an epic assistant can message other sessions. No message was sent."
            if status in {"refused", "unknown"}:
                outcome["reason"] = "Smoke fixture reason"
            publish(inbox / f"outcome-{name}", outcome)
            result, stderr = runner.communicate(timeout=5)
            succeeded = status in {"ok", "closed"}
            assert runner.returncode == (0 if succeeded else 1), stderr
            assert json.loads(result) == outcome
            assert {path.name for path in inbox.iterdir()} == markers
        finally:
            if runner.poll() is None:
                runner.terminate()


def test_old_app_refuses_without_writing_a_request(tmp_path, monkeypatch):
    old_channel = tmp_path.resolve()
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(old_channel))
    result = subprocess.run([sys.executable, str(SHELL), "task-subscriptions"], capture_output=True, text=True, timeout=5)
    assert result.returncode == 1
    assert json.loads(result.stdout)["message"]
    assert list(old_channel.iterdir()) == []


def test_old_watch_app_refuses_creator_message_without_submitting(tmp_path, monkeypatch):
    origin = tmp_path.resolve()
    inbox = origin / "session-watch-v1"
    inbox.mkdir()
    publish(inbox / "capability.json", {"taskSessionWatch": 1})
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(origin))
    result = subprocess.run([sys.executable, str(SHELL), "task-message", "--creator", "a" * 32, "--stdin"],
                            input="Direction", capture_output=True, text=True, timeout=5)
    assert result.returncode == 1
    assert json.loads(result.stdout)["status"] == "rejected"
    assert {path.name for path in inbox.iterdir()} == {"capability.json"}


@pytest.mark.parametrize("args", [[], ["task", "--creator", "x"], ["--creator", "x", "--role", "planning"],
                                  ["task", "--role", "worker"], ["task", "--stdin"],
                                  ["task", "--role", "implementation", "--replaced"],
                                  ["--creator", "x", "--replaced"], ["task", "--transcript", "/old.jsonl"]])
def test_close_rejects_invalid_arguments(args):
    result = subprocess.run([sys.executable, str(CLOSE), *args], capture_output=True, timeout=5)
    assert result.returncode == 2
    assert not result.stdout


@pytest.mark.parametrize("args", [["task"], ["--creator", "a" * 32], ["task", "--replaced"]])
def test_close_checks_capabilities_before_publishing(tmp_path, monkeypatch, args):
    origin = tmp_path.resolve()
    inbox = origin / "session-watch-v1"
    inbox.mkdir()
    publish(inbox / "capability.json", {"taskSessionWatch": 1})
    if args != ["task"]:
        publish(inbox / "session-close.json", {"sessionClose": 1})
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(origin))
    result = subprocess.run([sys.executable, str(CLOSE), *args], capture_output=True, text=True, timeout=5)
    assert result.returncode == 1
    outcome = json.loads(result.stdout)
    assert outcome["status"] == "refused"
    assert "matching app/runtime upgrade" in outcome["reason"]
    assert not list(inbox.glob("request-*.json"))


def test_operator_wording(tmp_path, monkeypatch):
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(tmp_path.resolve()))
    result = subprocess.run([sys.executable, str(SHELL), "task-subscriptions"], capture_output=True, text=True, timeout=5)
    assert "upgrade app and runtime together" in json.loads(result.stdout)["message"]
