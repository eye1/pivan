import re

PROTECTED_REPAIR_SCOPE = "protected-run-v2"
DECLINE_REASON_LIMIT = 120
REPAIR_SLUG_LIMIT = 48


def repair_slug(workflow_name, run_id):
    prefix, suffix = "repair-", f"-{str(run_id)[-6:]}"
    width = REPAIR_SLUG_LIMIT - len(prefix) - len(suffix)
    name = re.sub(r"[^a-z0-9]+", "-", workflow_name.lower()).strip("-")
    return prefix + (name[:width].rstrip("-") or "workflow") + suffix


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


def is_declined(record):
    start = record.get("start")
    facts = record.get("facts")
    return (
        isinstance(facts, dict) and facts.get("scope") == PROTECTED_REPAIR_SCOPE
        and isinstance(start, dict) and start.get("state") == "declined"
        and record.get("taskPath", False) is None
    )


def decline_reason(value):
    text = value.strip() if isinstance(value, str) else ""
    if not text or len(text) > DECLINE_REASON_LIMIT or not text.isprintable():
        raise ValueError(f"A reason is one nonblank line of at most {DECLINE_REASON_LIMIT} characters")
    return text


def provider_slug(remote):
    words = [word for word in remote.replace("`", " ").split() if word not in ("public", "private")]
    if len(words) != 1:
        return None
    value = words[0].removesuffix("/").removesuffix(".git")
    for prefix in ("https://github.com/", "git@github.com:", "ssh://git@github.com/"):
        value = value.removeprefix(prefix)
    return value.lower() if value.count("/") == 1 and ":" not in value else None
