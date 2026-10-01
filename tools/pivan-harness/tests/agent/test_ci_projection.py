"""Provider normalization is structured; history labels cannot establish ownership."""
from pathlib import Path
import sys

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "runtime/agent"))
from ci_projection import parse_pr_item, validate_checks, history_matches_pr_provenance


def snapshot(checks):
    return {"url": "https://github.com/fixture/fixture/pull/7", "statusCheckRollup": checks}


@pytest.mark.parametrize("state,failed,pending", [("SUCCESS", [], []), ("FAILURE", ["status-context"], []), ("ERROR", ["status-context"], []), ("PENDING", [], ["status-context"])])
def test_status_context_state_is_not_a_successful_missing_conclusion(state, failed, pending):
    item = snapshot([{"context": "status-context", "state": state}])
    validate_checks(item)
    parsed = parse_pr_item(item)
    assert parsed.checks_failed == failed
    assert parsed.checks_pending == pending
    assert item["statusCheckRollup"][0]["state"] == state


def test_completed_without_conclusion_is_unknown_not_green():
    assert parse_pr_item(snapshot([{"name": "test", "status": "COMPLETED"}])).checks_pending == ["test"]


@pytest.mark.parametrize("checks", [False, {"other": []}, {"nodes": None}, [None], [{"status": True}]])
def test_malformed_provider_snapshot_is_not_empty_success(checks):
    with pytest.raises(ValueError):
        validate_checks(snapshot(checks))
    with pytest.raises(ValueError):
        validate_checks({"url": "https://github.com/fixture/fixture/pull/7"})


def test_only_same_repository_github_run_is_hosted_exception_proof():
    for url, expected in [("https://github.com/fixture/fixture/actions/runs/123?check=true", "123"), ("https://foreign.example/actions/runs/123", None), ("https://github.com/other/fixture/actions/runs/123", None)]:
        parsed = parse_pr_item(snapshot([{"name": "test", "state": "FAILURE", "targetUrl": url}]))
        assert parsed.failed_check_runs[0].run_id == expected
        assert parsed.checks_failed == ["test"]


def test_task_text_and_missing_owner_cannot_substitute_exact_provenance():
    expected = dict(epic_id="E0005", task_id="T0001", expected_owner="a", expected_repo="b", expected_branch="feature", expected_head_sha="abc")
    facts = {"repository": {"owner": "a", "name": "b"}, "epicId": "E0005", "taskId": "T0001", "branch": "feature", "headSha": "abc"}
    assert history_matches_pr_provenance(facts, **expected)
    facts.pop("taskId")
    facts["requestIds"] = ["prose-E0005-T0001-approved"]
    assert not history_matches_pr_provenance(facts, **expected)
    facts["taskId"] = "T0001"
    facts["repository"].pop("owner")
    assert not history_matches_pr_provenance(facts, **expected)
