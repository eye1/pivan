from __future__ import annotations

import copy

from branch_health_events import context_key, current_contexts, monitored


def project_latest(repo):
    latest = repo.pop('latestResults', None)
    if latest is None:
        refs = [name for name, row in repo['branches'].items() if not row.get('detached')]
        latest = {'refs': refs, 'rows': {}, 'notConfigured': {}}
        if repo.get('eligibility', {}).get('state') == 'active':
            repo['error'] = repo.get('error') or 'Latest workflow executions not observed yet'
    repo['branches'] = {ref: {'repository': repo['repository'], 'branch': ref, 'state': 'unavailable',
                             'current': False, 'revision': None, 'outcomes': {}, 'failures': {}, 'history': [],
                             'error': None} for ref in latest['refs']}
    for ref, configuration in latest['notConfigured'].items():
        repo['branches'][ref].update(state='not-configured', configuration=configuration)
    repo['contexts'] = {context_key(entry['row']['context']): entry['row'] for entry in latest['rows'].values()}
    repo.pop('monitorMetadata', None)
    repo.pop('eventError', None)
    return repo


def snapshot(value, now, error=None):
    repositories = copy.deepcopy(list(value["repositories"].values()))
    for repo in repositories:
        repo.setdefault("contexts", {})
        repo.setdefault("eligibility", {"state": "unknown", "checkedAt": now, "references": []})
        project_latest(repo)
    eligible = [repo for repo in repositories if repo.get("eligibility", {}).get("state") == "active"]
    active = [repo for repo in eligible if monitored(repo)]
    branches = [row for repo in active for row in current_contexts(repo)]
    retained = [row for repo in repositories if repo not in active
                for row in [*repo["branches"].values(), *repo.get("contexts", {}).values()] if row["failures"]]
    return {"schemaVersion": 2, "workspace": value["workspace"], "checkedAt": now,
            "repositories": repositories, "tasks": list(value["tasks"].values()),
            "diagnostics": value.get("referenceDiagnostics", []) + value.get("seedDiagnostics", []), "error": error,
            "selectionIncomplete": value.get("selectionIncomplete", False),
            "summary": {"enrolledRepositories": len(repositories), "activeRepositories": len(active),
                        "retained": len(retained), "notConfigured": sum(row["state"] == "not-configured" for repo in eligible for row in repo["branches"].values()),
                        "branches": len(branches),
                        "attention": sum(bool(row["failures"]) or row["state"] == "failed" for row in branches),
                        "pending": sum(row["state"] == "pending" for row in branches),
                        "unavailable": int(value.get("selectionIncomplete", False)) + sum(row["state"] == "unavailable" for row in branches)
                                       + sum(bool(repo.get("error") or repo.get("eventError")) for repo in active)
                                       + sum(repo.get("eligibility", {}).get("state") == "unknown" for repo in repositories)}}
