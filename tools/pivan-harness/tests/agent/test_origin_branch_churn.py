"""T1459 accepts post-observation task/catalog races, not target replacement."""
from copy import deepcopy
import json

import pytest

from test_origin_branch_retention import branch_fixture, rows  # noqa: F401
from test_task_retention import workspace, git, retention  # noqa: F401


@pytest.mark.parametrize("committed", [False, True])
@pytest.mark.parametrize("change", ["ci", "feature", "base", "new-task", "reopen", "reclose", "candidate-bytes"])
def test_current_observation_is_not_reproved_after_plan(branch_fixture, monkeypatch, committed, change):
    branches, root, task, primary, remote, metadata, _ = branch_fixture
    original = branches.apply
    expected = {}
    def apply(*args):
        value = deepcopy(metadata)
        if change == "new-task":
            other = task.parent / "T0100-late"
            other.mkdir()
            (other / "checklist.md").write_text("## Status: 🟡 In progress\n")
            (other / "kanban.json").write_text(json.dumps(value))
        elif change in ("reopen", "reclose"):
            text = (task / "checklist.md").read_text()
            (task / "checklist.md").write_text(text.replace("✅ Done", "🟡 In progress"))
            if change == "reclose":
                if committed:
                    git(root, "add", ".")
                    git(root, "commit", "-m", "late reopen")
                (task / "checklist.md").write_text(text)
        else:
            key = {"ci": "handoffEvidence", "feature": "featureBranch", "base": "baseBranch", "candidate-bytes": "deployTarget"}[change]
            if change == "ci":
                value[key] = "late observation"
            else:
                value["repositories"][0][key] = "late-value"
            (task / "kanban.json").write_text(json.dumps(value))
        if committed:
            git(root, "add", ".")
            git(root, "commit", "--allow-empty", "-m", "late writer")
        expected.update({p: p.read_bytes() for p in root.glob("epics/*/T*/*") if p.is_file()})
        return original(*args)
    monkeypatch.setattr(branches, "apply", apply)
    local = git(primary, "show-ref")
    result = rows(branch_fixture, apply=True)
    assert result[0]["state"] == "deleted", result
    assert expected and all(path.read_bytes() == value for path, value in expected.items())
    assert git(primary, "show-ref") == local
    assert not git(primary, "ls-remote", "origin", "refs/heads/t0001-feature")


def test_one_catalog_and_one_default_observation_not_three_permission_proofs(branch_fixture, monkeypatch):
    branches, _, _, _, *_ = branch_fixture
    calls, endpoints = [], []
    catalog, api = branches.catalog, branches.api
    def observed_catalog(*args):
        calls.append(True)
        return catalog(*args)
    def observed_api(*args):
        endpoints.append(args[-1])
        return api(*args)
    monkeypatch.setattr(branches, "catalog", observed_catalog)
    monkeypatch.setattr(branches, "api", observed_api)
    assert rows(branch_fixture, apply=True)[0]["state"] == "deleted"
    assert calls == [True]
    assert endpoints == ["repos/example/demo"]
