from __future__ import annotations

import json
import subprocess
import sys

import pytest
from harness_kit import AGENT, build_task, build_workspace, scheduler_record

import session_copies
from git_mutation_lock import COMMAND, kanban_writer
from task_resource_fence import revisions

DONE = {"currentLane": "Done", "substate": "Complete"}


def entry(name, size=10, cost=1.25):
    row = {"kind": "implementation", "model": "p/m", "knownCostUsd": cost, "incomplete": False,
           "workingMs": None, "timeIncomplete": True, "started": 1}
    return {"file": name, "bytes": size, "rows": [row]}


def finished(root, name="T0001-done", status="✅ Done", metadata=None):
    task = build_workspace(root) / name
    build_task(task, status=status, metadata={**DONE, **(metadata or {})}, items=(("x", "Done."),))
    return task


def batch(task, *entries):
    return json.dumps({"tasks": [{"taskPath": str(task), "sessions": list(entries)}]})


def scratch(root, task):
    return root / "scratch.noindex" / task.parent.name[:5] / task.name[:5]


def test_only_the_new_list_changes_and_other_entries_stay(tmp_path):
    other = {"file": "b.jsonl", "bytes": 3, "rows": []}
    task = finished(tmp_path, metadata={"savedSessions": [other, "kept as it is"]})
    path = task / "kanban.json"
    before = json.loads(path.read_text())

    result = session_copies.save(tmp_path, batch(task, entry("c.jsonl"), entry("a.jsonl")))

    assert result == {"written": 1, "skipped": []}
    after = json.loads(path.read_text())
    assert after.pop("savedSessions") == [entry("a.jsonl"), other, entry("c.jsonl"), "kept as it is"]
    before.pop("savedSessions")
    assert after == before and list(after) == list(before)
    written = path.read_bytes()
    assert session_copies.save(tmp_path, batch(task, entry("a.jsonl"))) == {"written": 0, "skipped": []}
    assert path.read_bytes() == written


def test_a_save_leaves_no_new_folder_and_no_resource_generation(tmp_path):
    task = finished(tmp_path)
    session_copies.save(tmp_path, batch(task, entry("a.jsonl")))
    assert not scratch(tmp_path, task).exists()
    assert revisions(tmp_path, task) == []

    scratch(tmp_path, task).mkdir(parents=True)
    session_copies.save(tmp_path, batch(task, entry("a.jsonl", 11)))
    assert scratch(tmp_path, task).is_dir()


@pytest.mark.parametrize("status, metadata", [
    ("🟡 In progress", {}),
    ("✅ Done", {"currentLane": "Coding"}),
    ("❌ Cancelled", {}),
    ("✅ Done", {"scheduler": scheduler_record(runState="running", lastHeartbeat="2999-01-01T00:00:00Z")}),
    ("✅ Done", {"savedSessions": {"damaged": True}}),
])
def test_a_reopened_running_or_damaged_task_is_skipped(tmp_path, status, metadata):
    task = finished(tmp_path, status=status, metadata=metadata)
    before = (task / "kanban.json").read_bytes()
    result = session_copies.save(tmp_path, batch(task, entry("a.jsonl")))
    assert result["written"] == 0 and [item["taskPath"] for item in result["skipped"]] == [str(task)]
    assert (task / "kanban.json").read_bytes() == before


def test_a_cancelled_task_with_a_stale_run_is_saved(tmp_path):
    stale = scheduler_record(runState="running", lastHeartbeat="2026-01-01T00:00:00Z")
    task = finished(tmp_path, status="❌ Cancelled", metadata={"currentLane": "Cancelled", "scheduler": stale})
    copy = {**entry("a.jsonl"), "handoff": {
        "at": 1,
        "text": "## Task handoff <!-- pivan-task-handoff: cancelled -->\n\n**Stopped by request.**",
    }}
    assert session_copies.save(tmp_path, batch(task, copy))["written"] == 1
    assert json.loads((task / "kanban.json").read_text())["savedSessions"] == [copy]


def test_a_busy_task_is_skipped_and_the_batch_continues(tmp_path):
    busy = finished(tmp_path)
    free = finished(tmp_path, "T0002-free")
    holder = (
        "import sys\nfrom pathlib import Path\nsys.path.insert(0, sys.argv[1])\n"
        "from git_mutation_lock import COMMAND, kanban_writer\n"
        "with kanban_writer(Path(sys.argv[2]), wait=COMMAND):\n"
        "    print('held', flush=True)\n    sys.stdin.read()\n"
    )
    with subprocess.Popen([sys.executable, "-c", holder, str(AGENT), str(busy)],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, text=True) as owner:
        assert owner.stdout.readline() == "held\n"
        items = [{"taskPath": str(task), "sessions": [entry("a.jsonl")]} for task in (busy, free)]
        result = session_copies.save(tmp_path, json.dumps({"tasks": items}))
        owner.stdin.close()
    assert result["written"] == 1
    assert [item["taskPath"] for item in result["skipped"]] == [str(busy)]


def test_a_concurrent_change_is_not_overwritten(tmp_path, monkeypatch):
    task = finished(tmp_path)
    path = task / "kanban.json"
    merge = session_copies.merge

    def change_meanwhile(current, incoming):
        path.write_text(path.read_text().replace('"returnCount": 0', '"returnCount": 1'))
        return merge(current, incoming)

    monkeypatch.setattr(session_copies, "merge", change_meanwhile)
    result = session_copies.save(tmp_path, batch(task, entry("a.jsonl")))
    assert "Concurrent task write" in result["skipped"][0]["reason"]
    assert "savedSessions" not in path.read_text()


def test_a_kept_folder_is_the_default(tmp_path):
    task = finished(tmp_path)
    with kanban_writer(task, wait=COMMAND):
        pass
    assert scratch(tmp_path, task).is_dir()
