use super::*;

fn request() -> serde_json::Value {
    serde_json::json!({
        "requestId": "legacy-id", "epicId": "E0005", "epicPath": "/fixture/epics/E0005",
        "taskId": "T1609", "taskPath": "/fixture/epics/E0005/T1609-fixture",
        "kind": "base", "repository": {"label": null, "owner": "owner", "name": "app"},
        "workflow": {"name": "CI", "path": ".github/workflows/ci.yaml", "id": "7"},
        "requiredChecks": ["Harness", "Node"], "targetBranch": "main", "targetRef": "refs/heads/main",
        "requiredSha": "abc123", "pullRequest": null, "registeredAt": "2026-11-05T08:00:00Z",
        "state": "failed", "lastObservation": null, "opaque": {"failure": true},
        "enrollmentIdentity": {"version": 1, "repository": {"label": null, "owner": "owner", "name": "app"},
            "workflow": {"name": "CI", "path": null, "id": null}, "requiredChecks": ["Node"], "opaque": [true, null]}
    })
}

#[test]
fn enrollment_identity_roundtrips_without_losing_legacy_id_or_extensions() {
    let original = request();
    let parsed: KanbanRemoteCiRequest = serde_json::from_value(original.clone()).unwrap();
    let remote = KanbanRemoteCi {
        active_requests: vec![parsed.clone()],
        ..Default::default()
    };
    remote.validate_schema_v1().unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), original);
}

#[test]
fn retired_enrollment_identity_roundtrips_and_rejects_null_or_unknown_version() {
    let input = request();
    let receipt = serde_json::json!({
        "runId": 100, "attempt": 1, "runUrl": null, "repository": input["repository"],
        "workflow": input["workflow"], "branch": "main", "headSha": "abc123", "status": "completed",
        "conclusion": "success", "observedAt": "2026-11-05T08:00:00Z", "requestIds": ["legacy-id"],
        "epicId": "E0005", "taskId": "T1609", "checks": [], "enrollmentIdentity": input["enrollmentIdentity"]
    });
    let parsed: KanbanRemoteCiRunHistory = serde_json::from_value(receipt.clone()).unwrap();
    KanbanRemoteCi {
        run_history: vec![parsed.clone()],
        ..Default::default()
    }
    .validate_schema_v1()
    .unwrap();
    assert_eq!(serde_json::to_value(parsed).unwrap(), receipt);
    for value in [
        serde_json::Value::Null,
        serde_json::json!({"version": 2, "repository": input["repository"], "workflow": input["workflow"], "requiredChecks": []}),
    ] {
        let mut invalid = receipt.clone();
        invalid["enrollmentIdentity"] = value;
        if let Ok(parsed) = serde_json::from_value::<KanbanRemoteCiRunHistory>(invalid) {
            assert!(KanbanRemoteCi {
                run_history: vec![parsed],
                ..Default::default()
            }
            .validate_schema_v1()
            .is_err());
        }
    }
}

#[test]
fn enrollment_identity_rejects_null_shrinking_scope_and_conflicting_identity() {
    for (key, value) in [
        ("kind", serde_json::json!("feature")),
        ("requiredChecks", serde_json::json!([])),
        (
            "workflow",
            serde_json::json!({"name": "other", "path": null, "id": null}),
        ),
        (
            "repository",
            serde_json::json!({"label": null, "owner": "other", "name": "app"}),
        ),
        ("enrollmentIdentity", serde_json::Value::Null),
    ] {
        let mut bad = request();
        bad[key] = value;
        if let Ok(parsed) = serde_json::from_value::<KanbanRemoteCiRequest>(bad) {
            assert!(
                KanbanRemoteCi {
                    active_requests: vec![parsed],
                    ..Default::default()
                }
                .validate_schema_v1()
                .is_err(),
                "{key}"
            );
        }
    }
}
