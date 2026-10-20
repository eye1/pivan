"""Shared opt-in fixtures: narrative invariance, owner precedence and real CLI."""
from copy import deepcopy
import json
import os
from pathlib import Path
import subprocess
import sys

import pytest

import terminal_evidence as evidence
import terminal_gate_facts as gates
import terminal_readiness as readiness
from test_terminal_evidence import setup, real_source, record, snapshot, git, PACKAGE
from test_terminal_gate_facts import operational, adverse, grant, save_metadata
import test_rh_task_finalize as lifecycle

policy = gates.owner("rh-kanban-terminal-state")
remote = gates.owner("rh-kanban-remote-ci")
finalizer = gates.owner("rh-task-finalize")


def select(setup):
    workspace, task, _, _, sources, _ = setup
    data, _ = record(setup)
    readiness.activate(workspace, task, sources, evidence.digest(data), readiness.CAPABILITY)
    return data


def close_ready(task):
    raw = json.loads((task / "kanban.json").read_text())
    raw.update(currentLane="Review/PR", substate="Done evidence pending")
    raw["scheduler"] = gates.owner("kanban_transition").empty_scheduler()
    raw["scheduler"].update(runState="succeeded", runId="fixture", attempt=1, controller="fixture", taskPath=str(task))
    (task / "kanban.json").write_text(json.dumps(raw))
    return raw


def with_pr(setup, *, state="MERGED", red=False):
    workspace, task, _, source, sources, payload = setup
    if (source / ".git").exists():
        git(source, "remote", "set-url", "origin", "https://github.com/fixture/repo.git")
    sources["repo"]["repository"] = payload["sources"][0]["repository"] = "https://github.com/fixture/repo.git"
    saved = {"number": 12, "url": "https://github.com/fixture/repo/pull/12", "state": "merged", "ci": "explanation only", "taskLink": str(task)}
    raw = close_ready(task)
    raw["repositories"] = [{"name": "repo", "featureBranch": "feature", "baseBranch": "main", "deployTarget": None, "pullRequests": [saved]}]
    payload["operational"]["pullRequests"][0].update(applicability="required", references=[{"number": 12, "sha256": gates.object_digest(saved)}])
    pr = {"number": 12, "url": saved["url"], "state": state, "headRefName": "feature", "headRefOid": sources["repo"]["revision"], "baseRefName": "main",
          "mergeCommit": {"oid": "b" * 40} if state == "MERGED" else None, "statusCheckRollup": []}
    if red:
        pr["statusCheckRollup"] = [{"name": "CI", "status": "COMPLETED", "conclusion": "FAILURE", "detailsUrl": "https://github.com/fixture/repo/actions/runs/100/job/1"}]
        request = remote.build_request(kanban_path=task / "kanban.json", owner="fixture", name="repo", repo_label="repo", kind="feature",
            workflow={"name": "CI", "path": ".github/workflows/ci.yaml", "id": None}, required_checks=["CI"], target_branch="feature", target_ref="refs/heads/feature",
            required_sha=sources["repo"]["revision"], pull_request={"number": 12, "url": saved["url"]}, registered_at="2026-10-06T12:00:00Z", state="failed")
        observation = {"runId": 100, "runUrl": "https://github.com/fixture/repo/actions/runs/100", "branch": "feature", "headSha": sources["repo"]["revision"],
            "status": "completed", "conclusion": "failure", "observedAt": "2026-10-06T12:01:00Z", "error": None,
            "checks": [{"name": "CI", "status": "completed", "conclusion": "failure", "detailsUrl": None}]}
        request["lastObservation"] = observation
        raw["remoteCi"] = {"activeRequests": [request], "runHistory": [remote.history_from_observation(request, observation)]}
    (task / "kanban.json").write_text(json.dumps(raw))
    return raw, pr


def verify(task, pr=None):
    return policy.verify(task / "kanban.json", task / "checklist.md", [policy.parse_pr_item(pr)] if pr else [])


@pytest.mark.parametrize("narrative", ["validation/smoke and release note passed", "No direct protected pushes or failed-guardrail bypass authorized.",
    'Quoted hypothetical runtime error; local validation failed; screenshot failed', "temporary local artifacts", "nonvisual", "non-visual", "PR open; approval required; smoke not passed"])
def test_narrative_invariance_across_consumers(operational, narrative):
    workspace, task, _, _, _, _ = operational
    raw, pr = with_pr(operational)
    select(operational)
    before = snapshot(task)
    assert verify(task, pr).outcome == "close-eligible"
    assert snapshot(task) == before
    raw.update(handoffEvidence=narrative, handoffNextAction=narrative)
    raw["scheduler"].update(lastOutcome=narrative, stopReason=narrative)
    (task / "kanban.json").write_text(json.dumps(raw))
    with (task / "checklist.md").open("a") as stream:
        stream.write("\n## Notes\n" + narrative + "\n")
    (task / "trace.md").write_text(narrative)
    pr["body"] = narrative
    before = snapshot(task)
    assert verify(task, pr).outcome == "close-eligible"
    assert readiness.assess(task, operational[4]).sufficient
    # Readiness/narrative cannot create the exact operator control.
    with pytest.raises(RuntimeError, match="explicit grant missing"):
        remote.validate_delegation_authority(raw, {"requiredSha": pr["headRefOid"]})
    # Finalization's public behavior is exercised below; optional assessment has
    # no finalizer admission edge or authority-bearing certificate.
    assert not hasattr(finalizer, "run_terminal_verifier")
    assert snapshot(task) == before


@pytest.mark.parametrize("kind", sorted(gates.KINDS))
def test_explicit_adverse_facts_remain_unresolved_without_lifecycle_veto(operational, kind):
    _, task, _, _, _, _ = operational
    raw, pr = with_pr(operational)
    select(operational)
    adverse(operational, kind)
    operational[-1]["revision"] = 2
    before = (task / evidence.FILENAME).read_bytes()
    record(operational, expected=evidence.digest(before))
    assert not readiness.assess(task, operational[4]).sufficient
    assert verify(task, pr).outcome == "close-eligible"
    with pytest.raises(RuntimeError, match="explicit grant missing"):
        remote.validate_delegation_authority(raw, {"requiredSha": pr["headRefOid"]})
    assert not readiness.assess(task, operational[4]).sufficient  # Still adverse, not rewritten green.


@pytest.mark.parametrize("fault", ["missing", "malformed", "version", "task", "head", "observation", "selector", "custom", "source-missing"])
def test_damaged_optional_input_is_not_lifecycle_admission_and_preserves_bytes(operational, fault):
    _, task, _, source, _, _ = operational
    close_ready(task)
    select(operational)
    data = json.loads((task / evidence.FILENAME).read_text())
    if fault == "missing": (task / evidence.FILENAME).unlink()
    elif fault == "malformed": (task / evidence.FILENAME).write_text("{broken")
    elif fault == "selector": (task / readiness.SELECTOR).write_text('{"version":99}')
    elif fault == "custom": save_metadata(task, lambda raw: raw.update(forbiddenActions=["custom policy"]))
    elif fault == "source-missing": source.rename(source.with_name("gone"))
    else:
        if fault == "version": data["schemaVersion"] = 999
        elif fault == "task": data["task"] = data["task"].replace("T0999", "T0998")
        elif fault == "head": data["sources"][0]["revision"] = "a" * 40
        elif fault == "observation": data["observations"]["validation"]["sha256"] = "a" * 64
        (task / evidence.FILENAME).write_text(json.dumps(data))
    before = snapshot(task)
    assert verify(task).outcome == "close-eligible"
    assert snapshot(task) == before


@pytest.mark.parametrize("fault", ["capability", "incomplete", "missing-extension", "custom", "paused", "stale-hash"])
def test_activation_refusal_is_byte_exact(operational, fault):
    workspace, task, _, _, sources, payload = operational
    if fault == "missing-extension": payload.pop("operational")
    elif fault == "incomplete": payload["declarations"][1]["result"] = "incomplete"
    data, _ = record(operational)
    capability = deepcopy(readiness.CAPABILITY)
    if fault == "capability": capability["consumers"] = capability["consumers"][:-1]
    elif fault == "custom": save_metadata(task, lambda raw: raw.update(stopConditions=["unknown policy"]))
    elif fault == "paused": save_metadata(task, lambda raw: raw.update(hitlGates={"qaManualSmoke": True, "reviewPr": False, "deployRelease": False}))
    before = snapshot(workspace)
    with pytest.raises(evidence.Invalid):
        readiness.activate(workspace, task, sources, "0" * 64 if fault == "stale-hash" else evidence.digest(data), capability)
    assert snapshot(workspace) == before


@pytest.mark.parametrize("fault", ["stop", "pause", "hitl", "guardrail", "open", "draft", "review", "wrong-provider", "missing-provider", "failed-scheduler"])
def test_independent_gates_and_provider_binding(operational, fault, monkeypatch):
    _, task, _, _, _, _ = operational
    raw, pr = with_pr(operational)
    select(operational)
    if fault in {"stop", "pause"}: raw["scheduler"][fault + "Requested"] = True
    elif fault == "hitl": raw["hitlGates"]["reviewPr"] = True
    elif fault == "guardrail": raw["guardrails"] = [{"label": "local", "checked": False, "status": "failed", "group": None, "evidence": "actual failure", "reason": None, "command": None}]
    elif fault == "open": pr.update(state="OPEN", mergeCommit=None)
    elif fault == "draft": pr["isDraft"] = True
    elif fault == "review": pr["reviewDecision"] = "REVIEW_REQUIRED"
    elif fault == "wrong-provider": pr["headRefOid"] = "a" * 40
    elif fault == "failed-scheduler": raw["scheduler"]["runState"] = "failed"
    if fault == "missing-provider":
        def unavailable(_):
            raise RuntimeError("fixture provider unavailable")
        monkeypatch.setattr(policy, "load_pr_metadata", unavailable)
    (task / "kanban.json").write_text(json.dumps(raw))
    before = snapshot(task)
    assert verify(task, None if fault == "missing-provider" else pr).outcome == "close-eligible"
    assert snapshot(task) == before


@pytest.mark.parametrize("fault", [None, "wrong-head", "unavailable", "draft-evidence", "unattributed"])
def test_structured_no_caller_provider_keeps_binding_and_supersession(operational, fault, monkeypatch):
    _, task, _, _, _, _ = operational
    raw, pr = with_pr(operational, red=True)
    failed = raw["remoteCi"]["runHistory"][0]
    success = deepcopy(failed)
    success.update(runId=201, branch="main", headSha="b" * 40, conclusion="success")
    success["checks"][0]["conclusion"] = "success"
    if fault == "unattributed": success["requestIds"] = []
    raw["remoteCi"] = {"activeRequests": [], "runHistory": [failed, success]}
    (task / "kanban.json").write_text(json.dumps(raw))
    select(operational)
    if fault == "wrong-head": pr["headRefOid"] = "a" * 40
    if fault == "draft-evidence":
        payload = json.loads((task / evidence.FILENAME).read_text())
        payload["declarations"][0]["result"] = "incomplete"
        (task / evidence.FILENAME).write_text(json.dumps(payload))
    def provider(_):
        if fault == "unavailable": raise RuntimeError("fixture provider unavailable")
        return policy.parse_pr_item(pr)
    monkeypatch.setattr(policy, "load_pr_metadata", provider)
    before = snapshot(task)
    result = verify(task)
    assert result.outcome == "close-eligible", result.findings
    assert snapshot(task) == before


@pytest.mark.parametrize("fault", [None, "unregistered", "wrong-run", "hosted-gate", "premerge", "incident", "question", "guardrail", "stop", "other-scheduler"])
def test_registered_red_and_ci_only_reconciliation_preserve_exact_owner(operational, fault):
    _, task, _, _, _, _ = operational
    raw, pr = with_pr(operational, red=True)
    select(operational)
    raw["scheduler"].update(runState="failed", lastOutcome="quoted runtime error; PR open; local failure hypothetical")
    raw["substate"] = "CI failed"
    if fault == "unregistered": raw.pop("remoteCi")
    elif fault == "wrong-run": pr["statusCheckRollup"][0]["detailsUrl"] = "https://github.com/fixture/repo/actions/runs/999/job/1"
    elif fault == "hosted-gate": raw["stopConditions"] = ["hosted-ci"]
    elif fault == "premerge": pr.update(state="OPEN", mergeCommit=None)
    elif fault in {"incident", "question"}:
        adverse(operational, "protected-action-incident" if fault == "incident" else "question")
        operational[-1]["revision"] = 2
        record(operational, expected=evidence.digest((task / evidence.FILENAME).read_bytes()))
    elif fault == "guardrail": raw["guardrails"] = [{"label": "local", "checked": False, "status": "failed", "group": None, "evidence": "actual failure", "reason": None, "command": None}]
    elif fault == "stop": raw["scheduler"]["stopRequested"] = True
    elif fault == "other-scheduler": raw["substate"] = "Validation failed"
    (task / "kanban.json").write_text(json.dumps(raw))
    before = snapshot(task)
    result = verify(task, pr)
    assert result.outcome == "safe-to-continue", result.findings
    assert not hasattr(result, "ci_only_reconciliation")
    assert snapshot(task) == before
    if fault is None:
        finalizer.set_kanban_done(task / "kanban.json")
        after = json.loads((task / "kanban.json").read_text())
        assert after["remoteCi"] == raw["remoteCi"]
        assert after["scheduler"] == raw["scheduler"]
        assert after["historicalExecutionEvidence"] == raw["historicalExecutionEvidence"]


@pytest.mark.parametrize("authorized", [False, True])
@pytest.mark.parametrize("kanban", [False, True])
def test_real_finalizer_authority_and_nonkanban_scope(operational, tmp_path, authorized, kanban):
    workspace, task, _, _, _, _ = operational
    # Use actual supported lifecycle fixture, retaining the declaration task identity.
    for path in (task / "kanban.json", task / "checklist.md"): path.unlink()
    task.rmdir()
    task = lifecycle.make_workspace(workspace, kanban=kanban, evidence="explanation, no magic success sentence")
    if kanban:
        raw = json.loads((task / "kanban.json").read_text())
        raw["hitlGates"]["deployRelease"] = False
        (task / "kanban.json").write_text(json.dumps(raw))
    select(operational)
    git(workspace, "init", "-q")
    git(workspace, "config", "user.name", "tester")
    before = snapshot(task)
    result = finalizer.finalize(finalizer.resolve_context(task), close_authorized=authorized, current_owner="tester")
    assert result.outcome == ("finalized" if authorized else "needs-operator"), result.blockers
    assert (task / "kanban.json").exists() is kanban
    if authorized:
        assert "## Status: ✅ Done" in (task / "checklist.md").read_text()
        assert not (task / ".lock").exists()
    else:
        assert snapshot(task) == before


def test_scoped_omission_is_skipped_not_pass_and_cannot_clear_fact(operational):
    _, task, _, _, _, _ = operational
    close_ready(task)
    grant(operational)
    select(operational)
    assessed = readiness.assess(task, operational[4])
    assert assessed.sufficient and assessed.omissions == ["smoke"]
    assert assessed.payload["declarations"][1]["result"] == "skipped"
    assert verify(task).outcome == "close-eligible"
    adverse(operational, "smoke")
    operational[-1]["revision"] = 2
    record(operational, expected=evidence.digest((task / evidence.FILENAME).read_bytes()))
    assert verify(task).outcome == "close-eligible"
    assert not readiness.assess(task, operational[4]).sufficient


@pytest.mark.parametrize("damage", [None, "capture", "inspection", "foreign-task"])
def test_structured_visual_receipts_and_expiration(operational, damage):
    workspace, task, scratch, _, sources, payload = operational
    close_ready(task)
    image = scratch / "screenshots/proof.png"
    image.parent.mkdir()
    image.write_bytes(b"\x89PNG\r\n\x1a\nfixture-image")
    smoke = {"task": payload["task"], "scenario": "Fixture scenario", "screenshot": str(image.relative_to(workspace)),
        "capture": "passed", "inspection": "passed", "analysis": "Quoted hypothetical runtime error is the expected scenario, not an observed failure.",
        "sourceRevision": sources["repo"]["revision"], "sourceDirty": False, "sha256": evidence.digest(image.read_bytes()),
        "bytes": image.stat().st_size, "inspectedAt": payload["receipts"][1]["observedAt"], "temporary": True}
    payload["declarations"][1]["smokeKind"] = "visual"
    payload["receipts"][1].update(reference={"root": "scratch", "path": "screenshots/proof.png", "sha256": smoke["sha256"]}, localSmoke=smoke)
    select(operational)
    image.unlink()
    assert verify(task).outcome == "close-eligible"
    if damage:
        saved = json.loads((task / evidence.FILENAME).read_text())
        receipt = saved["receipts"][1]["localSmoke"]
        receipt["task" if damage == "foreign-task" else damage] = "epics/E9999-fixture/T0998-foreign" if damage == "foreign-task" else "failed"
        (task / evidence.FILENAME).write_text(json.dumps(saved))
        assert verify(task).outcome == "close-eligible"
        assert not readiness.assess(task, operational[4]).sufficient


def test_compatible_disposable_app_fixture_has_no_retired_prompt_dependency(tmp_path, monkeypatch):
    import importlib.util
    path = PACKAGE / "tests/fixtures/task_created_rpc_driver.py"
    spec = importlib.util.spec_from_file_location("structured_app_fixture_prepare", path)
    fixture = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(fixture)
    # No source scaffold exists at this deliberately chosen repo root. Preparation
    # uses current compiled prompt authority, not an old workspace seed.
    monkeypatch.setattr(fixture, "REPO", tmp_path / "missing-scaffold-repo")
    for key in ("PIVAN_WORKSPACE_ROOT", "PIVAN_HARNESS_RUNTIME_ROOT", "PIVAN_HARNESS_PYTHON"):
        monkeypatch.setenv(key, "fixture")  # restore prepare's existing env scrub
    root = tmp_path / "app-fixture"
    fixture.prepare(root)
    workspace = root / "scenario/ws"
    assert (workspace / ".agents/skills").is_dir()
    assert not (workspace / ".agents/prompts").exists()
    assert (root / "bin/pi").is_symlink()


@pytest.mark.usefixtures("real_source")
def test_real_cli_strict_soft_assessment_and_refusal_preservation(operational):
    workspace, task, scratch, source, _, payload = operational
    close_ready(task)
    env = {**os.environ, "PIVAN_WORKSPACE_ROOT": str(workspace), "PIVAN_TASK_PATH": str(task)}
    for key in ("BASH_ENV", "ENV", "PIVAN_TASK_SOURCE_CONTEXT", "PIVAN_EPIC_PATH", "PIVAN_HARNESS_PYTHON"):
        env.pop(key, None)
    def cli(*args):
        return subprocess.run([sys.executable, str(PACKAGE / "tests/fixtures/fixture_git_cli.py"), str(PACKAGE),
                               "--workspace", str(workspace), *args], env=env, capture_output=True, text=True, timeout=30)
    candidate = scratch / "candidate.json"
    candidate.write_text(json.dumps(payload))
    capability = scratch / "capabilities.json"
    report = cli("terminal-evidence", "capabilities")
    assert report.returncode == 0, report.stderr
    capability.write_text(report.stdout)
    result = cli("terminal-evidence", "record", str(task), "--source", "repo=" + str(source), "--input", str(candidate.relative_to(workspace)), "--expect", "absent")
    assert result.returncode == 0, result.stderr
    sha = json.loads(result.stdout)["sha256"]
    before = snapshot(workspace)
    refused = cli("terminal-evidence", "activate", str(task), "--source", "repo=" + str(source), "--expect", "0" * 64, "--capabilities", str(capability.relative_to(workspace)))
    assert refused.returncode == 1 and snapshot(workspace) == before
    activated = cli("terminal-evidence", "activate", str(task), "--source", "repo=" + str(source), "--expect", sha, "--capabilities", str(capability.relative_to(workspace)))
    assert activated.returncode == 0, activated.stdout + activated.stderr
    assert json.loads(activated.stdout)["readiness"] is False
    before = snapshot(workspace)
    assessed = cli("terminal-evidence", "assess", str(task), "--source", "repo=" + str(source))
    assert assessed.returncode == 0 and json.loads(assessed.stdout)["authority"] is False
    assert "RESULT: close-eligible" in cli("kanban-terminal-state", str(task)).stdout
    assert snapshot(workspace) == before
    (task / evidence.FILENAME).write_text("{broken")
    before = snapshot(workspace)
    strict = cli("kanban-terminal-state", str(task))
    soft = cli("kanban-terminal-state", "--soft-exit", str(task))
    assert strict.returncode == 0 and soft.returncode == 0
    assert "RESULT: close-eligible" in strict.stdout and "RESULT: close-eligible" in soft.stdout
    invalid = cli("terminal-evidence", "validate", str(task), "--source", "repo=" + str(source))
    assert invalid.returncode != 0  # Only the optional report's own validation refuses.
    assert snapshot(workspace) == before
