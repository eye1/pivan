from __future__ import annotations

from datetime import datetime
import json
import re
import subprocess
import time
from urllib.parse import quote

from branch_health_store import require

ADVERSE = {"failure", "timed_out", "action_required", "error", "startup_failure"}
PENDING = {"queued", "requested", "waiting", "pending", "in_progress"}
MAX_PAGES = 10
LATEST_PAGE_SIZE = 25
MISSING = object()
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
        self.query = query
        self.batch_query = batch_query
        self.transport = None

    def begin_repository(self):
        self.quantum = min(self.deadline, time.monotonic() + 45)

    def get(self, endpoint):
        remaining = min(self.deadline, self.quantum) - time.monotonic()
        require(remaining > 0, "branch-health provider budget exhausted; deferred to next sweep")
        if self.query is not None:
            return self.query(endpoint)
        result = subprocess.run(["gh", "api", "--hostname", "github.com", endpoint], text=True, capture_output=True,
                                timeout=min(30, remaining), check=False)
        require(result.returncode == 0, "GitHub observation unavailable: " + result.stderr.strip()[:500])
        return json.loads(result.stdout)

    def acquire_latest(self, endpoints):
        remaining = min(self.deadline, self.quantum) - time.monotonic()
        require(remaining > 0, "branch-health provider budget exhausted; deferred to next sweep")
        if self.query is not None and self.batch_query is None:
            return {}
        try:
            if self.batch_query is not None:
                result = self.batch_query(endpoints)
            else:
                from branch_health_transport import RestBatch
                if self.transport is None:
                    self.transport = RestBatch()
                result = self.transport.read_latest(endpoints, min(30, remaining))
            require(isinstance(result, dict) and set(result) == set(endpoints),
                    "fresh REST batch endpoint mapping incomplete")
            return result
        except PROVIDER_ERRORS as error:
            return {endpoint: ValueError(str(error)[:300]) for endpoint in endpoints}

    def pages(self, endpoint, key=None):
        rows = []
        total = None
        for page in range(1, MAX_PAGES + 1):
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
                    continue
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
                    continue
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

    def require_protected_tip(self, repository, branch):
        endpoint = f"repos/{repository}/branches/{quote(branch, safe='')}"
        value = self.get(endpoint)
        sha = (value.get("commit") or {}).get("sha")
        require(value.get("name") == branch and value.get("protected") is True
                and isinstance(sha, str) and re.fullmatch(r"[0-9a-f]{40}", sha),
                "protected branch tip unavailable/detached")
