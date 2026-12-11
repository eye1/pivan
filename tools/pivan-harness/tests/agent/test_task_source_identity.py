import json
import subprocess
import sys

import pytest

import task_source_identity as identity


@pytest.fixture
def source(tmp_path):
    workspace = tmp_path / "workspace"
    task = workspace / "epics/E0001-tools/T0208-same"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    primary = tmp_path / "primary"
    (primary / ".git").mkdir(parents=True)
    return workspace, task, primary


def test_full_context_wins_over_short_collision_but_cannot_contradict_selector(source):
    workspace, task, _ = source
    other = workspace / "epics/E0005-pivan" / task.name
    other.mkdir(parents=True)
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    assert identity.canonical_task(workspace, task.name, str(task)) == task
    with pytest.raises(ValueError, match="full task path"):
        identity.canonical_task(workspace, task.name)
    with pytest.raises(ValueError, match="contradicts"):
        identity.canonical_task(workspace, str(other), str(task))
    with pytest.raises(ValueError):
        identity.canonical_task(workspace, "epics/E9999-missing/T0208-same")
    assert identity.canonical_task(workspace, "T9999-unbound") is None


def test_identity_cli_refuses_malformed_metadata_without_side_effects(source):
    workspace, task, primary = source
    metadata = task / "kanban.json"
    metadata.write_text(json.dumps({"schemaVersion": 1, "repositories": ["malformed"]}))
    before = metadata.read_bytes()
    result = subprocess.run([sys.executable, identity.__file__, "--workspace", str(workspace),
                             "--selector", str(task), "--repo", "demo", "--primary", str(primary)],
                            capture_output=True, text=True, check=False)
    assert (result.returncode, result.stdout, result.stderr) == (1, "", "source identity: malformed current source repository metadata\n")
    assert metadata.read_bytes() == before
    assert not (workspace / "scratch.noindex").exists()


def test_identity_cli_unbound_default_emits_two_lines(source, monkeypatch):
    workspace, _, _ = source
    monkeypatch.setenv("PIVAN_TASK_WORKTREE_DEFAULT_PREFIX", "e0007-")
    result = subprocess.run([sys.executable, identity.__file__, "--workspace", str(workspace),
                             "--selector", "T9999-unbound"], capture_output=True, text=True, check=False)
    assert (result.returncode, result.stdout, result.stderr) == (0, "\ne0007-t9999-unbound\n", "")
