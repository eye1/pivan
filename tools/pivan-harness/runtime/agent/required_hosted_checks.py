from __future__ import annotations

import re
from urllib.parse import quote, urlencode


class Gate(RuntimeError):
    def __init__(self, state, reason):
        self.state = state
        super().__init__(reason)


def refuse(reason):
    raise Gate("unknown", reason)


def require(condition, reason):
    if not condition:
        refuse(reason)


def positive(value):
    return type(value) is int and value > 0


def display_id(value):
    return str(value) if positive(value) and value.bit_length() <= 63 else "unavailable"


def lookup(query, endpoint, stage):
    try:
        return query(["api", endpoint])
    except (RuntimeError, OSError, ValueError, TypeError) as exc:
        raise Gate("unknown", f"{stage}: provider read unavailable (request, access, timeout or unreadable response)") from exc


def pages(query, endpoint, key=None, *, stage="Provider listing", identities=True):
    result, total, seen = [], None, set()
    for page in range(1, 11):
        scope = f"{stage}, page {page}"
        raw = lookup(query, endpoint + ("&" if "?" in endpoint else "?") + f"per_page=100&page={page}", scope)
        require(not key or isinstance(raw, dict), f"{scope}: malformed list envelope")
        batch = raw.get(key) if key else raw
        require(isinstance(batch, list) and len(batch) <= 100, f"{scope}: malformed list or page exceeds 100 rows")
        if key:
            count = raw.get("total_count")
            require(type(count) is int and 0 <= count <= 1000, f"{scope}: invalid or unsupported declared count")
            require(total is None or count == total, f"{scope}: declared count changed ({total} to {count})")
            total = count
        for item in batch:
            require(isinstance(item, dict), f"{scope}: malformed list row")
            if identities:
                identity = item.get("id")
                require(positive(identity), f"{scope}: missing or invalid row ID")
                require(identity not in seen, f"{scope}: duplicate row ID {display_id(identity)}")
                seen.add(identity)
        result.extend(batch)
        require(total is None or len(result) <= total, f"{scope}: {len(result)} rows exceed declared count {total}")
        if total is not None and len(result) == total:
            return result
        if len(batch) < 100:
            require(total is None, f"{scope}: truncated listing ({len(result)} of {total} declared rows)")
            return result
    refuse(f"{stage}: pagination exceeds supported bound")


def provider_requirements(query, prefix, base):
    branch_path = f"{prefix}/branches/{quote(base, safe='')}"
    branch = query(["api", branch_path])
    require(isinstance(branch, dict) and branch.get("name") == base
            and type(branch.get("protected")) is bool, "provider branch requirements unavailable")
    required = set()

    def add(items, app_key):
        require(isinstance(items, list), "malformed required status contexts")
        seen = set()
        for item in items:
            require(isinstance(item, dict) and isinstance(item.get("context"), str) and item["context"],
                    "malformed required status context")
            app = item.get(app_key)
            require(app is None or (type(app) is int and (app == -1 or app > 0)),
                    "malformed required status source")
            pair = (item["context"], None if app == -1 else app)
            require(pair not in seen, "duplicate required status context/source")
            seen.add(pair)
            required.add(pair)

    if branch["protected"]:
        protection = query(["api", branch_path + "/protection"])
        require(isinstance(protection, dict) and protection.get("url"), "provider protection unavailable")
        status = protection.get("required_status_checks")
        if status is not None:
            require(isinstance(status, dict) and isinstance(status.get("contexts"), list),
                    "malformed branch status requirements")
            add(status.get("checks", []), "app_id")
            contexts = status["contexts"]
            require(all(isinstance(name, str) and name for name in contexts) and len(set(contexts)) == len(contexts),
                    "malformed/duplicate legacy required contexts")
            named = {name for name, _ in required}
            add([{"context": name} for name in contexts if name not in named], "app_id")
    for rule in pages(query, f"{prefix}/rules/branches/{quote(base, safe='')}", stage="Branch rules listing", identities=False):
        require(isinstance(rule.get("type"), str), "malformed branch rules")
        if rule["type"] == "required_status_checks":
            parameters = rule.get("parameters")
            require(isinstance(parameters, dict), "missing ruleset status requirements")
            add(parameters.get("required_status_checks"), "integration_id")
        elif rule["type"] == "workflows":
            refuse("required ruleset workflows are not supported; repository protection owner must expose a supported required-check contract")
    return required


def pull_identity(query, prefix, repository, pr):
    pull = lookup(query, f"{prefix}/pulls/{pr['number']}", "REST PR identity lookup")
    require(isinstance(pull, dict), "current PR identity unavailable")
    head, base = pull.get("head"), pull.get("base")
    require(isinstance(head, dict) and isinstance(base, dict), "malformed PR source/base")
    require(positive(pull.get("number")) and pull["number"] == pr["number"] and pull.get("state") == "open"
            and str(pull.get("html_url", "")).lower() == f"https://github.com/{repository}/pull/{pr['number']}"
            and head.get("sha") == pr["headRefOid"] and head.get("ref") == pr["headRefName"]
            and base.get("ref") == pr["baseRefName"], "current PR/head/base identity changed")
    repos = [side.get("repo") for side in (head, base)]
    require(all(isinstance(repo, dict) and positive(repo.get("id"))
                and str(repo.get("full_name", "")).lower() == repository for repo in repos)
            and repos[0]["id"] == repos[1]["id"],
            "PR source repository mismatch; fork/synthetic-head coverage needs a supported provider contract")
    return repos[0]["id"]


def check_result(items, name, pending, failed):
    if not items:
        pending.append(name + " (missing)")
        return
    require(len(items) == 1, "ambiguous required check identity: " + name)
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


def check_identity(item):
    require(positive(item.get("id")) and isinstance(item.get("name"), str) and item["name"]
            and isinstance(item.get("app"), dict) and positive(item["app"].get("id"))
            and isinstance(item.get("check_suite"), dict) and positive(item["check_suite"].get("id")),
            "required check app/suite identity unavailable")
    return tuple(item.get(key) for key in ("id", "name", "head_sha", "details_url", "status", "conclusion")) + (
        item["app"]["id"], item["app"].get("slug"), item["check_suite"]["id"], item.get("url"))


def immutable_check(item):
    fingerprint = check_identity(item)
    return fingerprint[:4] + fingerprint[6:]


def result_pair(item):
    return item.get("status"), item.get("conclusion")


def compare_result(first, second, name, drift, failed, location):
    left, right = result_pair(first), result_pair(second)
    if left == right:
        return
    for item in (first, second):
        temporary_pending = []
        check_result([item], name, temporary_pending, failed)
    def legal(pair):
        return (pair[0] in {"queued", "pending", "in_progress", "waiting", "requested"} and pair[1] is None) or pair == ("completed", "success")
    require(legal(left) and legal(right), "required check result transition is not eligible: " + name)
    drift.append({"context": name, "location": location, "first": left, "second": right})


def matching(checks, statuses, name, app):
    found = [item for item in checks if item.get("name") == name and (app is None or item["app"].get("id") == app)]
    legacy = [item for item in statuses if item.get("context") == name] if app is None else []
    if legacy:
        found.append(max(legacy, key=lambda item: item["id"]))
    if len(found) > 1:
        sources = ", ".join(f"{'status' if 'context' in item else 'check'} {display_id(item['id'])}"
                            for item in found[:4])
        refuse(f"Required source selection: ambiguous ({len(found)} matches; {sources}). Compare check/status identities before event lookup.")
    if not found and any(item.get("name") == name for item in checks):
        refuse(f"Required source selection: producing app does not match saved app {display_id(app)}.")
    return found


def status_identity(item):
    creator = item.get("creator")
    require(isinstance(creator, dict) and positive(creator.get("id")), "legacy status creator identity unavailable")
    return tuple(item.get(key) for key in ("id", "context", "state", "target_url")) + (creator["id"],)


def results(query, prefix, head):
    checks = pages(query, f"{prefix}/commits/{head}/check-runs?filter=latest", "check_runs", stage="Exact-head check listing")
    statuses = pages(query, f"{prefix}/commits/{head}/statuses", stage="Exact-head status listing")
    for item in checks:
        require(item.get("head_sha") == head and isinstance(item.get("app"), dict)
                and positive(item["app"].get("id")) and "context" not in item
                and isinstance(item.get("name"), str) and item["name"]
                and item.get("status") in {"queued", "pending", "in_progress", "waiting", "requested", "completed"},
                "stale or malformed provider check/source")
    for item in statuses:
        require(isinstance(item.get("context"), str) and item["context"], "malformed legacy status context")
    return checks, statuses


def retain_jobs(evidence, jobs):
    fields = ("id", "name", "run_id", "run_attempt", "head_sha", "status", "conclusion", "html_url")
    saved = {item["id"]: item for item in evidence.get("jobs", [])}
    saved.update({job["id"]: {key: job.get(key) for key in fields} for job in jobs})
    evidence["jobs"] = list(saved.values())


def observe_actions(query, prefix, repository, repo_id, pr, check, evidence, pending, failed, drift):
    match = re.fullmatch(r"https://github\.com/" + re.escape(repository)
                         + r"/actions/runs/([1-9][0-9]*)/job/" + str(check["id"]), check.get("details_url") or "")
    require(match is not None and check["app"].get("slug") == "github-actions"
            and check.get("url") == f"https://api.github.com/{prefix}/check-runs/{check['id']}",
            "Actions check/run URL or app mismatch")
    run_id = int(match[1])
    endpoint = f"{prefix}/actions/runs/{run_id}"
    run = lookup(query, endpoint, f"Actions run {display_id(run_id)} lookup")
    require(isinstance(run, dict) and positive(run.get("id")) and run["id"] == run_id and positive(run.get("workflow_id"))
            and positive(run.get("run_attempt")) and positive(run.get("check_suite_id"))
            and run["check_suite_id"] == check["check_suite"]["id"]
            and run.get("head_sha") == pr["headRefOid"] and run.get("head_branch") == pr["headRefName"],
            "Actions run lookup: run/suite/head/branch/attempt identity mismatch")
    require(run.get("event") in {"push", "pull_request"},
            f"Actions run {display_id(run_id)} lookup: event is not a supported push or pull_request")
    for key in ("repository", "head_repository"):
        repo = run.get(key)
        require(isinstance(repo, dict) and positive(repo.get("id")) and repo["id"] == repo_id
                and str(repo.get("full_name", "")).lower() == repository, "workflow repository/source mismatch")
    workflow = lookup(query, f"{prefix}/actions/workflows/{run['workflow_id']}",
                      f"Actions workflow {display_id(run['workflow_id'])} lookup")
    require(isinstance(workflow, dict) and positive(workflow.get("id")) and workflow["id"] == run["workflow_id"]
            and workflow.get("state") == "active" and workflow.get("path") == run.get("path")
            and isinstance(run.get("path"), str) and re.fullmatch(r"\.github/workflows/[^/]+\.ya?ml", run["path"]),
            "workflow identity/path unavailable or mismatched")
    if run["event"] == "pull_request":
        links = run.get("pull_requests")
        require(isinstance(links, list), "workflow PR relationship unavailable")
        if links:
            require(len(links) == 1 and isinstance(links[0], dict), "ambiguous workflow PR relationship")
            link = links[0]
            require(link.get("number") == pr["number"]
                    and (link.get("head") or {}).get("sha") == pr["headRefOid"]
                    and (link.get("head") or {}).get("ref") == pr["headRefName"]
                    and (link.get("base") or {}).get("ref") == pr["baseRefName"]
                    and all(((link.get(side) or {}).get("repo") or {}).get("id") == repo_id for side in ("head", "base")),
                    "workflow PR/head/base/source relationship mismatch")
    search = f"{prefix}/actions/workflows/{run['workflow_id']}/runs?" + urlencode(
        {"head_sha": pr["headRefOid"], "branch": pr["headRefName"], "event": run["event"]})
    fields = ("id", "workflow_id", "check_suite_id", "head_sha", "head_branch", "event", "path", "run_attempt")

    def run_identity(value):
        require(isinstance(value, dict) and all(positive(value.get(key)) for key in
                ("id", "workflow_id", "check_suite_id", "run_attempt")), "workflow detail identity unavailable")
        repos = []
        for key in ("repository", "head_repository"):
            repo = value.get(key)
            require(isinstance(repo, dict) and positive(repo.get("id")), "workflow source identity unavailable")
            repos.append((repo["id"], str(repo.get("full_name", "")).lower()))
        links = value.get("pull_requests", []) if value.get("event") == "pull_request" else []
        require(isinstance(links, list) and len(links) <= 1, "workflow PR relationship changed")
        linked = []
        for link in links:
            head, base = link.get("head") or {}, link.get("base") or {}
            linked.append((link.get("number"), head.get("sha"), head.get("ref"), base.get("ref"),
                           (head.get("repo") or {}).get("id"), (base.get("repo") or {}).get("id")))
        return tuple(value.get(key) for key in fields), tuple(repos), tuple(linked)

    bound_run = run_identity(run)

    def compare_run(value, stage):
        try:
            current = run_identity(value)
        except (Gate, AttributeError) as exc:
            raise Gate("unknown", f"{stage}: malformed run, source or PR identity") from exc
        if current == bound_run:
            return
        actual, expected = current[0], bound_run[0]
        comparable = actual[1] == expected[1] and actual[3:7] == expected[3:7] and current[1:] == bound_run[1:]
        newer = comparable and (value["id"] > run_id or (
            value["id"] == run_id and value["check_suite_id"] == run["check_suite_id"]
            and value["run_attempt"] > run["run_attempt"]))
        difference = "newer run/attempt supersedes the check" if newer else "run identity differs"
        refuse(f"{stage}: {difference} (observed run {display_id(value['id'])} attempt {display_id(value['run_attempt'])}; "
               f"bound run {display_id(run_id)} attempt {display_id(run['run_attempt'])}). Compare run, suite and attempt.")

    def latest(when):
        stage = f"Latest Actions run listing {when} jobs (workflow {display_id(run['workflow_id'])}, event {run['event']})"
        runs = pages(query, search, "workflow_runs", stage=stage)
        require(runs, f"{stage}: complete list returned 0 rows; latest run is unverified. "
                f"Compare the filtered list with run {display_id(run_id)} attempt {display_id(run['run_attempt'])}.")
        scope = {"head_sha": pr["headRefOid"], "head_branch": pr["headRefName"],
                 "workflow_id": run["workflow_id"], "event": run["event"]}
        mismatched = [key for key, expected in scope.items() if any(item.get(key) != expected for item in runs)]
        require(not mismatched, f"{stage}: out-of-scope listing (row count {len(runs)}; mismatched {', '.join(mismatched)}). "
                "Compare the list with the bound workflow, event, branch and head.")
        compare_run(max(runs, key=lambda item: item["id"]), stage)

    latest("before")
    evidence.update(run=run_id, attempt=run["run_attempt"])
    run_label = f"run {display_id(run_id)} attempt {display_id(run['run_attempt'])}"
    jobs = pages(query, endpoint + f"/attempts/{run['run_attempt']}/jobs", "jobs", stage=f"Actions job listing ({run_label})")
    for job in jobs:
        require(positive(job.get("run_id")) and job["run_id"] == run_id and job.get("head_sha") == pr["headRefOid"]
                and positive(job.get("run_attempt")) and job["run_attempt"] == run["run_attempt"]
                and isinstance(job.get("name"), str) and job["name"],
                "mixed current workflow job/head/attempt evidence")
    retain_jobs(evidence, jobs)
    candidates = [job for job in jobs if job.get("name") == check["name"]]
    require(len(candidates) <= 1, "ambiguous required current-attempt job")
    if not candidates or candidates[0].get("id") != check["id"]:
        pending.append(check["name"] + " (current-attempt check missing; no prior-attempt pass)")
    else:
        job = candidates[0]
        require(job.get("check_run_url") == f"https://api.github.com/{prefix}/check-runs/{check['id']}"
                and all(job.get(key) == check.get(key) for key in ("name", "head_sha")),
                "required check/job/source result mismatch")
        compare_result(check, job, check["name"], drift, failed, "job")
        check_result([check], check["name"], pending, failed)
    stage = f"Actions run recheck after jobs ({run_label})"
    compare_run(lookup(query, endpoint, stage), stage)
    latest("after")
    return (bound_run, check["id"] if candidates and candidates[0].get("id") == check["id"] else None)


def evaluate(query, repository, pr, setup=None):
    pending, failed, evidence, drift, binding = [], [], {}, [], []
    try:
        require(isinstance(repository, str) and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repository),
                "invalid repository identity")
        repository = repository.lower()
        require(positive(pr.get("number"))
                and str(pr.get("url", "")).lower() == f"https://github.com/{repository}/pull/{pr['number']}"
                and re.fullmatch(r"[0-9a-f]{40}", pr.get("headRefOid") or "")
                and pr.get("headRefName") and pr.get("baseRefName"), "exact PR/head/branch/base required")
        prefix = "repos/" + repository
        require(setup is not None, "saved CI setup required; repository setup owner must save explicit expectations in repos.json")
        require(setup["repository"].lower() == repository and setup["base"] == pr["baseRefName"],
                "saved CI setup repository/base mismatch")
        requirements = {(item["context"], item.get("appId")) for item in setup["checks"]}
        creators = {item["context"]: item["statusCreatorId"] for item in setup["checks"] if "statusCreatorId" in item}
        require(bool(requirements) == setup["hostedCi"], "contradictory saved CI mode/checks")
        evidence.update(hostedCiExpected=setup["hostedCi"], setup={"origin": setup["origin"]},
                        checks=sorted({name for name, _ in requirements}),
                        providerRequired=sorted({name for name, _ in requirements}) if setup["origin"] == "provider-discovered" else [],
                        expectedSources=setup["checks"],
                        providerSources=setup["checks"] if setup["origin"] == "provider-discovered" else [],
                        sources=[], target={key: pr[key] for key in ("number", "headRefOid", "headRefName", "baseRefName")})
        repo_id = pull_identity(query, prefix, repository, pr)
        checks, statuses = results(query, prefix, pr["headRefOid"])
        if not setup["hostedCi"]:
            for item in checks:
                check_result([item], item["name"], pending, failed)
            for item in statuses:
                status_identity(item)
                check_result([item], item["context"], pending, failed)
            require(not checks and not statuses, "live hosted results contradict saved CI=no; ask repository setup owner to reconcile/refresh")
            require(pull_identity(query, prefix, repository, pr) == repo_id, "PR source repository changed during observation")
            rebound_checks, rebound_statuses = results(query, prefix, pr["headRefOid"])
            require(not rebound_checks and not rebound_statuses, "live hosted results appeared during saved CI=no observation; reconcile setup")
            return {**evidence, "state": "success", "hostedNotApplicable": True,
                    "reason": "hosted CI not expected under explicit saved setup; local validation is not evaluated or certified"}
        observed = {}
        for name, app in sorted(requirements, key=lambda item: (item[0], item[1] or 0)):
            found = matching(checks, statuses, name, app)
            if not found:
                pending.append(name + " (missing)")
                observed[name, app] = None
                continue
            check = found[0]
            if name in creators:
                require("context" in check and (check.get("creator") or {}).get("id") == creators[name],
                        "required legacy status creator does not match saved setup: " + name)
            if "context" in check:
                observed[name, app] = status_identity(check)
                evidence["sources"].append({"context": name, "kind": "status", "id": check["id"], "creatorId": check["creator"]["id"]})
                check_result([check], name, pending, failed)
                continue
            fingerprint = check_identity(check)
            detail = lookup(query, f"{prefix}/check-runs/{check['id']}", f"Required check {display_id(check['id'])} detail lookup")
            require(isinstance(detail, dict) and immutable_check(detail) == immutable_check(check), "required check changed during detail discovery")
            if check["app"]["id"] == 15368:
                compare_result(check, detail, name, drift, failed, "detail")
                action_binding = observe_actions(query, prefix, repository, repo_id, pr, check, evidence, pending, failed, drift)
                binding.append((name, immutable_check(check), action_binding))
            else:
                require(check_identity(detail) == fingerprint, "required check changed during detail discovery")
                suite_id = check["check_suite"]["id"]
                suite = lookup(query, f"{prefix}/check-suites/{suite_id}", f"Required check suite {display_id(suite_id)} lookup")
                require(isinstance(suite, dict) and positive(suite.get("id")) and suite["id"] == check["check_suite"]["id"]
                        and suite.get("head_sha") == pr["headRefOid"]
                        and positive((suite.get("app") or {}).get("id"))
                        and suite["app"]["id"] == check["app"]["id"], "required check suite/head/source mismatch")
                retain_jobs(evidence, [check])
                check_result([check], name, pending, failed)
            evidence["sources"].append({"context": name, "kind": "check-run", "id": check["id"],
                                        "appId": check["app"]["id"], "suiteId": check["check_suite"]["id"],
                                        "detailsUrl": check.get("details_url")})
            observed[name, app] = fingerprint
        current_checks, current_statuses = results(query, prefix, pr["headRefOid"])
        for (name, app), fingerprint in observed.items():
            found = matching(current_checks, current_statuses, name, app)
            current = None if not found else (status_identity(found[0]) if "context" in found[0] else check_identity(found[0]))
            if (fingerprint is not None and current != fingerprint and found and "context" not in found[0]
                    and found[0]["app"]["id"] == 15368):
                original = matching(checks, statuses, name, app)[0]
                require(immutable_check(found[0]) == immutable_check(original), "required current check/source changed during observation: " + name)
                compare_result(original, found[0], name, drift, failed, "rebind")
            else:
                require(current == fingerprint, "required current check/source/result changed during observation: " + name)
        require(pull_identity(query, prefix, repository, pr) == repo_id, "PR source repository changed during observation")
        evidence.update(pending=pending, failures=failed)
        if failed:
            return {**evidence, "state": "failed", "reason": "required hosted checks failed: " + ", ".join(failed)}
        if drift:
            require(len(binding) == len(requirements) and all(item[2][1] is not None for item in binding),
                    "complete required Actions identity unavailable for reobservation")
            return {**evidence, "state": "unknown", "reason": "verified required check result transition is inconsistent",
                    "reobserveEligible": True, "identityBinding": binding, "resultTransitions": drift[:16],
                    "resultTransitionsTruncated": len(drift) > 16}
        if len(binding) == len(requirements):
            evidence["identityBinding"] = binding
        if pending:
            return {**evidence, "state": "pending", "reason": "required status checks pending: " + ", ".join(pending)}
        return {**evidence, "state": "success", "reason": "all saved expected exact-current-head required checks succeeded"}
    except (RuntimeError, KeyError, TypeError, ValueError, AttributeError) as exc:
        error = str(exc) if isinstance(exc, Gate) else "malformed required check or identity evidence"
        return {**evidence, "state": "failed" if failed else "unknown", "pending": pending, "failures": failed,
                "observationError": error, "reason":
                ("required hosted checks failed: " + ", ".join(failed) + "; incomplete observation: " if failed else
                 "required hosted scope/evidence unavailable: ") + error}
