use super::*;

fn canonical_kanban(repositories: serde_json::Value) -> String {
    let mut value: serde_json::Value = serde_json::from_str(
        r#"{
          "schemaVersion": 1,
          "classification": {"workType": "test", "area": "kanban"},
          "modeType": "Dispatcher-managed",
          "autonomyLevel": "A3",
          "ownerSession": null,
          "lastUpdated": "2026-06-05T10:15:00Z",
          "allowedActions": [],
          "forbiddenActions": [],
          "timeBudget": null,
          "stopConditions": [],
          "lanePersona": null,
          "hitlGates": {"qaManualSmoke": false, "reviewPr": false},
          "currentLane": "Review/PR",
          "substate": "PR open",
          "returnCount": 0,
          "targetReturnLane": null,
          "repositories": [],
          "guardrails": [],
          "handoffNextAction": "Review PRs.",
          "handoffResumePrompt": null,
          "handoffEvidence": null,
          "transitions": [{"at":"2026-06-05T10:15:00Z","fromLane":"Coding","toLane":"Review/PR","reason":"PRs opened"}],
          "pushback": null,
          "scheduler": {
            "runState":"running","runId":"run-1","attempt":1,"controller":"gui",
            "taskPath":"/ws/task","version":"v1","piSession":"session-1",
            "piSessionName":null,"piSessionPath":null,"continuationOf":null,
            "executionModel":null,"sessionCostUsd":0.5,
            "started":"2026-06-05T10:15:00Z","deadline":null,
            "lastHeartbeat":"2026-06-05T10:15:00Z","pauseRequested":false,
            "stopRequested":null,"stopReason":null,"lastOutcome":"running"
          },
          "warnings": [],
          "historicalExecutionEvidence": []
        }"#,
    )
    .unwrap();
    value["repositories"] = repositories;
    value.to_string()
}

#[test]
fn test_deserializes_schema_v1_multi_repo_multi_pr_shape() {
    let content = canonical_kanban(serde_json::json!([
        {
            "name": "pivan-workspace",
            "baseBranch": "main",
            "featureBranch": "task/t0542",
            "deployTarget": null,
            "pullRequests": [{
                "number": 120,
                "url": "https://github.com/example-org/pivan-workspace/pull/120",
                "state": "open",
                "ci": "pending",
                "taskLink": "epics/E0007/T0542/checklist.md"
            }]
        },
        {
            "name": "repohub-gui",
            "baseBranch": "main",
            "featureBranch": "e0007-t0542",
            "deployTarget": null,
            "pullRequests": [
                {
                    "number": 410,
                    "url": "https://github.com/example-org/repohub-gui/pull/410",
                    "state": "open",
                    "ci": "passed",
                    "taskLink": "epics/E0007/T0542/checklist.md"
                },
                {
                    "number": 411,
                    "url": "https://github.com/example-org/repohub-gui/pull/411",
                    "state": "merged",
                    "ci": "passed",
                    "taskLink": null
                }
            ]
        }
    ]));

    let metadata: KanbanMetadata = serde_json::from_str(&content).unwrap();
    assert_eq!(metadata.schema_version, 1);
    assert!(metadata.remote_ci.is_none());
    assert!(!metadata.hitl_gates.as_ref().unwrap().deploy_release);
    assert_eq!(metadata.repositories.len(), 2);
    assert_eq!(metadata.repositories[1].pull_requests.len(), 2);
    assert_eq!(metadata.repositories[1].pull_requests[0].number, Some(410));
    assert_eq!(
        metadata.repositories[1].pull_requests[0].url.as_deref(),
        Some("https://github.com/example-org/repohub-gui/pull/410")
    );
    assert_eq!(
        metadata.scheduler.as_ref().unwrap().pause_requested,
        Some(false)
    );
    assert_eq!(
        metadata.transitions[0].reason.as_deref(),
        Some("PRs opened")
    );
}

#[test]
fn test_deserializes_remote_ci_run_history_without_warning() {
    let mut value: serde_json::Value =
        serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
    value["currentLane"] = serde_json::json!("Done");
    value["substate"] = serde_json::json!("Complete");
    value["remoteCi"] = serde_json::json!({
        "activeRequests": [],
        "runHistory": [{
            "runId": 29922158119_u64,
            "attempt": null,
            "runUrl": "https://github.com/example-org/repohub-gui/actions/runs/29922158119",
            "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
            "workflow": {"name": "CI", "path": null, "id": null},
            "branch": "main",
            "headSha": "1277ede51175e94d87ad10ca95aec2a1c599ff88",
            "status": "completed",
            "conclusion": "success",
            "observedAt": "2026-07-22T13:09:16Z",
            "requestIds": ["E0007-T0684-example-org-repohub-gui-base-bb17f70a7ac4b53a"],
            "epicId": "E0007",
            "taskId": "T0684",
            "checks": [{
                "name": "Classify changed paths",
                "status": "completed",
                "conclusion": "success",
                "detailsUrl": "https://github.com/example-org/repohub-gui/actions/runs/29922158119/job/88930064053"
            }]
        }]
    });

    let metadata = parse_kanban_metadata(&value.to_string());
    assert!(metadata.read_warnings.is_empty());
    let remote_ci = metadata.remote_ci.as_ref().unwrap();
    assert!(remote_ci.active_requests.is_empty());
    assert_eq!(remote_ci.run_history.len(), 1);
    assert_eq!(remote_ci.run_history[0].task_id, "T0684");
}

#[test]
fn test_deserializes_remote_ci_active_request() {
    let mut value: serde_json::Value =
        serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
    value["remoteCi"] = serde_json::json!({
        "activeRequests": [{
            "requestId": "E0007-T0687-example-org-repohub-gui-feature-abc123",
            "epicId": "E0007",
            "epicPath": "epics/E0007-repohub-gui",
            "taskId": "T0687",
            "taskPath": "epics/E0007-repohub-gui/T0687-accept-remote-ci-backend-kanban-metadata",
            "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
            "kind": "feature",
            "workflow": {"name": "CI", "path": null, "id": null},
            "requiredChecks": ["Rust Tests"],
            "targetBranch": "main",
            "targetRef": "refs/heads/t0687-accept-remote-ci-backend-kanban-metadata",
            "requiredSha": "533bd63c5e1b7d3a9f8c0b2a4d6e8f0011223344",
            "pullRequest": {"number": 567, "url": "https://github.com/example-org/repohub-gui/pull/567"},
            "registeredAt": "2026-07-22T15:50:00Z",
            "state": "pending",
            "lastObservation": {
                "runId": null,
                "runUrl": null,
                "branch": "t0687-accept-remote-ci-backend-kanban-metadata",
                "headSha": "533bd63c5e1b7d3a9f8c0b2a4d6e8f0011223344",
                "status": null,
                "conclusion": null,
                "observedAt": null,
                "error": null,
                "checks": []
            }
        }],
        "runHistory": []
    });

    let metadata: KanbanMetadata = serde_json::from_value(value).unwrap();
    metadata.validate_schema_v1().unwrap();
    assert_eq!(metadata.remote_ci.unwrap().active_requests.len(), 1);
}

#[test]
fn test_rejects_malformed_remote_ci_metadata() {
    let mut value: serde_json::Value =
        serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
    value["remoteCi"] = serde_json::json!({"activeRequests": {}, "runHistory": []});
    let metadata = parse_kanban_metadata(&value.to_string());
    assert!(metadata.read_warnings[0].contains("Could not parse schemaVersion 1 kanban.json"));

    let mut invalid_observed_at: serde_json::Value =
        serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
    invalid_observed_at["remoteCi"] = serde_json::json!({
        "activeRequests": [],
        "runHistory": [{
            "runId": null,
            "attempt": null,
            "runUrl": null,
            "repository": {"label": null, "owner": "example-org", "name": "repohub-gui"},
            "workflow": {"name": "CI", "path": null, "id": null},
            "branch": null,
            "headSha": null,
            "status": null,
            "conclusion": null,
            "observedAt": "2026-07-22 13:09",
            "requestIds": [],
            "epicId": "E0007",
            "taskId": "T0684",
            "checks": []
        }]
    });
    let metadata: KanbanMetadata = serde_json::from_value(invalid_observed_at).unwrap();
    assert_eq!(
        metadata.validate_schema_v1(),
        Err("remoteCi.runHistory[0].observedAt is not a canonical ISO-8601 timestamp".to_string())
    );
}

#[test]
fn test_deserializes_phase_transition_metadata_without_discarding_repositories() {
    let mut value: serde_json::Value = serde_json::from_str(&canonical_kanban(serde_json::json!([
        {
            "name": "repohub-gui",
            "baseBranch": "main",
            "featureBranch": "t0643-scaffold-first-workspace-sync-flow",
            "deployTarget": null,
            "pullRequests": [{
                "number": 521,
                "url": "https://github.com/example-org/repohub-gui/pull/521",
                "state": "MERGED",
                "ci": "passed",
                "taskLink": "epics/E0007/T0643-scaffold-first-workspace-sync-flow/checklist.md"
            }]
        },
        {
            "name": "km-repo-tasks",
            "baseBranch": "main",
            "featureBranch": "T0643-scaffold-first-workspace-sync-flow",
            "deployTarget": null,
            "pullRequests": [{
                "number": 157,
                "url": "https://github.com/example-org/km-repo-tasks/pull/157",
                "state": "MERGED",
                "ci": "none",
                "taskLink": "epics/E0007/T0643-scaffold-first-workspace-sync-flow/checklist.md"
            }]
        }
    ])))
    .unwrap();
    value["currentLane"] = serde_json::json!("Done");
    value["substate"] = serde_json::json!("Complete");
    value["transitions"] = serde_json::json!([
        {
            "at": "2026-07-20T11:19:12Z",
            "phase": "review-pr",
            "evidence": "Opened PRs: repohub-gui #521 and km-repo-tasks #157.",
            "nextAction": "Watch PR checks."
        },
        {
            "at": "2026-07-20T11:25:45Z",
            "fromLane": "Done",
            "toLane": "Done",
            "reason": "finalize helper — task closed"
        }
    ]);

    let metadata: KanbanMetadata = serde_json::from_value(value).unwrap();
    metadata.validate_schema_v1().unwrap();
    assert_eq!(metadata.repositories.len(), 2);
    assert_eq!(
        metadata.repositories[0].pull_requests[0].ci.as_deref(),
        Some("passed")
    );
    assert_eq!(
        metadata.repositories[1].pull_requests[0].ci.as_deref(),
        Some("none")
    );
    assert_eq!(metadata.transitions[0].phase.as_deref(), Some("review-pr"));
    assert_eq!(
        metadata.transitions[0].evidence.as_deref(),
        Some("Opened PRs: repohub-gui #521 and km-repo-tasks #157.")
    );
    assert_eq!(
        metadata.transitions[1].reason.as_deref(),
        Some("finalize helper — task closed")
    );
}

#[test]
fn test_rejects_incomplete_legacy_shapes_and_preserves_unknown_fields() {
    assert!(serde_json::from_str::<KanbanMetadata>(
        r#"{"currentLane":"Coding","repos":["repohub-gui"]}"#
    )
    .is_err());
    let canonical_with_unknown = canonical_kanban(serde_json::json!([])).replace(
        "\"schemaVersion\":1",
        "\"schemaVersion\":1,\"unexpected\":true",
    );
    let extended: KanbanMetadata = serde_json::from_str(&canonical_with_unknown).unwrap();
    assert!(extended.validate_schema_v1().is_ok());
    assert_eq!(serde_json::to_value(extended).unwrap()["unexpected"], true);

    let invalid_lane = canonical_kanban(serde_json::json!([]))
        .replace("\"currentLane\":\"Review/PR\"", "\"currentLane\":\"Plan\"");
    let metadata: KanbanMetadata = serde_json::from_str(&invalid_lane).unwrap();
    assert_eq!(
        metadata.validate_schema_v1(),
        Err("currentLane is missing or invalid".to_string())
    );

    let invalid_timestamp =
        canonical_kanban(serde_json::json!([])).replace("2026-06-05T10:15:00Z", "2026-06-05 10:15");
    let metadata: KanbanMetadata = serde_json::from_str(&invalid_timestamp).unwrap();
    assert_eq!(
        metadata.validate_schema_v1(),
        Err("lastUpdated is not a canonical ISO-8601 timestamp".to_string())
    );
}
