import json
from unittest import mock

import pytest
from remote_ci_repair_fixture import repair as repair, incident as incident, provider


def locator():
    return json.dumps({"scope": "protected-run-v2", "repository": "example/source", "repositoryId": 9,
                      "runId": 100, "attempt": 2, "headSha": "a" * 40, "branch": "main",
                      "event": "schedule", "workflowId": 42, "workflowPath": ".github/workflows/ci.yaml",
                      "workflowName": "CI"}, sort_keys=True)


def protected_provider(args):
    endpoint = args[1]
    if "/branches?protected=true" in endpoint:
        return [{"name": "main", "protected": True}]
    if endpoint.endswith("/branches/main"):
        return {"name": "main", "protected": True, "commit": {"sha": "a" * 40}}
    value = provider(args)
    if endpoint == "repos/example/source":
        return {**value, "id": 9}
    if "/actions/runs/" in endpoint and "/jobs?" not in endpoint:
        value["event"] = "schedule"
    return value


def test_receiptless_protected_nightly_has_no_original_dependency(repair, incident):
    ws, task, _ = incident
    (task / "kanban.json").unlink()
    with mock.patch.object(repair, "repair_epics", return_value=([], {}, [])):
        result = repair.inspect_protected(ws, locator(), query=protected_provider)
    facts = json.loads(result["selection"])
    assert facts["scope"] == "protected-run-v2"
    assert facts["event"] == "schedule" and facts["failures"][0]["jobId"] == 700
    assert "originalTask" not in facts and "requestId" not in facts
    assert result["epics"] == []


def test_current_definition_rename_does_not_forge_historical_run_name(repair, incident):
    ws, _, _ = incident
    selection = json.loads(locator())
    selection['workflowName'] = 'Renamed definition'
    def renamed(args):
        value = protected_provider(args)
        if args[1].endswith('/actions/workflows/42'):
            value['name'] = 'Renamed definition'
        return value
    with mock.patch.object(repair, 'repair_epics', return_value=([], {}, [])):
        result = repair.inspect_protected(ws, json.dumps(selection), query=renamed)
    assert json.loads(result['selection'])['workflowName'] == 'Renamed definition'
    assert result['failures'][0]['jobId'] == 700
    def changed_run(args):
        value = renamed(args)
        if '/actions/runs/' in args[1] and '/jobs?' not in args[1]:
            value['run_attempt'] = 3
        return value
    with pytest.raises(ValueError, match='changed'):
        repair.inspect_protected(ws, json.dumps(selection), query=changed_run)


def test_direct_feature_receipt_refuses_without_allocation(repair, incident):
    ws, task, _ = incident
    metadata = json.loads((task / "kanban.json").read_text())
    metadata["remoteCi"]["activeRequests"] = [{"requestId": "incident", "kind": "feature", "state": "failed"}]
    (task / "kanban.json").write_text(json.dumps(metadata))
    with pytest.raises(AttributeError):
        repair.inspect_failure(ws, str(task), "incident", query=provider)
    with pytest.raises(ValueError, match="retired"):
        repair.create_protected(ws, str(task.parent), json.dumps({"scope": "run-v1"}), "create-and-start", query=provider)
    assert len(list(task.parent.glob("T*"))) == 1


def test_unprotected_run_refuses_even_direct_helper(repair, incident):
    ws, _, _ = incident
    def unprotected(args):
        if "/branches?protected=true" in args[1]:
            return []
        return protected_provider(args)
    with pytest.raises(ValueError, match="protected"):
        repair.inspect_protected(ws, locator(), query=unprotected)


@pytest.mark.parametrize('bad_read', [1, 2])
def test_protected_repair_requires_fresh_valid_tip_on_both_reads(repair, incident, bad_read):
    ws, _, _ = incident
    reads = 0
    def malformed_tip(args):
        nonlocal reads
        value = protected_provider(args)
        if args[1].endswith('/branches/main'):
            reads += 1
            if reads == bad_read:
                value['commit']['sha'] = 'not-a-revision'
        return value
    with pytest.raises(ValueError, match='protected branch tip unavailable'):
        repair.inspect_protected(ws, locator(), query=malformed_tip)
    assert reads == bad_read


@pytest.mark.parametrize('conclusion', ['cancelled', 'skipped', 'neutral', 'success'])
def test_non_failed_protected_run_is_not_repairable(repair, incident, conclusion):
    ws, task, _ = incident
    def superseded(args):
        value = protected_provider(args)
        if '/actions/runs/' in args[1] and '/jobs?' not in args[1]:
            value['conclusion'] = conclusion
        if '/jobs?' in args[1]:
            value['jobs'][0]['conclusion'] = 'failure'
            value['jobs'][0]['name'] = 'Required CI'
        return value
    with mock.patch.object(repair, 'repair_epics', return_value=([], {}, [])), \
            pytest.raises(ValueError, match='changed: current attempt 2 is'):
        repair.inspect_protected(ws, locator(), query=superseded)
    assert len(list(task.parent.glob('T*'))) == 1
