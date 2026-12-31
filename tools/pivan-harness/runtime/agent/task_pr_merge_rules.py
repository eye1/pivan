import re
from urllib.parse import urlparse


SHA = re.compile(r"[0-9a-f]{40}")
MERGE_STATES = ("BEHIND", "BLOCKED", "CLEAN", "DIRTY", "DRAFT", "HAS_HOOKS", "UNKNOWN", "UNSTABLE")
CONFIRMED = {"merged", "already-merged"}
SYNCED = {"updated", "already-current", "skipped-by-option"}
BLOCKING_RESULTS = {"failed", "conflict"}
OUTPUT_LIMIT = 4000


class Refusal(RuntimeError):
    pass


class OperationalSyncWait(Refusal):
    def __init__(self, paths):
        super().__init__("primary has only task-state changes; waiting for a clean checkout")
        self.paths = paths


class MergeGateRefusal(Refusal):
    def __init__(self, reason, pr, check, observed_at):
        super().__init__(reason)
        state = pr.get("mergeStateStatus")
        self.observation = {
            "mergeStateStatus": state if state in MERGE_STATES else None,
            "check": check,
            "pr": pr["number"],
            "base": pr["baseRefName"],
            "head": pr["headRefOid"],
            "observedAt": observed_at,
        }


def github_identity(remote):
    if remote.startswith("git@github.com:"):
        path = remote[len("git@github.com:"):]
    else:
        parsed = urlparse(remote)
        if parsed.hostname != "github.com" or parsed.scheme not in {"https", "ssh"}:
            raise Refusal("origin must identify a github.com repository")
        if parsed.scheme == "https" and (parsed.username or parsed.password):
            raise Refusal("credential-bearing origin URL is unsupported")
        path = parsed.path.lstrip("/")
    path = path.removesuffix(".git").rstrip("/")
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", path):
        raise Refusal("invalid GitHub origin identity")
    return path.lower()


def selector(value, repository):
    if re.fullmatch(r"[1-9][0-9]*", value):
        return int(value)
    match = re.fullmatch(r"https://github.com/([^/]+/[^/]+)/pull/([1-9][0-9]*)", value)
    if not match or match[1].lower() != repository:
        raise Refusal("PR selector must be an exact number or same-repository GitHub PR URL")
    return int(match[2])


def check_provider_pr(pr, repository, number, head, base):
    if not isinstance(pr, dict) or pr.get("number") != number or selector(str(pr.get("url")), repository) != number:
        raise Refusal("provider PR identity mismatch")
    if pr.get("headRefOid") != head or pr.get("baseRefName") != base:
        raise Refusal("PR head/base changed; revalidate the exact target")
    if pr.get("state") not in {"OPEN", "MERGED", "CLOSED"}:
        raise Refusal("unknown provider PR state")
    if pr["state"] == "MERGED":
        merge_commit = pr.get("mergeCommit")
        commit = merge_commit.get("oid") if isinstance(merge_commit, dict) else None
        if not isinstance(commit, str) or not SHA.fullmatch(commit) or not pr.get("mergedAt"):
            raise Refusal("merged provider metadata lacks commit/time evidence")
    return pr


def merge_gates(pr, *, check, observed_at):
    allowed = ("CLEAN", "UNSTABLE", "HAS_HOOKS")
    if check in ("initial", "recheck"):
        allowed += ("BLOCKED",)
    checks = pr.get("statusCheckRollup")
    if pr["state"] != "OPEN" or pr.get("isDraft") is not False:
        reason = "PR is closed or draft"
    elif pr.get("reviewDecision") not in {"", "APPROVED"}:
        reason = "PR review is required, adverse or unknown"
    elif pr.get("mergeStateStatus") not in allowed:
        reason = "PR conflict/protection/unknown mergeability gate"
    elif not isinstance(checks, list):
        reason = "provider checks unavailable"
    elif any(not isinstance(item, dict) for item in checks):
        reason = "provider check metadata invalid"
    else:
        return
    raise MergeGateRefusal(reason, pr, check, observed_at)


def observation_failure(evidence, error):
    return {**evidence, "state": "failed" if evidence.get("state") == "failed" else "unknown",
            "reason": (evidence.get("reason", "") + "; " + error).lstrip("; "), "observationError": error}


def only_task_state(entries):
    if all(category == "task-state" for category, _, _ in entries):
        return sorted({path for _, _, paths in entries for path in paths})
    return []


def fetch_receipt(lines):
    receipt = lines[0].split() if len(lines) == 1 else []
    if len(receipt) != 4 or receipt[3] != "FETCH_HEAD" or not SHA.fullmatch(receipt[2]):
        raise Refusal("fetch receipt is ambiguous; inspect before updating primary")
    return receipt[2]


def entry_status(code):
    if code == 0:
        return "passed"
    return "incomplete" if code == 3 or code < 0 or code in (126, 127) else "failed"


def not_run_lines(stdout, entry, code):
    lines = [line[:400] for line in stdout.splitlines() if line.strip()] if code == 3 else []
    return lines[:20] or [f"{entry} did not run completely (status {code})"]


def merged_result_refusal(check, base):
    subject = f"the merged result with {base} {check['base'][:12]}"
    problem = (f"{subject} has merge conflicts in" if check["status"] == "conflict"
               else f"{subject} fails its checks")
    return (f"{problem}; no merge was requested.\n{check['output']}\nNext: sync with the base "
            "(pivan-harness task-base-sync <task>), fix, push, wait for CI, then merge the new head.")


def recorded_ci(evidence):
    if evidence is None:
        return None
    return "not expected (hostedCi false)" if evidence.get("hostedNotApplicable") else "success"


def exit_code(result, record_failed=False, *, pr_record_failure):
    if result["merge"]["status"] not in CONFIRMED:
        return 1
    if record_failed:
        return pr_record_failure
    return 0 if result["sync"]["status"] in SYNCED else 2
