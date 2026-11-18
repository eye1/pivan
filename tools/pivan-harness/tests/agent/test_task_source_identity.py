"""Cheap paired refusals at the private allocation identity boundary."""
import json
import pytest

import task_source_identity as identity


@pytest.fixture
def source(tmp_path, monkeypatch):
    workspace = tmp_path / "workspace"
    task = workspace / "epics/E0001-tools/T0208-same"
    task.mkdir(parents=True)
    (task / "checklist.md").write_text("## Status: 🟡 In progress\n")
    primary = tmp_path / "primary"
    (primary / ".git").mkdir(parents=True)
    monkeypatch.setattr(identity, "git", lambda *args: "")  # No current registrations.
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


@pytest.mark.parametrize("records", [
    [{"name": "demo", "featureBranch": "one"}, {"name": "demo", "featureBranch": "two"}],
    [{"name": "demo", "featureBranch": None, "pullRequests": [{"number": 1}]}],
    [{"name": "demo", "featureBranch": []}],
    ["malformed"],
])
def test_contradictory_or_incomplete_established_identity_refuses(source, records):
    workspace, task, primary = source
    (task / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": records}))
    before = (task / "kanban.json").read_bytes()
    with pytest.raises(ValueError):
        identity.resolve(workspace, str(task), "", "demo", primary, "", None)
    assert (task / "kanban.json").read_bytes() == before
    assert not (workspace / "tmp").exists()


def test_saved_custom_feature_is_not_replaced_by_a_new_default_or_prefix(source):
    workspace, task, primary = source
    (task / "kanban.json").write_text(json.dumps({"schemaVersion": 1, "repositories": [
        {"name": "demo", "featureBranch": "legacy/custom-t9999"}]}))
    assert identity.resolve(workspace, str(task), "", "demo", primary, "", None) == (task, "legacy/custom-t9999")
    with pytest.raises(ValueError, match="prefix contradicts established"):
        identity.resolve(workspace, str(task), "", "demo", primary, "", "chosen-")
    # Explicit selection creates another allocation without replacing the default.
    assert identity.resolve(workspace, str(task), "", "demo", primary, "other", None) == (task, "other")
    assert identity.resolve(workspace, str(task), "", "demo", primary, "", None) == (task, "legacy/custom-t9999")


def test_unbound_defaults_and_explicit_prefixes_remain_compatible(source, monkeypatch):
    workspace, task, primary = source
    monkeypatch.setenv("PIVAN_TASK_WORKTREE_DEFAULT_PREFIX", "e0007-")
    assert identity.resolve(workspace, "T9999-unbound", "", "demo", primary, "", None) == (None, "e0007-t9999-unbound")
    assert identity.resolve(workspace, str(task), "", "demo", primary, "", None) == (task, "e0001-t0208-same")
    assert identity.resolve(workspace, str(task), "", "demo", primary, "", "chosen-") == (task, "chosen-t0208-same")
