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


def test_source_replay_preserves_provenance_and_outer_turn_without_provider_work(tmp_path):
    rows = []
    for identity in (42, 43):
        message = {"role": "assistant", "timestamp": identity, "provider": "claude-code", "stopReason": "stop"}
        events = [{"type": "turn_start"}, {"type": "message_start", "message": message}]
        for kind, delta, source in (("text_start", "", 1000), ("text_delta", "one", 1000), ("text_delta", " two", 2000), ("text_end", "", 2000)):
            events.append({"type": "message_update", "assistantMessageEvent": {
                "type": kind, "contentIndex": 0, "delta": delta,
                "streamTiming": {"basis": "anthropicSse", "receivedMs": source},
            }})
        events.append({"type": "message_end", "message": message})
        rows.extend({"nativeReceivedMs": 0, "event": event} for event in events)
    (tmp_path / "upstream-observations.jsonl").write_text("\n".join(map(json.dumps, rows)))
    for mode in ("replay", "batch"):
        emitted, saved, batches = [], [], []
        def batch(events):
            batches.append(events)
            emitted.extend(events)
        fixture.run_measurement(f"measurement-claude-source-{mode}", tmp_path, emitted.append, saved.append, threading.Event(), batch)
        assert sum(e["type"] == "turn_start" for e in emitted) == 1
        assert len(saved) == 2
        assert len(batches) == (1 if mode == "batch" else 0)
        updates = [e["assistantMessageEvent"] for e in emitted if e["type"] == "message_update"]
        assert [u["streamTiming"]["receivedMs"] for u in updates] == [1000, 1000, 2000, 2000] * 2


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


def test_output_holds_sparse_thinking_and_arguments_across_unequal_calls(tmp_path):
    gates = []
    class Release:
        def wait(self, _):
            name = ("output-first", "output-text", "output-text-end", "output-thinking", "output-arguments", "output-arguments-end", "output-second", "output-second-end")[len(gates)]
            gates.append(name)
            (tmp_path / f"release-measurement-{name}").touch()
            return False
    events, saved = [], []
    fixture.run_measurement("measurement-output", tmp_path, events.append, saved.append, Release())
    assert gates == ["output-first", "output-text", "output-text-end", "output-thinking", "output-arguments", "output-arguments-end", "output-second", "output-second-end"]
    updates = [e["assistantMessageEvent"] for e in events if e["type"] == "message_update"]
    assert [u["type"] for u in updates].count("toolcall_delta") == 4
    assert [u["type"] for u in updates].count("text_delta") == 3
    assert len([u for u in updates if u["contentIndex"] == 3 and u["type"] == "text_delta"]) == 1
    assert [u["type"] for u in updates].count("thinking_delta") == 1
    assert len(saved) == 2
    assert saved[0]["message"]["usage"]["output"] == 99999
    assert saved[1]["message"]["usage"]["output"] == 88888


def test_recovery_uses_rpc_shape_and_separate_gated_receipts(tmp_path):
    for name in ("recovery-decrease", "recovery-next", "recovery-arguments", "recovery-end", "recovery-text", "recovery-text-end"):
        (tmp_path / f"release-measurement-{name}").touch()
    events, saved = [], []
    fixture.run_measurement("measurement-recovery", tmp_path, events.append, saved.append, threading.Event())
    updates = [event for event in events if event["type"] == "message_update"]
    assert all("message" not in event for event in updates)
    assert [event["assistantMessageEvent"]["delta"] for event in updates if event["assistantMessageEvent"]["type"] == "text_delta"] == ["establis", "h", "hello", " world"]
    assert [event["assistantMessageEvent"]["delta"] for event in updates if event["assistantMessageEvent"]["type"] == "toolcall_delta"] == ['{"command":"one', ' two three"}']
    assert len(saved) == 1


def test_buffered_short_has_no_artificial_delay(tmp_path):
    events = []
    fixture.run_measurement("measurement-short", tmp_path, events.append, lambda _: None, threading.Event())
    assert [event["assistantMessageEvent"]["type"] for event in events if event["type"] == "message_update"] == ["text_start", "text_delta", "text_end"]


def test_claude_burst_is_one_batch_and_incremental_is_gated(tmp_path):
    events, batches, saved = [], [], []
    fixture.run_measurement("measurement-claude-burst", tmp_path, events.append, saved.append,
                            threading.Event(), batches.append)
    assert len(batches) == 1
    assert batches[0][0]["message"]["provider"] == "claude-code"
    updates = batches[0][1:]
    assert all("message" not in event for event in updates)
    assert [event["assistantMessageEvent"]["delta"] for event in updates[1:4]] == ["one", " two", " three"]
    assert len(saved) == 1
    events.clear()
    saved.clear()
    for name in ("claude-first", "claude-second", "claude-end", "claude-tool"):
        (tmp_path / f"release-measurement-{name}").touch()
    fixture.run_measurement("measurement-claude-incremental", tmp_path, events.append, saved.append,
                            threading.Event(), batches.append)
    assert len(batches) == 1
    assert [event["assistantMessageEvent"]["delta"] for event in events
            if event["type"] == "message_update" and event["assistantMessageEvent"]["type"] == "text_delta"] == ["one", " two three"]
    assert [event["type"] for event in events[-2:]] == ["tool_execution_start", "tool_execution_end"]
    assert len(saved) == 1


def test_missing_provider_does_not_infer_claude_identity_and_zero_has_separate_chunks(tmp_path):
    for name in ("claude-first", "claude-second", "claude-end", "zero-second"):
        (tmp_path / f"release-measurement-{name}").touch()
    events, saved = [], []
    fixture.run_measurement("measurement-claude-unknown", tmp_path, events.append, saved.append,
                            threading.Event())
    assert "provider" not in events[0]["message"]
    assert all("message" not in event for event in events if event["type"] == "message_update")
    events.clear()
    fixture.run_measurement("measurement-zero", tmp_path, events.append, saved.append,
                            threading.Event())
    assert events[0]["message"]["provider"] == "fixture"
    assert [event["assistantMessageEvent"]["delta"] for event in events
            if event["type"] == "message_update" and event["assistantMessageEvent"]["type"] == "text_delta"] == ["a", "b"]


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
