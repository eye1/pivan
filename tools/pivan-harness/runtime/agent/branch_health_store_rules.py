from __future__ import annotations

import json
import re


def require(condition, message):
    if not condition:
        raise ValueError(message)

def outcome(value):
    return (isinstance(value, dict) and isinstance(value.get("state"), str)
            and value["state"] in {"passed", "pending", "failed", "unavailable"}
            and isinstance(value.get("scope"), str) and bool(value["scope"])
            and bool(re.fullmatch(r"[a-f0-9]{40}", str(value.get("revision", "")))))

def outcomes(value, state=None, expected_revision=None):
    return (isinstance(value, dict) and all(outcome(item) and item["scope"] == scope
            and (state is None or item["state"] == state)
            and (expected_revision is None or item["revision"] == expected_revision) for scope, item in value.items()))

def validate(value, workspace):
    require(isinstance(value, dict) and type(value.get("schemaVersion")) is int and value["schemaVersion"] in {1, 2},
            "unsupported branch-health store version; retain original state")
    require(value.get("workspace") == str(workspace), "branch-health workspace identity mismatch")
    require(type(value.get("generation")) is int and value["generation"] >= 0,
            "invalid branch-health generation")
    for name in ("repositories", "tasks"):
        require(isinstance(value.get(name), dict), "invalid branch-health " + name)
    require(all(type(value.get(key, 0)) is int and value.get(key, 0) >= 0 for key in ("cursor", "taskCursor", "seedCursor")),
            "invalid branch-health continuation cursor")
    require(type(value.get("referenceCursor", 0)) is int and value.get("referenceCursor", 0) >= 0
            and isinstance(value.get("taskReferences", {}), dict), "invalid task reference continuation")
    require(type(value.get("selectionIncomplete", False)) is bool, "invalid repository selection completeness")
    errors = value.get("taskReferenceErrors", {})
    require(isinstance(errors, dict) and len(errors) <= 10000 and all(
        isinstance(path, str) and re.fullmatch(r"epics/E[0-9]{4,}-[^/]+/T[0-9]{4,}-[^/]+", path)
        and isinstance(error, str) and 0 < len(error) <= 300 for path, error in errors.items()),
        "invalid task reference errors")
    for reference in value.get("taskReferences", {}).values():
        require(isinstance(reference, dict) and isinstance(reference.get("taskPath"), str)
                and reference.get("status") in {"🟡 Not started", "🟡 In progress", "🔴 Blocked", "🔵 Proposed", "✅ Done", "❌ Cancelled"}
                and (reference.get("closedAt") is None or isinstance(reference["closedAt"], str))
                and isinstance(reference.get("repositories"), list)
                and all(isinstance(pair, list) and len(pair) == 2 and isinstance(pair[0], str)
                        and (pair[1] is None or isinstance(pair[1], str)) for pair in reference["repositories"]),
                "invalid task reference facts")
    seen_aliases = set(value["repositories"])
    for key, repo in value["repositories"].items():
        require(isinstance(repo, dict) and repo.get("repository") == key
                and isinstance(repo.get("branches"), dict)
                and (repo.get("providerId") is None or (type(repo["providerId"]) is int and repo["providerId"] > 0))
                and type(repo.get("cursor", 0)) is int and repo.get("cursor", 0) >= 0, "invalid branch-health repository")
        event_scope = repo.get("eventScope")
        require(all(type(repo.get(key, 0)) is int and repo.get(key, 0) >= 0
                    for key in ("eventScopeCursor", "contextCursor", "recoveryCursor"))
                and type(repo.get("eventPage", 1)) is int and 1 <= repo.get("eventPage", 1) <= 10
                and (event_scope is None or (isinstance(event_scope, list) and len(event_scope) == 2
                     and all(isinstance(item, str) and item for item in event_scope))),
                "invalid protected event continuation")
        aliases = repo.get("aliases", [])
        require(isinstance(aliases, list) and all(isinstance(alias, str)
                and re.fullmatch(r"[a-z0-9_.-]+/[a-z0-9_.-]+", alias)
                and all(part not in {".", ".."} for part in alias.split("/")) for alias in aliases)
                and len(aliases) == len(set(aliases)) and not seen_aliases.intersection(aliases),
                "invalid or contradictory branch-health repository aliases")
        seen_aliases.update(aliases)
        eligibility = repo.get("eligibility")
        require(eligibility is None or (isinstance(eligibility, dict) and eligibility.get("state") in {"active", "inactive", "unknown"}
                and isinstance(eligibility.get("checkedAt"), str) and isinstance(eligibility.get("references"), list)
                and all(isinstance(ref, dict) and isinstance(ref.get("taskPath"), str)
                        and isinstance(ref.get("status"), str) and (ref.get("closedAt") is None or isinstance(ref["closedAt"], str))
                        for ref in eligibility["references"])), "invalid task eligibility")
        require(isinstance(repo.get("contexts", {}), dict), "invalid event contexts")
        for branch, row in [*repo["branches"].items(), *repo.get("contexts", {}).items()]:
            event = branch in repo.get("contexts", {})
            require(not event or (isinstance(row.get("context"), dict) and isinstance(row.get("current", True), bool)
                    and type(row["context"].get("workflowId")) is int and row["context"]["workflowId"] > 0
                    and all(isinstance(row["context"].get(field), str) and row["context"][field] for field in ("event", "ref"))
                    and (row["context"].get("pr") is None or (type(row["context"]["pr"]) is int and row["context"]["pr"] > 0))
                    and json.dumps([row["context"][field] for field in ("workflowId", "event", "ref", "pr")], separators=(",", ":")) == branch),
                    "invalid independent event context")
            require(isinstance(row, dict) and (event or row.get("branch") == branch) and row.get("repository") == key
                    and isinstance(row.get("state"), str) and row["state"] in {"pending", "passed", "failed", "unavailable", "not-configured"}
                    and (row.get("revision") is None or bool(re.fullmatch(r"[a-f0-9]{40}", str(row["revision"]))))
                    and (row["state"] not in {"passed", "failed"} or isinstance(row.get("revision"), str))
                    and outcomes(row.get("failures"), "failed")
                    and ("outcomes" not in row or outcomes(row["outcomes"], expected_revision=row.get("revision")))
                    and ("settled" not in row or outcomes(row["settled"], "passed"))
                    and isinstance(row.get("history"), list) and all(outcome(item) for item in row["history"]),
                    "invalid branch-health branch")
            require(not (event and row.get("current") is False and row["failures"]), "unresolved event cannot be excluded from current scope")
            require(row["state"] != "not-configured" or (not event and not row["failures"] and not row.get("outcomes")
                    and not row.get("error") and isinstance(row.get("configuration"), dict)
                    and row["configuration"].get("hostedCi") is False and row["configuration"].get("repository") == key
                    and row["configuration"].get("base") == branch), "invalid no-CI scope")
            require(row["state"] != "passed" or (row.get("outcomes") and not row["failures"]
                    and not row.get("error") and outcomes(row["outcomes"], "passed", row["revision"])),
                    "passing branch has no complete applicable proof")
    for name, repo in value['repositories'].items():
        latest = repo.get('latestResults')
        if latest is None:
            continue
        require(isinstance(latest, dict) and set(latest) == {'schemaVersion', 'refs', 'rows', 'notConfigured', 'checkedAt'}
                and type(latest['schemaVersion']) is int and latest['schemaVersion'] == 1
                and isinstance(latest['checkedAt'], str) and isinstance(latest['refs'], list)
                and len(latest['refs']) <= 64 and all(isinstance(ref, str) and ref for ref in latest['refs'])
                and len(latest['refs']) == len(set(latest['refs'])) and isinstance(latest['rows'], dict)
                and len(latest['rows']) <= 256 and isinstance(latest['notConfigured'], dict)
                and set(latest['notConfigured']) <= set(latest['refs']), 'invalid private latest-result map')
        contexts = {}
        for key, entry in latest['rows'].items():
            require(isinstance(entry, dict) and set(entry) == {'runNumber', 'conclusion', 'row'}
                    and type(entry['runNumber']) is int and entry['runNumber'] > 0
                    and (entry['conclusion'] is None or isinstance(entry['conclusion'], str)),
                    'invalid private latest execution chronology')
            row = entry['row']
            require(isinstance(row, dict) and isinstance(row.get('context'), dict), 'invalid latest row')
            context = row['context']
            workflow, ref = context.get('workflowId'), context.get('ref')
            scope = f'workflow:{workflow}'
            require(key == json.dumps([workflow, ref], separators=(',', ':')) and ref in latest['refs']
                    and row.get('current') is True and context.get('pr') is None
                    and isinstance(context.get('event'), str) and not context['event'].startswith('pull_request')
                    and row.get('branch') == ref and isinstance(row.get('outcomes'), dict)
                    and set(row['outcomes']) == {scope} and row.get('history') == []
                    and set(row.get('failures', {})) <= {scope}
                    and isinstance(row.get('checkedAt'), str), 'invalid latest workflow/ref projection')
            item = row['outcomes'][scope]
            require(type(item.get('runId')) is int and item['runId'] > 0
                    and type(item.get('attempt')) is int and item['attempt'] > 0
                    and item.get('url') in {f'https://github.com/{identity}/actions/runs/{item["runId"]}'
                                            for identity in [name, *repo.get('aliases', [])]}
                    and isinstance(item.get('name'), str) and item['name'].strip()
                    and isinstance(item.get('path'), str) and item['path'].startswith('.github/workflows/'),
                    'invalid latest outcome identity')
            contexts[json.dumps([context.get(field) for field in ('workflowId', 'event', 'ref', 'pr')], separators=(',', ':'))] = row
        anchors = {ref: {'repository': name, 'branch': ref, 'state': 'unavailable', 'revision': None,
                         'current': False, 'outcomes': {}, 'failures': {}, 'history': []} for ref in latest['refs']}
        for ref, configuration in latest['notConfigured'].items():
            anchors[ref].update(state='not-configured', configuration=configuration)
        validate({'schemaVersion': 2, 'workspace': str(workspace), 'generation': 0, 'tasks': {},
                  'repositories': {name: {'repository': name, 'branches': anchors, 'contexts': contexts}}}, workspace)
    for task in value["tasks"].values():
        require(isinstance(task, dict) and isinstance(task.get("taskPath"), str)
                and isinstance(task.get("repository"), str) and task["repository"] in value["repositories"]
                and (task.get("pr") is None or (type(task["pr"]) is int and task["pr"] > 0))
                and all(task.get(key) is None or isinstance(task[key], str) for key in ("prUrl", "base", "revision", "diagnostic"))
                and ("kind" not in task or (isinstance(task["kind"], str)
                     and task["kind"] in {"delivery", "requested-revision"})), "invalid branch-health task association")
        result = task.get("result")
        require(result is None or (isinstance(result, dict) and isinstance(result.get("state"), str) and result["state"] in {"passed", "failed"}
                and isinstance(result.get("checkedAt"), str)
                and bool(re.fullmatch(r"[a-f0-9]{40}", str(result.get("revision", ""))))
                and bool(re.fullmatch(r"[a-f0-9]{40}", str(result.get("deliveredRevision", ""))))
                and isinstance(result.get("relation"), str) and result["relation"] in {"exact", "later-included-recovery"}
                and bool(result.get("outcomes"))
                and outcomes(result["outcomes"], "passed" if result["state"] == "passed" else None,
                             result["revision"])), "invalid branch-health task result")
    return value

def same_directory(recorded, current):
    return (isinstance(recorded, list) and len(recorded) == 2
            and all(type(item) is int and item >= 0 for item in recorded)
            and recorded[1] == current[1])
