import pytest

import ci_wait
from ci_wait_failure import JOB_LIMIT
from ci_wait_policy import BudgetExpired, Cancelled, ProviderError
from test_ci_wait_policy import DRIFT, HEAD, PENDING, PR


IDENTITY = ["pr", "view", "42", "--repo", "example/fixture", "--json",
            "number,url,state,headRefOid,headRefName,baseRefName"]
CHECK = ["api", "prepared-fact"]
RUNS = ("api", f"repos/example/fixture/actions/runs?head_sha={HEAD}&per_page=10&page=1")
PULL = ("api", "repos/example/fixture/pulls/42")
REPO = {"id": 99, "full_name": "example/fixture"}
PULL_DETAILS = {"number": 42, "state": "open", "html_url": PR["url"],
                "head": {"sha": HEAD, "ref": "feature", "repo": REPO}, "base": {"ref": "main", "repo": REPO}}
MISSING = {"state": "pending", "reason": "unit (missing)", "hostedCiExpected": True,
           "expectedSources": [{"context": "unit", "appId": 15368}], "sources": []}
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
                try:
                    return detail(self.deadline, clock, args)
                except ProviderError as exc:
                    self.error = exc
                    raise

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
            tuple(IDENTITY), "recheck", ("progress", state, elapsed, reason, None)]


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


def test_verified_transition_rechecks_all_effects_without_sleep(scenario):
    report, effects = scenario([DRIFT, READY])
    assert (report["outcome"], report["observations"], report["finalObservation"]) == ("ready", 2, False)
    assert report["checks"] == READY and report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    assert effects == observation(285, "unknown", 0, "result changed") + [("pause", 0)] + observation(285, "success", 0, "ready")


@pytest.mark.parametrize("later,outcome", [(PENDING, "pending-timeout"), (DRIFT, "reobserve-eligible")])
def test_unsettled_recheck_returns_to_cadence_until_reserved_read(scenario, later, outcome):
    report, effects = scenario([DRIFT, later, later, later], max_seconds=5, interval=2)
    assert (report["outcome"], report["observations"], report["finalObservation"]) == (outcome, 4, True)
    assert report["checks"] == later and report["elapsedSeconds"] == 4
    assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]] * (4 if later is DRIFT else 1)
    state, reason = later["state"], later["reason"]
    assert effects == (observation(4, "unknown", 0, "result changed") + [("pause", 0)]
                       + observation(4, state, 0, reason) + [("pause", 2)]
                       + observation(4, state, 2, reason) + [("pause", 2)]
                       + observation(5, state, 4, reason))


FORWARD = DRIFT["resultTransitions"][0]
REVERSE = {**FORWARD, "first": FORWARD["second"], "second": FORWARD["first"]}


@pytest.mark.parametrize("ineligible", [
    pytest.param({**DRIFT, "resultTransitions": [{**FORWARD, "first": ("queued", None), "second": ("in_progress", None)}]},
                 id="pending-only"),
    pytest.param({**DRIFT, "resultTransitions": [REVERSE]}, id="reverse"),
    pytest.param({**DRIFT, "resultTransitions": [FORWARD, REVERSE]}, id="mixed-directions"),
    pytest.param({**DRIFT, "resultTransitionsTruncated": True}, id="truncated"),
])
def test_other_eligible_drift_uses_cadence_and_leaves_one_shot_available(scenario, ineligible):
    report, effects = scenario([ineligible, DRIFT, READY])
    assert report["outcome"] == "ready" and report["observations"] == 3
    assert effects == (observation(285, "unknown", 0, "result changed") + [("pause", 30)]
                       + observation(285, "unknown", 30, "result changed") + [("pause", 0)]
                       + observation(285, "success", 30, "ready"))


def test_ordinary_unknown_does_not_reobserve(scenario):
    report, effects = scenario([{**DRIFT, "reobserveEligible": False}])
    assert report["outcome"] == "unknown-scope" and report["observations"] == 1
    assert effects == observation(285, "unknown", 0, "result changed")


@pytest.mark.parametrize("later,options,outcome", [
    pytest.param({**READY, "identityBinding": [20, 3]}, {}, "unknown-scope", id="changed-attempt"),
    pytest.param(READY, {"identity_reads": [PR, PR, PR, {**PR, "headRefOid": "b" * 40}]},
                 "changed-target", id="changed-head"),
    pytest.param(READY, {"setup_errors": [None, None, None, RuntimeError("setup changed")]},
                 "unknown-scope", id="changed-setup"),
    pytest.param(READY, {"provider_errors": [None, ProviderError("provider failed")]},
                 "provider-error", id="provider-error"),
    pytest.param(FAILED, {}, "failed", id="required-failure"),
])
def test_expedited_read_cannot_promote_an_untrusted_result(scenario, later, options, outcome):
    report, effects = scenario([DRIFT, later], **options)
    assert report["outcome"] == outcome and not report["finalObservation"]
    assert effects[:9] == observation(285, "unknown", 0, "result changed") + [("pause", 0)]
    assert [effect for effect in effects if effect[0] == "pause"] == [("pause", 0)]


@pytest.mark.parametrize("final_read,outcome", [
    (READY, "ready"), (DRIFT, "reobserve-eligible"), (BudgetExpired("final read exhausted"), "provider-error"),
])
def test_expedited_incomplete_read_leaves_reserved_observation(scenario, final_read, outcome):
    identities = [PR, PR, PR, BudgetExpired("expedited PR recheck expired")]
    observations = [DRIFT, READY]
    if isinstance(final_read, BudgetExpired):
        identities.append(final_read)
    else:
        observations.append(final_read)
    report, effects = scenario(observations, max_seconds=5, identity_reads=identities)
    assert report["outcome"] == outcome and report["finalObservation"] == (outcome != "provider-error")
    assert report["observations"] == (1 if outcome == "provider-error" else 2)
    assert effects[:9] == observation(4, "unknown", 0, "result changed") + [("pause", 0)]
    assert effects[9:17] == observation(4, "success", 0, "ready")[:6] + [("pause", 0), ("provider", 5)]
    if outcome != "provider-error":
        assert "PR identity lookup" in report["incompleteObservation"]
        assert report["checks"] == final_read and effects[16:] == observation(5, final_read["state"], 4, final_read["reason"])


def test_first_eligible_transition_is_final(scenario):
    report, effects = scenario([PENDING, DRIFT], max_seconds=5)
    assert report["outcome"] == "reobserve-eligible" and report["checks"] == DRIFT
    assert report["finalObservation"] and report["observations"] == 2
    assert report["elapsedSeconds"] == 4 and report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    assert effects == observation(4, "pending", 0, "pending") + [("pause", 4)] + observation(5, "unknown", 4, "result changed")


def test_cancel_at_expedited_checkpoint_keeps_prepared_evidence(scenario):
    report, effects = scenario([DRIFT], pause_error=Cancelled())
    assert report["outcome"] == "cancelled" and report["observations"] == 1
    assert report["resultTransitionHistory"] == [DRIFT["resultTransitions"]]
    assert effects == observation(285, "unknown", 0, "result changed") + [("pause", 0)]


def test_initial_timeout_leaves_the_reserved_read(scenario):
    report, effects = scenario([READY], identity_reads=[BudgetExpired("first observation exhausted")])
    assert report["outcome"] == "ready" and report["finalObservation"]
    assert report["elapsedSeconds"] == 285 and "PR identity lookup" in report["incompleteObservation"]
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
    if outcome == "pending-timeout":
        assert report["incompleteObservation"] == last.get("observationError", "PR identity lookup exhausted the observation budget")
    else:
        assert report["incompleteObservation"] is True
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


def run_fact(number, **overrides):
    return {"id": number, "run_attempt": 2, "head_sha": HEAD, "head_branch": "feature",
            "path": ".github/workflows/check.yml", "status": "completed", "conclusion": "failure",
            "html_url": f"https://github.com/example/fixture/actions/runs/{number}",
            "repository": REPO, "head_repository": REPO, "pull_requests": [], **overrides}


def runs(*items):
    return {"total_count": len(items), "workflow_runs": list(items)}


def jobs(number):
    return ("api", f"repos/example/fixture/actions/runs/{number}/attempts/2/jobs?per_page=1&page=1")


def diagnostic(facts):
    return lambda _deadline, _clock, args: {PULL: PULL_DETAILS, **facts}[tuple(args)]


def test_missing_check_queries_one_page_and_at_most_three_candidates(scenario):
    detail = diagnostic({RUNS: runs(run_fact(36), run_fact(40), run_fact(38), run_fact(39),
                                    run_fact(41, head_sha="b" * 40)),
                         jobs(40): {"total_count": 1, "jobs": [{"id": 5}]},
                         jobs(39): {"total_count": 0}, jobs(38): {"total_count": 0, "jobs": []}})
    report, effects = scenario([MISSING, MISSING], max_seconds=5, detail=detail)
    before_progress = observation(4, "pending", 0, "unit (missing)")[:-1]
    assert effects[:12] == before_progress + [("provider", 2), RUNS, PULL, jobs(40), jobs(39)]
    assert effects[12] == jobs(38)
    assert [effect for effect in effects if effect[0] == "api" and "/attempts/" in effect[1]] == [
        jobs(40), jobs(39), jobs(38)] * 2
    hint = report["missingCheckWorkflowHint"]
    assert hint["runId"] == 38 and report["checks"] == MISSING
    assert effects[13] == ("progress", "pending", 0, "unit (missing)", hint)
    assert report["outcome"] == "pending-timeout" and report["finalObservation"]


@pytest.mark.parametrize("observed,later", [
    pytest.param({**MISSING, "expectedSources": [{"context": "unit", "appId": 17}]}, READY, id="other-app"),
    pytest.param({**MISSING, "expectedSources": [{"context": "unit", "appId": None}]}, READY, id="unknown-app"),
    pytest.param({**MISSING, "sources": [{"context": "unit", "id": 50}], "reason": "unit"}, READY, id="queued"),
    pytest.param({**MISSING, "sources": [{"context": "unit", "id": 50}],
                  "reason": "unit (current-attempt check missing; no prior-attempt pass)"}, READY, id="attempt"),
    pytest.param({**READY, "hostedCiExpected": False}, None, id="ci-no"),
    pytest.param({**MISSING, **FAILED}, None, id="required-failure"),
    pytest.param(DRIFT, READY, id="inconsistent-observation"),
])
def test_workflow_diagnostic_stays_off_other_paths(scenario, observed, later):
    report, effects = scenario([observed] + ([later] if later else []))
    assert RUNS not in effects and "missingCheckWorkflowHint" not in report


def test_unverified_target_or_verdict_provider_refusal_skips_hint_lookup(scenario):
    for options, outcome in (({"identity_reads": [PR, {**PR, "headRefOid": "b" * 40}]}, "changed-target"),
                             ({"provider_errors": [ProviderError("verdict refusal")]}, "provider-error")):
        report, effects = scenario([MISSING], **options)
        assert report["outcome"] == outcome and RUNS not in effects


@pytest.mark.parametrize("failure", ["refused", "expired", "cancelled"])
def test_optional_provider_failure_does_not_consume_verdict_reads_or_cadence(scenario, failure):
    def detail(deadline, clock, args):
        assert tuple(args) == RUNS and deadline == 1
        if failure == "expired":
            clock.now = deadline
            raise BudgetExpired("hint read expired")
        if failure == "cancelled":
            raise Cancelled()
        raise ProviderError("hint read refused")

    report, effects = scenario([MISSING, READY], max_seconds=5, interval=1, detail=detail)
    assert effects[:9] == observation(4, "pending", 0, "unit (missing)")[:-1] + [("provider", 1), RUNS]
    assert "missingCheckWorkflowHint" not in report and "incompleteObservation" not in report
    if failure == "cancelled":
        assert report["outcome"] == "cancelled" and len(effects) == 9
    else:
        assert effects[-8:] == observation(4, "success", 1, "ready")
        assert report["outcome"] == "ready"


def test_hint_skips_provider_when_no_budget_remains():
    assert ci_wait.find_workflow_hint("example/fixture", PR, 0, Clock(), None) is None


def test_hint_skips_run_with_repository_id_conflicting_with_pr(scenario):
    unrelated = {**REPO, "id": 100}
    detail = diagnostic({RUNS: runs(run_fact(40, repository=unrelated, head_repository=unrelated))})
    report, effects = scenario([MISSING, MISSING], max_seconds=5, detail=detail)
    assert report["outcome"] == "pending-timeout" and "missingCheckWorkflowHint" not in report
    assert effects.count(PULL) == 2 and jobs(40) not in effects


def test_expired_final_diagnostic_still_reports_complete_final_observation(scenario):
    first = diagnostic({RUNS: runs(run_fact(40)), jobs(40): {"total_count": 0, "jobs": []}})

    def detail(deadline, clock, args):
        if deadline == 5:
            assert clock.now == 4 and tuple(args) == RUNS
            clock.now = deadline
            raise BudgetExpired("final hint expired")
        return first(deadline, clock, args)

    report, effects = scenario([MISSING, MISSING], max_seconds=5, detail=detail)
    assert report["outcome"] == "pending-timeout" and report["finalObservation"]
    assert report["observations"] == 2 and report["elapsedSeconds"] == 5 and report["checks"] == MISSING
    assert "missingCheckWorkflowHint" not in report and "incompleteObservation" not in report
    assert effects[-3:] == [("provider", 5), RUNS, ("progress", "pending", 5, "unit (missing)", None)]


@pytest.mark.parametrize("last,outcome,keep_hint", [
    pytest.param(READY, "ready", False, id="check-appears"),
    pytest.param(FAILED, "failed", False, id="required-verdict-fails"),
    pytest.param(PENDING, "pending-timeout", False, id="newer-pending-without-hint"),
    pytest.param(BudgetExpired("final read exhausted"), "pending-timeout", True, id="budget-fallback"),
    pytest.param(ProviderError("identity unavailable"), "provider-error", False, id="verdict-refused"),
])
def test_hint_belongs_only_to_reported_pending_snapshot(scenario, last, outcome, keep_hint):
    options = {"identity_reads": [PR, PR, last]} if isinstance(last, RuntimeError) else {}
    later = [] if options else [last]
    report, effects = scenario([MISSING, *later], max_seconds=5, **options,
                               detail=diagnostic({RUNS: runs(run_fact(40)), jobs(40): {"total_count": 0, "jobs": []}}))
    assert effects.count(RUNS) == 1 and report["outcome"] == outcome
    assert ("missingCheckWorkflowHint" in report) == keep_hint
    if keep_hint:
        assert report["checks"] == MISSING and report["missingCheckWorkflowHint"]["runId"] == 40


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
