"""Recovery fact decisions with immutable Git inputs; real Git stays in history/replay tests."""
from copy import deepcopy
import hashlib
import json

import pytest

import task_manual_settlement as settlement
from test_manual_worktree_history import CLOSE, START
from test_rh_kanban_json_validate import canonical


@pytest.mark.parametrize("historical_0994", [False, True])
@pytest.mark.parametrize("mutation", [None, "digest", "source", "foreign-workspace", "identity",
                                      "time", "extra", "phase", "destination", "created-time"])
def test_recovery_fact_decisions(tmp_path, monkeypatch, historical_0994, mutation):
    # No checkout, origin, worktree or process is involved in this decision.
    task = tmp_path / "epics/E0005-demo/T0001-fixture"
    checklist = f"# Task\n\n## Status: ✅ Done\n**Created at:** {START}\n"
    before = canonical(currentLane="Done", substate="Complete", transitions=[deepcopy(CLOSE)])
    fact = {"identity": "Created at line:4", "sha256": hashlib.sha256(checklist.encode()).hexdigest(),
            "source": str(task / "checklist.md") if historical_0994 else "checklist.md"}
    suffix = {"at": START, "fromLane": None, "toLane": None if historical_0994 else "Coding",
              "reason": settlement.RECOVERY_0994 if historical_0994 else settlement.RECOVERY_REASON,
              "nextAction": None}
    if not historical_0994:
        suffix["phase"] = "implementation"
        fact["at"] = START
    if mutation == "digest": fact["sha256"] = "f" * 64
    elif mutation == "source": fact["source"] = "wrong.md"
    elif mutation == "foreign-workspace": fact["source"] = str(tmp_path / "foreign/checklist.md")
    elif mutation == "identity": fact["identity"] = "Created at line:99"
    elif mutation == "time": suffix["at"] = "2026-06-19T07:55:23Z"
    elif mutation == "extra": fact["unknown"] = True
    elif mutation == "phase": suffix["phase"] = "qa"
    elif mutation == "destination": suffix["toLane"] = "QA"
    suffix["evidence"] = json.dumps([fact])
    metadata = {**before, "transitions": [*before["transitions"], suffix], "implementationStartedAt": START}
    path = str(task.relative_to(tmp_path))
    files = {("introduced", path + "/kanban.json"): json.dumps(metadata),
             ("prefix", path + "/kanban.json"): json.dumps(before),
             ("introduced^", path + "/kanban.json"): json.dumps(before),
             ("introduced", path + "/checklist.md"): checklist,
             ("introduced^", path + "/checklist.md"): checklist}
    monkeypatch.setattr(settlement, "git", lambda *_: "introduced\nprefix")
    monkeypatch.setattr(settlement, "committed_file", lambda root, revision, name: files[(revision, name)])
    if mutation == "created-time": checklist = checklist.replace(START, "2026-06-19T07:55:23Z")
    original = deepcopy(metadata)
    if mutation is None:
        prefix, proof = settlement.recovery_prefix(tmp_path, task, checklist, metadata, {"shallow": False})
        assert prefix["transitions"] == before["transitions"]
        assert proof["introduction"] == "introduced"
        assert proof["sourceDigest"] == fact["sha256"]
    else:
        with pytest.raises(ValueError):
            settlement.recovery_prefix(tmp_path, task, checklist, metadata, {"shallow": False})
    assert metadata == original
