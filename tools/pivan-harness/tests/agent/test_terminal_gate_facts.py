"""Finite draft extension: preserved adverse facts, canonical owners and no consent."""
from copy import deepcopy
from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import subprocess
import sys

import pytest

import terminal_evidence as evidence
import terminal_gate_facts as gates
from test_terminal_evidence import setup, real_source, record, snapshot, git, PACKAGE
from test_rh_kanban_remote_ci import canonical


@pytest.fixture
def operational(setup):
    workspace, task, scratch, source, snapshots, payload = setup
    (task / "kanban.json").write_text(json.dumps(canonical()))
    payload["operational"] = {"version": 1, "facts": [], "authorities": [],
                              "pullRequests": [{"source": "repo", "applicability": "not-applicable", "reason": "Disposable fixture only", "references": []}],
                              "hosted": []}
    return setup


def adverse(setup, kind="runtime", disposition="unresolved"):
    _, _, _, _, _, payload = setup
    receipt = deepcopy(payload["receipts"][0])
    receipt.update(id="original-failure", observedAt=(datetime.now(timezone.utc) - timedelta(hours=1)).isoformat(), summary="Actual adverse result reported by session.")
    payload["receipts"].append(receipt)
    fact = {"id": "failure", "kind": kind, "source": "repo", "requirementRef": "checklist.md#goal",
            "reason": "Specific operational result, not policy wording.", "receipt": receipt["id"],
            "disposition": disposition, "resolution": None}
    payload["operational"]["facts"].append(fact)
    return fact


def grant(setup):
    _, task, _, _, _, payload = setup
    plan = '# Plan\n\n## Constraints and explicit operator override\nThe operator explicitly says “skip smoke”; this ticket records that scoped Pivan-process override:\nOnly this task.\n'
    (task / "plan.md").write_text(plan)
    payload["declarations"][1]["result"] = "skipped"
    authority = {"id": "omission", "kind": "smoke-omission", "task": payload["task"], "declaration": "smoke",
                 "requirementRef": "checklist.md#goal", "source": {"path": "plan.md", "sha256": evidence.digest(plan.encode())},
                 "quote": "skip smoke", "grant": "unconditional", "established": True,
                 "producer": {"kind": "session-report", "id": "fixture-session"}, "reason": "Operator-recorded fixture grant, not native authentication."}
    payload["operational"]["authorities"].append(authority)
    return authority


def save_metadata(task, mutate):
    raw = json.loads((task / "kanban.json").read_text())
    mutate(raw)
    (task / "kanban.json").write_text(json.dumps(raw))
    return raw


@pytest.mark.parametrize("kind", sorted(gates.KINDS))
@pytest.mark.parametrize("disposition", ["unknown", "unresolved"])
def test_finite_adverse_kinds_dominate_passes_without_text_inference(operational, kind, disposition):
    _, task, _, _, _, payload = operational
    fact = adverse(operational, kind, disposition)
    fact["reason"] = "Smoke passed; no other failures. Policy: never bypass. Runtime error is a scenario name."
    before = snapshot(task)
    data, findings = record(operational)
    assert any(item["category"] == kind and item["field"] == "failure" for item in findings)
    assert evidence.parse(data)["operational"]["facts"][0] == fact
    assert {k: v for k, v in snapshot(task).items() if k != evidence.FILENAME} == before


def test_explanations_do_not_add_incidents_or_failures(operational):
    payload = operational[-1]
    for item in payload["declarations"]:
        item["rationale"] = "Runtime error; hypothetical failure; protected push prohibited."
    _, findings = record(operational)
    assert findings == []


@pytest.mark.parametrize("kind", sorted(gates.FAILURES))
def test_specific_later_resolution_preserves_original(operational, kind):
    _, _, _, _, _, payload = operational
    fact = adverse(operational, kind)
    first, _ = record(operational)
    payload["revision"] += 1
    did = "smoke" if kind == "smoke" else "validation"
    fact.update(disposition="resolved", resolution={"fact": "failure", "declaration": did, "receipt": did})
    second, findings = record(operational, expected=evidence.digest(first))
    assert not findings
    assert evidence.parse(second)["receipts"][-1] == evidence.parse(first)["receipts"][-1]


@pytest.mark.parametrize("mutation", ["drop", "reason", "receipt", "remove-extension", "arbitrary-pass", "same-time", "wrong-fact", "diagnostic", "wrong-kind"])
def test_resolution_or_update_refusal_preserves_bytes(operational, mutation):
    workspace, _, _, _, _, payload = operational
    fact = adverse(operational)
    first, _ = record(operational)
    payload["revision"] += 1
    fact.update(disposition="resolved", resolution={"fact": "failure", "declaration": "validation", "receipt": "validation"})
    if mutation == "drop":
        payload["operational"]["facts"] = []
        payload["receipts"].pop()
    elif mutation == "reason": fact["reason"] = "rewritten original"
    elif mutation == "receipt": payload["receipts"][-1]["summary"] = "rewritten receipt"
    elif mutation == "remove-extension":
        del payload["operational"]
        payload["receipts"].pop()
    elif mutation == "arbitrary-pass": payload["declarations"][0]["requirementRef"] = "checklist.md#unrelated"
    elif mutation == "same-time": payload["receipts"][0]["observedAt"] = payload["receipts"][-1]["observedAt"]
    elif mutation == "wrong-fact": fact["resolution"]["fact"] = "foreign"
    elif mutation == "diagnostic": payload["declarations"][0]["role"] = "diagnostic"
    elif mutation == "wrong-kind": fact["resolution"].update(declaration="release-notes", receipt="release-notes")
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid): record(operational, expected=evidence.digest(first))
    assert snapshot(workspace) == before


@pytest.mark.parametrize("kind", sorted(gates.GATES | {"protected-action-incident"}))
def test_no_session_resolution_of_independent_gates(operational, kind):
    fact = adverse(operational, kind, "resolved")
    fact["resolution"] = {"fact": "failure", "declaration": "validation", "receipt": "validation"}
    with pytest.raises(evidence.Invalid, match="resolution"): record(operational)


@pytest.mark.parametrize("mutation", ["foreign", "stale", "conditional", "ambiguous", "unestablished", "quoted", "absent", "hosted", "native", "waive-failure", "wrong-requirement", "wrong-source", "duplicate"])
def test_authority_refusals_preserve_bytes(operational, mutation):
    workspace, task, _, _, _, payload = operational
    authority = grant(operational)
    if mutation == "foreign": authority["task"] = "epics/E9999-fixture/T0998-other"
    elif mutation == "stale": (task / "plan.md").write_text("Revoked.")
    elif mutation == "conditional": authority["grant"] = "conditional"
    elif mutation == "ambiguous": authority["grant"] = "unknown"
    elif mutation == "unestablished": authority["established"] = False
    elif mutation == "quoted":
        (task / "plan.md").write_text('Hypothetical: "skip smoke"')
        authority["source"]["sha256"] = evidence.digest((task / "plan.md").read_bytes())
    elif mutation == "absent": (task / "plan.md").unlink()
    elif mutation == "hosted": authority["kind"] = "hosted-ci-exception"
    elif mutation == "native": authority["producer"]["kind"] = "native-operator-grant"
    elif mutation == "waive-failure": payload["declarations"][1]["result"] = "failed"
    elif mutation == "wrong-requirement": authority["requirementRef"] = "checklist.md#other"
    elif mutation == "wrong-source": authority["source"]["path"] = "trace.md"
    elif mutation == "duplicate": payload["operational"]["authorities"].append({**authority, "id": "second"})
    before = snapshot(workspace)
    with pytest.raises((evidence.Invalid, OSError)): record(operational)
    assert snapshot(workspace) == before


@pytest.mark.parametrize("instruction", ["if convenient, skip smoke", "maybe skip smoke", "skip smoke for T0998", "do not skip smoke", "skip smoke?"])
def test_forged_unconditional_field_cannot_expand_legacy_provenance(operational, instruction):
    authority = grant(operational)
    task = operational[1]
    plan = (task / "plan.md").read_text().replace("skip smoke", instruction)
    (task / "plan.md").write_text(plan)
    authority["quote"] = instruction
    authority["source"]["sha256"] = evidence.digest(plan.encode())
    with pytest.raises(evidence.Invalid, match="authority-unavailable"): record(operational)


def test_valid_authority_is_skipped_report_not_consent_and_cannot_clear_failure(operational):
    workspace, task, _, _, sources, payload = operational
    grant(operational)
    adverse(operational)
    before = snapshot(task)
    data, findings = record(operational)
    assert {item["category"] for item in findings} >= {"skipped", "authorized-omission", "runtime"}
    saved = evidence.parse(data)
    assert saved["declarations"][1]["result"] == "skipped"
    assert {k: v for k, v in snapshot(task).items() if k != evidence.FILENAME} == before
    (task / "plan.md").write_text("Revoked")
    with pytest.raises(evidence.Invalid, match="authority-stale"):
        evidence.validate_payload(saved, workspace, task, sources, stored=True)


@pytest.mark.parametrize("field", ["hitl", "guardrail", "stop", "pause", "scheduler", "custom-policy"])
def test_canonical_controls_cannot_be_cleared_by_positive_declarations(operational, field):
    task = operational[1]
    def change(raw):
        if field == "hitl": raw["hitlGates"]["reviewPr"] = True
        elif field == "guardrail": raw["guardrails"] = [{"label": "local", "status": "failed", "evidence": "actual failure", "checked": False, "group": None, "reason": None, "command": None}]
        elif field == "custom-policy": raw["stopConditions"] = ["hosted-ci"]
        else:
            # Use the canonical transition writer's scheduler shape.
            from kanban_transition import empty_scheduler
            raw["scheduler"] = empty_scheduler()
            raw["scheduler"].update(runState="failed" if field == "scheduler" else "running", attempt=1)
            if field in {"stop", "pause"}: raw["scheduler"][field + "Requested"] = True
    save_metadata(task, change)
    _, findings = record(operational)
    assert any(item["field"].startswith("kanban.") for item in findings)


@pytest.mark.usefixtures("real_source")
def test_original_proof_retained_across_source_revision(operational):
    workspace, task, scratch, source, sources, payload = operational
    fact = adverse(operational)
    first, _ = record(operational)
    (source / "fix.txt").write_text("repair")
    git(source, "add", "fix.txt")
    git(source, "commit", "-qm", "repair")
    fresh = evidence.source_snapshots(["repo=" + str(source)])
    payload["sources"] = [{**fresh["repo"], "qualification": None}]
    for receipt in payload["receipts"][:-1]: receipt["revision"] = fresh["repo"]["revision"]
    fact.update(disposition="resolved", resolution={"fact": "failure", "declaration": "validation", "receipt": "validation"})
    payload["revision"] = 2
    data, findings = evidence.record(workspace, task, payload, fresh, evidence.digest(first))
    assert not findings
    assert evidence.parse(data)["receipts"][-1]["revision"] == sources["repo"]["revision"]


def enrolled(setup):
    _, task, _, source, snapshots, payload = setup
    origin = "https://github.com/example-org/repo.git"
    if (source / ".git").exists():
        git(source, "remote", "set-url", "origin", origin)
    snapshots["repo"]["repository"] = origin
    payload["sources"][0]["repository"] = origin
    pr = {"number": 12, "url": "https://github.com/example-org/repo/pull/12", "state": "open", "ci": "pending", "taskLink": payload["task"]}
    request = gates.owner("rh-kanban-remote-ci").build_request(
        kanban_path=task / "kanban.json", owner="example-org", name="repo", repo_label="repo", kind="feature",
        workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None}, required_checks=["Harness tooling (Linux)"],
        target_branch="main", target_ref="feature", required_sha=snapshots["repo"]["revision"],
        pull_request={"number": 12, "url": pr["url"]}, registered_at="2026-01-01T00:00:00Z")
    def change(raw):
        raw["repositories"] = [{"name": "repo", "baseBranch": "main", "featureBranch": "feature", "deployTarget": None, "pullRequests": [pr]}]
        raw["remoteCi"] = {"activeRequests": [request], "runHistory": []}
    save_metadata(task, change)
    payload["operational"]["pullRequests"][0].update(applicability="required", references=[{"number": 12, "sha256": gates.object_digest(pr)}])
    payload["operational"]["hosted"] = [{"id": "ci", "source": "repo", "requestId": request["requestId"], "sha256": gates.object_digest(request)}]
    return pr, request


def test_pr_and_hosted_reference_owner_precedence_and_refresh(operational):
    workspace, task, _, _, sources, payload = operational
    pr, request = enrolled(operational)
    first, findings = record(operational)
    assert {item["category"] for item in findings} == {"owner-evaluation-required"}
    def change(raw): raw["repositories"][0]["pullRequests"][0]["state"] = "merged"
    raw = save_metadata(task, change)
    with pytest.raises(evidence.Invalid, match="reference-stale"):
        evidence.validate_payload(evidence.parse(first), workspace, task, sources, stored=True)
    payload["revision"] = 2
    payload["operational"]["pullRequests"][0]["references"][0]["sha256"] = gates.object_digest(raw["repositories"][0]["pullRequests"][0])
    second, findings = record(operational, expected=evidence.digest(first))
    assert findings  # A canonical merged label still is not independent provider proof.
    assert evidence.parse(second)["revision"] == 2


@pytest.mark.parametrize("case", ["foreign-task", "foreign-repo", "foreign-sha", "foreign-workflow", "unrelated", "stale-checks", "not-applicable", "copied-green", "malformed-owner"])
def test_canonical_reference_refusals(operational, case):
    workspace, task, _, _, _, payload = operational
    pr, request = enrolled(operational)
    if case == "foreign-task": request["taskPath"] = "epics/E9999-fixture/T0998-other"
    elif case == "foreign-repo": request["repository"]["owner"] = "foreign"
    elif case == "foreign-sha": request["requiredSha"] = "a" * 40
    elif case == "foreign-workflow": request["workflow"]["path"] = ".github/workflows/other.yaml"
    elif case == "unrelated": payload["operational"]["hosted"][0]["requestId"] = "other"
    elif case == "stale-checks": request["requiredChecks"] = ["other"]
    elif case == "not-applicable": payload["operational"]["pullRequests"][0].update(applicability="not-applicable", references=[])
    elif case == "copied-green": payload["operational"]["hosted"][0]["passed"] = True
    if case.startswith("foreign-") or case == "stale-checks":
        save_metadata(task, lambda raw: raw["remoteCi"].update(activeRequests=[request]))
        if case not in {"foreign-workflow", "stale-checks"}:
            # Even matching supplied hashes cannot establish foreign provenance.
            payload["operational"]["hosted"][0]["sha256"] = gates.object_digest(request)
    if case == "malformed-owner": (task / "kanban.json").write_text('{"schemaVersion":1}')
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid): record(operational)
    assert snapshot(workspace) == before


def test_revoked_authority_can_be_removed_without_removing_adverse_fact(operational):
    _, task, _, _, _, payload = operational
    grant(operational)
    adverse(operational)
    first, _ = record(operational)
    (task / "plan.md").write_text("Grant revoked")
    payload["revision"] = 2
    payload["operational"]["authorities"] = []
    second, findings = record(operational, expected=evidence.digest(first))
    assert {item["category"] for item in findings} == {"skipped", "runtime"}
    assert evidence.parse(second)["operational"]["facts"]


@pytest.mark.parametrize("field,value", [("kind", "unknown"), ("disposition", "passed"), ("source", "foreign"), ("receipt", "missing")])
def test_unknown_fact_fields_fail_closed(operational, field, value):
    fact = adverse(operational)
    fact[field] = value
    with pytest.raises(evidence.Invalid): record(operational)


@pytest.mark.parametrize("field", ["root", "repository"])
def test_adverse_original_source_identity_cannot_be_reassigned(operational, field, tmp_path):
    workspace, task, _, _, sources, payload = operational
    adverse(operational)
    first, _ = record(operational)
    changed = deepcopy(sources)
    changed["repo"][field] = str(tmp_path / "foreign") if field == "root" else "https://github.com/foreign/repo.git"
    payload["sources"][0][field] = changed["repo"][field]
    payload["revision"] = 2
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid, match="original adverse source"):
        evidence.record(workspace, task, payload, changed, evidence.digest(first))
    assert snapshot(workspace) == before


def test_authority_source_symlink_is_never_followed(operational):
    workspace, task, scratch, _, _, _ = operational
    grant(operational)
    plan = task / "plan.md"
    target = scratch / "grant.md"
    plan.rename(target)
    plan.symlink_to(target)
    before = snapshot(workspace)
    with pytest.raises(OSError): record(operational)
    assert snapshot(workspace) == before


@pytest.mark.parametrize("value", [2, True, None])
def test_extension_version_refuses_unknown_and_boolean(operational, value):
    operational[-1]["operational"]["version"] = value
    with pytest.raises(evidence.Invalid, match="version"): record(operational)


def test_failed_declarations_need_facts_and_legacy_adoption_retains_proof(operational):
    _, _, _, _, _, payload = operational
    extension = payload.pop("operational")
    payload["declarations"][0]["result"] = "failed"
    first, _ = record(operational)
    payload["revision"] = 2
    payload["operational"] = extension
    with pytest.raises(evidence.Invalid, match="missing-fact"):
        record(operational, expected=evidence.digest(first))
    payload["declarations"][0]["result"] = "passed"
    with pytest.raises(evidence.Invalid, match="conflict"):
        record(operational, expected=evidence.digest(first))
    # Retain exact old failed receipt; new passing proof gets a separate identity.
    later = deepcopy(payload["receipts"][0])
    later.update(id="later", observedAt=datetime.now(timezone.utc).isoformat())
    payload["receipts"].append(later)
    payload["declarations"][0]["receipts"] = ["later"]
    extension["facts"] = [{"id": "old-failure", "kind": "local-validation", "source": "repo", "requirementRef": "checklist.md#goal",
                           "reason": "Original legacy failure", "receipt": "validation", "disposition": "resolved",
                           "resolution": {"fact": "old-failure", "declaration": "validation", "receipt": "later"}}]
    _, findings = record(operational, expected=evidence.digest(first))
    assert not findings


def test_real_extension_and_damage_do_not_activate_legacy_verifier(operational):
    task = operational[1]
    legacy = gates.owner("rh-kanban-terminal-state")
    before = legacy.verify(task / "kanban.json", task / "checklist.md")
    adverse(operational)
    record(operational)
    assert legacy.verify(task / "kanban.json", task / "checklist.md") == before
    (task / evidence.FILENAME).write_text("{damaged}")
    assert legacy.verify(task / "kanban.json", task / "checklist.md") == before


@pytest.mark.usefixtures("real_source")
@pytest.mark.parametrize("scenario", ["valid", "runtime", "incident", "unknown-gate", "resolved", "grant", "foreign-grant", "stale-grant", "conditional-grant", "hosted-unavailable", "pr-hosted", "foreign-enrollment", "no-pr-contradiction", "saved-human-gate"])
def test_public_cli_fact_matrix_smoke(operational, scenario):
    workspace, task, scratch, source, _, payload = operational
    expected = 0
    validate_exit = 0
    if scenario in {"runtime", "incident", "unknown-gate", "resolved"}:
        fact = adverse(operational, "protected-action-incident" if scenario == "incident" else "runtime")
        validate_exit = 2
        if scenario == "unknown-gate":
            fact["kind"] = "guess"
            expected = 1
        if scenario == "resolved":
            fact.update(disposition="resolved", resolution={"fact": "failure", "declaration": "validation", "receipt": "validation"})
            validate_exit = 0
    elif "grant" in scenario or scenario == "hosted-unavailable":
        authority = grant(operational)
        validate_exit = 2
        if scenario != "grant": expected = 1
        if scenario == "foreign-grant": authority["task"] = "foreign"
        elif scenario == "stale-grant": (task / "plan.md").write_text("Revoked")
        elif scenario == "conditional-grant": authority["grant"] = "conditional"
        elif scenario == "hosted-unavailable": authority["kind"] = "hosted-ci-exception"
    elif scenario in {"pr-hosted", "foreign-enrollment", "no-pr-contradiction"}:
        enrolled(operational)
        validate_exit = 2
        if scenario == "foreign-enrollment":
            payload["operational"]["hosted"][0]["requestId"] = "foreign"
            expected = 1
        elif scenario == "no-pr-contradiction":
            payload["operational"]["pullRequests"][0].update(applicability="not-applicable", references=[])
            expected = 1
    elif scenario == "saved-human-gate":
        save_metadata(task, lambda raw: raw["hitlGates"].update(reviewPr=True))
        validate_exit = 2
    candidate = scratch / "matrix.json"
    candidate.write_text(json.dumps(payload))
    cli = [sys.executable, str(PACKAGE / "tests/fixtures/fixture_git_cli.py"), str(PACKAGE),
           "--workspace", str(workspace), "terminal-evidence"]
    before = snapshot(workspace)
    result = subprocess.run([*cli, "record", str(task), "--source", "repo=" + str(source), "--input", str(candidate.relative_to(workspace)), "--expect", "absent"], capture_output=True, text=True)
    assert result.returncode == expected, result.stdout + result.stderr
    assert json.loads(result.stdout)["readiness"] is False
    if expected:
        assert snapshot(workspace) == before
    else:
        # Success writes only the draft and normal retention-generation metadata;
        # canonical task/index/Kanban controls and sources are byte-identical.
        after = snapshot(workspace)
        for path, content in before.items():
            if path.startswith("epics/") or path in {"README.md", "AGENTS.md"}:
                assert after[path] == content
        before_validate = snapshot(workspace)
        result = subprocess.run([*cli, "validate", str(task), "--source", "repo=" + str(source)], capture_output=True, text=True)
        assert result.returncode == validate_exit, result.stdout + result.stderr
        assert snapshot(workspace) == before_validate


@pytest.mark.usefixtures("real_source")
def test_public_cli_extension_smoke_and_byte_preserving_refusal(operational):
    workspace, task, scratch, source, _, payload = operational
    cli = [sys.executable, str(PACKAGE / "tests/fixtures/fixture_git_cli.py"), str(PACKAGE),
           "--workspace", str(workspace), "terminal-evidence"]
    candidate = scratch / "candidate.json"
    def invoke(command, *args):
        return subprocess.run([*cli, command, str(task), "--source", "repo=" + str(source), *args], capture_output=True, text=True)
    grant(operational)
    candidate.write_text(json.dumps(payload))
    before = snapshot(task)
    accepted = invoke("record", "--input", str(candidate.relative_to(workspace)), "--expect", "absent")
    assert accepted.returncode == 0, accepted.stdout + accepted.stderr
    assert json.loads(accepted.stdout)["readiness"] is False
    assert {k: v for k, v in snapshot(task).items() if k != evidence.FILENAME} == before
    validated = invoke("validate")
    assert validated.returncode == 2
    assert "authorized-omission" in validated.stdout
    payload["revision"] = 2
    payload["operational"]["authorities"][0]["task"] = "foreign"
    candidate.write_text(json.dumps(payload))
    before = snapshot(workspace)
    refused = invoke("record", "--input", str(candidate.relative_to(workspace)), "--expect", json.loads(accepted.stdout)["sha256"])
    assert refused.returncode == 1 and "authority-scope" in refused.stdout
    assert snapshot(workspace) == before
