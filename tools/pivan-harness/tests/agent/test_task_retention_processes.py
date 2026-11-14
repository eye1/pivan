import importlib
import json
import os
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runtime/agent"))
processes = importlib.import_module("task_retention_processes")
fence = importlib.import_module("task_resource_fence")


GROUP = os.getpgrp() + 1000000


def probe(text=""):
    return lambda _args: f"{os.getpid()} 0 {os.getpgrp()} python-fixture\n" + text


def receipt(root, _directory, group=GROUP, version=1, idle=False):
    data = {"schemaVersion": version, "workspaceIdentity": processes.path_identity(root)[:2], "processGroup": group}
    if version == 2:
        data.update(idle=idle, leaderStart="Wed Sep 30 13:44:32 2026",
                    tasks=[{"path": "epics/E0005-demo/T0001-demo", "identity": [1, 2]}])
    path = root / "tmp/.pivan-maintenance/participant-fixture.json"
    path.write_text(json.dumps(data))
    return path


@pytest.mark.parametrize("version,idle", [(1, False), (2, False), (2, True)])
def test_orphan_group_is_protected_without_pi_name_or_resource_cwd(tmp_path, version, idle):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory, version=version, idle=idle)
        before = path.read_bytes()
        # Historical v2 idle/task scopes never weaken today's workspace-wide
        # fence. The Pi parent is absent; an ordinary group child still survives.
        live = probe(f"5678 1 {GROUP} /bin/sleep 100\n")
        assert "orphan helpers" in processes.conflict(tmp_path, live, None)
        assert path.read_bytes() == before
        processes.retire_quiescent(tmp_path, directory, live, None)
        assert path.read_bytes() == before
        processes.retire_quiescent(tmp_path, directory, probe(), None)
        assert not path.exists()


@pytest.mark.parametrize("change", [
    {"schemaVersion": 3}, {"schemaVersion": True}, {"processGroup": True},
    {"processGroup": 1}, {"workspaceIdentity": [0, 0]}, {"idle": None},
    {"leaderStart": " "}, {"tasks": []}, {"tasks": [None] * 65}, {"tasks": {}},
])
def test_malformed_historical_receipts_preserve_original_bytes(tmp_path, change):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory, version=2)
        data = json.loads(path.read_text())
        data.update(change)
        path.write_text(json.dumps(data))
        before = path.read_bytes()
        for check in (lambda: processes.conflict(tmp_path, probe(), None),
                      lambda: processes.retire_quiescent(tmp_path, directory, probe(), None)):
            with pytest.raises(ValueError, match="unproven"):
                check()
            assert path.read_bytes() == before


@pytest.mark.parametrize("missing", ["idle", "leaderStart", "tasks", "processGroup", "workspaceIdentity"])
def test_partial_historical_receipts_are_not_adopted(tmp_path, missing):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory, version=2)
        data = json.loads(path.read_text())
        del data[missing]
        path.write_text(json.dumps(data))
        before = path.read_bytes()
        with pytest.raises(ValueError, match="unproven"):
            processes.retire_quiescent(tmp_path, directory, probe(), None)
        assert path.read_bytes() == before


def test_mixed_receipts_preserve_live_group_and_retire_only_quiescent(tmp_path):
    with fence.state_directory(tmp_path, create=True) as directory:
        legacy = receipt(tmp_path, directory)
        legacy = legacy.rename(legacy.with_name("participant-v1.json"))
        historical = receipt(tmp_path, directory, group=GROUP + 1, version=2, idle=True)
        before = legacy.read_bytes()
        live = probe(f"5678 1 {GROUP} /bin/sleep 100\n")
        processes.retire_quiescent(tmp_path, directory, live, None)
        assert legacy.read_bytes() == before
        assert not historical.exists()
        assert "orphan helpers" in processes.conflict(tmp_path, live, None)


def test_unknown_and_failed_probes_are_not_permission(tmp_path):
    assert "uncoordinated" in processes.conflict(tmp_path, probe("99 1 99 /old/Pivan --debug\n"), None)
    with pytest.raises(ValueError, match="unrecognized"):
        processes.conflict(tmp_path, lambda _args: "malformed ps output", None)
    with pytest.raises(ValueError, match="incomplete"):
        processes.conflict(tmp_path, lambda _args: "", None)
    assert "operational helper" in processes.conflict(tmp_path, probe("99 1 99 python /old/rh-kanban-remote-ci.py observe\n"), None)


def test_own_launcher_is_not_mistaken_for_a_foreign_helper(tmp_path):
    output = f"{os.getpid()} 999 999 python-fixture\n999 1 999 /bin/pivan-harness app --parent-stream\n"
    assert processes.conflict(tmp_path, lambda _args: output, None) is None


def test_receipt_corruption_and_aliases_fail_closed(tmp_path):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory)
        path.write_text("{}")
        with pytest.raises(ValueError, match="unproven"):
            processes.conflict(tmp_path, probe(), None)
        path.unlink()
        sentinel = tmp_path / "sentinel"
        sentinel.write_text("keep")
        path.symlink_to(sentinel)
        with pytest.raises(OSError):
            processes.retire_quiescent(tmp_path, directory, probe(), None)
        assert sentinel.read_text() == "keep"


def test_participant_receipt_survives_device_only_renumbering_but_not_inode_replacement(tmp_path):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory)
        data = json.loads(path.read_text())
        data["workspaceIdentity"][0] += 9  # historical device number only
        path.write_text(json.dumps(data))
        assert processes.receipts(tmp_path, directory) == [("participant-fixture.json", GROUP)]
        data["workspaceIdentity"][1] += 1  # genuine replacement
        path.write_text(json.dumps(data))
        with pytest.raises(ValueError, match="unproven"):
            processes.receipts(tmp_path, directory)
