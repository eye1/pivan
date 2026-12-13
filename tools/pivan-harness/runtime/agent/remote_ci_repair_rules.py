PROTECTED_REPAIR_SCOPE = "protected-run-v2"


def is_retryable_refusal(record):
    start = record.get("start")
    facts = record.get("facts")
    error = record.get("error")
    return (
        isinstance(facts, dict) and facts.get("scope") == PROTECTED_REPAIR_SCOPE
        and isinstance(start, dict) and start.get("state") == "refused"
        and isinstance(error, str) and bool(error)
        and record.get("attemptPath", False) is None and record.get("taskPath", False) is None
        and record.get("result", {}) == {} and record.get("reconciliationError") is None
    )
