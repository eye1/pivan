"""Four incident-shaped manual proofs; real Git introductions and resource effects."""
import copy
import hashlib
import json

import pytest

from test_task_retention import workspace, git, retention  # noqa: F401
from test_task_retention_worktrees import resources  # noqa: F401
from test_manual_worktree_replay import isolate, check, commit, other_task  # noqa: F401
from test_manual_worktree_history import CLOSE, START, recovered, preserved, settled_v1
import source_worktree_lifecycle as lifecycle
import task_manual_settlement as settlement
from task_scratch import task_scratch_path
import task_worktree_owner as ownership
from task_resource_fence import invalidate, revisions


def t0994(resources):
    root = resources[0]
    task, data = other_task(resources, [{"name": "demo", "featureBranch": None,
        "baseBranch": None, "deployTarget": None, "pullRequests": []}], terminal=True)
    text = f"# Task\n\n## Status: ✅ Done\n**Created at:** {START}\n"
    (task / "checklist.md").write_text(text)
    data.update(substate="Complete", ownerSession=None, scheduler=None,
                transitions=[copy.deepcopy(CLOSE)])
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    suffix = {"at": START, "fromLane": None, "toLane": None,
        "reason": "T0994 reviewed historical start recovery — checklist-created",
        "evidence": json.dumps([{"identity": "Created at line:4",
            "sha256": hashlib.sha256(text.encode()).hexdigest(),
            "source": str(task / "checklist.md")}]), "nextAction": None}
    data["transitions"].append(suffix)
    data["implementationStartedAt"] = START
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    return task, data


@pytest.mark.parametrize("incident", ["T0175", "T0202", "T1047", "T1175"])
def test_four_incident_shapes_remove_only_checkout(resources, incident):
    root, _, scratch, primary, path, _ = resources
    task, data = t0994(resources) if incident in {"T0175", "T0202"} else recovered(resources)
    if incident == "T0175":
        (ownership.registration(path) / ownership.NAME).unlink()
    if incident in {"T1047", "T1175"}:
        invalidate(root)
    before = preserved(resources, task)
    result = check(resources)
    assert result["state"] == "eligible", result
    assert check(resources, result["token"])["state"] == "removed"
    assert not path.exists() and str(path) not in git(primary, "worktree", "list", "--porcelain")
    assert preserved(resources, task) == before
    assert scratch.exists() and (scratch / "source-worktree").is_symlink()
    # Manual exceptions never become automatic lifecycle/retention authority.
    with pytest.raises(ValueError):
        retention.read_task(root, task)


@pytest.mark.parametrize("legacy", [False, True])
@pytest.mark.parametrize("case", ["digest", "source", "foreign-workspace", "identity", "time", "extra",
    "phase", "destination", "reason", "predecessor", "shallow", "reopen", "owner", "lock", "stop",
    "pause", "use", "alias", "claim", "task-generation", "corrupt-workspace", "corrupt-task", "created-time", "future-generation"])
def test_t0994_uncertainty_protects_resources(resources, monkeypatch, legacy, case):
    root, _, _, primary, path, _ = resources
    task, data = t0994(resources)
    if legacy:
        (ownership.registration(path) / ownership.NAME).unlink()
    suffix = data["transitions"][-1]
    facts = json.loads(suffix["evidence"])
    if case == "digest": facts[0]["sha256"] = "f" * 64
    elif case == "source": facts[0]["source"] = "checklist.md"
    elif case == "foreign-workspace": facts[0]["source"] = str(root.parent / "foreign" / task.relative_to(root) / "checklist.md")
    elif case == "identity": facts[0]["identity"] = "Created at line:99"
    elif case == "time": suffix["at"] = "2026-06-19T07:55:23Z"
    elif case == "extra": facts[0]["at"] = START
    elif case == "phase": suffix["phase"] = "implementation"
    elif case == "destination": suffix["toLane"] = "Coding"
    elif case == "reason": suffix["reason"] = "unreviewed backfill"
    elif case == "owner": data["ownerSession"] = "live"
    elif case == "lock": (task / ".lock").write_text("{}")
    elif case == "stop": data["stopConditions"] = ["stop"]
    elif case == "pause": data["scheduler"] = {"pauseRequested": True}
    elif case == "reopen": data["transitions"].append({"at": "2026-06-20T09:00:00Z", "fromLane": "Done", "toLane": "Coding", "reason": "Reopened"})
    elif case == "use": monkeypatch.setattr(settlement, "current_use", lambda *_: "live process file/cwd use")
    elif case == "alias":
        scratch = task_scratch_path(task, root)
        scratch.mkdir(parents=True)
        (scratch / "source-worktree").symlink_to(path)
    elif case == "claim": data["repositories"].append({"name": "DEMO.git", "featureBranch": path.name.upper()})
    elif case == "task-generation": invalidate(root, task)
    elif case == "created-time":
        checklist = task / "checklist.md"
        checklist.write_text(checklist.read_text().replace(START, "2026-06-19T07:55:23Z"))
    elif case == "future-generation":
        invalidate(root)
        (root / "tmp/.pivan-maintenance/workspace-generation.json").write_text('{"at":"2099-01-01T00:00:00Z","token":"x"}')
    elif case in {"corrupt-workspace", "corrupt-task"}:
        invalidate(root, task if case == "corrupt-task" else None)
        name = "E0005-T0002-generation.json" if case == "corrupt-task" else "workspace-generation.json"
        (root / "tmp/.pivan-maintenance" / name).write_text('{"at":"invalid","token":"x"}')
    if case in {"digest", "source", "foreign-workspace", "identity", "extra"}:
        suffix["evidence"] = json.dumps(facts)
    (task / "kanban.json").write_text(json.dumps(data))
    commit(root)
    if case == "predecessor":
        git(root, "checkout", "--orphan", "fabricated")
        commit(root)
    if case == "shallow":
        original = settlement.snapshot
        monkeypatch.setattr(settlement, "snapshot", lambda *args: {**original(*args), "shallow": True})
    before = preserved(resources, task)
    result = check(resources)
    assert result["state"] == "refused" and path.exists(), result
    assert preserved(resources, task) == before
    assert str(path) in git(primary, "worktree", "list", "--porcelain")


@pytest.mark.parametrize("scope", ["workspace", "task"])
@pytest.mark.parametrize("when", ["confirmation", "final"])
@pytest.mark.parametrize("legacy", [False, True])
def test_scoped_generations_bind_confirmation_and_final_effect(resources, monkeypatch, scope, when, legacy):
    root, _, _, _, path, _ = resources
    task, _ = recovered(resources)
    if legacy:
        (ownership.registration(path) / ownership.NAME).unlink()
    invalidate(root)
    token = check(resources)["token"]
    assert token
    if when == "confirmation":
        invalidate(root, task if scope == "task" else None)
    else:
        calls = 0
        def use(*_):
            nonlocal calls
            calls += 1
            if calls == 3:
                invalidate(root, task if scope == "task" else None)
            return None
        monkeypatch.setattr(lifecycle, "target_use", use)
    before = preserved(resources, task)
    result = check(resources, token)
    assert result["state"] != "removed" and path.exists(), result
    assert preserved(resources, task) == before


@pytest.mark.parametrize("scoped", [False, True])
@pytest.mark.parametrize("encoding", ["utf-16", "utf-8-sig"])
def test_generation_reader_preserves_utf8_json_contract(workspace, scoped, encoding):
    root, task, _ = workspace
    invalidate(root)
    path = root / "tmp/.pivan-maintenance/workspace-generation.json"
    path.write_bytes(path.read_text().encode(encoding))
    with pytest.raises((UnicodeError, ValueError)):
        revisions(root, task, scoped=scoped)


def test_scoped_view_keeps_automatic_values_but_binds_original_bytes(workspace):
    root, task, _ = workspace
    invalidate(root)
    invalidate(root, task)
    values = revisions(root, task)
    observed = revisions(root, task, scoped=True)
    assert [entry["value"] for entry in observed] == values
    assert [entry["scope"] for entry in observed] == ["workspace", "task"]
    path = root / "tmp/.pivan-maintenance/workspace-generation.json"
    path.write_bytes(path.read_bytes() + b"\n")
    assert revisions(root, task) == values
    assert revisions(root, task, scoped=True) != observed


def test_task_specific_admission_protects_plain_supported_settlement(resources):
    root = resources[0]
    task, _ = settled_v1(resources)
    invalidate(root, task)
    result = check(resources)
    assert result["state"] == "refused" and "resource admission" in result["reason"], result
