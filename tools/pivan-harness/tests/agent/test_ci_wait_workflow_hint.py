import pytest

from ci_wait_workflow_hint import candidates, empty_jobs
from test_ci_wait_application import PR, REPO, PULL_DETAILS, run_fact, runs


@pytest.mark.parametrize("overrides", [
    pytest.param({"head_sha": "b" * 40}, id="other-head"),
    pytest.param({"head_branch": "other"}, id="other-source-ref"),
    pytest.param({"repository": {**REPO, "full_name": "other/fixture"}}, id="other-repository"),
    pytest.param({"head_repository": {**REPO, "id": 100}}, id="other-source-id"),
    pytest.param({"html_url": "https://example.invalid/runs/20"}, id="other-run-url"),
    pytest.param({"pull_requests": [{**PULL_DETAILS, "number": 43}]}, id="other-pr"),
    pytest.param({"pull_requests": [{"head": False}]}, id="malformed-pr-link"),
    pytest.param({"pull_requests": None}, id="missing-pr-relationship"),
    pytest.param({"path": ".github/workflows/../outside.yml"}, id="not-a-workflow-file"),
    pytest.param({"path": ".github/workflows/\x1b[2J.yml"}, id="unsafe-terminal-text"),
    pytest.param({"path": ".github/workflows/" + "x" * 181 + ".yml"}, id="oversized-path"),
    pytest.param({"run_attempt": True}, id="malformed-attempt-id"),
    pytest.param({"id": 0}, id="invalid-run-id"),
    pytest.param({"status": "in_progress"}, id="not-completed"),
    pytest.param({"conclusion": "cancelled"}, id="not-failure"),
])
def test_runs_need_exact_safe_identity(overrides):
    assert candidates(runs(run_fact(20, **overrides)), "example/fixture", PR) == []


def test_accepts_matching_pr_relationship_and_caps_selection_to_one_page_and_three_candidates():
    valid = run_fact(20, pull_requests=[PULL_DETAILS])
    assert candidates(runs(valid), "Example/Fixture", PR) == [valid]
    assert [run["id"] for run in candidates(runs(*(run_fact(i) for i in range(1, 11))),
                                             "example/fixture", PR)] == [10, 9, 8]


@pytest.mark.parametrize("response", [
    pytest.param(None, id="not-an-envelope"),
    pytest.param({"total_count": 2, "workflow_runs": [run_fact(20)]}, id="truncated"),
    pytest.param(runs(run_fact(20), run_fact(20)), id="duplicate-id"),
    pytest.param(runs(*(run_fact(i) for i in range(1, 12))), id="oversized-page"),
])
def test_malformed_run_pages_are_not_used(response):
    assert candidates(response, "example/fixture", PR) == []


@pytest.mark.parametrize("response,empty", [
    pytest.param({"total_count": 0, "jobs": []}, True, id="complete-empty"),
    pytest.param({"total_count": 2, "jobs": []}, False, id="truncated"),
    pytest.param({"total_count": 0, "jobs": [{}]}, False, id="inconsistent"),
    pytest.param({"total_count": 1, "jobs": [{"id": 5}]}, False, id="nonempty"),
    pytest.param({"total_count": 0}, False, id="missing-jobs"),
    pytest.param({"jobs": []}, False, id="missing-count"),
    pytest.param({"total_count": False, "jobs": []}, False, id="wrong-count-type"),
    pytest.param({"total_count": 0, "jobs": {}}, False, id="malformed-jobs"),
    pytest.param([], False, id="wrong-envelope"),
])
def test_only_complete_zero_job_inventory_qualifies(response, empty):
    assert empty_jobs(response) is empty
