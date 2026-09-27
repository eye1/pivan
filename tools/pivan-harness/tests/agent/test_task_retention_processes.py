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


def receipt(root, _directory, group=GROUP):
    data = {"schemaVersion": 1, "workspaceIdentity": processes.path_identity(root)[:2], "processGroup": group}
    path = root / "tmp/.pivan-maintenance/participant-fixture.json"
    path.write_text(json.dumps(data))
    return path


@pytest.mark.parametrize('pid,descriptor,suffix,blocked', [
    ('self', '12', '', False),
    ('other', '12', '', True),
    ('self', 'cwd', '', True),
    ('self', '12', '/checklist.md', True),
    ('other', 'cwd', '/child', True),
    ('other', 'cwd', '-unrelated', False),
])
def test_file_use_ignores_only_own_exact_pinned_descriptors(tmp_path, pid, descriptor, suffix, blocked):
    owner = os.getpid() if pid == 'self' else os.getpid() + 1000000
    output = f'p{os.getpid()}\np{owner}\nf{descriptor}\nn{tmp_path}{suffix}\n'
    observed = processes.file_use(lambda _: output, [tmp_path], own_pins=[tmp_path])
    assert bool(observed) is blocked
    # Automatic retention must not inherit the manual pin exemption.
    if pid == 'self' and not suffix:
        assert processes.file_use(lambda _: output, [tmp_path]) == 'live process file/cwd use'


def test_file_use_requires_complete_probe_and_propagates_failure(tmp_path):
    with pytest.raises(ValueError, match='incomplete'):
        processes.file_use(lambda _: '', [tmp_path], own_pins=[tmp_path])
    def unavailable(_):
        raise ValueError('safety probe failed: lsof')
    with pytest.raises(ValueError, match='safety probe failed'):
        processes.file_use(unavailable, [tmp_path], own_pins=[tmp_path])


def test_orphan_group_is_protected_without_pi_name_or_resource_cwd(tmp_path):
    with fence.state_directory(tmp_path, create=True) as directory:
        path = receipt(tmp_path, directory)
        # The Pi parent is absent; an ordinary child remains in its owned group.
        live = probe(f"5678 1 {GROUP} /bin/sleep 100\n")
        assert "orphan helpers" in processes.conflict(tmp_path, live, None)
        processes.retire_quiescent(tmp_path, directory, live, None)
        assert path.exists()
        processes.retire_quiescent(tmp_path, directory, probe(), None)
        assert not path.exists()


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
