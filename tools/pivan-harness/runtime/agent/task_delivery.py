"""Action-specific delivery assessment. Narrative and worker outcomes are not facts.

Python owns this policy; callers transport the same repository-bound PR inputs.
Recording these declarations does not authenticate a check or approve an action.
"""
from __future__ import annotations

import argparse
import json
import subprocess
from pathlib import Path

from checklist_progress import has_unchecked_phase_items
from durable_validation import assess as assess_local
from pr_metadata import bind_delivery_pr_items, load_pr_items, missing_delivery_pr_items
from remote_ci_evidence import effective_history, failed
from task_state_io import atomic_text, task_writer
from lifecycle_records import record_path

ACTIONS = ("publication", "merge", "close")
FACTS_NAME = "delivery-facts.json"
LIMIT = 32 * 1024


def identity(task):
    from task_completion import identity as task_identity
    return task_identity(task)


def read_facts(task):
    from task_completion import load
    value = load("task-successor").read_record(record_path(task, FACTS_NAME), limit=LIMIT, category="delivery facts")
    return validate_facts(value, task)


def record_facts(task, supplied):
    """Current writer records only explanatory delivery facts, never consent."""
    from task_evidence import metadata_for_write, source
    if set(supplied) != {"repositories", "noSource"}:
        raise ValueError("Facts input requires repositories and noSource only")
    with task_writer(task):
        metadata, _ = metadata_for_write(task)
        if metadata.get("schemaVersion") != 3:
            raise ValueError("Delivery facts writing requires coordinated v3 runtime")
        if supplied["noSource"] is not None and (metadata.get("repositories") or metadata["localValidation"]["requirements"]):
            raise ValueError("Registered source or retained local checks cannot be declared no-source")
        if set(supplied["repositories"]) != {r["name"] for r in metadata.get("repositories", [])}:
            raise ValueError("Delivery facts must cover exactly the registered repositories")
        for repo, facts in supplied["repositories"].items():
            root, revision = source(task, metadata, repo)
            if facts.get("revision") != revision:
                raise ValueError("Delivery facts revision differs from current clean source")
            notes = facts.get("releaseNotes", {})
            if notes.get("decision") == "delivered":
                fragment = (root / notes.get("ref", "")).resolve(strict=True)
                fragment.relative_to(root)
                if not fragment.is_file() or fragment.is_symlink():
                    raise ValueError("Release fragment must be a source file")
        value = {"version": 1, "taskIdentity": identity(task), **supplied}
        encoded = json.dumps(value, ensure_ascii=False, indent=2) + "\n"
        if len(encoded.encode()) > LIMIT:
            raise ValueError("Delivery facts exceed record budget")
        # Validate completely before publication without replacing existing facts.
        validate_facts(value, task)
        atomic_text(record_path(task, FACTS_NAME, create=True), encoded)
    return value


def validate_facts(value, task):
    if not isinstance(value, dict) or set(value) != {"version", "taskIdentity", "repositories", "noSource"}:
        raise ValueError("Invalid delivery facts fields")
    if type(value["version"]) is not int or value["version"] != 1 or value["taskIdentity"] != identity(task):
        raise ValueError("Delivery facts identity/version mismatch")
    if not isinstance(value.get("repositories"), dict):
        raise ValueError("Invalid delivery facts repositories")
    for repo, facts in value["repositories"].items():
        if not isinstance(repo, str) or not isinstance(facts, dict) or set(facts) != {"revision", "releaseNotes", "visualSmoke"}:
            raise ValueError("Invalid delivery facts fields")
        import re
        if not isinstance(facts["revision"], str) or not re.fullmatch(r"[0-9a-f]{40}", facts["revision"]):
            raise ValueError("Invalid delivery revision")
        for key, choices in (("releaseNotes", ("delivered", "not-required")), ("visualSmoke", ("inspected", "not-applicable"))):
            item = facts[key]
            if not isinstance(item, dict) or set(item) != {"decision", "ref", "rationale"} or item["decision"] not in choices or any(not isinstance(item[k], str) or not item[k].strip() or len(item[k]) > 4096 for k in ("ref", "rationale")):
                raise ValueError("Invalid " + key + " facts")
    if value.get("noSource") is not None and (not isinstance(value["noSource"], str) or not value["noSource"].strip() or len(value["noSource"]) > 4096):
        raise ValueError("Invalid no-source rationale")
    return value


def assess(metadata, task, action, *, pr_items=None, inspect_source=True, publication_target=None):
    if action not in ACTIONS:
        raise ValueError("Unsupported delivery action")
    if publication_target is not None and (action != "publication" or not inspect_source):
        raise ValueError("Publication target requires source-inspected publication assessment")
    target_matched = False
    reasons, refs = [], []
    def deny(code, message, actor="task-worker", repository=None, state="blocked"):
        reasons.append({"code": code, "action": action, "repository": repository, "message": message, "actor": actor, "state": state})
    if metadata.get("schemaVersion") != 3:
        deny("historical-profile", "Historical task artifacts are readable, not an executable delivery profile", state="unknown")
        return result(action, reasons, refs)
    from kanban_checkpoint_policy import validate_metadata, status_of
    try:
        checklist = (task / "checklist.md").read_text()
        status = status_of(checklist)
        validate_metadata(metadata, status)
    except ValueError as error:
        deny("metadata-invalid", str(error))
        return result(action, reasons, refs)
    if action == "close":
        from task_close import completed
        receipt = completed(task)
        if receipt:
            return receipt["delivery"]
    if status == "❌ Cancelled" or (status == "✅ Done" and action != "close"):
        deny("terminal-task", "Terminal task cannot authorize new delivery actions", "operator")
    if metadata["localValidation"]["version"] != 2:
        deny("historical-journal", "Historical local journals are readable, not an executable delivery profile", state="unknown")
        return result(action, reasons, refs)
    scheduler = metadata.get("scheduler") or {}
    if scheduler.get("stopRequested") or scheduler.get("pauseRequested"):
        deny("stop-pause", "Stop/Pause remains an execution restriction", "operator")
    for gate in metadata.get("guardrails", []):
        if gate.get("status") in ("failed", "needs-operator"):
            deny("guardrail", "Unresolved structured guardrail: " + gate["label"], "operator")
        elif gate.get("status") not in ("passed", "not-required", "skipped"):
            deny("guardrail-pending", "Required guardrail evidence pending: " + gate["label"], state="unknown")
    if metadata.get("forbiddenActions"):
        deny("explicit-restriction", "Explicit forbidden actions require scoped resolution", "operator")
    try:
        facts = read_facts(task)
    except (OSError, ValueError, TypeError, KeyError) as error:
        facts = {"repositories": {}, "noSource": None}
        deny("missing-delivery-facts", str(error), state="unknown")
    repositories = metadata.get("repositories", [])
    if repositories:
        try:
            proof = bind_delivery_pr_items(repositories, pr_items) if pr_items else {}
        except ValueError as error:
            deny("foreign-pr-proof", str(error))
            proof = {}
        if action == "close":
            for name, recorded in missing_delivery_pr_items(repositories, proof):
                deny("missing-pr-proof", "Current provider proof required for recorded task PR "
                     + str(recorded.get("url") or recorded.get("number")), repository=name, state="unknown")
        local = assess_local(metadata, task, inspect_source=inspect_source,
                             scope="publication" if action == "publication" else "merge-close", pr_metadata=proof)
        for reason in local["reasons"]:
            deny(reason["code"], reason["message"], state="unknown" if reason["code"].startswith("missing") else "blocked")
        refs.extend(local["purposes"])
        for repository in repositories:
            name = repository["name"]
            repo_facts = facts["repositories"].get(name)
            revisions = {p["revision"] for p in local["purposes"] if p["repository"] == name}
            if not repo_facts or revisions != {repo_facts["revision"]}:
                deny("missing-current-delivery-facts", "Release-note and inspected visual/nonvisual smoke decisions must bind current source", repository=name, state="unknown")
            source_snapshot = None
            if inspect_source:
                try:
                    source_snapshot = verify_source_repository(task, metadata, repository)
                    if publication_target is not None:
                        root, base, head = publication_target
                        target_matched |= (source_snapshot[0] == Path(root).resolve(strict=True)
                                           and repository["baseBranch"] == base and repository["featureBranch"] == head)
                    if repo_facts and source_snapshot[1] != repo_facts["revision"]:
                        raise ValueError("Source changed after applicable evidence assessment")
                except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
                    detail = str(error) if isinstance(error, ValueError) else "Source identity unavailable"
                    deny("source-mismatch", detail, repository=name)
            prs = proof.get(name, [])
            if action in ("merge", "close") and not prs:
                deny("missing-pr-proof", "Exact recorded repository/PR proof required", repository=name, state="unknown")
            for pr in prs:
                if inspect_source:
                    try:
                        verify_source_pr(task, metadata, repository, pr, action, source_snapshot=source_snapshot)
                    except (OSError, ValueError, KeyError, subprocess.SubprocessError) as error:
                        detail = str(error) if isinstance(error, ValueError) else "Source/PR proof unavailable"
                        deny("source-pr-mismatch", detail, repository=name)
                refs.append({"repository": name, "pr": pr["url"], "head": pr["headRefOid"], "merge": pr.get("mergeCommit")})
                if action == "close" and pr["state"].upper() != "MERGED":
                    deny("open-pr", "PR is not merged", "merge-runner", name)
                if pr.get("isDraft") or pr.get("reviewDecision") in ("REVIEW_REQUIRED", "CHANGES_REQUESTED"):
                    deny("review-gate", "Draft or unresolved PR review", "operator", name)
                assess_checks(metadata, task, repository, pr, action, deny, refs, local["purposes"])
    elif metadata["localValidation"]["requirements"]:
        deny("missing-source-registration", "Retained local checks require their registered source; no-source rationale cannot erase them")
    elif not facts["noSource"]:
        deny("missing-scope", "No-source delivery requires explicit scope and evidence rationale", state="unknown")
    if publication_target is not None and not target_matched:
        deny("publication-target-mismatch", "Selected publication source/base/feature is not the assessed registered task source")
    if action in ("merge", "close"):
        for gate, selected in (metadata.get("hitlGates") or {}).items():
            if selected:
                deny("selected-hitl", "Selected human gate remains: " + gate, "operator")
    if action == "close":
        if has_unchecked_phase_items(checklist):
            deny("unfinished-work", "Checklist phase work remains", state="unknown")
        if status == "❌ Cancelled":
            deny("cancelled-task", "Cancelled task cannot be closed as delivered")
        if canonical_blockers(checklist):
            deny("dependency", "Canonical dependency remains unresolved")
    return result(action, reasons, refs)


def canonical_blockers(checklist):
    """Declared Status/Phases blockers, never fenced examples or Notes history."""
    from checklist_progress import canonical_blocker_lines
    return any(canonical_blocker_lines(checklist))


def verify_source_repository(task, metadata, repository):
    from task_evidence import source, git
    root, revision = source(task, metadata, repository["name"])
    feature = repository["featureBranch"].removeprefix("origin/")
    base = repository["baseBranch"].removeprefix("origin/")
    if feature == base or feature in {"main", "master", "dev", "develop", "staging", "prod", "production"}:
        raise ValueError("Delivery requires a task feature branch, never a protected/shared branch")
    if git(root, "branch", "--show-current") != feature:
        raise ValueError("Source is not on the recorded task feature branch")
    if not git(root, "remote", "get-url", "origin"):
        raise ValueError("Source Git origin missing")
    return root, revision


def verify_source_pr(task, metadata, repository, pr, action, *, source_snapshot=None):
    from task_evidence import git
    from local_validation import _merged_pr_proves_delivery
    import re
    import subprocess
    root, revision = source_snapshot or verify_source_repository(task, metadata, repository)
    if pr["headRefOid"] != revision:
        raise ValueError("PR head differs from validated current source")
    origin = git(root, "remote", "get-url", "origin")
    match = re.fullmatch(r"(?:https://github\.com/|git@github\.com:)([^/]+/[^/]+?)(?:\.git)?", origin)
    if not match or pr["url"].split("/pull/")[0] != "https://github.com/" + match.group(1):
        raise ValueError("PR repository differs from source Git origin")
    if action == "close":
        def ancestor(commit, other):
            try:
                git(root, "merge-base", "--is-ancestor", commit, other)
                return True
            except subprocess.CalledProcessError as error:
                if error.returncode != 1:
                    raise ValueError("Source merge containment unavailable") from error
                return False
        base = "origin/" + repository["baseBranch"].removeprefix("origin/")
        if not _merged_pr_proves_delivery(repository, revision, base, ancestor,
                                         pr_metadata={repository["name"]: [pr]}):
            raise ValueError("Exact PR merge is not proved in the current base")


def assess_checks(metadata, task, repository, pr, action, deny, refs, local_purposes):
    """One action owner composes shared provider coverage; prose cannot grant effects."""
    import ci_projection as module
    from operator_overrides import accepted_effects
    try:
        module.validate_checks(pr)
    except ValueError as error:
        deny("ci-input-invalid", str(error), "ci-runner", repository["name"], state="unknown")
        return
    parsed = module.parse_pr_item(pr)
    state = module.effective_pr_checks(task / "kanban.json", metadata, parsed)
    target = {"taskPath": str(task), "repository": repository["name"], "pr": pr["number"], "revision": pr["headRefOid"]}
    final_passed = any(p["repository"] == repository["name"] and p["kind"] == "final-validation" and p["status"] == "passed" for p in local_purposes)
    hosted = all(check.run_id for check in state.failed_check_runs)
    exception = (action == "close" and pr["state"].upper() == "MERGED" and final_passed and hosted
                 and "allow-terminal-close" in accepted_effects(metadata, "hosted-ci.failed", target))
    refs.append({"repository": repository["name"], "kind": "hosted-ci", "status": "excepted" if exception else "failed" if state.checks_failed else "pending" if state.checks_pending else "no-known-failure",
                 "failedChecks": state.checks_failed, "pendingChecks": state.checks_pending})
    if state.checks_failed and not exception:
        deny("ci-failed", "Current unsuperseded checks failed: " + ", ".join(state.checks_failed), "task-worker", repository["name"])
    remote = metadata.get("remoteCi") or {}
    history = effective_history(module.pr_history(metadata, parsed))
    owner, repo_name = module.repository_from_url(pr["url"])
    merge = pr.get("mergeCommit")
    merge_sha = merge.get("oid") if isinstance(merge, dict) else merge
    revisions = {pr["headRefOid"], merge_sha} - {None}
    def task_source_matches(item):
        provider = item.get("repository") or {}
        return (item.get("epicId") == task.parent.name[:5] and item.get("taskId") == task.name[:5]
                and provider.get("owner") == owner and provider.get("name") == repo_name
                and str(item.get("branch") or item.get("targetBranch") or "").removeprefix("origin/") in (repository["featureBranch"].removeprefix("origin/"), repository["baseBranch"].removeprefix("origin/"))
                and (item.get("requiredSha") or (item.get("coverage") or {}).get("requiredSha") or item.get("headSha")) in revisions)
    if not exception and any(failed(h) for h in history if task_source_matches(h)):
        deny("ci-history-failed", "Applicable remote CI failure remains", "task-worker", repository["name"])
    if not exception and any(r.get("state") == "failed" for r in remote.get("activeRequests", []) if task_source_matches(r)):
        deny("ci-request-failed", "Current applicable remote request records failure", "task-worker", repository["name"])
    targeted = next((p for p in local_purposes if p["repository"] == repository["name"] and p.get("validationRoute") == "targeted-final"), None)
    if targeted:
        required = set(targeted["hostedChecks"])
        requests = [r for r in remote.get("activeRequests", []) if task_source_matches(r)
                    and r.get("state") in ("pending", "unavailable", "merge-pending", "success")]
        registered = any(required.issubset(set(r.get("requiredChecks") or [])
                         | {c["name"] for c in (r.get("lastObservation") or {}).get("checks", [])}) for r in requests)
        completed = any(not failed(h) and required.issubset({c["name"] for c in h.get("checks", [])
                        if c.get("conclusion", "").upper() == "SUCCESS"}) for h in history if task_source_matches(h))
        if not registered and not completed:
            deny("targeted-coverage-missing", "Targeted final requires exact task/source-linked full hosted domain ownership, even when provider checks are unavailable", "ci-runner", repository["name"])
    if state.checks_pending:
        requests = [r for r in remote.get("activeRequests", []) if task_source_matches(r)
                    and r.get("state") in ("pending", "unavailable", "merge-pending", "success")]
        covered = {name for r in requests for name in r.get("requiredChecks", [])}
        covered.update(c["name"] for r in requests for c in (r.get("lastObservation") or {}).get("checks", []))
        registered = bool(requests) and set(state.checks_pending).issubset(covered)
        if module.kanban_requires_hosted_ci_gate(metadata) or not registered:
            deny("ci-pending-gated" if registered else "ci-unregistered", "Pending checks require explicit hosted gate or registered task/source async ownership", "ci-runner", repository["name"])


def result(action, reasons, refs):
    state = "blocked" if any(r["state"] == "blocked" for r in reasons) else "unknown" if reasons else "eligible"
    return {"version": 1, "action": action, "state": state, "reasons": reasons, "evidenceRefs": refs}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=("assess", "record", "migrate"))
    parser.add_argument("task", type=Path)
    parser.add_argument("--action", choices=ACTIONS, default="close")
    parser.add_argument("--pr-json", type=Path)
    parser.add_argument("--facts-file", type=Path)
    parser.add_argument("--json", action="store_true")
    parser.add_argument("--source-root", type=Path)
    parser.add_argument("--base-branch")
    parser.add_argument("--feature-branch")
    args = parser.parse_args(argv)
    target = (args.source_root, args.base_branch, args.feature_branch)
    if any(value is not None for value in target) and (not all(target) or args.operation != "assess" or args.action != "publication"):
        parser.error("source-root/base-branch/feature-branch are required together for publication assessment")
    task = args.task.absolute() if args.operation == "migrate" else args.task.resolve(strict=True)
    try:
        if args.operation == "migrate":
            from lifecycle_records import migrate
            value = migrate(task)
        elif args.operation == "record":
            if args.facts_file is None:
                parser.error("record requires --facts-file")
            value = record_facts(task, json.loads(args.facts_file.read_text()))
        else:
            from task_state_io import read_task_metadata
            value = assess(read_task_metadata(task)[0], task, args.action, pr_items=load_pr_items(args.pr_json),
                           publication_target=target if all(target) else None)
        print(json.dumps(value, indent=2, ensure_ascii=False))
        return 0 if args.operation in ("record", "migrate") or value["state"] == "eligible" else 1
    except (OSError, ValueError, KeyError, TypeError) as error:
        print("Delivery assessment unavailable: " + str(error))
        return 2
