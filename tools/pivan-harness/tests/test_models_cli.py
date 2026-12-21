import fcntl
import json
import os
from pathlib import Path
import runpy
import subprocess
import sys
import time

import pytest

import model_discovery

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
    assert result(run_cli("models"))["status"] == "unavailable"


def test_operator_wording(monkeypatch):
    monkeypatch.delenv("PIVAN_TASK_START_CHANNEL", raising=False)
    failure = result(run_cli("models"))
    assert "Upgrade" in failure["message"]


def test_old_and_revoked_origins_do_not_submit(origin):
    (origin / "create-revoked.json").write_text('{"taskCreateSession":1,"revoked":true}')
    assert result(run_cli("models"))["status"] == "rejected"
    (origin / "models-context.json").unlink()
    assert result(run_cli("models"))["status"] == "unavailable"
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


def test_fresh_origin_correlates_then_cleans_response(origin):
    warnings = ["Claude Code choices unavailable"]
    native = {"status": "ok", "models": MIXED, "warnings": warnings}
    compact = {"status": "ok", "models": ["fixture/scope/model", "fixture/plain"],
               "thinkingLevels": {"fixture/scope/model": ["low", "high"]}, "warnings": warnings}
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
        assert actual == compact
        assert not request.exists() and not outcome.exists()
        assert not (origin / request.name).exists()
    finally:
        if process.poll() is None:
            process.kill()
            process.communicate()


@pytest.mark.parametrize("levels", [[], ["low", "high"]], ids=["no-levels", "all-report-levels"])
def test_compact_includes_only_reported_levels(levels):
    compact = runpy.run_path(str(MODULE))["compact"]
    native = {"status": "ok", "models": [{**MODELS[0], "thinkingLevels": levels}], "warnings": []}
    assert compact(native) == {"status": "ok", "models": ["fixture/scope/model"],
                               "thinkingLevels": {"fixture/scope/model": levels} if levels else {}, "warnings": []}


def test_correlated_native_failure_passes_through(origin, monkeypatch, capsys):
    unavailable = {"status": "unavailable", "message": "Check runtime and provider setup"}
    publish = model_discovery.task_channel_records.publish

    def reply(path, payload, *, limit):
        publish(path, payload, limit=limit)
        (origin / "models-outcome.json").write_text(json.dumps({"requestId": payload["id"], "result": unavailable}))

    monkeypatch.setattr(model_discovery.task_channel_records, "publish", reply)
    assert runpy.run_path(str(MODULE))["main"]([]) == 1
    captured = capsys.readouterr()
    assert not captured.err and SECRET not in captured.out
    assert json.loads(captured.out) == unavailable
    assert not (origin / "models-request.json").exists() and not (origin / "models-outcome.json").exists()
