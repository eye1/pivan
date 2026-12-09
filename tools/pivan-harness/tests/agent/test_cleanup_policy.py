from datetime import timedelta
import json

import pytest
from retention_workspace import NOW, retention
from test_disposable_retention import closed
from task_scratch_categories import resolve, verify
import task_retention_policy as policy


def custom(**changes):
    from task_cleanup_configuration import Policy
    return Policy(**{**Policy().as_dict(), **changes})


@pytest.mark.parametrize("field", ["worktreeSeconds", "disposableScratchSeconds", "evidenceScratchSeconds", "originBranchSeconds", "systemTempSeconds"])
@pytest.mark.parametrize("value", [True, False, 0, -3600, 1, 3600.0, "3600", None, 315363600])
def test_invalid_policy_boundary(field, value):
    from task_cleanup_configuration import validate
    with pytest.raises(ValueError):
        validate({"schemaVersion": 1, "revision": 0, "policy": {**custom().as_dict(), field: value}})


def test_missing_config_is_read_only_corruption_is_not_default(tmp_path):
    from task_cleanup_configuration import load
    path = tmp_path / "cleanup.json"
    assert load(path).as_dict() == custom().as_dict()
    assert not path.exists()
    for content in ["bad", '{"schemaVersion":2,"policy":{}}', '{"schemaVersion":1,"policy":{}}']:
        path.write_text(content)
        with pytest.raises(ValueError):
            load(path)
        assert path.read_text() == content
    legacy = custom(worktreeSeconds=3600).as_dict()
    del legacy["systemTempSeconds"]
    saved = {"schemaVersion": 1, "revision": 1, "policy": legacy, "unrelated": {"keep": True}}
    path.write_text(json.dumps(saved))
    assert load(path).as_dict() == {**legacy, "systemTempSeconds": 86400}
    assert json.loads(path.read_text()) == saved
    saved["policy"] = {**legacy, "systemTempSeconds": 172800}
    path.write_text(json.dumps(saved))
    assert load(path).as_dict() == saved["policy"]


@pytest.mark.parametrize("hours", [1, 6, 168, 87600])
@pytest.mark.parametrize("offset", [-1, 0, 1])
def test_custom_scratch_and_worktree_boundary(hours, offset):
    snapshot = custom(worktreeSeconds=hours * 3600, evidenceScratchSeconds=hours * 3600,
                      disposableScratchSeconds=hours * 3600)
    text = closed(NOW)
    at = NOW + timedelta(hours=hours, microseconds=offset)
    expected = "retained" if offset < 0 else "eligible"
    assert policy.plan_scratch(text, None, None, at, policy=snapshot)["state"] == expected
    assert policy.plan_scratch(text, None, None, at, category="disposable", policy=snapshot)["state"] == expected
    assert policy.plan_worktree(text, at, policy=snapshot)[0]["state"] == expected


def test_reversed_periods_expire_siblings_without_invalidating_disposable(workspace):
    root, task, scratch = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=2)))
    disposable = resolve(task, "disposable", create=True)
    (disposable / "keep").write_text("not due")
    evidence = resolve(task, "evidence", create=True)
    (evidence / "old").write_text("due")
    outside = root / "outside"
    outside.mkdir()
    (outside / "keep").write_text("outside")
    (scratch / "alias").symlink_to(outside, target_is_directory=True)
    (scratch / "old-file").write_text("due")
    original = verify(task, "disposable", root)
    snapshot = custom(evidenceScratchSeconds=3600, disposableScratchSeconds=10800)
    result = retention.sweep(root, apply=True, now=NOW, policy=snapshot)
    assert result["counts"]["failed"] == 0, result
    assert disposable.is_dir() and (disposable / "keep").read_text() == "not due"
    assert original == verify(task, "disposable", root)
    assert not evidence.exists() and not (scratch / "old-file").exists() and not (scratch / "alias").is_symlink(), [(row.get("target"), row["state"], row["reason"]) for row in result["items"]]
    assert (outside / "keep").read_text() == "outside"
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1), policy=snapshot)
    assert not scratch.exists(), result


def test_custom_origin_threshold_reaches_effect_and_preserves_local_refs(branch_fixture):
    from test_task_retention import git
    _, root, task, primary, *_ = branch_fixture
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=2)))
    refs = git(primary, "show-ref")
    snapshot = custom(originBranchSeconds=10800)
    first = retention.sweep(root, apply=True, now=NOW, policy=snapshot)
    assert any(row.get("resource") == "origin-branch" and row["state"] == "retained" for row in first["items"])
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    result = retention.sweep(root, apply=True, now=NOW, policy=custom(originBranchSeconds=3600))
    assert any(row.get("resource") == "origin-branch" and row["state"] == "deleted" for row in result["items"]), result
    assert git(primary, "show-ref") == refs


def test_save_during_sweep_only_affects_next_snapshot(workspace, monkeypatch):
    from task_cleanup_configuration import configuration_path
    root, task, scratch = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=2)))
    path = configuration_path()
    path.parent.mkdir(parents=True)
    longer = custom(evidenceScratchSeconds=10800)
    shorter = custom(evidenceScratchSeconds=3600)
    path.write_text(json.dumps({"schemaVersion": 1, "revision": 1, "policy": longer.as_dict()}))
    original = retention.inspect
    def concurrent_save(*args, **kwargs):
        path.write_text(json.dumps({"schemaVersion": 1, "revision": 2, "policy": shorter.as_dict()}))
        return original(*args, **kwargs)
    monkeypatch.setattr(retention, "inspect", concurrent_save)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["effectivePolicy"] == longer.as_dict() and scratch.exists()
    monkeypatch.setattr(retention, "inspect", original)
    result = retention.sweep(root, apply=True, now=NOW)
    assert result["effectivePolicy"] == shorter.as_dict() and not scratch.exists()


@pytest.mark.parametrize("fault", ["marker", "registration", "symlink"])
def test_reversed_periods_preserve_ambiguous_category(workspace, fault):
    root, task, scratch = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=2)))
    disposable = resolve(task, "disposable", create=True)
    proof = verify(task, "disposable", root)
    if fault == "marker":
        (disposable / (".pivan-category-" + proof["marker"]["name"])).write_text("bad")
    elif fault == "registration":
        (root / "scratch.noindex/.pivan-maintenance/scratch-category-E0005-T0001-disposable.json").write_text("bad")
    else:
        disposable.rename(scratch / "original")
        disposable.symlink_to(scratch / "original")
    result = retention.sweep(root, apply=True, now=NOW, policy=custom(evidenceScratchSeconds=3600, disposableScratchSeconds=10800))
    assert scratch.exists() and (scratch / "evidence.log").exists(), result
    assert any("ambiguous disposable" in row["reason"] for row in result["items"])


def test_custom_worktree_threshold_reaches_effect(resources):
    root, task, _, _, target, _ = resources
    (task / "checklist.md").write_text(closed(NOW - timedelta(hours=2)))
    snapshot = custom(worktreeSeconds=10800)
    assert target.exists()
    retention.sweep(root, apply=True, now=NOW, policy=snapshot)
    assert target.exists()
    result = retention.sweep(root, apply=True, now=NOW + timedelta(hours=1), policy=snapshot)
    assert not target.exists(), result


def test_corrupt_configuration_blocks_before_any_effect(workspace, monkeypatch):
    from task_cleanup_configuration import configuration_path
    root, task, scratch = workspace
    (task / "checklist.md").write_text(closed(NOW - timedelta(days=40)))
    home = root / "isolated-home"
    home.mkdir()
    monkeypatch.setenv("HOME", str(home))
    path = configuration_path()
    path.parent.mkdir(parents=True)
    path.write_text("bad")
    with pytest.raises(ValueError):
        retention.sweep(root, apply=True, now=NOW)
    assert scratch.exists() and path.read_text() == "bad"
