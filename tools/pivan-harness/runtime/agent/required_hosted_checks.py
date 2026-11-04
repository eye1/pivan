"""Fresh merge-only GitHub requirements; never alarm/history or publication proof.

Supported declared coverage is the reviewed Pivan push workflow/classifier. Other
workflow topologies refuse until supported, rather than guessing from rollup names.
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
    result = {}
    for item in raw["tree"]:
        if (not isinstance(item, dict) or not item.get("path") or not item.get("sha")
                or item.get("type") not in {"tree", "blob", "commit"} or item["path"] in result):
            refuse("malformed repository input tree")
        if item["type"] != "tree":
            result[item["path"]] = item["sha"]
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


def declared_coverage(query, repository, pr, inputs, pending, failed):
    prefix = "repos/" + repository
    workflows = {path for path in inputs if path.startswith(".github/workflows/") and path.endswith((".yml", ".yaml"))}
    if not workflows:
        return {"notApplicable": ["complete current-head tree declares no hosted workflows"], "checks": []}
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
    paths = sorted(path for path in old.keys() | inputs.keys() if old.get(path) != inputs.get(path))
    classification = coverage._classifier.classify_paths(paths)
    expected = {"Classify changed paths"}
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
    if fresh.get("status") != "completed":
        pending.append("CI (current attempt pending)")
        return {"checks": sorted(expected), "run": run["id"], "attempt": run["run_attempt"], "notApplicable": []}
    if fresh.get("conclusion") != "success":
        failed.append("CI (" + str(fresh.get("conclusion")) + ")")
    jobs = pages(query, f"{prefix}/actions/runs/{run['id']}/jobs?filter=latest", "jobs")
    for job in jobs:
        if (job.get("run_id") != run["id"] or job.get("head_sha") != pr["headRefOid"]
                or not job.get("name") or type(job.get("run_attempt")) is not int
                or not 1 <= job["run_attempt"] <= run["run_attempt"]):
            refuse("mixed workflow job/head/attempt evidence")
    for name in sorted(expected):
        check_result([job for job in jobs if job.get("name") == name], name, pending, failed)
    settled = query(["api", f"{prefix}/actions/runs/{run['id']}"])
    if (not isinstance(settled, dict) or any(settled.get(field) != fresh.get(field) for field in
            ("id", "head_sha", "head_branch", "event", "path", "run_attempt", "repository", "status", "conclusion"))):
        refuse("current workflow attempt changed during job discovery")
    # N/A is classification/topology evidence, never a synthetic successful job.
    inactive = sorted((set(coverage.DOMAINS) | {"Scaffold ownership", "Release-note fragments"}) - expected)
    return {"checks": sorted(expected), "run": run["id"], "attempt": run["run_attempt"], "notApplicable": inactive}


def evaluate(query, repository, pr):
    """Return success/pending/failed/unknown plus ordinary diagnostic facts."""
    pending, failed = [], []
    try:
        prefix = "repos/" + repository
        requirements = provider_requirements(query, prefix, pr["baseRefName"])
        head = pr["headRefOid"]
        inputs = tree(query, prefix, head)
        evidence = declared_coverage(query, repository, pr, inputs, pending, failed)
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
                    name in evidence.get("notApplicable", []) and evidence.get("run")
                    and len(matches) == 1 and matches[0].get("status") == "completed"
                    and matches[0].get("conclusion") == "skipped"
                    and (matches[0].get("app") or {}).get("slug") == "github-actions"
                    and str(matches[0].get("details_url") or "").startswith(
                        f"https://github.com/{repository}/actions/runs/{evidence['run']}/job/")
                )
                if not declared_na:
                    check_result(matches, name, pending, failed)
        evidence["providerRequired"] = sorted(name for name, _ in requirements)
        if failed:
            return {**evidence, "state": "failed", "reason": "required hosted checks failed: " + ", ".join(failed)}
        if pending:
            return {**evidence, "state": "pending", "reason": "required status checks pending: " + ", ".join(pending)}
        return {**evidence, "state": "success", "reason": "all applicable exact-current-head required hosted checks succeeded"}
    except (RuntimeError, KeyError, TypeError, ValueError) as exc:
        return {"state": "unknown", "reason": "required hosted scope/evidence unavailable: " + str(exc)}
