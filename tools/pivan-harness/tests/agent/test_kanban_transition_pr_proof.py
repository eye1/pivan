"""Public transition proof transport using real, disposable squash Git history."""
import copy
import json
from pathlib import Path
import subprocess
import sys

import pytest

from kanban_transition import empty_metadata, empty_scheduler
from test_local_validation import git, squash_delivery_fixture

ROOT = Path(__file__).resolve().parents[4]
TRANSITION = ROOT / "scripts/kanban_session_transition.py"
CLI = ROOT / "tools/pivan-harness/cli.py"
EVIDENCE = "PR #1 merged; final local CI/build validation passed; final nonvisual smoke passed; Release notes: fragment added."


@pytest.fixture
def squash_task(tmp_path):
    task, source, raw_pr = squash_delivery_fixture(tmp_path)
    (tmp_path / "AGENTS.md").write_text("# Fixture\n")
    (tmp_path / "README.md").write_text(
        "# Fixture\n\n## Initiatives\n\n| Epic | Progress | Status | Tasks |\n"
        "|---|---|---|---|\n"
        "| [E0005-pivan](epics/E0005-pivan/INDEX.md) | 0% | 🟡 In progress | 1 active |\n")
    (task.parent / "epic.md").write_text("# Epic — Fixture\n\n**Status:** 🟡 In progress\n")
    (task.parent / "INDEX.md").write_text(
        "# Task Index\n\n| # | Slug | Progress | Status |\n|---|---|---|---|\n"
        f"| T1092 | [fixture]({task.name}/checklist.md) | 0% | 🟡 In progress |\n")
    (task / "checklist.md").write_text(
        "# Task T1092 — Fixture\n\n## Status: 🟡 In progress\n**Epic:** E0005-pivan\n"
        "\n## 👉 What's left\n\n- Close through finalizer.\n\n## Goal\n\nFixture.\n"
        "\n## Phases\n\n### Phase 1 — Fixture\n\n- [x] Work complete.\n\n## Notes\n\n" + EVIDENCE + "\n")
    data = empty_metadata()
    data.update(source)
    data.update(modeType="Dispatcher-managed", autonomyLevel="A3", currentLane="Coding", substate="Running",
                hitlGates={"qaManualSmoke": False, "reviewPr": False}, returnCount=0)
    scheduler = empty_scheduler()
    scheduler.update(source["scheduler"], runState="running", taskPath=str(task), attempt=1, controller="fixture")
    data["scheduler"] = scheduler
    pr = {"number": raw_pr["number"], "url": raw_pr["url"], "state": "MERGED",
          "headRefName": "feature", "headRefOid": raw_pr["headSha"], "baseRefName": "main",
          "mergeCommit": {"oid": raw_pr["mergeCommitSha"]}, "mergedAt": "2026-09-30T09:45:00Z",
          "statusCheckRollup": [{"name": "Tests", "status": "COMPLETED", "conclusion": "SUCCESS"}],
          "body": f"## Pivan task\n- Checklist: {task / 'checklist.md'}"}
    data["repositories"][0]["pullRequests"] = [{key: raw_pr[key] for key in ("number", "url", "state", "ci", "taskLink")}]
    data["repositories"][0]["pullRequests"][0]["ci"] = "passed"
    save(task, data)
    proof = tmp_path / "pr-proof.json"
    proof.write_text(json.dumps(pr))
    return task, data, pr, proof


def save(task, data):
    (task / "kanban.json").write_text(json.dumps(data, indent=2) + "\n")


def snapshot(task):
    return tuple(path.read_bytes() for path in (task / "kanban.json", task / "checklist.md", task.parent / "INDEX.md"))


def transition(task, *args, phase="done"):
    return subprocess.run([sys.executable, str(TRANSITION), str(task), "--phase", phase,
                           "--next-action", "Run authorized finalizer.", "--evidence", EVIDENCE, *args],
                          text=True, capture_output=True, timeout=30)


def assert_refused(task, result, before, expected):
    assert result.returncode != 0, result.stdout
    assert expected in result.stderr, result.stderr
    assert snapshot(task) == before


def test_missing_proof_reproduces_squash_refusal_without_writes(squash_task):
    task, _, _, _ = squash_task
    before = snapshot(task)
    result = transition(task)
    assert_refused(task, result, before, "merged PR proof missing")
    print(result.stderr.strip())


@pytest.mark.parametrize("as_list", [False, True])
def test_object_and_list_declare_pending_done_not_lifecycle(squash_task, as_list):
    task, data, pr, proof = squash_task
    proof.write_text(json.dumps([pr] if as_list else pr))
    before = snapshot(task)
    result = transition(task, "--pr-json", str(proof))
    assert result.returncode == 0, result.stderr
    actual = json.loads((task / "kanban.json").read_text())
    assert (actual["currentLane"], actual["substate"], actual["scheduler"]["runState"]) == ("Review/PR", "Done evidence pending", "succeeded")
    assert actual["localValidation"] == data["localValidation"]
    assert actual["repositories"] == data["repositories"]
    assert snapshot(task)[1:] == before[1:]
    print(result.stdout.strip())


@pytest.mark.parametrize("payload", ["{", "null", "42", '"proof"', "[null]", "[]", "{}", '{"number":true}', '{"number":1,"url":42}'])
def test_invalid_input_refuses_without_writes(squash_task, payload):
    task, _, _, proof = squash_task
    proof.write_text(payload)
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "PR")


def test_unreadable_input_refuses_without_writes(squash_task):
    task, _, _, proof = squash_task
    proof.unlink()
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "PR")


@pytest.mark.parametrize("update", [
    {"number": 2}, {"number": 2, "url": "https://github.com/example/fixture/pull/2"},
    {"url": "https://github.com/foreign/fixture/pull/1"}, {"mergeCommit": {"oid": 42}},
    {"headRefName": "other"}, {"headRefName": None}, {"baseRefName": "release"},
    {"headRefOid": "c" * 40}, {"mergeCommit": None},
    {"mergeCommit": "unreachable-feature"}, {"state": "OPEN"},
])
def test_mismatched_proof_refuses_without_writes(squash_task, update):
    task, _, pr, proof = squash_task
    pr.update(update)
    if pr["mergeCommit"] == "unreachable-feature":
        # A real commit outside origin/main, not a nonexistent object/tool error.
        pr["mergeCommit"] = {"oid": pr["headRefOid"]}
    proof.write_text(json.dumps(pr))
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "PR")


@pytest.mark.parametrize("mutation,expected", [
    ("dirty", "source is not clean"), ("advanced", "source revision advanced"),
    ("alias", "source alias changed"), ("failed", "failed local evidence"),
    ("missing", "missing local evidence"), ("generation", "predates"),
    ("taskPath", "another task/run/session"), ("runId", "another task/run/session"),
    ("rpcSessionId", "another task/run/session"), ("sessionPath", "another task/run/session"),
])
def test_valid_proof_does_not_waive_local_gates(squash_task, mutation, expected):
    task, data, _, proof = squash_task
    repo = Path(data["localValidation"]["observations"][0]["worktree"])
    if mutation == "dirty":
        (repo / "dirty.txt").write_text("dirty\n")
    elif mutation == "advanced":
        (repo / "file.txt").write_text("advanced\n")
        git(repo, "commit", "-am", "advanced")
    elif mutation == "alias":
        alias = task.parents[2] / "tmp/E0005/T1092/source-worktrees/fixture"
        alias.unlink()
        alias.symlink_to(task, target_is_directory=True)
    elif mutation == "failed":
        data["localValidation"]["observations"][0]["outcome"] = "failed"
    elif mutation == "missing":
        data["localValidation"]["observations"].pop()
    elif mutation == "generation":
        data["localValidation"]["observations"][1]["failureGeneration"] = 1
    else:
        data["localValidation"]["observations"][0][mutation] = "foreign"
    save(task, data)
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, expected)


def test_multi_repo_list_cannot_cross_apply_proof(squash_task):
    task, data, pr, proof = squash_task
    other = copy.deepcopy(data["repositories"][0])
    other.update(name="other")
    other["pullRequests"][0]["url"] = "https://github.com/example/other/pull/1"
    data["repositories"].append(other)
    alias = task.parents[2] / "tmp/E0005/T1092/source-worktrees/other"
    alias.symlink_to(Path(data["localValidation"]["observations"][0]["worktree"]), target_is_directory=True)
    for requirement in list(data["localValidation"]["requirements"]):
        cloned = {**requirement, "id": "other-" + requirement["id"], "repository": "other"}
        data["localValidation"]["requirements"].append(cloned)
        observation = next(o for o in data["localValidation"]["observations"] if o["requirementId"] == requirement["id"])
        data["localValidation"]["observations"].append({**observation, "requirementId": cloned["id"]})
    save(task, data)
    proof.write_text(json.dumps([pr]))
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "other/other-final: merged PR proof missing")


def test_synchronized_open_pr_runner_merge_pending_needs_no_proof(squash_task):
    task, data, _, _ = squash_task
    repo = Path(data["localValidation"]["observations"][0]["worktree"])
    git(repo, "update-ref", "refs/remotes/origin/main", git(repo, "rev-parse", "HEAD^"))
    data["repositories"][0]["pullRequests"][0]["state"] = "OPEN"
    save(task, data)
    result = transition(task, phase="runner-merge-pending")
    assert result.returncode == 0, result.stderr
    assert json.loads((task / "kanban.json").read_text())["substate"] == "Runner merge pending"


def test_foreign_list_entry_is_not_ignored(squash_task):
    task, _, pr, proof = squash_task
    foreign = {**pr, "url": "https://github.com/foreign/fixture/pull/1"}
    proof.write_text(json.dumps([pr, foreign]))
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "recorded repository/PR")


def test_invalid_utf8_refuses_without_writes(squash_task):
    task, _, _, proof = squash_task
    proof.write_bytes(b"\xff")
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof)), before, "PR JSON")


def test_scalar_upserts_cannot_rebind_proof(squash_task):
    task, _, _, proof = squash_task
    before = snapshot(task)
    assert_refused(task, transition(task, "--pr-json", str(proof), "--feature-branch", "other"), before, "featureBranch")


@pytest.mark.parametrize("schema", [1, 2])
def test_ancestor_delivery_without_input_remains_compatible(squash_task, schema):
    task, data, _, _ = squash_task
    repo = Path(data["localValidation"]["observations"][0]["worktree"])
    git(repo, "update-ref", "refs/remotes/origin/main", git(repo, "rev-parse", "HEAD^"))
    if schema == 1:
        data["schemaVersion"] = 1
        data.pop("localValidation")
    save(task, data)
    result = transition(task)
    assert result.returncode == 0, result.stderr
    assert json.loads((task / "kanban.json").read_text())["substate"] == "Done evidence pending"


@pytest.mark.parametrize("gate", [None, "review", "ci"])
def test_public_transition_verifier_finalizer_composition(squash_task, tmp_path, gate):
    task, data, pr, proof = squash_task
    if gate == "review":
        data["hitlGates"]["reviewPr"] = True
        save(task, data)
        # An active approval decision, not a historical pre-merge selection.
        pr["reviewDecision"] = "REVIEW_REQUIRED"
        proof.write_text(json.dumps(pr))
    elif gate == "ci":
        pr["statusCheckRollup"][0]["conclusion"] = "FAILURE"
        proof.write_text(json.dumps(pr))
    result = transition(task, "--pr-json", str(proof))
    assert result.returncode == 0, result.stderr
    print(result.stdout.strip())
    # Only the disposable workspace is initialized/closed; operator workspace is never a fixture.
    git(tmp_path, "init")
    git(tmp_path, "config", "user.name", "Fixture")
    git(tmp_path, "config", "user.email", "fixture@example.com")
    verified = subprocess.run([sys.executable, str(CLI), "--workspace", str(tmp_path),
                               "kanban-terminal-state", str(task), "--pr-json", str(proof)],
                              text=True, capture_output=True, timeout=30)
    expected = "needs-operator" if gate == "review" else "failed" if gate == "ci" else "close-eligible"
    assert f"RESULT: {expected}" in verified.stdout, verified.stdout + verified.stderr
    assert (verified.returncode == 0) == (gate is None)
    print(verified.stdout.strip())
    before = snapshot(task)
    finalized = subprocess.run([sys.executable, str(CLI), "--workspace", str(tmp_path), "task-finalize",
                               str(task), "--close-authorized", "--pr-json", str(proof)],
                              text=True, capture_output=True, timeout=30)
    if gate:
        assert finalized.returncode != 0, finalized.stdout + finalized.stderr
        assert snapshot(task) == before
        print(finalized.stdout.strip())
        return
    assert finalized.returncode == 0, finalized.stdout + finalized.stderr
    assert "RESULT: finalized" in finalized.stdout
    assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
    assert json.loads((task / "kanban.json").read_text())["currentLane"] == "Done"
    print(finalized.stdout.strip())
