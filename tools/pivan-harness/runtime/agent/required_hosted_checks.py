"""Fresh merge-only GitHub requirements; never alarm/history or publication proof.

Supported coverage is reviewed Pivan push/classifier or repository-bound trainer
PR validation. Other topologies refuse, never guessing from rollup names.
A complete tree with no workflows provides an explicit hosted N/A basis.
"""
from __future__ import annotations

from urllib.parse import quote, urlencode

import incremental_ci_coverage as coverage


class Gate(RuntimeError):
    def __init__(self, state, reason):
        self.state = state
        super().__init__(reason)


def refuse(reason):
    raise Gate("unknown", reason)


def pages(query, endpoint, key=None, *, identities=True):
    """Complete bounded discovery; counts and duplicate identities cannot drift."""
    result, total, seen = [], None, set()
    for page in range(1, 11):
        raw = query(["api", endpoint + ("&" if "?" in endpoint else "?") + f"per_page=100&page={page}"])
        if key and not isinstance(raw, dict):
            refuse("malformed provider evidence envelope")
        batch = raw.get(key) if key else raw
        if not isinstance(batch, list) or len(batch) > 100:
            refuse("malformed/paginated provider requirements or evidence")
        if key:
            count = raw.get("total_count")
            if type(count) is not int or count < 0 or count > 1000 or (total is not None and count != total):
                refuse("incomplete provider evidence count")
            total = count
        for item in batch:
            if not isinstance(item, dict):
                refuse("malformed provider evidence item")
            identity = item.get("id")
            if identities:
                if type(identity) is not int or identity <= 0 or identity in seen:
                    refuse("duplicate/missing provider evidence identity")
                seen.add(identity)
        result.extend(batch)
        if total is not None and len(result) == total:
            return result
        if len(batch) < 100:
            if total is not None:
                refuse("truncated provider evidence")
            return result
    refuse("provider pagination exceeds supported bound")


def tree(query, prefix, revision):
    raw = query(["api", f"{prefix}/git/trees/{revision}?recursive=1"])
    if not isinstance(raw, dict) or raw.get("truncated") is not False or not isinstance(raw.get("tree"), list):
        refuse("incomplete repository workflow/input tree")
    result = coverage.InputTree()
    for item in raw["tree"]:
        if (not isinstance(item, dict) or not item.get("path") or not item.get("sha")
                or item.get("type") not in {"tree", "blob", "commit"} or item["path"] in result):
            refuse("malformed repository input tree")
        if item["type"] != "tree":
            result[item["path"]] = item["sha"]
            result.modes[item["path"]] = item.get("mode")
    return result


def provider_requirements(query, prefix, base):
    branch = query(["api", f"{prefix}/branches/{quote(base, safe='')}"])
    if not isinstance(branch, dict) or branch.get("name") != base or type(branch.get("protected")) is not bool:
        refuse("provider branch requirements unavailable")
    required = set()

    def add(items, app_key):
        if not isinstance(items, list):
            refuse("malformed required status contexts")
        for item in items:
            if (not isinstance(item, dict) or not isinstance(item.get("context"), str) or not item["context"]
                    or (item.get(app_key) is not None and type(item[app_key]) is not int)):
                refuse("malformed required status context/source")
            app = item.get(app_key)
            required.add((item["context"], app if app is not None and app >= 0 else None))

    # Protected=false is positive evidence, not a guessed interpretation of 404.
    if branch["protected"]:
        protection = query(["api", f"{prefix}/branches/{quote(base, safe='')}/protection"])
        if not isinstance(protection, dict) or not protection.get("url"):
            refuse("provider protection unavailable")
        status = protection.get("required_status_checks")
        if status is not None:
            if not isinstance(status, dict) or not isinstance(status.get("contexts"), list):
                refuse("malformed branch status requirements")
            add(status.get("checks", []), "app_id")
            named = {name for name, _ in required}
            add([{"context": name} for name in status["contexts"] if name not in named], "app_id")
    # This endpoint includes active inherited rulesets; inability to read is unknown.
    for rule in pages(query, f"{prefix}/rules/branches/{quote(base, safe='')}", identities=False):
        if not isinstance(rule.get("type"), str):
            refuse("malformed branch rules")
        if rule["type"] == "required_status_checks":
            parameters = rule.get("parameters")
            if not isinstance(parameters, dict):
                refuse("missing ruleset status requirements")
            add(parameters.get("required_status_checks"), "integration_id")
        elif rule["type"] == "workflows":
            refuse("required ruleset workflows need a supported coverage decoder")
    return required


def check_result(items, name, pending, failed):
    if not items:
        pending.append(name + " (missing)")
        return
    if len(items) != 1:
        refuse("ambiguous required check identity: " + name)
    item = items[0]
    status = str(item.get("status") or item.get("state") or "").lower()
    conclusion = str(item.get("conclusion") or "").lower()
    if status == "success" or (status == "completed" and conclusion == "success"):
        return
    if status in {"queued", "pending", "in_progress", "waiting", "requested"}:
        pending.append(name)
    elif status in {"failure", "error"} or (status == "completed" and conclusion):
        failed.append(name + " (" + (conclusion or status) + ")")
    else:
        refuse("unknown required check result: " + name)


TRAINER_REPOSITORY = "codexa-bh/ai-garmin-trainer"
TRAINER_INPUTS = {
    ".github/workflows/ci.yml": "660dd8cdacd8e2a73d1605b8995a1ecc37e592cc",
    ".github/workflows/nightly-macos.yml": "c3670e0dfe75fcd7b8883594f8ce7e0b1cd0ea14",
}


def trainer_repository(value):
    return (isinstance(value, dict) and value.get("id") == 1337209032
            and str(value.get("full_name", "")).lower() == TRAINER_REPOSITORY)


def trainer_pull(query, prefix, pr):
    """REST identity adds source repository proof absent from caller rollups."""
    pull = query(["api", f"{prefix}/pulls/{pr['number']}"])
    if not isinstance(pull, dict):
        refuse("trainer PR identity unavailable")
    head, base = pull.get("head") or {}, pull.get("base") or {}
    if (pull.get("number") != pr["number"] or pull.get("state") != "open"
            or str(pull.get("html_url", "")).lower() != str(pr["url"]).lower()
            or head.get("sha") != pr["headRefOid"] or head.get("ref") != pr["headRefName"]
            or base.get("ref") != "main" or pr["baseRefName"] != "main"
            or not trainer_repository(head.get("repo")) or not trainer_repository(base.get("repo"))):
        refuse("trainer current PR/head/base/source identity mismatch; forks unsupported")
    return pull


def trainer_run_identity(run, pr, workflow):
    if (not isinstance(run, dict) or type(run.get("id")) is not int or run["id"] <= 0
            or run.get("workflow_id") != workflow["id"] or run.get("path") != workflow["path"]
            or run.get("event") != "pull_request" or run.get("head_sha") != pr["headRefOid"]
            or run.get("head_branch") != pr["headRefName"]
            or not trainer_repository(run.get("repository")) or not trainer_repository(run.get("head_repository"))
            or type(run.get("check_suite_id")) is not int or run["check_suite_id"] <= 0
            or type(run.get("run_attempt")) is not int or run["run_attempt"] <= 0):
        refuse("trainer workflow/run/attempt/source identity mismatch; synthetic heads unsupported")
    links = run.get("pull_requests")
    if not isinstance(links, list):
        refuse("trainer run PR relationship unavailable")
    if links:
        if len(links) != 1 or not isinstance(links[0], dict):
            refuse("ambiguous trainer run PR relationship")
        link = links[0]
        head, base = link.get("head") or {}, link.get("base") or {}
        if (link.get("number") != pr["number"] or head.get("sha") != pr["headRefOid"]
                or head.get("ref") != pr["headRefName"] or base.get("ref") != "main"
                or (head.get("repo") or {}).get("id") != 1337209032
                or (base.get("repo") or {}).get("id") != 1337209032):
            refuse("trainer run PR/head/base relationship mismatch")


def trainer_coverage(query, repository, pr, inputs, workflows, pending, failed, evidence):
    # Whole reviewed topology: nightly has schedule/manual only, not a broad
    # filename exemption. Any changed/added/removed workflow needs review.
    if workflows != TRAINER_INPUTS.keys() or any(inputs[path] != sha for path, sha in TRAINER_INPUTS.items()):
        refuse("unsupported trainer declared workflow scope/inputs; inspect before merge")
    prefix = "repos/" + repository
    trainer_pull(query, prefix, pr)
    workflow = query(["api", f"{prefix}/actions/workflows/ci.yml"])
    if (not isinstance(workflow, dict) or type(workflow.get("id")) is not int or workflow["id"] <= 0
            or workflow.get("path") != ".github/workflows/ci.yml" or workflow.get("state") != "active"):
        refuse("trainer workflow identity unavailable")
    query_string = urlencode({"head_sha": pr["headRefOid"], "branch": pr["headRefName"], "event": "pull_request"})
    endpoint = f"{prefix}/actions/workflows/ci.yml/runs?{query_string}"
    runs = pages(query, endpoint, "workflow_runs")
    evidence.update(policy="trainer-pr-v1", checks=["Validate"],
                    notApplicable=["nightly-macos.yml: reviewed schedule/manual-only workflow, not PR coverage"])
    if not runs:
        pending.append("Validate (current PR workflow missing)")
        return evidence
    run = max(runs, key=lambda item: item["id"])
    trainer_run_identity(run, pr, workflow)
    if not run["pull_requests"]:
        # GitHub private-repository runs can omit PR links (observed in PR145).
        # Prove one same-repository PR for this source head/branch. Combined with
        # pull_request event and the pinned *main-only* trigger this proves the
        # target, without equating a synthetic merge SHA with the source head.
        associated = pages(query, f"{prefix}/commits/{pr['headRefOid']}/pulls")
        relevant = [item for item in associated
                    if (item.get("head") or {}).get("sha") == pr["headRefOid"]
                    and (item.get("head") or {}).get("ref") == pr["headRefName"]
                    and (item.get("base") or {}).get("ref") == "main"]
        if len(relevant) != 1 or relevant[0].get("number") != pr["number"]:
            refuse("trainer run source head has missing/ambiguous PR association")
        for side in ("head", "base"):
            if not trainer_repository((relevant[0].get(side) or {}).get("repo")):
                refuse("trainer associated PR repository mismatch")
    fields = ("id", "workflow_id", "check_suite_id", "head_sha", "head_branch", "event", "path",
              "run_attempt", "repository", "head_repository", "pull_requests")
    fresh = query(["api", f"{prefix}/actions/runs/{run['id']}"])
    if not isinstance(fresh, dict) or any(fresh.get(field) != run.get(field) for field in fields):
        refuse("trainer workflow changed during merge evaluation")
    evidence.update(run=run["id"], attempt=run["run_attempt"])
    if fresh.get("status") != "completed":
        if fresh.get("status") not in {"queued", "pending", "in_progress", "waiting", "requested"}:
            refuse("unknown trainer workflow status")
        pending.append("Validate (current PR attempt pending)")
    elif fresh.get("conclusion") != "success":
        failed.append("trainer CI (" + str(fresh.get("conclusion")) + ")")
    jobs = pages(query, f"{prefix}/actions/runs/{run['id']}/attempts/{run['run_attempt']}/jobs", "jobs")
    if len(jobs) > 1:
        refuse("ambiguous trainer Validate job identity")
    for job in jobs:
        if (job.get("run_id") != run["id"] or job.get("head_sha") != pr["headRefOid"]
                or job.get("run_attempt") != run["run_attempt"] or job.get("name") != "Validate"):
            refuse("trainer mixed workflow/job/head/current-attempt evidence")
        if job.get("check_run_url") != f"https://api.github.com/{prefix}/check-runs/{job['id']}":
            refuse("trainer job check source mismatch")
        check = query(["api", f"{prefix}/check-runs/{job['id']}"])
        if (not isinstance(check, dict) or any(check.get(key) != job.get(key) for key in
                ("id", "name", "head_sha", "status", "conclusion"))
                or (check.get("app") or {}).get("id") != 15368
                or (check.get("app") or {}).get("slug") != "github-actions"
                or (check.get("check_suite") or {}).get("id") != run["check_suite_id"]
                or check.get("details_url") != f"https://github.com/{repository}/actions/runs/{run['id']}/job/{job['id']}"):
            refuse("trainer Validate check/app/suite/run identity mismatch")
    retain_jobs(evidence, jobs)
    check_result(jobs, "Validate", pending, failed)
    settled = query(["api", f"{prefix}/actions/runs/{run['id']}"])
    if not isinstance(settled, dict) or any(settled.get(key) != fresh.get(key) for key in (*fields, "status", "conclusion")):
        refuse("trainer current workflow attempt changed during job discovery")
    latest = pages(query, endpoint, "workflow_runs")
    if not latest or max(latest, key=lambda item: item["id"]) != run:
        refuse("trainer latest workflow changed during job discovery")
    trainer_pull(query, prefix, pr)
    return evidence


def retain_jobs(evidence, jobs):
    evidence["jobs"] = [{key: job.get(key) for key in
                         ("id", "name", "run_id", "run_attempt", "head_sha", "status", "conclusion", "html_url")}
                        for job in jobs]


def declared_coverage(query, repository, pr, inputs, pending, failed, evidence):
    prefix = "repos/" + repository
    workflows = {path for path in inputs if path.startswith(".github/workflows/") and path.endswith((".yml", ".yaml"))}
    if not workflows:
        return {"notApplicable": ["complete current-head tree declares no hosted workflows"], "checks": []}
    if repository.lower() == TRAINER_REPOSITORY:
        return trainer_coverage(query, repository.lower(), pr, inputs, workflows, pending, failed, evidence)
    optional = {
        ".github/workflows/memory-analysis.yaml": "56b874650b6f71db26da130f56bee54db73b4648",
        ".github/workflows/nightly-macos-validation.yaml": "9433dde83f9fcad39f66e354f8926536adb25cb3",
    }
    if (workflows - {".github/workflows/ci.yaml"} - optional.keys()
            or any(inputs[path] != optional[path] for path in workflows & optional.keys())):
        refuse("unsupported declared workflow scope; inspect before merge")
    repo = dict(zip(("owner", "name"), repository.split("/")))
    # Fingerprints bind conditions, classifier and both complete harness batches.
    coverage.complete_tree(query, repo, pr["headRefOid"])
    compare = query(["api", f"{prefix}/compare/{quote(pr['baseRefName'], safe='')}...{pr['headRefOid']}"])
    merge_base = compare.get("merge_base_commit") if isinstance(compare, dict) else None
    if not isinstance(merge_base, dict) or not merge_base.get("sha"):
        refuse("feature classification merge-base unavailable")
    old = tree(query, prefix, merge_base["sha"])
    classification = coverage.classify_input_trees(query, repo, old, inputs)
    expected = {"Classify changed paths"}
    # T1605's reviewed always-run verdict is additive until its separately owned
    # provider-only observer transition. Never treat that verdict as optional.
    if inputs.get(".github/workflows/ci.yaml") == "5967374f6ec9c98b8782b0c98de21fc735ef6fa2":
        expected.add("Required CI")
    expected.update(name for name, domain in coverage.DOMAINS.items() if getattr(classification, domain))
    if classification.release_notes_changed:
        expected.add("Release-note fragments")
    if coverage._classifier.has_scaffold_changes(classification.files):
        expected.add("Scaffold ownership")
    query_string = urlencode({"head_sha": pr["headRefOid"], "branch": pr["headRefName"], "event": "push"})
    runs = pages(query, f"{prefix}/actions/workflows/ci.yaml/runs?{query_string}", "workflow_runs")
    if not runs:
        pending.append("CI (current-head workflow missing)")
        return {"checks": sorted(expected), "notApplicable": []}
    # Provider monotonically increasing run IDs select the latest run, never a
    # cherry-picked older green run or an unrelated branch/workflow/attempt.
    run = max(runs, key=lambda item: item["id"])
    if (run.get("head_sha") != pr["headRefOid"] or run.get("head_branch") != pr["headRefName"]
            or run.get("event") != "push" or run.get("path") != ".github/workflows/ci.yaml"
            or (run.get("repository") or {}).get("full_name", "").lower() != repository.lower()
            or type(run.get("run_attempt")) is not int or run["run_attempt"] <= 0):
        refuse("current-head workflow/run/attempt identity mismatch")
    # Query current detail, not an older list entry after a rerun began.
    fresh = query(["api", f"{prefix}/actions/runs/{run['id']}"])
    for field in ("id", "head_sha", "head_branch", "event", "path", "run_attempt", "repository"):
        if not isinstance(fresh, dict) or fresh.get(field) != run.get(field):
            refuse("workflow changed during merge evaluation")
    if fresh.get("status") not in {"completed", "queued", "in_progress", "waiting", "requested", "pending"}:
        refuse("unknown current workflow status")
    evidence.update(checks=sorted(expected), run=run["id"], attempt=run["run_attempt"], notApplicable=[])
    if fresh.get("status") != "completed":
        pending.append("CI (current attempt pending)")
    jobs = pages(query, f"{prefix}/actions/runs/{run['id']}/jobs?filter=latest", "jobs")
    for job in jobs:
        if (job.get("run_id") != run["id"] or job.get("head_sha") != pr["headRefOid"]
                or not job.get("name") or type(job.get("run_attempt")) is not int
                or not 1 <= job["run_attempt"] <= run["run_attempt"]):
            refuse("mixed workflow job/head/attempt evidence")
    retain_jobs(evidence, [job for job in jobs if job.get("name") in expected])
    for name in sorted(expected):
        check_result([job for job in jobs if job.get("name") == name], name, pending, failed)
    if fresh.get("status") == "completed" and fresh.get("conclusion") != "success":
        optional_failure_only = (fresh.get("conclusion") == "failure" and not pending and not failed and any(
            job.get("name") not in expected and job.get("status") == "completed"
            and job.get("conclusion") in {"failure", "cancelled", "timed_out", "action_required"} for job in jobs))
        if not optional_failure_only:
            failed.append("CI (" + str(fresh.get("conclusion")) + ")")
    settled = query(["api", f"{prefix}/actions/runs/{run['id']}"])
    if (not isinstance(settled, dict) or any(settled.get(field) != fresh.get(field) for field in
            ("id", "head_sha", "head_branch", "event", "path", "run_attempt", "repository", "status", "conclusion"))):
        refuse("current workflow attempt changed during job discovery")
    # N/A is classification/topology evidence, never a synthetic successful job.
    inactive = sorted((set(coverage.DOMAINS) | {"Scaffold ownership", "Release-note fragments"}) - expected)
    return {"checks": sorted(expected), "run": run["id"], "attempt": run["run_attempt"], "notApplicable": inactive}


def evaluate(query, repository, pr):
    """Return success/pending/failed/unknown plus ordinary diagnostic facts."""
    pending, failed, evidence = [], [], {}
    try:
        prefix = "repos/" + repository
        requirements = provider_requirements(query, prefix, pr["baseRefName"])
        head = pr["headRefOid"]
        inputs = tree(query, prefix, head)
        evidence.update(declared_coverage(query, repository, pr, inputs, pending, failed, evidence))
        if requirements:
            checks = pages(query, f"{prefix}/commits/{head}/check-runs?filter=latest", "check_runs")
            statuses = pages(query, f"{prefix}/commits/{head}/statuses")
            for item in checks:
                if item.get("head_sha") != head or not isinstance(item.get("app"), dict):
                    refuse("stale or malformed provider check/source")
            for name, app in sorted(requirements, key=lambda item: (item[0], item[1] or 0)):
                matches = [item for item in checks if item.get("name") == name and (app is None or item["app"].get("id") == app)]
                legacy = [item for item in statuses if item.get("context") == name] if app is None else []
                if legacy:
                    # Status API is reverse chronological; latest ID supersedes
                    # older raw outcomes without deleting provider history.
                    matches.append(max(legacy, key=lambda item: item["id"]))
                declared_na = (
                    evidence.get("policy") != "trainer-pr-v1"
                    and name in evidence.get("notApplicable", []) and evidence.get("run")
                    and len(matches) == 1 and matches[0].get("status") == "completed"
                    and matches[0].get("conclusion") == "skipped"
                    and (matches[0].get("app") or {}).get("slug") == "github-actions"
                    and str(matches[0].get("details_url") or "").startswith(
                        f"https://github.com/{repository}/actions/runs/{evidence['run']}/job/")
                )
                if not declared_na:
                    check_result(matches, name, pending, failed)
        evidence.update(providerRequired=sorted(name for name, _ in requirements), pending=pending, failures=failed)
        if failed:
            return {**evidence, "state": "failed", "reason": "required hosted checks failed: " + ", ".join(failed)}
        if pending:
            return {**evidence, "state": "pending", "reason": "required status checks pending: " + ", ".join(pending)}
        return {**evidence, "state": "success", "reason": "all applicable exact-current-head required hosted checks succeeded"}
    except (RuntimeError, KeyError, TypeError, ValueError, AttributeError) as exc:
        # Detail/identity discovery can fail after an applicable terminal failure.
        # Keep that adverse observation primary, with the incomplete scope separate.
        return {**evidence, "state": "failed" if failed else "unknown", "pending": pending, "failures": failed,
                "observationError": str(exc), "reason":
                ("required hosted checks failed: " + ", ".join(failed) + "; incomplete observation: " if failed else
                 "required hosted scope/evidence unavailable: ") + str(exc)}
