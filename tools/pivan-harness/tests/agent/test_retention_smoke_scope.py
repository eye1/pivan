"""Scope only narrows effects; it cannot mint eligibility or hide competitors."""
import json
from pathlib import Path

import pytest

from test_origin_branch_retention import make_branch_fixture
from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from task_retention_smoke_scope import Scope
from task_scratch import path_identity
from worktree_paths import worktree_path


@pytest.fixture
def scoped(workspace, tmp_path, monkeypatch):
    # Scope tests do not exercise alias migration. Seed the intended repository
    # identity from the first committed ownership record, rather than creating
    # an unprovable historical label transfer as incidental fixture setup.
    branches, root, task, primary, _, metadata, provider = make_branch_fixture(
        workspace, tmp_path, monkeypatch, name="pivan")
    monkeypatch.setattr(branches, "provider_repository", lambda _url: "codexa-bh/pivan")
    def api(_budget, _primary, endpoint):
        if "/pulls?" in endpoint:
            return provider["prs"]
        if "/rules/branches/" in endpoint:
            return provider["rules"]
        if "/branches/" in endpoint:
            return {"name": "t0001-feature", "protected": False,
                    "commit": {"sha": git(primary, "ls-remote", "origin", "refs/heads/t0001-feature").split()[0]}}
        return {"id": 1397, "full_name": "codexa-bh/pivan", "default_branch": "main"}
    monkeypatch.setattr(branches, "api", api)
    manifest = root / "tmp/E0005/T0001/retention-smoke/allowlist.json"
    manifest.parent.mkdir(parents=True)
    data = {"schemaVersion": 1, "workspace": str(root), "workspaceIdentity": path_identity(root),
            "repository": {"name": "pivan", "primary": str(primary), "identity": path_identity(primary),
                           "origin": git(primary, "remote", "get-url", "origin")},
            "resources": [{"task": str(task.relative_to(root)), "taskIdentity": path_identity(task),
                           "target": str(worktree_path("pivan", "t0001-feature")), "featureBranch": "t0001-feature",
                           "baseBranch": "main", "ref": "refs/heads/t0001-feature"}]}
    manifest.write_text(json.dumps(data))
    return root, task, primary, metadata, manifest, data


@pytest.mark.parametrize("bad", ["schema", "extra", "repo", "target", "ref", "task", "task-inode", "primary-inode", "workspace-inode", "duplicate", "empty", "symlink"])
def test_scope_refuses_unknown_or_rebound_input_before_effects(scoped, bad):
    root, task, primary, metadata, manifest, data = scoped
    if bad == "schema":
        data["schemaVersion"] = 2
    elif bad == "extra":
        data["force"] = True
    elif bad == "repo":
        data["repository"]["name"] = "foreign"
    elif bad == "target":
        data["resources"][0]["target"] = str(primary)
    elif bad == "ref":
        data["resources"][0]["ref"] = "refs/heads/main"
    elif bad == "task":
        data["resources"][0]["task"] = str(task)
    elif bad == "task-inode":
        data["resources"][0]["taskIdentity"] = [0, 0, 0, None]
    elif bad == "primary-inode":
        data["repository"]["identity"] = [0, 0, 0, None]
    elif bad == "workspace-inode":
        data["workspaceIdentity"] = [0, 0, 0, None]
    elif bad == "duplicate":
        data["resources"].append(data["resources"][0])
    elif bad == "empty":
        data["resources"].clear()
    manifest.write_text(json.dumps(data))
    if bad == "symlink":
        saved = manifest.with_name("saved.json")
        manifest.rename(saved)
        manifest.symlink_to(saved)
    with pytest.raises((ValueError, OSError)):
        Scope(root, str(manifest))
    assert not (root / "tmp/.pivan-maintenance").exists()
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_scope_excludes_scratch_other_repo_and_unlisted_refs(scoped):
    root, task, primary, _, manifest, data = scoped
    scope = Scope(root, str(manifest))
    entry = data["resources"][0]
    assert scope.admits_row({"task": entry["task"], "resource": "worktree-registration", "target": entry["target"]})
    assert scope.admits_row({"task": entry["task"], "resource": "origin-branch", "repository": "pivan", "ref": entry["ref"]})
    for row in [
        {"task": entry["task"], "resource": "scratch", "target": entry["target"]},
        {"task": entry["task"], "resource": "origin-branch", "repository": "foreign", "ref": entry["ref"]},
        {"task": entry["task"], "resource": "origin-branch", "repository": "pivan", "ref": "refs/heads/unlisted"},
    ]:
        assert not scope.admits_row(row)
    refs = git(primary, "show-ref")
    result = retention.sweep(root, apply=True, now=NOW, smoke_scope=scope)
    assert any(row.get("resource") == "origin-branch" and row["state"] == "deleted" for row in result["items"]), result
    assert (root / "tmp/E0005/T0001/evidence.log").exists()
    assert git(primary, "show-ref") == refs


def test_scope_never_narrows_competitor_catalog(scoped):
    root, task, primary, metadata, manifest, _ = scoped
    scope = Scope(root, str(manifest))
    other = task.parent / "T0002-not-allowlisted"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    (other / "kanban.json").write_text(json.dumps(metadata))
    git(root, "add", ".")
    git(root, "commit", "-m", "unlisted exact claimant")
    result = retention.sweep(root, apply=True, now=NOW, smoke_scope=scope)
    assert any(row.get("resource") == "origin-branch" and "shared current branch association" in row.get("reason", "") for row in result["items"]), result
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_scope_does_not_hide_receiptless_registration_uncertainty(scoped):
    import task_worktree_owner as ownership
    root, task, primary, _, manifest, data = scoped
    target = Path(data["resources"][0]["target"])
    target.parent.mkdir(parents=True)
    git(primary, "worktree", "add", str(target), "t0001-feature")
    ownership.claim_new(target, task, created=True)
    (ownership.registration(target) / ownership.NAME).unlink()
    result = retention.sweep(root, apply=True, now=NOW, smoke_scope=Scope(root, str(manifest)))
    assert target.exists()
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
    assert any(row.get("resource") == "origin-branch" and "uncertainty" in row.get("reason", "") for row in result["items"]), result


def test_changed_manifest_stops_loaded_scope(scoped):
    root, _, primary, _, manifest, data = scoped
    scope = Scope(root, str(manifest))
    data["resources"][0]["baseBranch"] = "other"
    manifest.write_text(json.dumps(data))
    with pytest.raises(ValueError, match="manifest changed"):
        retention.sweep(root, apply=True, now=NOW, smoke_scope=scope)
    assert git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
