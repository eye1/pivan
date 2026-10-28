"""A prior close must not suppress a later lifecycle's completion timestamp."""
import importlib.util
import json
import sys
from pathlib import Path

SCRIPT = Path(__file__).resolve().parents[2] / "runtime/agent/rh-task-finalize.py"
spec = importlib.util.spec_from_file_location("execution_time_finalizer", SCRIPT)
finalizer = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = finalizer
spec.loader.exec_module(finalizer)


def test_reclosed_task_records_new_completion_once(tmp_path):
    task = tmp_path / "epics/E9999-fixture/T0999-fixture"
    task.mkdir(parents=True)
    path = task / "kanban.json"
    first = {"at": "2026-07-10T08:00:00Z", "fromLane": "Review/PR", "toLane": "Done", "reason": "finalize helper — task closed"}
    reopen = {"at": "2026-07-10T09:00:00Z", "fromLane": "Done", "toLane": "Coding", "reason": "Operator reopened"}
    metadata = {"schemaVersion": 1, "currentLane": "Review/PR", "substate": "Done evidence pending", "scheduler": {}, "transitions": [first, reopen], "implementationStartedAt": "2026-07-10T07:00:00Z"}
    path.write_text(json.dumps(metadata))
    assert finalizer.set_kanban_done(path)
    result = json.loads(path.read_text())
    assert result["transitions"][:2] == [first, reopen]
    assert len(result["transitions"]) == 3
    assert result["transitions"][-1]["toLane"] == "Done"
    assert result["transitions"][-1]["at"] > reopen["at"]
    assert result["implementationStartedAt"] == metadata["implementationStartedAt"]
    before = path.read_bytes()
    assert not finalizer.set_kanban_done(path)
    assert path.read_bytes() == before
    # A recovered original event may be appended later in audit order without
    # constituting a new lifecycle. Compare instants, not just array positions.
    result["transitions"].append({"at": "2026-07-10T07:00:00Z", "fromLane": None, "toLane": "Coding", "reason": "reviewed historical start recovery"})
    result["transitions"].insert(0, {"at": None, "toLane": "Coding", "reason": "legacy undated activity"})
    path.write_text(json.dumps(result, indent=2, ensure_ascii=False) + "\n")
    before = path.read_bytes()
    assert not finalizer.set_kanban_done(path)
    assert path.read_bytes() == before
