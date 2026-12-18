from __future__ import annotations

import ci_wait_failure
import ci_wait_policy as policy
import ci_wait_workflow_hint as workflow_hint
import required_hosted_checks

HINT_SECONDS = 2


def read_identity(query, repository, number, head, base):
    try:
        pr = query(["pr", "view", str(number), "--repo", repository, "--json",
                    "number,url,state,headRefOid,headRefName,baseRefName"])
    except policy.BudgetExpired as exc:
        raise policy.BudgetExpired("PR identity lookup exhausted the observation budget") from exc
    except policy.ProviderError as exc:
        raise policy.ProviderError("PR identity lookup: provider read unavailable") from exc
    policy.require_identity(pr, repository, number, head, base)
    return pr


def find_workflow_hint(repository, pr, deadline, clock, provider_factory):
    if clock() >= deadline:
        return None
    provider = provider_factory(deadline, clock)
    prefix = f"repos/{repository.lower()}"
    runs = f"{prefix}/actions/runs?head_sha={pr['headRefOid']}&per_page={workflow_hint.RUN_PAGE_SIZE}&page=1"
    try:
        candidates = workflow_hint.candidates(provider.query(["api", runs]), repository, pr)
        if not candidates:
            return None
        repo_id = required_hosted_checks.pull_identity(provider.query, prefix, repository.lower(), pr)
        for run in candidates:
            if run["repository"]["id"] != repo_id:
                continue
            attempt = f"{prefix}/actions/runs/{run['id']}/attempts/{run['run_attempt']}"
            jobs = provider.query(["api", attempt + "/jobs?per_page=1&page=1"])
            if workflow_hint.empty_jobs(jobs) and clock() < deadline:
                return workflow_hint.describe(run)
    except (policy.ProviderError, required_hosted_checks.Gate):
        return None
    return None


def wait(repository, number, head, base, *, clock, pause, provider_factory,
         max_seconds=300, interval=30, progress=None, setup=None):
    start = clock()
    deadline = start + max_seconds
    final_at = policy.final_read_at(deadline, max_seconds)
    result = policy.WaitResult(repository, number, head, base, max_seconds)
    expedited = False
    try:
        while True:
            final = clock() >= final_at
            read_deadline = deadline if final else final_at
            provider = provider_factory(read_deadline, clock)
            observed = evaluation_error = None
            try:
                pr = read_identity(provider.query, repository, number, head, base)
                if setup is not None:
                    setup.recheck()
                observed = required_hosted_checks.evaluate(provider.query, repository, pr,
                                                           setup.record if setup is not None else None)
                result.evidence = observed
                evaluation_error = provider.error
                read_identity(provider.query, repository, number, head, base)
                if setup is not None:
                    setup.recheck()
            except policy.BudgetExpired as exc:
                action = result.budget_expired(exc, final, observed, evaluation_error)
                if action == "refuse":
                    raise
                if action == "finish":
                    break
                pause(policy.reserve_pause(clock(), final_at))
                continue
            state = result.record_complete(observed, final)
            if not result.accept_complete(observed, state, provider.error):
                break
            next_at = final_at
            if state == "pending" and workflow_hint.has_missing_actions_check(observed):
                now = clock()
                next_at = min(final_at, now + interval)
                hint_deadline = min(now + HINT_SECONDS, read_deadline if final else next_at)
                result.workflow_hint = find_workflow_hint(repository, pr, hint_deadline, clock, provider_factory)
            if progress:
                progress(state, clock() - start, observed["reason"], result.workflow_hint)
            if result.decide(observed, state, final):
                break
            now = clock()
            if not expedited and not final and now < final_at and policy.forward_success_transition(observed):
                expedited = True
                pause(0)
            else:
                pause(policy.next_pause(now, next_at, interval))
    except (RuntimeError, policy.Cancelled, KeyboardInterrupt) as exc:
        result.refuse(exc)
    report = result.report()
    if report["outcome"] == "failed":
        report["failure"] = ci_wait_failure.collect(report, setup, deadline, clock, provider_factory)
    report["elapsedSeconds"] = policy.elapsed_seconds(start, clock())
    return report
