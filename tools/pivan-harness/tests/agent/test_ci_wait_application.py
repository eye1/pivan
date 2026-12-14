import pytest

import ci_wait
from ci_wait_failure import JOB_LIMIT
from ci_wait_policy import BudgetExpired, Cancelled, ProviderError
from test_ci_wait_policy import DRIFT, HEAD, PENDING, PR


IDENTITY = ["pr", "view", "42", "--repo", "example/fixture", "--json",
            "number,url,state,headRefOid,headRefName,baseRefName"]
CHECK = ["api", "prepared-fact"]
READY = {**PENDING, "state": "success", "reason": "ready"}
FAILED = {"state": "failed", "reason": "failure"}


class Clock:
    now = 0

    def __call__(self):
        return self.now


@pytest.fixture
def scenario(monkeypatch):
    def run(observations, *, identity_reads=None, provider_errors=None, pause_error=None,
            setup_errors=None, detail=None, **options):
        clock, effects = Clock(), []
        identities = iter(identity_reads or [])
        errors = iter(provider_errors or [])
        setup_refusals = iter(setup_errors or [])
        prepared = iter(observations)

        class Provider:
            def __init__(self, deadline, same_clock):
                assert same_clock is clock
                effects.append(("provider", deadline))
                self.deadline, self.error = deadline, next(errors, None)

            def query(self, args):
                effects.append(tuple(args))
                if clock() >= self.deadline:
                    raise BudgetExpired("observation budget exhausted")
                if args == IDENTITY:
                    response = next(identities, PR)
                    if isinstance(response, BudgetExpired):
                        clock.now = self.deadline
                    if isinstance(response, BaseException):
                        raise response
                    return response
                if args == CHECK:
                    return next(prepared)
                assert detail is not None
                return detail(self.deadline, clock, args)

        class Setup:
            record = object()

            def recheck(self):
                effects.append("recheck")
                error = next(setup_refusals, None)
                if error is not None:
                    raise error

        def evaluate(query, repository, pr, record):
            assert (repository, pr, record) == ("example/fixture", PR, Setup.record)
            effects.append("evaluate")
            return query(CHECK)

        def pause(seconds):
            effects.append(("pause", seconds))
            if pause_error is not None:
                raise pause_error
            clock.now += seconds

        monkeypatch.setattr(ci_wait.required_hosted_checks, "evaluate", evaluate)
        report = ci_wait.wait("example/fixture", 42, HEAD, "main", clock=clock, pause=pause,
                              provider_factory=Provider, progress=lambda *args: effects.append(("progress", *args)),
                              setup=Setup(), **options)
        return report, effects

    return run


def observation(deadline, state, elapsed, reason):
    return [("provider", deadline), tuple(IDENTITY), "recheck", "evaluate", tuple(CHECK),
            tuple(IDENTITY), "recheck", ("progress", state, elapsed, reason)]


def test_first_read_then_retry_orders_every_effect(scenario):
    report, effects = scenario([READY])
    assert report["outcome"] == "ready" and report["observations"] == 1 and report["elapsedSeconds"] == 0
    assert effects == observation(285, "success", 0, "ready")
    report, effects = scenario([PENDING, READY])
    assert report["outcome"] == "ready" and report["elapsedSeconds"] == 30
    assert effects == observation(285, "pending", 0, "pending") + [("pause", 30)] + observation(285, "success", 30, "ready")


def test_pending_uses_cadence_then_reserved_read(scenario):
    report, effects = scenario([PENDING] * 11)
    expected = []
    for elapsed in range(0, 285, 30):
        expected += observation(285, "pending", elapsed, "pending") + [("pause", min(30, 285 - elapsed))]
    assert effects == expected + observation(300, "pending", 285, "pending")
    assert report["outcome"] == "pending-timeout" and report["finalObservation"]
    assert report["elapsedSeconds"] == 285 and report["observations"] == 11


@pytest.mark.parametrize("later,outcome,final,count", [
    ([READY], "ready", False, 2),
    ([PENDING] * 3, "pending-timeout", True, 4),
    ([DRIFT] * 3, "reobserve-eligible", True, 4),
    ([{**READY, "identityBinding": [20, 3]}], "unknown-scope", False, 2),
])
def test_verified_transition_then_fresh_result(scenario, later, outcome, final, count):
    report, effects = scenario([DRIFT, *later], max_seconds=3, interval=1)
    assert report["outcome"] == outcome and report["observations"] == count
    assert report["finalObservation"] == final and report["checks"] == later[-1]
    assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]] * (4 if outcome == "reobserve-eligible" else 1)
    assert effects[:9] == observation(2.4, "unknown", 0, "result changed") + [("pause", 1)]
    assert sum(effect[0] == "progress" for effect in effects) == count - (outcome == "unknown-scope")


def test_first_eligible_transition_is_final(scenario):
    report, effects = scenario([PENDING, DRIFT], max_seconds=5)
    assert report["outcome"] == "reobserve-eligible" and report["checks"] == DRIFT
    assert report["finalObservation"] and report["observations"] == 2
    assert report["elapsedSeconds"] == 4 and report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    assert effects == observation(4, "pending", 0, "pending") + [("pause", 4)] + observation(5, "unknown", 4, "result changed")


def test_cancel_after_drift_keeps_prepared_evidence(scenario):
    report, effects = scenario([DRIFT], pause_error=Cancelled())
    assert report["outcome"] == "cancelled" and report["observations"] == 1
    assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    assert effects == observation(285, "unknown", 0, "result changed") + [("pause", 30)]


def test_initial_timeout_leaves_the_reserved_read(scenario):
    report, effects = scenario([READY], identity_reads=[BudgetExpired("first observation exhausted")])
    assert report["outcome"] == "ready" and report["finalObservation"]
    assert report["elapsedSeconds"] == 285 and report["incompleteObservation"] == "first observation exhausted"
    assert effects == [("provider", 285), tuple(IDENTITY), ("pause", 0)] + observation(300, "success", 285, "ready")


@pytest.mark.parametrize("last,error,outcome", [
    (READY, None, "pending-timeout"),
    (FAILED, None, "failed"),
    ({"state": "unknown", "observationError": "provider refused"}, None, "provider-error"),
    ({"state": "unknown", "observationError": "provider refused"}, ProviderError("provider refused"), "provider-error"),
    ({"state": "unknown", "observationError": "evaluation expired"}, BudgetExpired("evaluation expired"), "pending-timeout"),
])
def test_final_read_does_not_promote_incomplete_success_or_hide_failure(scenario, last, error, outcome):
    report, effects = scenario([PENDING, last], max_seconds=5, provider_errors=[None, error],
                               identity_reads=[PR, PR, PR, BudgetExpired("final PR identity timed out")])
    assert report["outcome"] == outcome and report["observations"] == 1 and not report["finalObservation"]
    assert report["elapsedSeconds"] == report["maxSeconds"] == 5
    assert report["checks"] == (PENDING if outcome == "pending-timeout" else last)
    assert report["incompleteObservation"] == (str(error or "final PR identity timed out") if outcome == "pending-timeout" else True)
    assert effects == observation(4, "pending", 0, "pending") + [("pause", 4), ("provider", 5), *observation(5, "", 4, "")[1:6]]


@pytest.mark.parametrize("last", [READY, FAILED])
@pytest.mark.parametrize("changed", ["head", "setup"])
def test_post_evaluation_recheck_precedes_progress(scenario, last, changed):
    target = {**PR, "headRefOid": "b" * 40} if changed == "head" else PR
    error = RuntimeError("setup changed") if changed == "setup" else None
    report, effects = scenario([last], identity_reads=[PR, target], setup_errors=[None, error])
    outcome = "changed-target" if changed == "head" else ("failed" if last is FAILED else "unknown-scope")
    assert report["outcome"] == outcome and report["checks"] == last and report["observations"] == 0
    assert effects == observation(285, "", 0, "")[:6 + (changed == "setup")]
    assert ("failure" in report) == (outcome == "failed")


def failures(count):
    return {**FAILED, "jobs": [dict(id=i, name="job", status="completed", conclusion="failure",
                                    html_url="", run_id=None, run_attempt=None) for i in range(1, count + 1)]}


def test_failure_limits_jobs_and_uses_remaining_original_budget(scenario):
    def detail(deadline, clock, args):
        assert deadline == 5
        assert args[1].endswith("/annotations?per_page=6&page=1")
        clock.now = deadline
        return []

    report, effects = scenario([failures(JOB_LIMIT + 10)], max_seconds=5, detail=detail)
    failure = report["failure"]
    assert report["outcome"] == "failed" and report["observations"] == 1
    assert effects.count(("provider", 5)) == 1 and report["elapsedSeconds"] == 5
    assert failure["jobsTruncated"] and len(failure["jobs"]) == JOB_LIMIT
    assert failure["jobs"][0]["annotations"] == []
    assert all("annotationsUnavailable" in job for job in failure["jobs"][1:])


def test_cancelling_optional_details_keeps_observed_failure(scenario):
    def detail(*_):
        raise Cancelled()

    report, effects = scenario([failures(2)], detail=detail)
    assert report["outcome"] == "failed" and report["failure"]["reason"]
    assert len([effect for effect in effects if effect[0] == "api" and "/annotations?" in effect[1]]) == 1
