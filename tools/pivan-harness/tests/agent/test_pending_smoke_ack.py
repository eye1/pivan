"""Pure fixture synchronization regression; not native publication/start evidence."""
import importlib.util
import json
from pathlib import Path

from test_rh_create_task_stub import HARNESS_ROOT


def test_pending_smoke_waits_for_followup_native_ack(tmp_path, monkeypatch):
    spec = importlib.util.spec_from_file_location("pending_smoke_fixture", HARNESS_ROOT / "tests/fixtures/task_created_rpc_driver.py")
    driver = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(driver)
    home = tmp_path / "isolated-home"
    monkeypatch.setenv("PIVAN_TASK_CREATED_SMOKE_HOME", str(home))
    channel = home / "Library/Application Support/com.pivan.app/task-created-receipts/origin-fixture"
    channel.mkdir(parents=True)
    workspace = tmp_path / "ws"
    task = workspace / "epics/E9999-test-epic/T0001-smoke-created"
    task.mkdir(parents=True)
    (workspace / "AGENTS.md").write_text("# Disposable task-created smoke workspace\n")
    (task / "plan.md").write_text("Safe preparation before publication\n")
    commit = "a" * 40
    (channel / "context.json").write_text(json.dumps({"workspaceRoot": str(workspace)}))
    (channel / "pending-smoke-result.json").write_text(json.dumps({"task_dir": str(task), "commit": commit}))
    (channel / "receipt-1.json").write_text(json.dumps({"eventId": commit, "commit": commit, "sequence": 1}))
    waits = []
    def acknowledge(delay):
        waits.append(delay)
        (channel / "acknowledged").write_text("1")
    monkeypatch.setattr(driver.time, "sleep", acknowledge)
    driver.verify_pending(tmp_path, "published")
    assert waits == [0.1]
