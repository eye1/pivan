import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
import threading

FIXTURE = Path(__file__).resolve().parents[2] / "src-tauri/test-fixtures/pi_measurement_rpc_fixture.py"
spec = importlib.util.spec_from_file_location("text_measurement_fixture", FIXTURE)
fixture = importlib.util.module_from_spec(spec)
spec.loader.exec_module(fixture)


def test_repeated_blocks_have_typed_boundaries_and_tools_settle(tmp_path):
    for name in ("text-first", "text-end"):
        (tmp_path / f"release-measurement-{name}").touch()
    events, saved = [], []
    fixture.run_measurement("measurement-text", tmp_path, events.append, saved.append, threading.Event())
    updates = [event["assistantMessageEvent"] for event in events if event["type"] == "message_update"]
    for index in (0, 3):
        assert [update["type"] for update in updates if update["contentIndex"] == index] == ["text_start", "text_delta", "text_end"]
    assert [event["type"] for event in events[-2:]] == ["tool_execution_start", "tool_execution_end"]
    assert events[-2]["toolCallId"] == events[-1]["toolCallId"]
    assert len(saved) == 1


def test_buffered_short_has_no_artificial_delay(tmp_path):
    events = []
    fixture.run_measurement("measurement-short", tmp_path, events.append, lambda _: None, threading.Event())
    assert [event["assistantMessageEvent"]["type"] for event in events if event["type"] == "message_update"] == ["text_start", "text_delta", "text_end"]


def test_rpc_fixture_persists_a_real_parent_chain_and_restores_saved_model(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi error smoke workspace\n")
    home = tmp_path / "home"
    home.mkdir()
    env = {**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)}
    env.pop("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", None)
    driver = FIXTURE.with_name("pi_error_rpc_driver.py")
    def state(*args):
        result = subprocess.run([sys.executable, str(driver), *args], input='{"type":"get_state"}\n',
                                text=True, capture_output=True, env=env, timeout=10, check=True)
        return json.loads(result.stdout)["data"]
    assert state()["model"]["provider"] == "fixture"
    session = Path((tmp_path / "last-session-path").read_text())
    entries = [json.loads(line) for line in session.read_text().splitlines()]
    assert [entry["type"] for entry in entries] == ["session", "model_change", "thinking_level_change"]
    assert entries[2]["parentId"] == entries[1]["id"]
    with session.open("a") as file:
        file.write(json.dumps({"type": "message", "id": "saved-assistant", "parentId": entries[-1]["id"],
                               "message": {"role": "assistant", "provider": "claude-code", "model": "claude-haiku-5-5"}}) + "\n")
    restored = state("--session", str(session))
    assert (restored["model"]["provider"], restored["model"]["id"]) == ("claude-code", "claude-haiku-5-5")
    with session.open("a") as file:
        file.write(json.dumps({"type": "model_change", "id": "actual-fixture-selection", "parentId": "saved-assistant",
                               "provider": "fixture", "modelId": "smoke"}) + "\n")
    restored = state("--session", str(session))
    assert (restored["model"]["provider"], restored["model"]["id"]) == ("fixture", "smoke")


def test_rpc_fixture_serves_read_only_fork_history(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    (workspace / "AGENTS.md").write_text("# Disposable Pi error smoke workspace\n")
    home = tmp_path / "home"
    home.mkdir()
    env = {**os.environ, "HOME": str(home), "PIVAN_WORKSPACE_ROOT": str(workspace)}
    env.pop("PIVAN_TOOL_BOUNDARY_GUARD_CONFIG", None)
    driver = FIXTURE.with_name("pi_error_rpc_driver.py")
    def requests(*lines, session=()):
        result = subprocess.run([sys.executable, str(driver), *session], input="".join(json.dumps(line) + "\n" for line in lines),
                                text=True, capture_output=True, env=env, timeout=10, check=True)
        return [json.loads(line) for line in result.stdout.splitlines()]
    requests({"type": "get_state"})
    session = Path((tmp_path / "last-session-path").read_text())
    with session.open("a") as file:
        for identity, role in (("first-user", "user"), ("reply", "assistant"), ("second-user", "user")):
            content = "fixture text" if role == "user" else [{"type": "text", "text": "fixture reply"}]
            file.write(json.dumps({"type": "message", "id": identity, "message": {"role": role, "content": content}}) + "\n")
    tree, fork = requests({"type": "get_fork_messages", "id": "tree"}, {"type": "fork", "id": "fork", "entryId": "first-user"},
                          session=("--session", str(session)))
    assert tree["success"] and [item["entryId"] for item in tree["data"]["messages"]] == ["first-user", "second-user"]
    assert tree["data"]["messages"][0] == {"entryId": "first-user", "role": "user", "text": "fixture text"}
    assert (fork["success"], fork["error"]) == (False, "Read-only tree fixture cannot fork")


def test_cancelled_block_never_emits_end_or_success(tmp_path):
    events, saved = [], []
    cancelled = threading.Event()
    cancelled.set()
    fixture.run_measurement("measurement-interrupt", tmp_path, events.append, saved.append, cancelled)
    assert [event["type"] for event in events] == ["message_start", "message_update", "message_update"]
    assert events[-1]["assistantMessageEvent"]["type"] == "text_delta"
    assert saved == []
