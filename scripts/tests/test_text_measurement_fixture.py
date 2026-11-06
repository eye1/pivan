"""No-provider protocol fixtures keep text boundaries and interruption honest."""
import importlib.util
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


def test_cancelled_block_never_emits_end_or_success(tmp_path):
    events, saved = [], []
    cancelled = threading.Event()
    cancelled.set()
    fixture.run_measurement("measurement-interrupt", tmp_path, events.append, saved.append, cancelled)
    assert [event["type"] for event in events] == ["message_start", "message_update", "message_update"]
    assert events[-1]["assistantMessageEvent"]["type"] == "text_delta"
    assert saved == []
