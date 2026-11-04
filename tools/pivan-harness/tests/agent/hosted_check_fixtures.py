"""Small explicit provider for control/primary-sync tests, not live GitHub."""
def no_workflows(pr):
    rollup = pr.get("statusCheckRollup") or []
    names = [item.get("name") or item.get("context") or "test" for item in rollup]
    def query(args):
        endpoint = args[1]
        if "/protection" in endpoint:
            return {"url": "https://api.github.com/fixture/protection", "required_status_checks": {"contexts": names}}
        if "/rules/branches/" in endpoint:
            return []
        if "/branches/" in endpoint:
            return {"name": pr["baseRefName"], "protected": True}
        if "/git/trees/" in endpoint:
            return {"truncated": False, "tree": []}
        if "/check-runs" in endpoint:
            checks = [{"id": i + 1, "name": name, "head_sha": pr["headRefOid"], "app": {"id": 1},
                       "status": item.get("status", "completed").lower(),
                       "conclusion": item.get("conclusion", item.get("state", "success")).lower() if (item.get("conclusion") or item.get("state")) else None}
                      for i, (name, item) in enumerate(zip(names, rollup))]
            return {"total_count": len(checks), "check_runs": checks}
        if "/statuses" in endpoint:
            return []
        raise AssertionError("unexpected provider query: " + endpoint)
    return query
