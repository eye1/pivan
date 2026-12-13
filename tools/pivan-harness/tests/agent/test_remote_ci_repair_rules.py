import pytest
from harness_kit import AGENT, load_module


rules = load_module(AGENT / "remote_ci_repair_rules.py", "remote_ci_repair_rules")


@pytest.mark.parametrize("overrides,missing,expected", [
    pytest.param({}, (), True, id="no-effects"),
    pytest.param({}, ("result",), True, id="absent-result"),
    pytest.param({}, ("error",), False, id="absent-error"),
    pytest.param({"error": ""}, (), False, id="empty-error"),
    pytest.param({"start": {"state": "not-requested"}}, ("error",), False, id="crash"),
    pytest.param({"attemptPath": "/attempt"}, (), False, id="bound-attempt"),
    pytest.param({"taskPath": "/task"}, (), False, id="bound-task"),
    pytest.param({}, ("attemptPath",), False, id="unknown-attempt"),
    pytest.param({}, ("taskPath",), False, id="unknown-task"),
    pytest.param({"result": {"publication": {"state": "pending"}}}, (), False, id="issued-result"),
    pytest.param({"reconciliationError": "unknown effect"}, (), False, id="failed-reconciliation"),
    pytest.param({"facts": {"scope": "run-v1"}}, (), False, id="legacy-scope"),
])
def test_is_retryable_refusal(overrides, missing, expected):
    record = {"facts": {"scope": "protected-run-v2"}, "start": {"state": "refused"},
              "error": "refused", "attemptPath": None, "taskPath": None, "result": {}, **overrides}
    for key in missing:
        del record[key]
    assert rules.is_retryable_refusal(record) is expected
