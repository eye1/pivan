"""Bounded GitHub protected-branch observations, independent of checked merge."""
from __future__ import annotations

from datetime import datetime, timezone
import copy
import json
import re
import subprocess
import time
from urllib.parse import quote, urlencode

from branch_health_store import require

ADVERSE = {"failure", "timed_out", "action_required", "error", "startup_failure"}
PENDING = {"queued", "requested", "waiting", "pending", "in_progress"}
MAX_PAGES = 10
LATEST_PAGE_SIZE = 25  # Latest-only reads avoid transferring 100 obsolete executions.
MISSING = object()
GRACE_SECONDS = 300
RECENT_SECONDS = 7 * 86400
PROVIDER_ERRORS = (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.TimeoutExpired)


def repository_name(value):
    require(isinstance(value, str) and re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", value),
            "invalid GitHub enrollment repository")
    require(all(part not in {".", ".."} for part in value.split("/")), "invalid GitHub enrollment repository")
    return value.lower()


def instant(value):
    require(isinstance(value, str), "provider timestamp unavailable")
    parsed = datetime.fromisoformat(value.replace("Z", "+00:00"))
    require(parsed.utcoffset() is not None, "provider timestamp has no timezone")
    return parsed.timestamp()


class Provider:
    def __init__(self, query=None, *, batch_query=None):
        self.deadline = time.monotonic() + 150
        self.quantum = self.deadline
        self.work_deadline = self.deadline
        self.query = query
        self.batch_query = batch_query
        self.transport = None
        self.partial = None
        self.monitor = None  # Legacy full-reader opt-in; latest normal polling never uses detail caching.
        self.tip_overviews = {}  # Single-consumption, observation-local grouped first reads.

    def fresh_reader(self):
        reader = Provider(self.query, batch_query=self.batch_query)
        reader.deadline = self.deadline
        reader.work_deadline = self.deadline
        return reader

    def begin_repository(self):
        self.quantum = min(self.deadline, self.work_deadline, time.monotonic() + 45)

    def get(self, endpoint):
        remaining = min(self.deadline, self.quantum) - time.monotonic()
        require(remaining > 0, "branch-health provider budget exhausted; deferred to next sweep")
        if self.query is not None:
            return self.query(endpoint)
        result = subprocess.run(["gh", "api", "--hostname", "github.com", endpoint], text=True, capture_output=True,
                                timeout=min(30, remaining), check=False)
        require(result.returncode == 0, "GitHub observation unavailable: " + result.stderr.strip()[:500])
        return json.loads(result.stdout)

    def acquire(self, endpoints, *, latest=False):
        """Group only selected independent fresh reads, never cache across scopes."""
        remaining = min(self.deadline, self.quantum) - time.monotonic()
        require(remaining > 0, "branch-health provider budget exhausted; deferred to next sweep")
        if self.query is not None and self.batch_query is None:
            return {}  # Existing scalar fixture/consumer contract remains unchanged.
        try:
            if self.batch_query is not None:
                result = self.batch_query(endpoints)
            else:
                from branch_health_transport import RestBatch
                if self.transport is None:
                    self.transport = RestBatch()
                read = self.transport.read_latest if latest else self.transport.read
                result = read(endpoints, min(30, remaining))
            require(isinstance(result, dict) and set(result) == set(endpoints),
                    "fresh REST batch endpoint mapping incomplete")
            return result
        except PROVIDER_ERRORS as error:
            return {endpoint: ValueError(str(error)[:300]) for endpoint in endpoints}

    def acquired(self, endpoint, batch):
        value = batch.get(endpoint, MISSING)
        if isinstance(value, Exception):
            raise value
        return self.get(endpoint) if value is MISSING else value

    def pages(self, endpoint, key=None, *, first=MISSING):
        rows = []
        total = None
        for page in range(1, MAX_PAGES + 1):
            if page == 1 and first is not MISSING:
                if isinstance(first, Exception):
                    raise first
                value = first
            else:
                value = self.get(endpoint + ("&" if "?" in endpoint else "?")
                                 + f"per_page=100&page={page}")
            require(key is None or isinstance(value, dict), "provider pagination envelope unavailable")
            batch = value.get(key) if key else value
            require(isinstance(batch, list) and len(batch) <= 100
                    and all(isinstance(item, dict) for item in batch), "provider pagination shape unavailable")
            if key:
                require(type(value.get("total_count")) is int, "provider total count unavailable")
                if total is None:
                    total = value["total_count"]
                require(value["total_count"] == total, "provider pagination changed during observation")
            rows.extend(batch)
            ids = [item["id"] for item in rows if "id" in item]
            require(all(type(identity) is int and identity > 0 for identity in ids)
                    and len(ids) == len(set(ids)), "provider pagination duplicate or invalid identities")
            if total is not None and len(rows) == total:
                return rows
            if len(batch) < 100:
                require(total is None or total == len(rows), "provider pagination incomplete")
                return rows
        raise ValueError("provider pagination budget exceeded; observation incomplete")

    def repository(self, repository, expected_id):
        value = self.get(f"repos/{repository}")
        require(type(value.get("id")) is int and value["id"] > 0,
                "provider repository identity unavailable; retained evidence detached")
        require(expected_id is None or value["id"] == expected_id,
                "provider repository replaced; retained evidence detached")
        return value["id"], repository_name(value.get("full_name"))

    def protected_branches(self, repository):
        # GitHub's protected filter includes classic branch protection and rulesets.
        rows = self.pages(f"repos/{repository}/branches?protected=true")
        names = [row.get("name") for row in rows]
        require(all(isinstance(name, str) and name for name in names)
                and len(set(names)) == len(names)
                and all(row.get("protected") is True for row in rows),
                "protected branch discovery incomplete or contradictory")
        return names

    def definitions(self, repository):
        rows = self.pages(f"repos/{repository}/actions/workflows", "workflows")
        known = {"active", "deleted", "disabled_fork", "disabled_inactivity", "disabled_manually"}
        require(all(type(row.get("id")) is int and row["id"] > 0
                    and isinstance(row.get("name"), str) and row["name"].strip()
                    and self.definition_path(row.get("path")) and row.get("state") in known for row in rows),
                "Current workflow definitions unavailable")
        return {str(row["id"]): {key: row[key] for key in ("id", "name", "path", "state")} for row in rows}

    @staticmethod
    def definition_path(path):
        return bool(isinstance(path, str) and re.fullmatch(r"\.github/workflows/[^/\s]+\.ya?ml", path)
                    and not any(part in {".", ".."} for part in path.split("/")))

    def definition_refs(self, repository, refs, definitions):
        bound = {}
        known = {row["path"] for row in definitions.values()}
        for ref in sorted(refs):
            try:
                rows = self.get(f"repos/{repository}/contents/.github/workflows?ref={quote(ref, safe='')}")
            except ValueError as error:
                # A 404 alone cannot distinguish absence from permission/ref failure.
                # Successful parent listings can prove complete directory absence.
                if '404' not in str(error):
                    raise
                root = self.get(f"repos/{repository}/contents?ref={quote(ref, safe='')}")
                require(isinstance(root, list) and len(root) < 1000
                        and all(isinstance(item, dict) and isinstance(item.get('name'), str) and item['name']
                                and item.get('type') in {'file', 'dir', 'symlink', 'submodule'} for item in root)
                        and len({item['name'] for item in root}) == len(root),
                        'Protected-ref root inventory incomplete')
                github = [item for item in root if isinstance(item, dict) and item.get('name') == '.github']
                if not github:
                    bound[ref] = []
                    continue
                require(len(github) == 1 and github[0].get('type') == 'dir', 'Workflow parent is not a directory')
                parent = self.get(f"repos/{repository}/contents/.github?ref={quote(ref, safe='')}")
                require(isinstance(parent, list) and len(parent) < 1000
                        and all(isinstance(item, dict) and isinstance(item.get('name'), str) and item['name']
                                and item.get('type') in {'file', 'dir', 'symlink', 'submodule'} for item in parent)
                        and len({item['name'] for item in parent}) == len(parent)
                        and not any(item['name'] == 'workflows' for item in parent),
                        'Workflow directory unavailable despite protected-ref parent presence')
                bound[ref] = []
                continue
            require(isinstance(rows, list) and len(rows) < 1000
                    and all(isinstance(row, dict) and isinstance(row.get('path'), str)
                            and row['path'].rsplit('/', 1)[0] == '.github/workflows'
                            and row['path'].rsplit('/', 1)[1] not in {'', '.', '..'}
                            and row.get('type') in {'file', 'dir', 'symlink', 'submodule'} for row in rows)
                    and len({row['path'] for row in rows}) == len(rows),
                    'Protected-ref workflow directory inventory incomplete')
            workflows = [row for row in rows if row['path'].lower().endswith(('.yml', '.yaml'))]
            require(all(row['type'] == 'file' and self.definition_path(row['path'])
                        and row.get('submodule_git_url') is None and row.get('target') is None for row in workflows),
                    'Protected-ref workflow entry is not an ordinary supported definition file')
            paths = [row['path'] for row in workflows]
            require(len(paths) == len(set(paths)) and set(paths) <= known,
                    "Branch-only workflow path has no unambiguous current definition ID")
            bound[ref] = sorted(paths)
        return bound

    def latest_run(self, repository, provider_id, branch, definition, now, *, first=MISSING):
        """Empirical newest-first order explicitly accepted by T1678's operator.

        Validate each whole page before selection; this cannot detect an unseen
        out-of-order newer run. No historical drain or updated-at/rerun ranking.
        """
        endpoint = f"repos/{repository}/actions/workflows/{definition['id']}/runs?branch={quote(branch, safe='')}"
        total, seen, prior_number, prior_created, consumed = None, set(), None, None, 0
        for page in range(1, MAX_PAGES + 1):
            value = first if page == 1 and first is not MISSING else self.get(endpoint + f"&per_page={LATEST_PAGE_SIZE}&page={page}")
            if isinstance(value, Exception):
                raise value
            require(isinstance(value, dict) and type(value.get("total_count")) is int
                    and value["total_count"] >= 0 and isinstance(value.get("workflow_runs"), list),
                    "Latest workflow pagination envelope unavailable")
            rows = value["workflow_runs"]
            total = value["total_count"] if total is None else total
            require(value["total_count"] == total and len(rows) <= LATEST_PAGE_SIZE
                    and consumed + len(rows) <= total
                    and (len(rows) == LATEST_PAGE_SIZE or consumed + len(rows) == total),
                    "Latest workflow pagination incomplete or changed")
            eligible = []
            for run in rows:
                require(isinstance(run, dict) and type(run.get("id")) is int and run["id"] > 0
                        and run["id"] not in seen and run.get("workflow_id") == definition["id"]
                        and type(run.get("workflow_id")) is int and type(run.get("run_number")) is int
                        and run["run_number"] > 0, "Latest workflow run identity unavailable")
                seen.add(run["id"])
                created = instant(run.get("created_at"))
                require(created <= instant(now) and (prior_number is None or run["run_number"] < prior_number)
                        and (prior_created is None or created <= prior_created),
                        "Latest workflow observed creation order contradicted")
                prior_number, prior_created = run["run_number"], created
                identity = run.get("repository") or {}
                require(type(identity.get("id")) is int and identity["id"] == provider_id
                        and str(identity.get("full_name", "")).lower() == repository,
                        "Latest workflow repository identity changed; refresh required")
                event = run.get("event")
                require(isinstance(event, str) and re.fullmatch(r"[a-z][a-z0-9_]*", event),
                        "Latest workflow event identity unavailable")
                if event.startswith("pull_request"):
                    continue
                if eligible:
                    continue  # Obsolete run details are not current-result obligations.
                require(isinstance(run.get('head_branch'), str) and run['head_branch'],
                        'Latest workflow execution ref unavailable')
                if run['head_branch'] != branch:
                    continue
                head = run.get("head_repository")
                require(isinstance(head, dict) and type(head.get('id')) is int and head['id'] > 0
                        and isinstance(head.get('full_name'), str), 'Latest workflow head repository unavailable')
                head_name = repository_name(head['full_name'])
                require((head['id'] == provider_id) == (head_name == repository),
                        'Latest workflow head repository identity changed; refresh required')
                if head['id'] != provider_id:
                    continue  # Positively foreign/fork execution never supplies protected scope.
                eligible.append(run)
            consumed += len(rows)
            if eligible:
                selected = eligible[0]
                require(type(selected.get("run_attempt")) is int and selected["run_attempt"] > 0
                        and isinstance(selected.get("head_sha"), str) and re.fullmatch(r"[a-f0-9]{40}", selected["head_sha"])
                        and selected.get("path") == definition["path"]
                        and selected.get("html_url") == f"https://github.com/{repository}/actions/runs/{selected['id']}"
                        and instant(selected['created_at']) <= instant(selected.get("updated_at")) <= instant(now)
                        and isinstance(selected.get("status"), str)
                        and (selected.get("conclusion") is None or isinstance(selected["conclusion"], str)),
                        "Latest workflow execution/attempt binding unavailable; refresh required")
                return selected
            if consumed == total:
                return None
        raise ValueError("Latest eligible workflow pagination budget exceeded; unavailable")

    def tip(self, repository, branch):
        endpoint = f"repos/{repository}/branches/{quote(branch, safe='')}"
        try:
            value = self.acquired(endpoint, self.tip_overviews)
        finally:
            self.tip_overviews.pop(endpoint, None)  # Final tip rebind must actually be fresh.
        sha = (value.get("commit") or {}).get("sha")
        require(value.get("name") == branch and value.get("protected") is True
                and isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha),
                "protected branch tip unavailable/detached")
        return sha, value

    def requirements(self, repository, branch, detail, *, first=MISSING):
        if self.monitor is not None:
            cached = self.monitor.requirements(branch, detail)
            if cached is not None:
                return cached
        requirements = []
        protection = detail.get("protection")
        require(isinstance(protection, dict) and "required_status_checks" in protection,
                "classic protection summary unavailable; required monitoring scope is unknown")
        classic = protection.get("required_status_checks") or {}
        require(isinstance(classic, dict), "classic required monitoring scope is malformed")
        contexts, checks = classic.get("contexts", []), classic.get("checks", [])
        require(isinstance(contexts, list) and isinstance(checks, list)
                and all(isinstance(check, dict) and "app_id" in check for check in checks)
                and all(any(check.get("context") == context for check in checks) for context in contexts),
                "classic required context producer binding unavailable")
        for context in classic.get("contexts", []):
            requirements.append((context, None))
        for check in classic.get("checks", []):
            requirements.append((check["context"], None if check.get("app_id") == -1 else check.get("app_id")))
        # Active rules include inherited ruleset requirements. This is monitoring
        # discovery only, never acquisition/refresh of saved merge expectations.
        rules = self.pages(f"repos/{repository}/rules/branches/{quote(branch, safe='')}", first=first)
        require(isinstance(rules, list), "effective branch rules unavailable")
        for rule in rules:
            if rule.get("type") in {"workflows", "required_workflows"}:
                raise ValueError("ruleset workflow scope unavailable; no inferred passing health")
            if rule.get("type") == "required_status_checks":
                for check in rule["parameters"]["required_status_checks"]:
                    requirements.append((check["context"], check.get("integration_id")))
        require(all(isinstance(name, str) and name and (app is None or (type(app) is int and app > 0))
                    for name, app in requirements), "malformed required monitoring context")
        # Rich producer binding supersedes the same unbound classic context.
        result = sorted({(name, app) for name, app in requirements
                         if app is not None or not any(n == name and a is not None for n, a in requirements)},
                        key=lambda item: (item[0], item[1] or 0))
        if self.monitor is not None:
            self.monitor.remember_requirements(branch, detail, result)
        return result

    def run_identity(self, repository, branch, sha, run, context=None):
        require(type(run.get("id")) is int and run["id"] > 0
                and type(run.get("workflow_id")) is int and run["workflow_id"] > 0
                and type(run.get("run_attempt")) is int and run["run_attempt"] > 0
                and isinstance(sha, str) and re.fullmatch(r"[a-f0-9]{40}", sha)
                and run.get("head_sha") == sha and run.get("head_branch") == branch
                and run.get("event") == (context["event"] if context else "push")
                and str((run.get("repository") or {}).get("full_name", "")).lower() == repository
                and run.get("html_url", "").lower() == f"https://github.com/{repository}/actions/runs/{run['id']}"
                and isinstance(run.get("path"), str) and run["path"].startswith(".github/workflows/"),
                "workflow run identity incomplete or mismatched")
        instant(run["created_at"])
        if self.monitor is not None:
            self.monitor.bind_run(repository, run)
        return run

    def workflow(self, repository, branch, sha, run, *, previous=None, cold=False, context=None):
        self.run_identity(repository, branch, sha, run, context)
        if self.monitor is not None and self.monitor.reusable(run, previous):
            return copy.deepcopy(previous)
        prefix = f"repos/{repository}/actions/runs/{run['id']}"
        batch = {}
        def rebind():
            rebound = self.acquired(prefix, batch)
            self.run_identity(repository, branch, sha, rebound, context)
            if context:
                from branch_health_events import run_context
                require(run_context(repository, rebound) == context, "workflow event context changed during observation")
            require(all(rebound.get(key) == run.get(key) for key in
                        ("id", "run_attempt", "status", "conclusion", "workflow_id", "path", "created_at", "updated_at")),
                    "workflow attempt changed during observation")
        reusable_timestamp = False
        if isinstance(run.get("updated_at"), str):
            try:
                reusable_timestamp = instant(run["created_at"]) <= instant(run["updated_at"]) <= time.time()
            except ValueError:
                pass  # Unknown immutable-detail identity is a fresh read, never a cache hit.
        # Independent full readers retain their healthy immutable-detail opt-in.
        # A refused monitor proof must not fall through to that weaker opt-in.
        reusable = (self.monitor is None and cold and previous and previous.get("state") == "passed"
                and previous.get("scope") == f"workflow:{run['workflow_id']}"
                and previous.get("url") == run["html_url"]
                and type(previous.get("runId")) is int and type(previous.get("attempt")) is int
                and run.get("status") == "completed" and run.get("conclusion") == "success"
                and reusable_timestamp
                and all(previous.get(saved) == run.get(raw) for saved, raw in
                    (("runId", "id"), ("attempt", "run_attempt"), ("path", "path"),
                     ("createdAt", "created_at"), ("updatedAt", "updated_at")))
                and previous.get("revision") == sha and isinstance(previous.get("checks"), list) and previous["checks"]
                and all(isinstance(job, dict) and job.get("status") == "completed"
                        and job.get("conclusion") in {"success", "skipped"}
                        and isinstance(job.get("url"), str)
                        and re.fullmatch(re.escape(run["html_url"]) + r"/job/[1-9][0-9]*", job["url"])
                        for job in previous["checks"])
                and len({job["url"] for job in previous["checks"]}) == len(previous["checks"]))
        workflow_endpoint = f"repos/{repository}/actions/workflows/{run['workflow_id']}"
        jobs_endpoint = prefix + f"/attempts/{run['run_attempt']}/jobs"
        first_jobs = jobs_endpoint + "?per_page=100&page=1"
        # Final run rebind follows job acquisition, including all pages. Do not
        # prefetch it with page one of a possibly paginated jobs connection.
        workflow_known = self.monitor is not None and self.monitor.workflow(run)
        endpoints = ([] if workflow_known else [workflow_endpoint]) + [prefix if reusable else first_jobs]
        batch = self.acquire(endpoints)
        if not workflow_known:
            workflow = self.acquired(workflow_endpoint, batch)
            require(workflow.get("id") == run["workflow_id"] and workflow.get("path") == run["path"],
                    "canonical provider workflow identity mismatch")
            if self.monitor is not None:
                self.monitor.remember_workflow(run)
        if reusable:
            rebind()
            reused = copy.deepcopy(previous)
            reused["name"] = run.get("name") or run["path"]
            return reused
        jobs = self.pages(jobs_endpoint, "jobs", first=batch.get(first_jobs, MISSING))
        identifiers = [job.get("id") for job in jobs]
        require(all(type(item) is int and item > 0 for item in identifiers)
                and len(set(identifiers)) == len(identifiers), "workflow jobs duplicate or incomplete")
        require(all(job.get("run_id") == run["id"] and job.get("head_sha") == sha
                    and job.get("run_attempt") == run["run_attempt"]
                    and job.get("html_url", "").lower() == run["html_url"].lower() + f"/job/{job['id']}"
                    for job in jobs),
                "workflow attempt jobs mismatched")
        rebind()
        adverse = run.get("conclusion") in ADVERSE or any(job.get("conclusion") in ADVERSE for job in jobs)
        if adverse:
            state = "failed"
        elif run.get("status") in PENDING:
            state = "pending"
        elif (run.get("status") == "completed" and run.get("conclusion") == "success" and jobs
              and all(job.get("status") == "completed" and job.get("conclusion") in {"success", "skipped"}
                      for job in jobs)):
            state = "passed"
        else:
            state = "unavailable"
        result = {"scope": f"workflow:{run['workflow_id']}", "name": run.get("name") or run["path"],
                "path": run["path"], "state": state, "revision": sha, "runId": run["id"],
                "attempt": run["run_attempt"], "createdAt": run["created_at"], "updatedAt": run.get("updated_at"), "url": run["html_url"],
                "checks": [{"name": job.get("name"), "status": job.get("status"),
                            "conclusion": job.get("conclusion"), "url": job.get("html_url")} for job in jobs]}
        if self.monitor is not None:
            self.monitor.remember(run, result)
        return result

    def adverse_siblings(self, repository, branch, sha, previous, manifests):
        """Incomplete discovery cannot erase a positively bound adverse sibling."""
        outcomes = {}
        for value in manifests:
            if not isinstance(value, dict):
                continue
            rows, total = value.get("workflow_runs"), value.get("total_count")
            if not (isinstance(rows, list) and len(rows) <= 100 and type(total) is int and total >= len(rows)
                    and all(isinstance(row, dict) for row in rows)):
                continue
            ids = [row.get("id") for row in rows]
            if not (all(type(item) is int and item > 0 for item in ids) and len(set(ids)) == len(ids)):
                continue
            for row in rows:
                if row.get("conclusion") not in ADVERSE or row.get("head_sha") != sha:
                    continue
                try:
                    self.run_identity(repository, branch, sha, row)
                except PROVIDER_ERRORS:
                    continue  # A sibling from another ref/event/repository is not evidence.
                scope = f"workflow:{row['workflow_id']}"
                known = previous.get("outcomes", {}).get(scope, {})
                if known.get("runId") == row["id"] and row["run_attempt"] < known.get("attempt", 1):
                    continue
                if (known.get("runId") and known["runId"] != row["id"] and known.get("createdAt")
                        and instant(row["created_at"]) <= instant(known["createdAt"])):
                    continue
                old = outcomes.get(scope)
                if old and (instant(old["createdAt"]) > instant(row["created_at"]) or
                        (old["createdAt"] == row["created_at"] and
                         (old["runId"] != row["id"] or old["attempt"] >= row["run_attempt"]))):
                    continue
                outcomes[scope] = {"scope": scope, "state": "failed", "revision": sha,
                    "runId": row["id"], "attempt": row["run_attempt"], "createdAt": row["created_at"],
                    "path": row["path"], "name": row.get("name") or row["path"], "url": row["html_url"],
                    "reason": "Fresh adverse manifest retained; scoped discovery/details incomplete"}
        return outcomes

    def observe(self, repository, branch, previous, now):
        self.partial = None
        sha, detail = self.tip(repository, branch)
        first_seen = (previous.get("firstSeen") or now) if previous.get("revision") == sha else now
        rules_endpoint = f"repos/{repository}/rules/branches/{quote(branch, safe='')}"
        runs_endpoint = f"repos/{repository}/actions/runs?" + urlencode(
            {"branch": branch, "head_sha": sha, "event": "push"})
        cutoff = datetime.fromtimestamp(instant(now) - RECENT_SECONDS, timezone.utc).isoformat()
        recent_endpoint = f"repos/{repository}/actions/runs?" + urlencode(
            {"branch": branch, "event": "push", "created": ">=" + cutoff})
        checks_endpoint = f"repos/{repository}/commits/{sha}/check-runs?filter=latest"
        statuses_endpoint = f"repos/{repository}/commits/{sha}/statuses"
        cached_requirements = self.monitor.requirements(branch, detail) if self.monitor is not None else None
        endpoints = ([rules_endpoint] if cached_requirements is None else []) + [runs_endpoint, recent_endpoint]
        classic = (detail.get("protection") or {}).get("required_status_checks") or {}
        if cached_requirements or isinstance(classic, dict) and (classic.get("contexts") or classic.get("checks")):
            endpoints.extend([checks_endpoint, statuses_endpoint])
        def first_page(endpoint):
            return endpoint + ("&" if "?" in endpoint else "?") + "per_page=100&page=1"
        batch = self.acquire([first_page(endpoint) for endpoint in endpoints])
        def pages(endpoint, key=None):
            return self.pages(endpoint, key, first=batch.get(first_page(endpoint), MISSING))
        errors = []
        try:
            requirements = self.requirements(repository, branch, detail,
                first=batch.get(first_page(rules_endpoint), MISSING))
        except PROVIDER_ERRORS as error:
            # A sibling requirement refusal must not discard already acquired
            # adverse manifests. Unknown requirements still prevent Passed.
            requirements = []
            errors.append(str(error))
        try:
            rows = pages(runs_endpoint, "workflow_runs")
        except PROVIDER_ERRORS:
            self.partial = {"repository": repository, "branch": branch, "revision": sha,
                "firstSeen": first_seen, "outcomes": self.adverse_siblings(repository, branch, sha, previous,
                    [batch.get(first_page(endpoint)) for endpoint in (runs_endpoint, recent_endpoint)])}
            raise
        latest = {}
        for row in rows:
            if row.get("event") in {"schedule", "workflow_dispatch", "pull_request", "pull_request_target"}:
                continue
            if row.get("event") != "push":
                errors.append("Automatic workflow event has unproven branch-change scope: " + str(row.get("event")))
                continue
            self.run_identity(repository, branch, sha, row)
            key = row["workflow_id"]
            old = latest.get(key)
            if old is None or instant(row["created_at"]) > instant(old["created_at"]):
                latest[key] = row
            elif instant(row["created_at"]) == instant(old["created_at"]) and row["id"] != old["id"]:
                raise ValueError("workflow run chronology ambiguous")
        for key, current in latest.items():
            known = previous.get("outcomes", {}).get(f"workflow:{key}", {})
            if known.get("revision") != sha or not known.get("runId") or not known.get("createdAt"):
                continue
            if known["runId"] == current["id"]:
                require(current["run_attempt"] >= known.get("attempt", 1), "Stale provider workflow attempt")
            else:
                require(instant(current["created_at"]) > instant(known["createdAt"]),
                        "Stale or ambiguously ordered provider workflow manifest")
        outcomes = {}
        self.partial = {"repository": repository, "branch": branch, "revision": sha,
                        "firstSeen": first_seen, "outcomes": outcomes}
        cold = previous.get("state") == "passed" and not previous.get("failures")
        for key, row in latest.items():
            try:
                outcomes[f"workflow:{key}"] = self.workflow(repository, branch, sha, row,
                    previous=previous.get("outcomes", {}).get(f"workflow:{key}"), cold=cold)
            except PROVIDER_ERRORS as error:
                # The bound provider manifest may already contain a real adverse
                # result. Incomplete jobs/rebinding cannot erase that observation.
                errors.append(str(error))
                outcomes[f"workflow:{key}"] = {"scope": f"workflow:{key}", "path": row["path"],
                    "state": "failed" if row.get("conclusion") in ADVERSE else "unavailable",
                    "revision": sha, "runId": row["id"], "attempt": row["run_attempt"],
                    "createdAt": row["created_at"], "url": row["html_url"], "reason": str(error)[:500]}
        # A workflow that failed on a recently included branch revision must not
        # disappear merely because a different workflow ran at the current tip.
        try:
            recent = pages(recent_endpoint, "workflow_runs")
        except PROVIDER_ERRORS as error:
            recent = []
            errors.append(str(error))
        historical, prior_failures = {}, {}
        for candidate in recent:
            if candidate.get("conclusion") not in ADVERSE or candidate.get("head_sha") == sha:
                continue
            old_sha = candidate.get("head_sha")
            self.run_identity(repository, branch, old_sha, candidate)
            require(self.includes(repository, old_sha, sha),
                    "Recent adverse revision is not included; branch order unavailable")
            scope = f"workflow:{candidate['workflow_id']}"
            old = historical.get(scope)
            if old is None or instant(candidate["created_at"]) > instant(old["created_at"]):
                historical[scope] = candidate
                if self.monitor is None:
                    prior_failures[scope] = self.workflow(repository, branch, old_sha, candidate)
        # All adverse manifests still receive identity/ancestry validation above.
        # Monitoring acquires only the newest-per-scope detail the reducer consumes,
        # independent of provider ordering; overwritten payloads have no durable owner.
        # Independent full readers retain their original fresh-detail/refusal behavior.
        if self.monitor is not None:
            for scope, candidate in historical.items():
                prior = self.monitor.historical_outcome(candidate, previous)
                prior_failures[scope] = self.workflow(repository, branch, candidate['head_sha'], candidate, previous=prior)
        # A past passing optional workflow is not proof it applies to this
        # change (path filters/configuration can differ). Do not turn historical
        # positives into a perpetual inventory. Actual unresolved failures do
        # require same-scope recovery; required contexts are discovered separately.
        expected = {key: row.get("path") for key, row in previous.get("failures", {}).items()
                    if key.startswith("workflow:")}
        expected.update({key: row.get("path") for key, row in prior_failures.items()})
        missing = set(expected) - set(outcomes)
        for scope in missing:
            outcomes[scope] = {"scope": scope, "path": expected[scope], "state": "pending"
                               if instant(now) - instant(first_seen) < GRACE_SECONDS else "unavailable",
                               "revision": sha, "reason": "Expected branch-change workflow has no current revision result"}
        if requirements:
            checks = pages(checks_endpoint, "check_runs")
            statuses = pages(statuses_endpoint)
            for context, app in requirements:
                candidates = [check for check in checks if check.get("name") == context
                              and (app is None or (check.get("app") or {}).get("id") == app)]
                candidates += [status for status in statuses if status.get("context") == context] if app is None else []
                scope = f"required:{context}:{app}"
                if len(candidates) == 1:
                    check = candidates[0]
                    conclusion = check.get("conclusion") or check.get("state")
                    if check.get("head_sha") is not None:
                        require(check["head_sha"] == sha, "required result revision mismatch")
                    binding = None
                    if (check.get("app") or {}).get("slug") == "github-actions":
                        bound = [(result, job) for result in outcomes.values() for job in result.get("checks", [])
                                 if job.get("url") == check.get("html_url")]
                        require(len(bound) == 1 and bound[0][1].get("conclusion") == conclusion,
                                "required Actions check does not bind the current push-run attempt")
                        binding = bound[0][0]
                    state = ("failed" if conclusion in ADVERSE else "passed" if conclusion == "success"
                             else "pending" if check.get("status") in PENDING or conclusion == "pending"
                             else "unavailable")
                    outcomes[scope] = {"scope": scope, "name": context, "state": state, "revision": sha,
                                       "url": check.get("html_url") or check.get("target_url"),
                                       "createdAt": check.get("started_at") or check.get("created_at"),
                                       "checkId": check.get("id"), "conclusion": conclusion}
                    if binding:
                        outcomes[scope].update({key: binding[key] for key in ("runId", "attempt", "createdAt")})
                else:
                    outcomes[scope] = {"scope": scope, "name": context, "state": "pending"
                                       if not candidates and instant(now) - instant(first_seen) < GRACE_SECONDS
                                       else "unavailable", "revision": sha,
                                       "reason": "Required result missing or ambiguous"}
        if not outcomes:
            outcomes["no-proof"] = {"scope": "no-proof", "revision": sha,
                                    "state": "pending" if instant(now) - instant(first_seen) < GRACE_SECONDS
                                    else "unavailable", "reason": "No applicable branch-change CI proof"}
        try:
            require(self.tip(repository, branch)[0] == sha, "branch tip changed during observation")
        except PROVIDER_ERRORS as error:
            errors.append(str(error))
        return {"revision": sha, "firstSeen": first_seen, "outcomes": outcomes,
                "priorFailures": prior_failures, "error": "; ".join(errors)[:500] if errors else None}

    def includes(self, repository, older, newer):
        if older == newer:
            return True
        value = self.get(f"repos/{repository}/compare/{older}...{newer}")
        return (value.get("status") in {"ahead", "identical"}
                and (value.get("merge_base_commit") or {}).get("sha") == older)
