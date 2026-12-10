import fcntl
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import threading
import time

import pytest

PACKAGE = Path(__file__).resolve().parents[1]
MODULE = PACKAGE / "runtime/agent/rh-models.py"
CLI = PACKAGE / "cli.py"
SECRET = "PRIVATE_CHANNEL_AND_AUTH_SENTINEL"
MODELS = [{"provider": "fixture", "id": "scope/model", "ref": "fixture/scope/model",
           "reasoning": True, "thinkingLevels": ["low", "high"]}]
MIXED = MODELS + [{"provider": "fixture", "id": "plain", "ref": "fixture/plain",
                   "reasoning": True, "thinkingLevels": []}]


@pytest.fixture
def origin(tmp_path, monkeypatch):
    channel = tmp_path.resolve() / f"session-{SECRET}"
    channel.mkdir()
    (channel / "models-context.json").write_text('{"models":1}')
    (channel / "models-client.lock").touch()
    monkeypatch.setenv("PIVAN_TASK_START_CHANNEL", str(channel))
    return channel


def run_cli(*args):
    return subprocess.run([sys.executable, str(CLI), *args], capture_output=True, text=True, timeout=5)


def result(process):
    assert process.stderr == "" and SECRET not in process.stdout
    value = json.loads(process.stdout)
    assert process.returncode == (0 if value["status"] == "ok" else 1)
    return value


def test_catalog_help_invalid_arguments_and_no_channel(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    assert "models" in run_cli("--help").stdout
    assert "task-start --model" in run_cli("help", "models").stdout
    assert result(run_cli("models", SECRET))["status"] == "rejected"
    failure = result(run_cli("models"))
    assert failure["status"] == "unavailable" and "Upgrade" in failure["message"]


def test_old_and_revoked_origins_do_not_submit(origin):
    (origin / "create-revoked.json").write_text('{"taskCreateSession":1,"revoked":true}')
    assert result(run_cli("models"))["status"] == "rejected"
    (origin / "models-context.json").unlink()
    failure = result(run_cli("models"))
    assert failure["status"] == "unavailable" and "Upgrade" in failure["message"]
    assert not (origin / "models-request.json").exists()


def test_malformed_channel_fifo_cannot_block_discovery(origin):
    context = origin / "models-context.json"
    context.unlink()
    os.mkfifo(context)
    assert result(run_cli("models"))["status"] == "unavailable"


def test_active_client_protects_slot(origin):
    request = origin / "models-request.json"
    request.write_text("existing")
    with (origin / "models-client.lock").open("rb") as lock:
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        assert result(run_cli("models"))["status"] == "unavailable"
    assert request.read_text() == "existing"


def test_timeout_is_unknown_and_cleans_the_slot(origin):
    helper = runpy.run_path(str(MODULE))
    failure = helper["discover"](wait=0)
    assert failure == {"status": "unknown", "message": helper["RETRY"]}
    assert not (origin / "models-request.json").exists()


@pytest.mark.parametrize("native, expected, compact", [
    ({"status": "ok", "models": MODELS, "warnings": []}, "ok",
     {"status": "ok", "models": ["fixture/scope/model"], "thinkingLevels": {"fixture/scope/model": ["low", "high"]}, "warnings": []}),
    ({"status": "ok", "models": MIXED, "warnings": ["Claude Code choices unavailable"]}, "ok",
     {"status": "ok", "models": ["fixture/scope/model", "fixture/plain"], "thinkingLevels": {"fixture/scope/model": ["low", "high"]}, "warnings": ["Claude Code choices unavailable"]}),
    ({"status": "unavailable", "message": "Check runtime and provider setup"}, "unavailable",
     {"status": "unavailable", "message": "Check runtime and provider setup"}),
    ({"status": "ok", "models": [{**MODELS[0], "authMethod": SECRET}], "warnings": []}, "unknown", None),
])
def test_fresh_origin_correlates_then_cleans_response(origin, native, expected, compact):
    fresh = origin.with_name("session-fresh")
    fresh.mkdir()
    for name in ("models-context.json", "models-client.lock"):
        (fresh / name).write_bytes((origin / name).read_bytes())
    (origin / "create-revoked.json").write_text(json.dumps({"taskCreateSession": 1, "revoked": True, "successor": str(fresh)}))
    request = fresh / "models-request.json"
    outcome = fresh / "models-outcome.json"
    process = subprocess.Popen([sys.executable, str(CLI), "models"], stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        deadline = time.monotonic() + 3
        while not request.exists() and time.monotonic() < deadline:
            time.sleep(0.01)
        observed = json.loads(request.read_text())
        assert set(observed) == {"id", "version"} and observed["version"] == 1
        temporary = fresh / "temporary.json"
        temporary.write_text(json.dumps({"requestId": "another", "result": {"message": SECRET}}))
        temporary.replace(outcome)
        time.sleep(0.15)
        assert process.poll() is None
        temporary.write_text(json.dumps({"requestId": observed["id"], "result": native}))
        temporary.replace(outcome)
        stdout, stderr = process.communicate(timeout=3)
        actual = result(subprocess.CompletedProcess(process.args, process.returncode, stdout, stderr))
        assert actual["status"] == expected
        if expected != "unknown":
            assert actual == compact
            assert SECRET not in json.dumps(actual)
        assert not request.exists() and not outcome.exists()
        assert not (origin / request.name).exists()
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()


def test_compact_shape_keeps_thinking_levels_key_when_none_report_levels():
    helper = runpy.run_path(str(MODULE))
    plain = {**MODELS[0], "thinkingLevels": []}
    actual = helper["compact"]({"status": "ok", "models": [plain], "warnings": []})
    assert actual == {"status": "ok", "models": ["fixture/scope/model"], "thinkingLevels": {}, "warnings": []}
