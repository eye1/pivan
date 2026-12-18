from __future__ import annotations


class ProviderError(RuntimeError):
    pass


class BudgetExpired(ProviderError):
    pass


class ChangedTarget(RuntimeError):
    pass


class Cancelled(BaseException):
    pass


def require_identity(pr, repository, number, head, base):
    if (not isinstance(pr, dict) or pr.get("number") != number
            or str(pr.get("url", "")).lower() != f"https://github.com/{repository.lower()}/pull/{number}"):
        raise ProviderError("provider PR identity unavailable/mismatched")
    if pr.get("headRefOid") != head or pr.get("baseRefName") != base:
        raise ChangedTarget("PR head/base changed; revalidate the exact target, never silently rebind")
    if pr.get("state") != "OPEN" or not pr.get("headRefName"):
        raise ProviderError("PR is not open or branch identity is unavailable; reconcile provider delivery state")


def final_read_at(deadline, max_seconds):
    return deadline - min(15, max_seconds / 5)


def next_pause(now, final_at, interval):
    return max(0, min(interval, final_at - now))


def reserve_pause(now, final_at):
    return max(0, final_at - now)


def forward_success_transition(observed):
    if not observed.get("reobserveEligible") or observed.get("resultTransitionsTruncated"):
        return False
    transitions = observed["resultTransitions"]
    success = ("completed", "success")
    return (any(item["second"] == success for item in transitions)
            and all(item["first"] != success for item in transitions))


def elapsed_seconds(start, now):
    return round(now - start, 3)


class WaitResult:
    def __init__(self, repository, number, head, base, max_seconds):
        self.result = {"repository": repository, "pr": number, "head": head, "base": base,
                       "maxSeconds": max_seconds, "observations": 0, "finalObservation": False}
        self.evidence = None
        self.workflow_hint = None
        self.binding = None
        self.transitions = []

    def budget_expired(self, exc, final, observed, evaluation_error):
        if self.evidence and self.evidence["state"] == "failed":
            return "refuse"
        if not final:
            self.result["incompleteObservation"] = str(exc)
            return "reserve"
        last_complete = self.result.get("checks")
        budget_only = (isinstance(evaluation_error, BudgetExpired) or (
            evaluation_error is None and (observed is None or "observationError" not in observed)
        ))
        if not (budget_only and last_complete and last_complete["state"] == "pending"):
            return "refuse"
        self.evidence = last_complete
        self.result.update(
            outcome="pending-timeout",
            reason="The final observation ran out of time after pending CI. Run the same wait again if jobs are progressing; diagnose stalls.",
            incompleteObservation=(observed or {}).get("observationError", str(exc)),
        )
        return "finish"

    def record_complete(self, observed, final):
        self.workflow_hint = None
        self.result["observations"] += 1
        self.result["finalObservation"] = final
        self.result["checks"] = observed
        return observed["state"]

    def accept_complete(self, observed, state, provider_error):
        if provider_error and state != "failed":
            reason = observed.get("reason") if "observationError" in observed else None
            self.result.update(outcome="provider-error", reason=reason or "Required CI observation: provider read unavailable")
            return False
        rebindable = state in {"pending", "success"} or observed.get("reobserveEligible")
        if self.binding is not None and rebindable and observed.get("identityBinding") != self.binding:
            self.result.update(outcome="unknown-scope", reason="required check identity changed or could not be rebound after result transition")
            return False
        if observed.get("reobserveEligible"):
            self.binding = observed["identityBinding"]
            if observed.get("resultTransitionsTruncated") or len(self.transitions) >= 8:
                self.result["transitionHistoryTruncated"] = True
            if len(self.transitions) < 8:
                self.transitions.append(observed["resultTransitions"])
        return True

    def decide(self, observed, state, final):
        if state == "failed":
            self.result.update(outcome="failed", reason=observed["reason"])
        elif state == "success":
            self.result.update(outcome="ready", reason=observed["reason"])
        elif state == "unknown" and not observed.get("reobserveEligible"):
            self.result.update(outcome="unknown-scope", reason=observed["reason"])
        elif state == "unknown" and final:
            self.result.update(outcome="reobserve-eligible",
                               reason="Verified required check identity, but its result was still transitioning "
                                      "at the final observation. Not success. Run the same wait again; "
                                      "diagnose if this repeats.")
        elif final:
            self.result.update(outcome="pending-timeout", reason="Required CI remains pending. Another bounded invocation is useful if jobs are progressing; diagnose stalls rather than blindly looping. No delegation or lifecycle effect.")
        return "outcome" in self.result

    def refuse(self, exc):
        if isinstance(exc, ChangedTarget):
            self.result.update(outcome="changed-target", reason=str(exc))
        elif isinstance(exc, (Cancelled, KeyboardInterrupt)):
            self.result.update(outcome="cancelled", reason="Observation cancelled; no merge, handoff or lifecycle effect")
        else:
            outcome = "provider-error" if isinstance(exc, ProviderError) else "unknown-scope"
            reason = str(exc)
            if self.evidence and self.evidence["state"] == "failed":
                outcome = "failed"
                reason = f"{self.evidence['reason']}; final verification incomplete: {reason}"
            elif self.evidence and self.evidence.get("observationError") and isinstance(exc, BudgetExpired):
                reason = self.evidence.get("reason", reason)
            self.result.update(outcome=outcome, reason=reason, incompleteObservation=True)

    def report(self):
        if self.transitions:
            self.result["resultTransitionHistory"] = self.transitions
        if self.evidence:
            self.result["checks"] = self.evidence
        if self.workflow_hint and self.result.get("outcome") == "pending-timeout":
            self.result["missingCheckWorkflowHint"] = self.workflow_hint
        return self.result
