"""Versioned local check facts and delivery eligibility, never worker authority."""
from pathlib import Path
import re
import subprocess
from datetime import datetime

from operator_overrides import accepted_effects, validate_overrides

DEFINITION_KEYS = {"id", "kind", "repository", "argv"}
OBSERVATION_KEYS = {"requestId", "requirementId", "taskPath", "runId", "rpcSessionId", "sessionPath",
                    "worktree", "revision", "logPath", "observedAt", "failureGeneration", "outcome",
                    "provenance", "supersedesLegacy"}
EXCEPTION_KEYS = {"version", "id", "kind", "repository", "requirementId", "revision", "reason",
                  "failedObservation", "operatorApproval", "supportingEvidence", "allowedScopes"}
APPROVAL_KEYS = {"source", "summary", "recordedAt"}
SUPPORT_KEYS = {"kind", "path", "summary"}
EXCEPTION_KIND = "operator-approved-final-validation-exception"
EXCEPTION_REASON = "deterministic-validation-environment-failure"
EXCEPTION_SCOPES = {"publication", "merge-close"}
SUPPORT_KINDS = {"focused-repeat", "diagnostic-log", "tool-selection-proof"}


def _exact(value, keys, label):
    if not isinstance(value, dict) or set(value) != keys:
        raise ValueError(f"Invalid {label} fields")


def _timestamp(value, label):
    try:
        stamp = datetime.fromisoformat(value.replace("Z", "+00:00"))
        if stamp.tzinfo is None:
            raise ValueError("Missing timezone")
    except (ValueError, TypeError, AttributeError) as error:
        raise ValueError(f"Invalid {label} timestamp") from error


def _string(value, label, *, max_len=4096, pattern=None):
    if not isinstance(value, str) or not value or len(value) > max_len or "\0" in value:
        raise ValueError(f"Invalid {label}")
    if pattern and not re.fullmatch(pattern, value):
        raise ValueError(f"Invalid {label}")


def validate_exception(exception, journal):
    _exact(exception, EXCEPTION_KEYS, "validation exception")
    if exception["version"] != 1 or isinstance(exception["version"], bool):
        raise ValueError("Unsupported validation exception version")
    _string(exception["id"], "validation exception id", max_len=80, pattern=r"[a-zA-Z0-9_-]{1,80}")
    if exception["kind"] != EXCEPTION_KIND:
        raise ValueError("Unsupported validation exception kind")
    for key in ("repository", "requirementId"):
        _string(exception[key], f"validation exception {key}", max_len=80, pattern=r"[a-zA-Z0-9_-]{1,80}")
    _string(exception["revision"], "validation exception revision", max_len=40, pattern=r"[0-9a-fA-F]{40}")
    if exception["reason"] != EXCEPTION_REASON:
        raise ValueError("Validation exceptions are limited to deterministic environment/tooling failures")
    _string(exception["failedObservation"], "failed observation reference", max_len=64, pattern=r"[0-9a-fA-F]{64}")

    approval = exception["operatorApproval"]
    _exact(approval, APPROVAL_KEYS, "operator approval")
    if approval["source"] not in {"operator-message", "task-state", "trace", "kanban"}:
        raise ValueError("Validation exception requires operator approval provenance")
    _string(approval["summary"], "operator approval summary")
    if not re.search(r"\boperator\b.*\b(approv|override|waiv|no further|no rerun)|\b(explicit|approved)\b", approval["summary"], re.I):
        raise ValueError("Validation exception approval must summarize the explicit operator decision")
    _timestamp(approval["recordedAt"], "operator approval")

    scopes = exception["allowedScopes"]
    if (not isinstance(scopes, list) or not scopes or len(scopes) > 2
            or any(scope not in EXCEPTION_SCOPES for scope in scopes) or len(set(scopes)) != len(scopes)):
        raise ValueError("Invalid validation exception scope")

    support = exception["supportingEvidence"]
    if not isinstance(support, list) or not support or len(support) > 16:
        raise ValueError("Validation exception requires bounded supporting evidence")
    kinds = set()
    for index, item in enumerate(support):
        _exact(item, SUPPORT_KEYS, f"supporting evidence {index}")
        if item["kind"] not in SUPPORT_KINDS:
            raise ValueError("Unsupported validation exception evidence kind")
        kinds.add(item["kind"])
        _string(item["path"], "supporting evidence path")
        _string(item["summary"], "supporting evidence summary")
    if not {"focused-repeat", "tool-selection-proof"}.issubset(kinds):
        raise ValueError("Validation exception requires focused repeat evidence and tool-selection proof")

    requirements = {item["id"]: item for item in journal["requirements"]}
    requirement = requirements.get(exception["requirementId"])
    if not requirement or requirement["repository"] != exception["repository"] or requirement["kind"] != "final-validation":
        raise ValueError("Validation exception must target a final-validation requirement")
    failed = next((item for item in journal["observations"] if item["requestId"] == exception["failedObservation"]), None)
    if (not failed or failed["requirementId"] != requirement["id"] or failed["revision"] != exception["revision"]
            or failed["outcome"] not in {"failed", "incomplete"}):
        raise ValueError("Validation exception must cite an existing failed/incomplete final observation at the same revision")
    return failed


def validate(journal):
    if isinstance(journal, dict) and journal.get("version") == 2:
        from durable_validation import validate as validate_durable
        return validate_durable(journal)
    if not isinstance(journal, dict):
        raise ValueError("Invalid localValidation fields")
    required = {"version", "legacyFailure", "requirements", "observations"}
    optional = {"exceptions"}
    if not required.issubset(journal) or set(journal) - required - optional:
        raise ValueError("Invalid localValidation fields")
    if journal["version"] != 1 or isinstance(journal["version"], bool):
        raise ValueError("Unsupported local validation version; coordinated app/runtime adoption required")
    digest = lambda value, size: isinstance(value, str) and bool(re.fullmatch(rf"[0-9a-fA-F]{{{size}}}", value))
    if journal["legacyFailure"] is not None and not digest(journal["legacyFailure"], 64):
        raise ValueError("Invalid legacy failure reference")
    if not isinstance(journal["requirements"], list) or len(journal["requirements"]) > 64:
        raise ValueError("Invalid or exhausted check definitions")
    ids = set()
    for requirement in journal["requirements"]:
        _exact(requirement, DEFINITION_KEYS, "check definition")
        for key in ("id", "repository"):
            if not isinstance(requirement[key], str) or not re.fullmatch(r"[a-zA-Z0-9_-]{1,80}", requirement[key]):
                raise ValueError("Invalid check identity")
        if requirement["id"] in ids or requirement["kind"] not in {"focused", "final-validation", "smoke"}:
            raise ValueError("Duplicate check or invalid purpose")
        ids.add(requirement["id"])
        argv = requirement["argv"]
        if not isinstance(argv, list) or not 1 <= len(argv) <= 64 or any(not isinstance(a, str) or not a or len(a) > 4096 or "\0" in a for a in argv):
            raise ValueError("Invalid check command")
    if not isinstance(journal["observations"], list) or len(journal["observations"]) > 1024:
        raise ValueError("Invalid or exhausted check observations")
    for observation in journal["observations"]:
        _exact(observation, OBSERVATION_KEYS, "check observation")
        if observation["requirementId"] not in ids or not digest(observation["requestId"], 64) or not digest(observation["revision"], 40):
            raise ValueError("Invalid check observation identity/revision")
        for key in ("taskPath", "runId", "rpcSessionId", "sessionPath", "worktree", "logPath"):
            value = observation[key]
            if not isinstance(value, str) or not value or len(value) > 4096 or "\0" in value:
                raise ValueError("Invalid check provenance binding")
        if observation["outcome"] not in {"incomplete", "failed", "passed"} or observation["provenance"] not in {"native-execution", "worker-report"}:
            raise ValueError("Invalid check outcome/provenance")
        generation = observation["failureGeneration"]
        if isinstance(generation, bool) or not isinstance(generation, int) or generation < 0:
            raise ValueError("Invalid failure generation")
        _timestamp(observation["observedAt"], "observation")
        if observation["supersedesLegacy"] is not None and observation["supersedesLegacy"] != journal["legacyFailure"]:
            raise ValueError("Foreign legacy supersession reference")
    exceptions = journal.get("exceptions", [])
    if not isinstance(exceptions, list) or len(exceptions) > 64:
        raise ValueError("Invalid or exhausted validation exceptions")
    seen = set()
    for exception in exceptions:
        validate_exception(exception, journal)
        if exception["id"] in seen:
            raise ValueError("Duplicate validation exception id")
        seen.add(exception["id"])


def current_observations(journal):
    """Last observation of each immutable definition; original outcomes stay retained."""
    return {item["requirementId"]: item for item in journal["observations"]}


def _accepted_exception(journal, requirement, observation, scope):
    if requirement["kind"] != "final-validation" or observation is None:
        return None
    if observation["outcome"] == "passed" or observation["outcome"] not in {"failed", "incomplete"}:
        return None
    for exception in journal.get("exceptions", []):
        failed = validate_exception(exception, journal)
        if (scope in exception["allowedScopes"]
                and exception["repository"] == requirement["repository"]
                and exception["requirementId"] == requirement["id"]
                and exception["revision"] == observation["revision"]
                and failed["requestId"] == observation["requestId"]
                and failed["failureGeneration"] == observation["failureGeneration"]):
            return exception
    return None


def accepted_exceptions(metadata, *, scope="publication"):
    if metadata.get("schemaVersion") not in (2, 3):
        return []
    journal = metadata.get("localValidation")
    validate(journal)
    latest = current_observations(journal)
    selected = None
    if journal["version"] == 2:
        from durable_validation import assess
        task = Path((metadata.get("scheduler") or {}).get("taskPath") or ".")
        selected = {item["observationId"] for item in assess(metadata, task, inspect_source=False, scope=scope)["purposes"] if item["status"] == "excepted"}
    accepted = []
    for requirement in journal["requirements"]:
        observation = latest.get(requirement["id"])
        exception = _accepted_exception(journal, requirement, observation, scope)
        if exception and (selected is None or observation["requestId"] in selected):
            accepted.append({"requirement": requirement, "observation": observation, "exception": exception})
    return accepted


def _branch_name(value):
    if not isinstance(value, str):
        return None
    name = value.strip()
    if not name:
        return None
    for prefix in ("refs/heads/", "origin/"):
        if name.startswith(prefix):
            name = name[len(prefix):]
    return name or None


def _first_nonempty(*values):
    for value in values:
        if isinstance(value, str) and value.strip():
            return value.strip()
    return None


def _merge_commit_sha(pr):
    merge = pr.get("mergeCommit")
    if isinstance(merge, dict):
        merge = merge.get("oid") or merge.get("sha")
    return _first_nonempty(merge, pr.get("mergeCommitOid"), pr.get("mergeCommitSha"))


def _pr_head_sha(pr):
    return _first_nonempty(pr.get("headRefOid"), pr.get("headSha"))


def _pr_merged(pr):
    state = str(pr.get("state") or "").strip().upper()
    if state == "OPEN":
        return False
    return pr.get("merged") is True or state == "MERGED" or bool(pr.get("mergedAt") and _merge_commit_sha(pr))


def _merged_pr_candidates(repository, pr_metadata):
    stored = repository.get("pullRequests") if isinstance(repository.get("pullRequests"), list) else []
    supplied = pr_metadata.get(repository.get("name"), []) if isinstance(pr_metadata, dict) else (pr_metadata or [])
    for item in [*stored, *supplied]:
        if isinstance(item, dict):
            yield item


def _merged_pr_proves_delivery(repository, revision, base_ref, git_is_ancestor, *, pr_metadata=None):
    base_name = _branch_name(base_ref)
    feature_name = _branch_name(repository.get("featureBranch"))
    for pr in _merged_pr_candidates(repository, pr_metadata):
        if not _pr_merged(pr):
            continue
        if _pr_head_sha(pr) != revision:
            continue
        pr_base = _branch_name(_first_nonempty(pr.get("baseRefName"), pr.get("baseRef")))
        if pr_base != base_name:
            continue
        pr_head = _branch_name(_first_nonempty(pr.get("headRefName"), pr.get("headRef")))
        if feature_name and pr_head and pr_head != feature_name:
            continue
        merge = _merge_commit_sha(pr)
        if not merge:
            continue
        if git_is_ancestor(merge, base_ref):
            return True
    return False


def delivery_reasons(metadata, task, *, inspect_source=True, scope="publication", pr_metadata=None):
    """Read-only denial reasons, not permission to publish/merge/deploy/close."""
    if metadata.get("operatorOverrides"):
        validate_overrides(metadata)
    if metadata.get("schemaVersion") not in (2, 3):
        return []
    if scope not in EXCEPTION_SCOPES:
        raise ValueError("Unsupported local validation delivery scope")
    journal = metadata.get("localValidation")
    validate(journal)
    if journal["version"] == 2:
        from durable_validation import assess
        return [item["message"] for item in assess(metadata, task, inspect_source=inspect_source, scope=scope, pr_metadata=pr_metadata)["reasons"]]
    latest = current_observations(journal)
    reasons = []
    generation = max((o["failureGeneration"] for o in journal["observations"]), default=0)
    repos = {r["name"] for r in metadata.get("repositories", [])}
    repos.update(r["repository"] for r in journal["requirements"])
    if not repos:
        reasons.append("No repository-bound final validation and smoke evidence")
    for repo in sorted(repos):
        kinds = {r["kind"] for r in journal["requirements"] if r["repository"] == repo}
        for kind in ("final-validation", "smoke"):
            if kind not in kinds:
                reasons.append(f"{repo}: required {kind} not recorded")
    legacy_resolved = journal["legacyFailure"] is None
    revisions = {}
    for requirement in journal["requirements"]:
        observation = latest.get(requirement["id"])
        exception = _accepted_exception(journal, requirement, observation, scope)
        label = f"{requirement['repository']}/{requirement['id']}"
        if not observation:
            reasons.append(f"{label}: missing local evidence")
            continue
        override_effects = set()
        if requirement["kind"] == "final-validation" and observation["outcome"] in {"failed", "incomplete"}:
            override_effects = accepted_effects(metadata, "local-validation.final", {
                "taskPath": str(task),
                "repository": requirement["repository"],
                "revision": observation["revision"],
            })
        override_effect = "allow-publication" if scope == "publication" else "allow-terminal-close"
        operator_exception = override_effect in override_effects
        if observation["outcome"] != "passed" and not (exception or operator_exception):
            reasons.append(f"{label}: {observation['outcome']} local evidence")
            continue
        if observation["failureGeneration"] != generation and not (exception or operator_exception):
            reasons.append(f"{label}: evidence predates a newer local failure")
            continue
        scheduler = metadata.get("scheduler") or {}
        if observation["taskPath"] != str(task) or any(observation[key] != scheduler.get(key) for key in ("runId",)) or observation["rpcSessionId"] != str(scheduler.get("piSession") or "").split(" ")[0] or observation["sessionPath"] != scheduler.get("piSessionPath"):
            reasons.append(f"{label}: evidence belongs to another task/run/session")
            continue
        if inspect_source:
            try:
                root = Path(observation["worktree"]).resolve(strict=True)
                alias = task.parents[2] / "tmp" / task.parent.name[:5] / task.name[:5] / "source-worktrees" / requirement["repository"]
                if alias.resolve(strict=True) != root:
                    raise ValueError("source alias changed")
                source_key = (requirement["repository"], root)
                if source_key not in revisions:
                    def git(*args):
                        result = subprocess.run(["git", "-C", str(root), *args], text=True, capture_output=True, timeout=15)
                        if result.returncode:
                            raise ValueError("source inspection failed")
                        return result.stdout.strip()
                    def git_is_ancestor(commit, ancestor):
                        result = subprocess.run(["git", "-C", str(root), "merge-base", "--is-ancestor", commit, ancestor],
                                                text=True, capture_output=True, timeout=15)
                        if result.returncode not in (0, 1):
                            raise ValueError("source inspection failed")
                        return result.returncode == 0
                    if git("status", "--porcelain", "--untracked-files=normal"):
                        raise ValueError("source is not clean")
                    revisions[source_key] = git("rev-parse", "HEAD")
                    repository = next((r for r in metadata.get("repositories", []) if r["name"] == requirement["repository"]), None)
                    if not repository or not repository.get("baseBranch"):
                        raise ValueError("base branch evidence missing")
                    base = repository["baseBranch"]
                    base_ref = base if base.startswith("origin/") else "origin/" + base
                    if not git_is_ancestor(base_ref, "HEAD"):
                        if not _merged_pr_proves_delivery(repository, observation["revision"], base_ref, git_is_ancestor, pr_metadata=pr_metadata):
                            raise ValueError("merged PR proof missing")
                if revisions[source_key] != observation["revision"]:
                    raise ValueError("source revision advanced")
            except (OSError, ValueError, subprocess.SubprocessError) as error:
                reasons.append(f"{label}: {error}")
                continue
        if requirement["kind"] == "final-validation" and (observation["supersedesLegacy"] == journal["legacyFailure"] or exception or operator_exception):
            legacy_resolved = True
    if not legacy_resolved:
        reasons.append("Legacy local validation failure has not been explicitly superseded")
    return reasons


if __name__ == "__main__":
    import json
    import sys
    task = Path(sys.argv[1]).resolve()
    try:
        metadata = json.loads((task / "kanban.json").read_text())
        reasons = delivery_reasons(metadata, task)
        if reasons:
            print("Local delivery refused: " + "; ".join(reasons), file=sys.stderr)
            sys.exit(1)
        for item in accepted_exceptions(metadata):
            exception = item["exception"]
            print(
                "Local final validation exception accepted for publication: "
                f"{exception['repository']}/{exception['requirementId']} at {exception['revision']} "
                "(operator-approved deterministic validation-environment failure; final validation was not marked passed)."
            )
    except (OSError, ValueError, KeyError) as error:
        print(f"Local delivery evidence unavailable: {error}", file=sys.stderr)
        sys.exit(1)
