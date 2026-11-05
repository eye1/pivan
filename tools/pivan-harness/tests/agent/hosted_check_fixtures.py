"""Small source-pinned provider for control/primary-sync tests, never live GitHub."""
from urllib.parse import urlparse


def no_workflows(pr):
    """Compatibility fixture name; admission now uses a real provider contract.

    Empty caller rollups prove nothing. The independent REST fixture supplies a
    required check, exact pull/source, check details and suite binding instead.
    """
    rollup = pr.get("statusCheckRollup") or [{"name": "Fixture CI", "status": "completed", "conclusion": "success"}]
    names = [item.get("name") or item.get("context") or "test" for item in rollup]
    repository = urlparse(pr["url"]).path.strip("/").split("/pull/", 1)[0]
    repo = {"id": 99, "full_name": repository}
    checks = [{"id": i + 1, "name": name, "head_sha": pr["headRefOid"],
               "app": {"id": 1, "slug": "fixture-ci"}, "check_suite": {"id": 10},
               "status": item.get("status", "completed").lower(),
               "details_url": "https://ci.example.invalid/fixture",
               "conclusion": (item.get("conclusion") or item.get("state") or
                              ("success" if not item.get("status") else "")).lower() or None}
              for i, (name, item) in enumerate(zip(names, rollup))]

    def query(args):
        endpoint = args[1]
        if "/protection" in endpoint:
            return {"url": "https://api.github.com/fixture/protection", "required_status_checks": {
                "contexts": names, "checks": [{"context": name, "app_id": 1} for name in names]}}
        if "/rules/branches/" in endpoint:
            return []
        if "/branches/" in endpoint:
            return {"name": pr["baseRefName"], "protected": True}
        if "/pulls/" in endpoint:
            return {"number": pr["number"], "html_url": pr["url"], "state": "open",
                    "head": {"ref": pr["headRefName"], "sha": pr["headRefOid"], "repo": repo},
                    "base": {"ref": pr["baseRefName"], "repo": repo}}
        if "/git/trees/" in endpoint:
            return {"truncated": False, "tree": []}  # Old fixture file materialization only, never admission.
        if "/check-runs?" in endpoint:
            return {"total_count": len(checks), "check_runs": checks}
        if "/check-runs/" in endpoint:
            return next(check for check in checks if check["id"] == int(endpoint.rsplit("/", 1)[1]))
        if "/check-suites/" in endpoint:
            return {"id": 10, "head_sha": pr["headRefOid"], "app": {"id": 1, "slug": "fixture-ci"}}
        if "/statuses" in endpoint:
            return []
        raise AssertionError("unexpected provider query: " + endpoint)
    return query
