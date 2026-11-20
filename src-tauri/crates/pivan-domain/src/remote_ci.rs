//! Remote evidence projection, not merge authorization.
use serde::{Deserialize, Serialize};
use serde_json::Value;
const CONCURRENT_KANBAN_OVERWRITE_MARKER: &str =
    "refusing to overwrite concurrently changed kanban.json:";
#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorStartRequest {
    pub workspace_root: String,
    pub interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RemoteCiMonitorSnapshot {
    pub checked_at: String,
    pub workspace_root: String,
    pub state: String,
    pub summary: String,
    pub active: u64,
    pub resolved: u64,
    pub failed: u64,
    pub unavailable: u64,
    pub merge_pending: u64,
    pub changed_tasks: u64,
    pub raw: Value,
    pub error: Option<String>,
}

#[derive(Debug)]
pub enum RemoteCiMonitorObservation {
    Snapshot(RemoteCiMonitorSnapshot),
    SuppressedTransient {
        checked_at: String,
        workspace_root: String,
        error: String,
    },
}

pub fn unavailable_snapshot(
    workspace_root: String,
    checked_at: String,
    error: String,
) -> RemoteCiMonitorSnapshot {
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root,
        state: "unavailable".to_string(),
        summary: "Remote CI observation unavailable".to_string(),
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 1,
        merge_pending: 0,
        changed_tasks: 0,
        raw: Value::Null,
        error: Some(error),
    }
}

pub fn value_u64(raw: &Value, key: &str) -> u64 {
    raw.get(key).and_then(Value::as_u64).unwrap_or(0)
}

pub fn is_exact_concurrent_kanban_overwrite_error(message: &str) -> bool {
    let Some(marker_index) = message.find(CONCURRENT_KANBAN_OVERWRITE_MARKER) else {
        return false;
    };
    let path = message[marker_index + CONCURRENT_KANBAN_OVERWRITE_MARKER.len()..]
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .trim();

    !path.is_empty() && (path == "kanban.json" || path.ends_with("/kanban.json"))
}

fn valid_revision(value: &Value) -> bool {
    value.as_str().is_some_and(|text| {
        text.len() == 40
            && text
                .bytes()
                .all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte))
    })
}

fn valid_outcomes(value: &Value, revision: Option<&str>, state: Option<&str>) -> bool {
    value.as_object().is_some_and(|items| {
        items.iter().all(|(scope, item)| {
            !scope.is_empty()
                && item["scope"].as_str() == Some(scope.as_str())
                && valid_revision(&item["revision"])
                && revision.is_none_or(|sha| item["revision"].as_str() == Some(sha))
                && matches!(
                    item["state"].as_str(),
                    Some("passed" | "pending" | "failed" | "unavailable")
                )
                && state.is_none_or(|expected| item["state"].as_str() == Some(expected))
                && (item["url"].is_null() || item["url"].as_str().is_some())
        })
    })
}

fn current_branch_row(row: &Value) -> bool {
    row["current"] != false && row["detached"] != true && row["state"] != "not-configured"
}

fn current_context_row(row: &Value, branches: &serde_json::Map<String, Value>) -> bool {
    let context = &row["context"];
    row["current"] != false
        && context["pr"].is_null()
        && context["event"]
            .as_str()
            .is_some_and(|event| !event.starts_with("pull_request"))
        && context["ref"]
            .as_str()
            .and_then(|name| branches.get(name))
            .is_some_and(|anchor| {
                anchor["detached"] != true
                    && anchor["state"] != "not-configured"
                    && (context["event"] != "push" || anchor["current"] == false)
            })
}

/// Versioned observation DTO validation, never a merge or lifecycle gate.
pub fn valid_branch_health(raw: &Value) -> bool {
    let (Some(repositories), Some(tasks)) =
        (raw["repositories"].as_array(), raw["tasks"].as_array())
    else {
        return false;
    };
    if raw["schemaVersion"].as_u64() != Some(2)
        || raw["workspace"].as_str().is_none()
        || raw["checkedAt"].as_str().is_none()
        || !(raw["error"].is_null() || raw["error"].as_str().is_some())
        || !raw["selectionIncomplete"].is_boolean()
    {
        return false;
    }
    let (mut branches_count, mut attention, mut pending, mut unavailable) = (0, 0, 0, 0);
    unavailable += u64::from(raw["selectionIncomplete"] == true);
    let (mut active_repositories, mut retained, mut not_configured) = (0, 0, 0);
    let mut names = std::collections::HashSet::new();
    for repo in repositories {
        let (Some(name), Some(branches)) =
            (repo["repository"].as_str(), repo["branches"].as_object())
        else {
            return false;
        };
        if !names.insert(name)
            || !(repo["error"].is_null() || repo["error"].as_str().is_some())
            || repo.get("aliases").is_some_and(|aliases| {
                !aliases.as_array().is_some_and(|items| {
                    items.iter().all(|item| {
                        item.as_str().is_some_and(|text| {
                            let parts: Vec<_> = text.split('/').collect();
                            parts.len() == 2
                                && parts.iter().all(|part| {
                                    !part.is_empty()
                                        && !matches!(*part, "." | "..")
                                        && part.bytes().all(|c| {
                                            c.is_ascii_alphanumeric()
                                                || matches!(c, b'_' | b'-' | b'.')
                                        })
                                })
                        })
                    })
                })
            })
        {
            return false;
        }
        let (Some(contexts), Some(references)) = (
            repo["contexts"].as_object(),
            repo["eligibility"]["references"].as_array(),
        ) else {
            return false;
        };
        let active = repo["eligibility"]["state"] == "active";
        if !matches!(
            repo["eligibility"]["state"].as_str(),
            Some("active" | "inactive" | "unknown")
        ) || repo["eligibility"]["checkedAt"].as_str().is_none()
            || !references.iter().all(|reference| {
                reference["taskPath"].as_str().is_some()
                    && reference["status"].as_str().is_some()
                    && (reference["closedAt"].is_null() || reference["closedAt"].as_str().is_some())
            })
        {
            return false;
        }
        let monitored = repo["error"].as_str().is_some_and(|text| !text.is_empty())
            || repo["eventError"]
                .as_str()
                .is_some_and(|text| !text.is_empty())
            || (branches.is_empty() && repo["discoveredAt"].as_str().is_none())
            || branches.values().any(current_branch_row)
            || contexts
                .values()
                .any(|row| current_context_row(row, branches));
        let latest_projection = branches.values().any(|row| row["current"] == false);
        let mut winners = std::collections::HashSet::new();
        active_repositories += u64::from(active && monitored);
        unavailable += u64::from(repo["eligibility"]["state"] == "unknown");
        unavailable += u64::from(
            active
                && ["error", "eventError"]
                    .iter()
                    .any(|field| repo[field].as_str().is_some_and(|text| !text.is_empty())),
        );
        for (branch, row) in branches.iter().chain(contexts.iter()) {
            let event = contexts.contains_key(branch);
            if event {
                let context = &row["context"];
                let key = serde_json::json!([
                    context["workflowId"],
                    context["event"],
                    context["ref"],
                    context["pr"]
                ])
                .to_string();
                if key != *branch
                    || context["workflowId"].as_u64().is_none_or(|id| id == 0)
                    || context["event"].as_str().is_none_or(str::is_empty)
                    || context["ref"].as_str().is_none_or(str::is_empty)
                    || !(context["pr"].is_null() || context["pr"].as_u64().is_some_and(|id| id > 0))
                {
                    return false;
                }
            }
            if (!event && row["branch"].as_str() != Some(branch.as_str()))
                || row["repository"].as_str() != Some(name)
                || !matches!(
                    row["state"].as_str(),
                    Some("passed" | "pending" | "failed" | "unavailable" | "not-configured")
                )
                || !(row["revision"].is_null() || valid_revision(&row["revision"]))
                || !valid_outcomes(&row["failures"], None, Some("failed"))
                || row
                    .get("outcomes")
                    .is_some_and(|items| !valid_outcomes(items, row["revision"].as_str(), None))
            {
                return false;
            }
            let Some(failures) = row["failures"].as_object() else {
                return false;
            };
            if row["state"] == "passed"
                && (!valid_revision(&row["revision"])
                    || !failures.is_empty()
                    || !row["error"].is_null()
                    || !row["outcomes"]
                        .as_object()
                        .is_some_and(|items| !items.is_empty())
                    || !valid_outcomes(&row["outcomes"], row["revision"].as_str(), Some("passed")))
            {
                return false;
            }
            if row["state"] == "not-configured"
                && (event
                    || !failures.is_empty()
                    || !row["outcomes"]
                        .as_object()
                        .is_some_and(|items| items.is_empty())
                    || !row["error"].is_null()
                    || row["configuration"]["hostedCi"] != false
                    || row["configuration"]["repository"].as_str() != Some(name)
                    || row["configuration"]["base"].as_str() != Some(branch)
                    || !matches!(
                        row["configuration"]["origin"].as_str(),
                        Some("operator-declared" | "provider-discovered")
                    )
                    || !row["configuration"]["checks"]
                        .as_array()
                        .is_some_and(|checks| checks.is_empty()))
            {
                return false;
            }
            if row.get("current").is_some_and(|value| !value.is_boolean())
                || (event && row["current"] == false && !failures.is_empty())
                || (!event
                    && row["current"] == false
                    && (!row["revision"].is_null()
                        || !failures.is_empty()
                        || !matches!(
                            row["state"].as_str(),
                            Some("unavailable" | "not-configured")
                        )
                        || !row["outcomes"]
                            .as_object()
                            .is_some_and(|items| items.is_empty())
                        || !row["history"]
                            .as_array()
                            .is_some_and(|items| items.is_empty())))
            {
                return false;
            }
            if event && latest_projection {
                let context = &row["context"];
                let Some(workflow) = context["workflowId"].as_u64() else {
                    return false;
                };
                let Some(reference) = context["ref"].as_str() else {
                    return false;
                };
                let scope = format!("workflow:{workflow}");
                let item = &row["outcomes"][&scope];
                if row["current"] != true
                    || row["branch"] != context["ref"]
                    || !current_context_row(row, branches)
                    || !branches
                        .get(reference)
                        .is_some_and(|anchor| anchor["current"] == false)
                    || !winners.insert((workflow, reference))
                    || !row["outcomes"]
                        .as_object()
                        .is_some_and(|items| items.len() == 1 && items.contains_key(&scope))
                    || !row["history"]
                        .as_array()
                        .is_some_and(|items| items.is_empty())
                    || item["runId"].as_u64().is_none_or(|id| id == 0)
                    || item["attempt"].as_u64().is_none_or(|attempt| attempt == 0)
                    || !std::iter::once(name)
                        .chain(
                            repo["aliases"]
                                .as_array()
                                .into_iter()
                                .flatten()
                                .filter_map(Value::as_str),
                        )
                        .any(|identity| {
                            item["url"].as_str()
                                == Some(
                                    format!(
                                        "https://github.com/{identity}/actions/runs/{}",
                                        item["runId"]
                                    )
                                    .as_str(),
                                )
                        })
                {
                    return false;
                }
            }
            if active && row["state"] == "not-configured" {
                not_configured += 1;
            }
            let current = if event {
                current_context_row(row, branches)
            } else {
                current_branch_row(row)
            };
            if !active || !monitored {
                retained += u64::from(!failures.is_empty());
            } else if current {
                branches_count += 1;
                attention += u64::from(!failures.is_empty() || row["state"] == "failed");
                pending += u64::from(row["state"] == "pending");
                unavailable += u64::from(row["state"] == "unavailable");
            }
        }
    }
    let expected = [
        ("enrolledRepositories", repositories.len() as u64),
        ("activeRepositories", active_repositories),
        ("retained", retained),
        ("notConfigured", not_configured),
        ("branches", branches_count),
        ("attention", attention),
        ("pending", pending),
        ("unavailable", unavailable),
    ];
    expected
        .iter()
        .all(|(key, count)| raw["summary"][key].as_u64() == Some(*count))
        && tasks.iter().all(|task| {
            task["taskPath"].as_str().is_some()
                && task["repository"].as_str().is_some()
                && (task["result"].is_null()
                    || (matches!(task["result"]["state"].as_str(), Some("passed" | "failed"))
                        && valid_revision(&task["result"]["revision"])
                        && valid_revision(&task["result"]["deliveredRevision"])
                        && task["result"]["checkedAt"].as_str().is_some()
                        && task["result"]["outcomes"]
                            .as_object()
                            .is_some_and(|items| !items.is_empty())
                        && valid_outcomes(
                            &task["result"]["outcomes"],
                            task["result"]["revision"].as_str(),
                            if task["result"]["state"] == "passed" {
                                Some("passed")
                            } else {
                                None
                            },
                        )))
        })
}

pub fn snapshot_from_raw(
    request: RemoteCiMonitorStartRequest,
    checked_at: String,
    raw: Value,
) -> RemoteCiMonitorSnapshot {
    if !valid_branch_health(&raw)
        || raw.get("workspace").and_then(Value::as_str) != Some(request.workspace_root.as_str())
    {
        return unavailable_snapshot(
            request.workspace_root,
            checked_at,
            "Unsupported protected-branch health contract; use matching app and helper".into(),
        );
    }
    let summary = &raw["summary"];
    let repositories = value_u64(summary, "activeRepositories");
    let branches = value_u64(summary, "branches");
    let attention = value_u64(summary, "attention");
    let unavailable = value_u64(summary, "unavailable");
    let pending = value_u64(summary, "pending");
    let error = raw.get("error").and_then(Value::as_str).map(str::to_owned);
    let state = if attention > 0 {
        "failed"
    } else if error.is_some() || unavailable > 0 {
        "unavailable"
    } else if repositories == 0 || branches == 0 {
        "unknown"
    } else if pending > 0 {
        "pending"
    } else {
        "passed"
    };
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root: request.workspace_root,
        state: state.to_string(),
        summary: format!("Remote CI: {repositories} repositories, {branches} contexts, {attention} need attention, {pending} pending, {unavailable} unavailable"),
        // Deprecated wire slots stay zero for old readers. Branch counts live
        // only in the explicit versioned payload, never masquerade as tasks.
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 0,
        merge_pending: 0,
        changed_tasks: 0,
        raw,
        error,
    }
}

#[cfg(test)]
mod recovered_alarm_tests {
    use super::*;

    fn current_health() -> Value {
        let revision = "a".repeat(40);
        serde_json::json!({"schemaVersion": 2, "selectionIncomplete": false, "workspace": "/fixture", "checkedAt": "2026-11-05T20:00:00Z",
        "error": null, "tasks": [], "summary": {"enrolledRepositories": 1, "branches": 1,
            "attention": 0, "pending": 0, "unavailable": 0, "activeRepositories": 1, "retained": 0, "notConfigured": 0},
        "repositories": [{"repository": "example/source", "error": null, "contexts": {},
        "eligibility": {"state": "active", "checkedAt": "2026-11-05T20:00:00Z", "references": []}, "branches": {"main": {
            "repository": "example/source", "branch": "main", "revision": revision,
            "state": "passed", "error": null, "failures": {},
            "outcomes": {"workflow:1": {"scope": "workflow:1", "revision": revision, "state": "passed"}}
        }}}]})
    }

    #[test]
    fn latest_projection_has_one_single_revision_winner_per_workflow_ref() {
        let mut raw = current_health();
        let mut row = raw["repositories"][0]["branches"]["main"].clone();
        row["context"] =
            serde_json::json!({"workflowId": 1, "event": "push", "ref": "main", "pr": null});
        row["current"] = Value::from(true);
        row["history"] = serde_json::json!([]);
        row["outcomes"]["workflow:1"]["runId"] = Value::from(10);
        row["outcomes"]["workflow:1"]["attempt"] = Value::from(1);
        row["outcomes"]["workflow:1"]["url"] =
            Value::from("https://github.com/example/source/actions/runs/10");
        let key = serde_json::json!([1, "push", "main", null]).to_string();
        raw["repositories"][0]["contexts"][&key] = row.clone();
        raw["repositories"][0]["branches"]["main"] = serde_json::json!({"repository":"example/source", "branch":"main",
            "current":false,"revision":null,"state":"unavailable","error":null,"outcomes":{},"failures":{},"history":[]});
        assert!(valid_branch_health(&raw));
        row["context"]["event"] = Value::from("schedule");
        raw["repositories"][0]["contexts"]
            [serde_json::json!([1, "schedule", "main", null]).to_string()] = row;
        raw["summary"]["branches"] = Value::from(2);
        assert!(
            !valid_branch_health(&raw),
            "duplicate latest winner cannot hide behind another trigger"
        );
    }

    #[test]
    fn current_positive_requires_actual_scoped_observations_and_consistent_summary() {
        let original = current_health();
        assert!(valid_branch_health(&original));
        for change in ["empty", "wrong-revision", "wrong-summary"] {
            let mut raw = original.clone();
            match change {
                "empty" => {
                    raw["repositories"][0]["branches"]["main"]["outcomes"] = serde_json::json!({})
                }
                "wrong-revision" => {
                    raw["repositories"][0]["branches"]["main"]["outcomes"]["workflow:1"]
                        ["revision"] = Value::String("b".repeat(40))
                }
                _ => raw["summary"]["branches"] = Value::from(2),
            }
            assert!(!valid_branch_health(&raw), "{change}");
        }
    }

    #[test]
    fn inactive_404_is_not_current_unavailable_and_old_participants_refuse() {
        let mut raw = current_health();
        raw["repositories"][0]["eligibility"]["state"] = Value::from("inactive");
        raw["repositories"][0]["error"] = Value::from("old HTTP 404");
        raw["summary"]["activeRepositories"] = Value::from(0);
        raw["summary"]["branches"] = Value::from(0);
        assert!(valid_branch_health(&raw));
        raw["schemaVersion"] = Value::from(1);
        assert!(!valid_branch_health(&raw));
    }

    #[test]
    fn explicit_no_ci_is_neutral_but_never_hides_actual_failure() {
        let mut raw = current_health();
        let row = &mut raw["repositories"][0]["branches"]["main"];
        row["state"] = Value::from("not-configured");
        row["outcomes"] = serde_json::json!({});
        row["configuration"] = serde_json::json!({"hostedCi": false, "repository": "example/source", "base": "main", "checks": [], "origin": "operator-declared"});
        raw["summary"]["notConfigured"] = Value::from(1);
        raw["summary"]["activeRepositories"] = Value::from(0);
        raw["summary"]["branches"] = Value::from(0);
        assert!(valid_branch_health(&raw));
        let mut discovered = raw.clone();
        discovered["repositories"][0]["branches"]["main"]["configuration"]["origin"] =
            Value::from("provider-discovered");
        assert!(valid_branch_health(&discovered));
        for fault in [
            "missing-origin",
            "unknown-origin",
            "missing-checks",
            "nonempty-checks",
            "wrong-checks",
        ] {
            let mut invalid = raw.clone();
            let config = invalid["repositories"][0]["branches"]["main"]["configuration"]
                .as_object_mut()
                .unwrap();
            match fault {
                "missing-origin" => {
                    config.remove("origin");
                }
                "unknown-origin" => {
                    config.insert("origin".into(), Value::from("unknown"));
                }
                "missing-checks" => {
                    config.remove("checks");
                }
                "nonempty-checks" => {
                    config.insert(
                        "checks".into(),
                        serde_json::json!([{"context": "CI", "appId": 1}]),
                    );
                }
                _ => {
                    config.insert("checks".into(), Value::from(false));
                }
            }
            assert!(!valid_branch_health(&invalid), "{fault}");
        }
        let snapshot = snapshot_from_raw(
            RemoteCiMonitorStartRequest {
                workspace_root: "/fixture".into(),
                interval_ms: None,
            },
            "2026-11-05T20:00:00Z".into(),
            raw.clone(),
        );
        assert_eq!(snapshot.state, "unknown");
        assert!(snapshot
            .summary
            .starts_with("Remote CI: 0 repositories, 0 contexts"));
        raw["repositories"][0]["branches"]["main"]["failures"] = serde_json::json!({"workflow:1": {"scope": "workflow:1", "state": "failed", "revision": "a".repeat(40)}});
        assert!(!valid_branch_health(&raw));
    }

    #[test]
    fn initial_selection_gap_is_not_empty_or_complete_healthy_evidence() {
        let mut raw = current_health();
        raw.as_object_mut().unwrap().remove("selectionIncomplete");
        assert!(!valid_branch_health(&raw)); // An old producer cannot imply complete coverage.
        raw["selectionIncomplete"] = Value::from(true);
        raw["summary"]["unavailable"] = Value::from(1);
        assert!(valid_branch_health(&raw));
        let snapshot = snapshot_from_raw(
            RemoteCiMonitorStartRequest {
                workspace_root: "/fixture".into(),
                interval_ms: None,
            },
            "2026-11-05T20:00:00Z".into(),
            raw.clone(),
        );
        assert_eq!(snapshot.state, "unavailable");
        assert_eq!(
            snapshot.raw["repositories"][0]["branches"]["main"]["state"],
            "passed"
        );
        raw["summary"]["unavailable"] = Value::from(0);
        assert!(!valid_branch_health(&raw));
        raw["selectionIncomplete"] = Value::from("unknown");
        assert!(!valid_branch_health(&raw));
    }

    #[test]
    fn omitted_no_ci_count_cannot_hide_a_genuinely_passed_monitored_scope() {
        let mut raw = current_health();
        let mut configured = raw["repositories"][0].clone();
        configured["repository"] = Value::from("other/source");
        let row = &mut configured["branches"]["main"];
        row["repository"] = Value::from("other/source");
        row["state"] = Value::from("not-configured");
        row["outcomes"] = serde_json::json!({});
        row["configuration"] = serde_json::json!({"hostedCi": false, "repository": "other/source", "base": "main", "checks": [], "origin": "operator-declared"});
        raw["repositories"].as_array_mut().unwrap().push(configured);
        raw["summary"]["enrolledRepositories"] = Value::from(2);
        raw["summary"]["notConfigured"] = Value::from(1);
        let snapshot = snapshot_from_raw(
            RemoteCiMonitorStartRequest {
                workspace_root: "/fixture".into(),
                interval_ms: None,
            },
            "2026-11-05T20:00:00Z".into(),
            raw,
        );
        assert_eq!(snapshot.state, "passed", "{snapshot:?}");
        assert!(snapshot
            .summary
            .starts_with("Remote CI: 1 repositories, 1 contexts"));
        assert!(!snapshot.summary.contains("operator-declared"));
    }

    #[test]
    fn legacy_task_counts_cannot_be_mistaken_for_branch_health() {
        let raw: Value = serde_json::from_str(r#"{"active": 3, "failed": 2, "unavailable": 1, "items": [{
            "path": "/fixture/epics/E9999/T1460/kanban.json", "failed": 2,
            "requestDiagnostics": [
                {"requestId": "original", "category": "historical-cancellation", "reason": "proof unavailable"},
                {"requestId": "other", "category": "executable-failure"}
            ]
        }]}"#).unwrap();
        let snapshot = snapshot_from_raw(
            RemoteCiMonitorStartRequest {
                workspace_root: "/fixture".into(),
                interval_ms: None,
            },
            "2026-10-30T12:00:00Z".into(),
            raw.clone(),
        );
        assert_eq!(snapshot.state, "unavailable");
        assert_eq!((snapshot.active, snapshot.failed), (0, 0));
        assert!(snapshot.error.unwrap().contains("matching app and helper"));
    }
}
