"""Current exact/named associations replace committed ownership archaeology."""
from copy import deepcopy
from datetime import timedelta
import json
import subprocess

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, NOW, retention  # noqa: F401
from test_origin_branch_discovery import provider_for_live_heads, save


def replaced(fixture, monkeypatch):
    _, root, task, _, _, metadata, _ = fixture
    metadata["repositories"][0]["featureBranch"] = "t0001-followup"
    save(root, task, metadata, "replace current feature; old named branch remains live")
    provider_for_live_heads(fixture, monkeypatch)
    return metadata


@pytest.mark.parametrize("condition", ["uncommitted", "shallow", "unavailable-history"])
def test_named_old_branch_needs_current_binding_not_history(branch_fixture, monkeypatch, condition):
    _, root, task, primary, _, metadata, _ = branch_fixture
    replaced(branch_fixture, monkeypatch)
    if condition == "uncommitted":
        metadata["repositories"][0]["baseBranch"] = "origin/other"
        (task / "kanban.json").write_text(json.dumps(metadata))
    elif condition == "shallow":
        (root / ".git/shallow").write_text(git(root, "rev-parse", "HEAD") + "\n")
    else:
        monkeypatch.setattr(retention, "snapshot", lambda *a, **k: pytest.fail("scheduled history forbidden"))
    refs = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert git(primary, "show-ref") == refs


@pytest.mark.parametrize("fault", ["reopened", "missing-task", "wrong-repository", "young-closure", "missing-date"])
def test_current_owner_and_date_remain_essential(branch_fixture, monkeypatch, fault):
    _, root, task, primary, _, metadata, _ = branch_fixture
    replaced(branch_fixture, monkeypatch)
    if fault == "reopened":
        (task / "checklist.md").write_text("## Status: 🟡 In progress\n**Closed at:** 2000-01-01T00:00:00Z\n")
    elif fault == "missing-task":
        (task / "checklist.md").unlink()
    elif fault == "wrong-repository":
        metadata["repositories"][0]["name"] = "unavailable-repository"
        (task / "kanban.json").write_text(json.dumps(metadata))
    elif fault == "young-closure":
        (task / "checklist.md").write_text(f"## Status: ✅ Done\n**Closed at:** {retention.iso(NOW)}\n")
    else:
        (task / "checklist.md").write_text("## Status: ✅ Done\n")
    before = git(primary, "ls-remote", "origin")
    assert not any(row["state"] == "deleted" for row in rows(branch_fixture, apply=True))
    assert git(primary, "ls-remote", "origin") == before


@pytest.mark.parametrize("encoding", ["unicode", "slash"])
@pytest.mark.parametrize("current", [False, True])
def test_equivalent_current_exact_claims_protect_but_historical_claims_do_not(branch_fixture, monkeypatch, encoding, current):
    _, root, task, primary, _, metadata, _ = branch_fixture
    branch = "t0001-feature" if encoding == "unicode" else "t0001/feature"
    if encoding == "slash":
        git(primary, "push", "origin", ":t0001-feature")
        git(primary, "branch", branch)
        git(primary, "push", "origin", branch)
        metadata["repositories"][0]["featureBranch"] = branch
        save(root, task, metadata, "literal slash ref")
    other = task.parent / "T0002-other"
    other.mkdir()
    (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
    raw = json.dumps(metadata)
    raw = raw.replace(branch, "\\u0074" + branch[1:]) if encoding == "unicode" else raw.replace("/", "\\/")
    (other / "kanban.json").write_text(raw)
    git(root, "add", ".")
    git(root, "commit", "-m", "exact competing owner")
    if not current:
        changed = deepcopy(metadata)
        changed["repositories"][0]["featureBranch"] = "t0002-followup"
        (other / "kanban.json").write_text(json.dumps(changed))
    provider_for_live_heads(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True)
    assert any(row["state"] == "deleted" for row in result) is (not current), result
    assert bool(git(primary, "ls-remote", "origin", "refs/heads/" + branch)) is current


def test_uncertain_effect_reconciles_after_current_association_changes(branch_fixture, monkeypatch):
    branches, root, task, primary, _, _, _ = branch_fixture
    original = branches.run
    def uncertain(budget, repo, *args, **kwargs):
        result = original(budget, repo, *args, **kwargs)
        if "push" in args:
            raise subprocess.TimeoutExpired("lost reply after actual deletion", 1)
        return result
    with monkeypatch.context() as first:
        first.setattr(branches, "run", uncertain)
        assert rows(branch_fixture, apply=True)[0]["state"] == "failed"
    replaced(branch_fixture, monkeypatch)
    result = rows(branch_fixture, apply=True, now=NOW + timedelta(hours=1))
    assert any("reconciled: authoritative absence" in row.get("reason", "") for row in result), result
    assert retention.read_ledger(root)["originBranchEffects"] == {}
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")
