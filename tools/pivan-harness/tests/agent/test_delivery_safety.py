"""Shared action safety: real source, explicit fixture approval, prepared-close crash."""
import json

import pytest
from test_task_delivery import fixture, evidence_fixture, task, current_fixture_writer, merged_source, qualify
from test_task_evidence import git, run
from task_delivery import assess


def hosted_approval(folder):
    # Deterministic fixture substitution, not a real operator/native launch grant.
    return {"schemaVersion": 1, "id": "a" * 64, "gate": "hosted-ci.failed", "state": "accepted",
            "effects": ["allow-terminal-close"], "target": {"taskPath": str(folder), "repository": "fixture", "pr": 7},
            "operator": {"provenance": "task-trace-explicit", "messageId": None, "summary": "Fixture approval for this hosted CI only", "recordedAt": "2026-10-01T10:00:00Z"},
            "evidence": [{"kind": kind, "ref": "fixture", "summary": "Explicit test substitution"} for kind in ("failed-check", "local-proof", "operator-approval")],
            "expires": {"mode": "on-target-change"}, "consumedBy": []}


@pytest.mark.parametrize("restriction", ["none", "foreign-pr", "foreign-task", "stop", "pause", "local-failure", "external-check", "merge-action"])
def test_hosted_exception_never_waives_an_independent_restriction(fixture, restriction):
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    proof["statusCheckRollup"][0].update(conclusion="FAILURE", detailsUrl="https://github.com/fixture/fixture/actions/runs/123/job/456")
    record = hosted_approval(folder)
    value["operatorOverrides"] = [record]
    action = "close"
    if restriction == "foreign-pr":
        record["target"]["pr"] = 8
    elif restriction == "foreign-task":
        record["target"]["taskPath"] += "-foreign"
    elif restriction in ("stop", "pause"):
        value["scheduler"][restriction + "Requested"] = True
    elif restriction == "local-failure":
        assert run(fixture, "final-validation", "raise SystemExit(1)").returncode == 1
        value["localValidation"] = json.loads((folder / "kanban.json").read_text())["localValidation"]
    elif restriction == "external-check":
        proof["statusCheckRollup"][0]["detailsUrl"] = "https://foreign.example/actions/runs/123"
    elif restriction == "merge-action":
        action = "merge"
    answer = assess(value, folder, action, pr_items=[proof])
    if restriction == "none":
        assert answer["state"] == "eligible", answer
        assert any(ref.get("status") == "excepted" for ref in answer["evidenceRefs"])
        assert proof["statusCheckRollup"][0]["conclusion"] == "FAILURE"
    else:
        assert answer["state"] != "eligible", answer


@pytest.mark.parametrize("restriction", ["none", "hosted-gate", "foreign-task", "foreign-sha", "foreign-repo", "failed", "uncovered-check"])
def test_pending_ci_requires_exact_registered_async_coverage(fixture, restriction):
    from test_remote_ci_evidence import observer
    folder, _, _ = fixture
    value, proof = merged_source(fixture)
    proof["statusCheckRollup"][0].update(status="IN_PROGRESS", conclusion=None, detailsUrl="https://github.com/fixture/fixture/actions/runs/123/job/456")
    request = observer().build_request(kanban_path=folder / "kanban.json", owner="fixture", name="fixture", repo_label="fixture", kind="feature", workflow={"id": None, "name": "CI", "path": ".github/workflows/ci.yml"}, required_checks=["Tests"], target_branch="feature", target_ref="refs/heads/feature", required_sha=proof["headRefOid"], pull_request={"number": 7, "url": proof["url"]}, registered_at="2026-10-01T10:00:00Z")
    value["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    if restriction == "hosted-gate":
        value["stopConditions"] = ["hosted-ci"]
    elif restriction == "foreign-task":
        request["taskId"] = "T0998"
        request["taskPath"] = "epics/E9999-fixture/T0998-foreign"
    elif restriction == "foreign-sha":
        request["requiredSha"] = "b" * 40
    elif restriction == "foreign-repo":
        request["repository"]["owner"] = "foreign"
    elif restriction == "failed":
        request["state"] = "failed"
    elif restriction == "uncovered-check":
        request["requiredChecks"] = ["unrelated"]
    answer = assess(value, folder, "close", pr_items=[proof])
    assert "metadata-invalid" not in {r["code"] for r in answer["reasons"]}, answer
    if restriction == "none":
        assert answer["state"] == "eligible", answer
        assert any(ref.get("status") == "pending" for ref in answer["evidenceRefs"])
    else:
        assert answer["state"] != "eligible", answer


def test_publication_refuses_shared_or_foreign_source_branch(fixture):
    folder, repo, _ = fixture
    value = qualify(fixture)
    git(repo, "checkout", "main")
    value["repositories"][0]["featureBranch"] = "main"
    answer = assess(value, folder, "publication")
    assert "source-mismatch" in {r["code"] for r in answer["reasons"]}
    assert answer["state"] != "eligible"


def test_source_changes_after_prepared_journal_cannot_apply_first_effect(fixture, monkeypatch):
    import task_close
    from test_rh_task_finalize import mod as finalizer
    folder, repo, _ = fixture
    _, proof = merged_source(fixture)
    (folder / ".lock").write_text(json.dumps({"owner": "Fixture", "started": "2026-10-01T10:00:00Z"}))
    context = finalizer.resolve_context(folder)
    before = {name: (folder / name).read_bytes() for name in ("checklist.md", "kanban.json")}
    original = task_close.atomic_text
    def crash_after_prepare(path, content):
        original(path, content)
        if path.name == task_close.OPERATION:
            raise OSError("Injected crash after prepared journal, before first effect")
    monkeypatch.setattr(task_close, "atomic_text", crash_after_prepare)
    with pytest.raises(OSError, match="Injected crash"):
        task_close.close(context, finalizer, finalizer.FinalizeResult("pending"), owner="Fixture", pr_items=[proof])
    assert json.loads((folder / "state" / task_close.OPERATION).read_text())["effects"] == []
    monkeypatch.setattr(task_close, "atomic_text", original)
    (repo / "source.txt").write_text("newer unvalidated source\n")
    answer = task_close.close(context, finalizer, finalizer.FinalizeResult("pending"), owner="Fixture", pr_items=[proof])
    assert answer.outcome == "blocked"
    assert answer.closure == "incomplete"
    assert all((folder / name).read_bytes() == content for name, content in before.items())
    assert (folder / ".lock").exists()
    assert not (folder / "state" / task_close.RECEIPT).exists()
