"""Structured action assessment on real committed source and helper-run facts."""
import json
import sys

import pytest
from test_checklist_checkpoint import task, checkpoint
from test_task_evidence import fixture as evidence_fixture, run, git
from task_delivery import assess, record_facts


@pytest.fixture(autouse=True)
def current_fixture_writer(monkeypatch):
    # In-process writer tests must not inherit the live operator session.
    monkeypatch.delenv("PI_SESSION_FILE", raising=False)
    monkeypatch.delenv("PIVAN_TASK_PATH", raising=False)


@pytest.fixture
def fixture(evidence_fixture):
    # Source evidence alone can be recorded on any branch; delivery must use
    # the registered task feature/origin, never a protected/shared branch.
    _, repo, _ = evidence_fixture
    git(repo, "checkout", "-b", "feature")
    git(repo, "remote", "add", "origin", "https://github.com/fixture/fixture.git")
    return evidence_fixture


def metadata(folder):
    return json.loads((folder / "kanban.json").read_text())


def qualify(fixture):
    # Decision consumers need genuine helper/source facts, not repeated CLI
    # interpreter startup. Public CLI transport/lifetime contracts remain in
    # test_task_evidence and test_delivery_public_workflow. No journal fabrication
    # or qualified mutable fixture reuse: each call executes fresh owned children.
    from task_evidence import execute
    folder, repo, _ = fixture
    for kind in ("final-validation", "smoke"):
        observed = execute(folder, "fixture", kind, [sys.executable, "-c", "print('real check')"], 30)
        assert observed["outcome"] == "passed" and observed["provenance"] == "helper-execution"
    record_facts(folder, {"noSource": None, "repositories": {"fixture": {
        "revision": git(repo, "rev-parse", "HEAD"),
        "releaseNotes": {"decision": "not-required", "ref": "test corpus", "rationale": "fixture-only source"},
        "visualSmoke": {"decision": "not-applicable", "ref": "helper smoke log", "rationale": "nonvisual command fixture"},
    }}})
    return metadata(folder)


def test_publication_ignores_scheduler_and_narrative_but_not_failed_facts(fixture):
    folder, _, _ = fixture
    value = qualify(fixture)
    expected = assess(value, folder, "publication")
    assert expected["state"] == "eligible", expected
    for narrative in ("all tests failed", "no failed checks", "operator approval required", "PR open", "smoke pending"):
        value["handoffEvidence"] = narrative
        value["scheduler"]["runState"] = "failed"
        assert assess(value, folder, "publication") == expected
    assert run(fixture, "smoke", "raise SystemExit(1)").returncode == 1
    assert assess(metadata(folder), folder, "publication")["state"] == "blocked"


@pytest.mark.parametrize("outcome", ["failed", "incomplete"])
def test_bounded_repair_needs_no_ledger_but_delivery_needs_fresh_required_evidence(fixture, outcome):
    folder, repo, scratch = fixture
    qualify(fixture)
    code = "from pathlib import Path; assert Path('source.txt').read_text() == 'repaired source\\n'"
    if outcome == "failed":
        # The same genuine failure can be observed twice; evidence owns outcomes,
        # not a failure-set heuristic that grants or forbids further repair.
        assert run(fixture, "final-validation", code).returncode == 1
        assert run(fixture, "final-validation", code).returncode == 1
    else:
        assert run(fixture, "final-validation", "import time; time.sleep(5)", timeout=0.1).returncode == 1
    failed_history = metadata(folder)["localValidation"]["observations"][:]
    assert failed_history[-1]["outcome"] == outcome
    assert "failures" not in failed_history[-1]  # No invented failure identities on interruption.
    checkpoint(folder)
    assert metadata(folder)["localValidation"]["observations"] == failed_history
    assert assess(metadata(folder), folder, "publication")["state"] == "blocked"
    assert run(fixture, "focused", "print('unrelated diagnostic green')").returncode == 0
    assert assess(metadata(folder), folder, "publication")["state"] == "blocked"

    # Repair the task-owned input, preserving the original assertion and history.
    (repo / "source.txt").write_text("repaired source\n")
    git(repo, "commit", "-am", "Necessary bounded fixture repair")
    assert assess(metadata(folder), folder, "publication")["state"] != "eligible"
    assert run(fixture, "focused", code).returncode == 0
    assert assess(metadata(folder), folder, "publication")["state"] != "eligible"
    assert run(fixture, "final-validation", code).returncode == 0
    assert assess(metadata(folder), folder, "publication")["state"] != "eligible"  # Smoke still stale.
    assert run(fixture, "smoke", code).returncode == 0
    record_facts(folder, {"noSource": None, "repositories": {"fixture": {
        "revision": git(repo, "rev-parse", "HEAD"),
        "releaseNotes": {"decision": "not-required", "ref": "fixture repair", "rationale": "disposable fixture"},
        "visualSmoke": {"decision": "not-applicable", "ref": "real assertion log", "rationale": "nonvisual fixture"},
    }}})
    value = metadata(folder)
    assert value["localValidation"]["observations"][:len(failed_history)] == failed_history
    assert not list(scratch.rglob("recovery.json"))
    assert assess(value, folder, "publication")["state"] == "eligible"
    # Local repair success grants neither PR proof nor lifecycle close authority.
    assert assess(value, folder, "close")["state"] != "eligible"


def test_close_requires_work_and_exact_repo_pr_proof(fixture):
    folder, _, _ = fixture
    value = qualify(fixture)
    answer = assess(value, folder, "close")
    codes = {r["code"] for r in answer["reasons"]}
    assert {"missing-pr-proof", "unfinished-work"} <= codes
    foreign = {"number": 7, "url": "https://github.com/foreign/repo/pull/7", "state": "MERGED", "headRefName": "feature", "baseRefName": "main", "headRefOid": "a" * 40, "mergeCommit": {"oid": "b" * 40}}
    assert "foreign-pr-proof" in {r["code"] for r in assess(value, folder, "close", pr_items=[foreign])["reasons"]}


@pytest.mark.parametrize("target", ["exact", "foreign-root", "foreign-base", "foreign-head"])
def test_publication_permission_is_bound_to_actual_caller_target(fixture, target):
    folder, repo, scratch = fixture
    value = qualify(fixture)
    selected = (scratch if target == "foreign-root" else repo,
                "release" if target == "foreign-base" else "main",
                "other" if target == "foreign-head" else "feature")
    answer = assess(value, folder, "publication", publication_target=selected)
    assert (answer["state"] == "eligible") == (target == "exact"), answer
    if target != "exact":
        assert "publication-target-mismatch" in {r["code"] for r in answer["reasons"]}


def test_current_delivery_decisions_cannot_be_inferred_from_prose(fixture):
    folder, _, _ = fixture
    assert run(fixture, "final-validation").returncode == 0
    assert run(fixture, "smoke").returncode == 0
    value = metadata(folder)
    value["handoffEvidence"] = "final validation and smoke passed; fragment delivered; screenshot inspected"
    result = assess(value, folder, "publication")
    assert result["state"] == "unknown"
    assert "missing-delivery-facts" in {r["code"] for r in result["reasons"]}


@pytest.mark.parametrize("gate", ["stop", "pause", "guardrail", "restriction"])
def test_real_action_restrictions_survive_phase_and_prose(fixture, gate):
    folder, _, _ = fixture
    value = qualify(fixture)
    if gate in ("stop", "pause"):
        value["scheduler"][gate + "Requested"] = True
    elif gate == "guardrail":
        value["guardrails"] = [{"label": "protected-branch", "checked": False, "status": "failed", "group": "protection", "evidence": "actual refusal", "reason": None, "command": None}]
    else:
        value["forbiddenActions"] = ["no publication"]
    answer = assess(value, folder, "publication")
    assert answer["state"] == "blocked"
    assert "metadata-invalid" not in {r["code"] for r in answer["reasons"]}


def merged_source(fixture):
    folder, repo, _ = fixture
    original = git(repo, "rev-parse", "HEAD")
    (repo / "source.txt").write_text("changed feature\n")
    git(repo, "commit", "-am", "feature")
    value = qualify(fixture)
    head = git(repo, "rev-parse", "HEAD")
    merge = git(repo, "commit-tree", "HEAD^{tree}", "-p", original, "-m", "squash merge")
    git(repo, "update-ref", "refs/remotes/origin/main", merge)
    proof = {"number": 7, "url": "https://github.com/fixture/fixture/pull/7", "state": "MERGED",
             "headRefName": "feature", "headRefOid": head, "baseRefName": "main", "mergeCommit": {"oid": merge},
             "statusCheckRollup": [{"name": "Tests", "status": "COMPLETED", "conclusion": "SUCCESS"}]}
    value["repositories"][0]["pullRequests"] = [{"number":7,"url":proof["url"],"state":"MERGED","ci":"success","taskLink":str(folder)}]
    (folder / "kanban.json").write_text(json.dumps(value))
    checklist = folder / "checklist.md"
    checklist.write_text(checklist.read_text().replace("- [ ]", "- [x]"))
    return value, proof


def test_squash_proof_is_consistent_for_public_caller_boundaries(fixture):
    import importlib.util
    import sys
    from test_rh_task_finalize import mod as finalizer
    import kanban_transition as transition_module
    folder, _, scratch = fixture
    value, proof = merged_source(fixture)
    answer = assess(value, folder, "close", pr_items=[proof])
    assert answer["state"] == "eligible", answer
    # Exact proof reaches all consumers unchanged; no fabricated succeeded run.
    assert transition_module.delivery_declaration_reasons(value, folder, "done", [proof]) == []
    path = scratch / "pr.json"
    path.write_text(json.dumps(proof))
    module_name = "delivery_terminal_fixture"
    spec = importlib.util.spec_from_file_location(module_name, finalizer.runtime_script("agent/rh-kanban-terminal-state.py"))
    terminal = importlib.util.module_from_spec(spec)
    sys.modules[module_name] = terminal
    spec.loader.exec_module(terminal)
    assert terminal.verify(folder / "kanban.json", folder / "checklist.md", [terminal.parse_pr_item(proof)]).outcome == "close-eligible"
    dry = finalizer.finalize(finalizer.resolve_context(folder), close_authorized=True, pr_json=path, dry_run=True, current_owner="Fixture")
    assert dry.closure == "dry-run", dry


@pytest.mark.parametrize("change,code", [("head", "source-pr-mismatch"), ("origin", "source-pr-mismatch"), ("merge", "source-pr-mismatch"), ("open", "open-pr"), ("failed", "ci-failed"), ("review", "review-gate"), ("foreign", "foreign-pr-proof")])
def test_exact_pr_source_and_safety_matrix(fixture, change, code):
    folder, repo, _ = fixture
    value, proof = merged_source(fixture)
    if change == "head":
        proof["headRefOid"] = "a" * 40
    elif change == "origin":
        git(repo, "remote", "set-url", "origin", "https://github.com/foreign/fixture.git")
    elif change == "merge":
        proof["mergeCommit"] = {"oid": "a" * 40}
    elif change == "open":
        proof["state"] = "OPEN"
    elif change == "failed":
        proof["statusCheckRollup"][0]["conclusion"] = "FAILURE"
    elif change == "review":
        proof["reviewDecision"] = "CHANGES_REQUESTED"
    else:
        proof["url"] = "https://github.com/foreign/fixture/pull/7"
    answer = assess(value, folder, "close", pr_items=[proof])
    assert code in {r["code"] for r in answer["reasons"]}, answer
    assert answer["state"] != "eligible"


def test_facts_refuse_foreign_source_and_cannot_be_consent(fixture):
    folder, repo, _ = fixture
    qualify(fixture)
    facts = json.loads((folder / "state" / "delivery-facts.json").read_text())
    facts.pop("version")
    facts.pop("taskIdentity")
    facts["repositories"]["fixture"]["revision"] = "a" * 40
    before = (folder / "state" / "delivery-facts.json").read_bytes()
    with pytest.raises(ValueError, match="revision"):
        record_facts(folder, facts)
    assert (folder / "state" / "delivery-facts.json").read_bytes() == before
