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
                raw["repositories"][0]["branches"]["main"]["outcomes"]["workflow:1"]["revision"] =
                    Value::String("b".repeat(40))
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
    row["configuration"] = serde_json::json!({"hostedCi": false, "repository": "other/source", "base": "main", "checks": [], "origin": "provider-discovered"});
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
    assert!(!snapshot.summary.contains("provider-discovered"));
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
