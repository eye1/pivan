import pytest

from ci_wait_policy import (
    BudgetExpired, Cancelled, ChangedTarget, ProviderError, WaitResult,
    elapsed_seconds, final_read_at, next_pause, require_identity, reserve_pause,
)


HEAD = "a" * 40
PR = dict(number=42, url="https://github.com/example/fixture/pull/42", state="OPEN",
          headRefOid=HEAD, headRefName="feature", baseRefName="main")
PENDING = dict(state="pending", reason="pending", identityBinding=[20, 2], sources=[{"id": 50}])
DRIFT = dict(state="unknown", reason="result changed", reobserveEligible=True,
             identityBinding=[20, 2], resultTransitions=[{
                 "context": "Required CI", "location": "detail",
                 "first": ("in_progress", None), "second": ("completed", "success"),
             }])


@pytest.mark.parametrize("pr,refusal,reason", [
    pytest.param(PR, None, None, id="exact"),
    pytest.param({**PR, "url": PR["url"].upper()}, None, None, id="case-insensitive-url"),
    pytest.param([], ProviderError, "identity unavailable/mismatched", id="not-object"),
    pytest.param({**PR, "number": 43}, ProviderError, "identity unavailable/mismatched", id="number"),
    pytest.param({**PR, "url": PR["url"] + "/"}, ProviderError, "identity unavailable/mismatched", id="url"),
    pytest.param({**PR, "headRefOid": "b" * 40}, ChangedTarget, "head/base changed", id="head"),
    pytest.param({**PR, "baseRefName": "next"}, ChangedTarget, "head/base changed", id="base"),
    pytest.param({**PR, "state": "MERGED"}, ProviderError, "not open", id="closed"),
    pytest.param({**PR, "headRefName": ""}, ProviderError, "branch identity is unavailable", id="branch"),
])
def test_exact_identity(pr, refusal, reason):
    args = (pr, "EXAMPLE/fixture", 42, HEAD, "main")
    if refusal is None:
        assert require_identity(*args) is None
    else:
        with pytest.raises(refusal, match=reason):
            require_identity(*args)


@pytest.mark.parametrize("start,budget,interval,now,final_at,cadence,reserve", [
    (0, 300, 30, 0, 285, 30, 285),
    (10, 5, 30, 11, 14, 3, 3),
    (10, 5, 30, 14, 14, 0, 0),
    (10, 5, 30, 14.23456, 14, 0, 0),
])
def test_timing(start, budget, interval, now, final_at, cadence, reserve):
    assert final_read_at(start + budget, budget) == final_at
    assert next_pause(now, final_at, interval) == cadence
    assert reserve_pause(now, final_at) == reserve
    assert elapsed_seconds(start, now) == round(now - start, 3)


def tracker():
    return WaitResult("example/fixture", 42, HEAD, "main", 5)


@pytest.mark.parametrize("state,eligible,final,outcome", [
    ("success", False, False, "ready"), ("success", False, True, "ready"),
    ("failed", False, False, "failed"), ("failed", False, True, "failed"),
    ("unknown", False, False, "unknown-scope"), ("unknown", False, True, "unknown-scope"),
    ("unknown", True, False, None), ("unknown", True, True, "reobserve-eligible"),
    ("pending", False, False, None), ("pending", False, True, "pending-timeout"),
])
def test_complete_observation_decision(state, eligible, final, outcome):
    wait = tracker()
    observed = DRIFT if eligible else dict(state=state, reason=state)
    assert wait.record_complete(observed, final) == state
    assert wait.accept_complete(observed, state, None)
    assert wait.decide(observed, state, final) == (outcome is not None)
    report = wait.report()
    assert report.get("outcome") == outcome
    assert report["checks"] == observed and report["observations"] == 1
    assert report["finalObservation"] == final
    if eligible:
        assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    if outcome == "reobserve-eligible":
        assert "Not success" in report["reason"] and "Run the same wait again" in report["reason"]


@pytest.mark.parametrize("observed,error,binding,outcome", [
    (PENDING, None, [20, 2], None),
    (PENDING, None, [20, 3], "unknown-scope"),
    ({"state": "success"}, None, [20, 2], "unknown-scope"),
    (DRIFT, None, [20, 3], "unknown-scope"),
    ({"state": "unknown"}, None, [20, 3], None),
    ({"state": "failed"}, ProviderError("later refusal"), [20, 3], None),
    (PENDING, ProviderError("later refusal"), [20, 3], "provider-error"),
])
def test_provider_error_and_rebinding(observed, error, binding, outcome):
    wait = tracker()
    prior = {**DRIFT, "identityBinding": binding}
    assert wait.accept_complete(prior, "unknown", None)
    assert wait.accept_complete(observed, wait.record_complete(observed, False), error) == (outcome is None)
    assert wait.report().get("outcome") == outcome
    if outcome == "provider-error":
        assert wait.report()["reason"] == "Required CI observation: provider read unavailable"
    if outcome == "unknown-scope":
        assert "identity changed or could not be rebound" in wait.report()["reason"]


@pytest.mark.parametrize("count,truncated,kept", [(8, False, 8), (9, False, 8), (1, True, 1)])
def test_transition_history_bound(count, truncated, kept):
    wait = tracker()
    history = [[{"id": i}] for i in range(count)]
    for transitions in history:
        observed = {**DRIFT, "resultTransitions": transitions, "resultTransitionsTruncated": truncated}
        assert wait.accept_complete(observed, "unknown", None)
    report = wait.report()
    assert report["resultTransitionHistory"] == history[:kept]
    assert report.get("transitionHistoryTruncated", False) == (truncated or count > kept)


@pytest.mark.parametrize("final,last,observed,error,action", [
    (False, None, None, None, "reserve"),
    (False, PENDING, {"state": "failed"}, None, "refuse"),
    (True, PENDING, {"state": "success"}, None, "finish"),
    (True, PENDING, None, None, "finish"),
    (True, PENDING, {"state": "unknown", "observationError": "timed out"}, BudgetExpired("evaluation budget"), "finish"),
    (True, PENDING, {"state": "unknown", "observationError": "provider refused"}, None, "refuse"),
    (True, PENDING, None, ProviderError("provider refused"), "refuse"),
    (True, PENDING, {"state": "failed"}, None, "refuse"),
    (True, None, None, None, "refuse"),
    (True, DRIFT, None, None, "refuse"),
])
def test_incomplete_budget_preserves_last_evidence(final, last, observed, error, action):
    wait = tracker()
    if last is not None:
        wait.record_complete(last, False)
    wait.evidence = observed if observed is not None else last
    exc = BudgetExpired("identity budget")
    assert wait.budget_expired(exc, final, observed, error) == action
    report = wait.report()
    assert report["observations"] == (last is not None) and not report["finalObservation"]
    if action == "finish":
        assert report["outcome"] == "pending-timeout"
        assert report["checks"] == last
        assert report["incompleteObservation"] == (observed or {}).get("observationError", str(exc))
    elif action == "reserve":
        assert "outcome" not in report and report["incompleteObservation"] == str(exc)
    else:
        assert "outcome" not in report and "incompleteObservation" not in report
        assert report.get("checks") == (observed if observed is not None else last)


@pytest.mark.parametrize("error,evidence,outcome,incomplete", [
    (ChangedTarget("changed"), {"state": "failed"}, "changed-target", None),
    (ProviderError("refused"), None, "provider-error", True),
    (BudgetExpired("deadline"), {"state": "failed", "reason": "bound failure"}, "failed", True),
    (RuntimeError("setup changed"), DRIFT, "unknown-scope", True),
    (RuntimeError("setup changed"), {"state": "failed", "reason": "bound failure"}, "failed", True),
    (Cancelled(), DRIFT, "cancelled", None),
    (KeyboardInterrupt(), None, "cancelled", None),
])
def test_refusal_precedence(error, evidence, outcome, incomplete):
    wait = tracker()
    wait.evidence = evidence
    if evidence is DRIFT:
        assert wait.accept_complete(DRIFT, "unknown", None)
    wait.refuse(error)
    report = wait.report()
    assert report["outcome"] == outcome and report.get("checks") == evidence
    assert report.get("incompleteObservation") is incomplete
    expected = "Observation cancelled; no merge, handoff or lifecycle effect" if outcome == "cancelled" else str(error)
    if outcome == "failed":
        expected = f"bound failure; final verification incomplete: {expected}"
    assert report["reason"] == expected
    if evidence is DRIFT:
        assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
