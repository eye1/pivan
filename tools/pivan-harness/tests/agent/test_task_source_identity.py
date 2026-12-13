import json

import pytest
from harness_kit import build_epic, build_task, build_workspace, cli, init_repository, isolated_env, write_raw

import task_source_identity as identity


@pytest.fixture
def source(tmp_path):
    workspace = tmp_path / "workspace"
    epic = build_workspace(workspace, "E0001-tools")
    task = build_task(epic / "T0208-same", status="🟡 In progress")
    primary = init_repository(tmp_path / "primary")
    return workspace, task, primary


def test_full_context_wins_over_short_collision_but_cannot_contradict_selector(source):
    workspace, task, _ = source
    other = build_task(build_epic(workspace, "E0005-pivan") / task.name, status="🟡 In progress")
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
    write_raw(metadata, json.dumps({"schemaVersion": 1, "repositories": ["malformed"]}))
    before = metadata.read_bytes()
    result = cli(identity.__file__, "--workspace", workspace, "--selector", task,
                 "--repo", "demo", "--primary", primary, workspace=workspace)
    assert (result.returncode, result.stdout, result.stderr) == (1, "", "source identity: malformed current source repository metadata\n")
    assert metadata.read_bytes() == before
    assert not (workspace / "scratch.noindex").exists()


def test_identity_cli_unbound_default_emits_two_lines(source):
    workspace, _, _ = source
    env = isolated_env({"PIVAN_TASK_WORKTREE_DEFAULT_PREFIX": "e0007-"}, workspace=workspace)
    result = cli(identity.__file__, "--workspace", workspace, "--selector", "T9999-unbound", env=env)
    assert (result.returncode, result.stdout, result.stderr) == (0, "\ne0007-t9999-unbound\n", "")
