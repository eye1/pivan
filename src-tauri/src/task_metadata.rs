use crate::workspace_scan::FsWorkspaceCatalog;
use pivan_domain::task::metadata::KanbanMetadata;
use std::path::Path;
pub(crate) fn read_task_status(
    checklist_path: &Path,
) -> (Option<String>, Option<String>, Option<u8>) {
    pivan_application::workspace::metadata::read_task_status(&FsWorkspaceCatalog, checklist_path)
}

pub(crate) fn read_task_creation_state(checklist_path: &Path, plan_path: Option<&Path>) -> String {
    pivan_application::workspace::metadata::read_task_creation_state(
        &FsWorkspaceCatalog,
        checklist_path,
        plan_path,
    )
}

pub(crate) fn read_task_created_by(checklist_path: &Path) -> Option<String> {
    pivan_application::workspace::metadata::read_task_created_by(
        &FsWorkspaceCatalog,
        checklist_path,
    )
}

pub(crate) fn read_task_created_date(checklist_path: &Path) -> Option<String> {
    pivan_application::workspace::metadata::read_task_created_date(
        &FsWorkspaceCatalog,
        checklist_path,
    )
}

pub(crate) fn read_task_kanban_metadata(task_path: &Path) -> Option<KanbanMetadata> {
    pivan_application::workspace::metadata::read_task_kanban_metadata(
        &FsWorkspaceCatalog,
        task_path,
    )
}

pub(crate) fn derive_task_completed_at(
    task_path: &Path,
    status_text: Option<&str>,
    kanban: Option<&KanbanMetadata>,
) -> Option<String> {
    pivan_application::workspace::metadata::derive_task_completed_at(
        &FsWorkspaceCatalog,
        task_path,
        status_text,
        kanban,
    )
}

#[cfg(test)]
mod tests {
    #[test]
    fn opaque_v1_fixture_roundtrips_and_preserves_known_adverse_controls() {
        use pivan_domain::task::metadata::parse_kanban_metadata;
        let mut value: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json"
        ))
        .unwrap();
        let metadata = parse_kanban_metadata(&value.to_string());
        assert!(
            metadata.read_warnings.is_empty(),
            "{:?}",
            metadata.read_warnings
        );
        assert_eq!(
            metadata.scheduler.as_ref().unwrap().stop_requested,
            Some(true)
        );
        assert!(metadata.hitl_gates.as_ref().unwrap().review_pr);
        value["scheduler"]
            .as_object_mut()
            .unwrap()
            .remove("deadline");
        assert_eq!(serde_json::to_value(&metadata).unwrap(), value);
        let mut updated = metadata.clone();
        updated.planning_session_cost_usd = Some(2.0);
        value["planningSessionCostUsd"] = serde_json::json!(2.0);
        assert_eq!(serde_json::to_value(&updated).unwrap(), value);
    }

    #[test]
    fn shared_known_invalid_fixture_refuses_even_with_opaque_extensions() {
        use pivan_domain::task::metadata::parse_kanban_metadata;
        let original: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json"
        ))
        .unwrap();
        let mutations: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/kanban-v1-invalid.json"
        ))
        .unwrap();
        for mutation in mutations.as_array().unwrap() {
            let mut value = original.clone();
            let pointer = mutation["pointer"].as_str().unwrap();
            if mutation["remove"] == true {
                let (parent, key) = pointer.rsplit_once('/').unwrap();
                value
                    .pointer_mut(parent)
                    .unwrap()
                    .as_object_mut()
                    .unwrap()
                    .remove(key);
            } else if let Some(target) = value.pointer_mut(pointer) {
                *target = mutation["value"].clone();
            } else {
                value
                    .as_object_mut()
                    .unwrap()
                    .insert(pointer[1..].to_string(), mutation["value"].clone());
            }
            assert!(
                !parse_kanban_metadata(&value.to_string())
                    .read_warnings
                    .is_empty(),
                "accepted {pointer}"
            );
        }
    }

    #[test]
    fn shared_exact_merge_control_wire_is_preserved() {
        for source in [
            include_str!("../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json"),
            include_str!("../../tools/pivan-harness/tests/fixtures/exact-merge-control-v2.json"),
        ] {
            let value: serde_json::Value = serde_json::from_str(source).unwrap();
            let control: pivan_domain::task::metadata::KanbanMergeDelegation =
                serde_json::from_value(value.clone()).unwrap();
            assert_eq!(serde_json::to_value(control).unwrap(), value);
        }
    }

    #[test]
    fn cross_language_progress_fixtures() {
        use pivan_domain::task::{metadata::parse_task_status, progress::summarize_phase_leaves};
        let cases: serde_json::Value =
            serde_json::from_str(include_str!("../../test-fixtures/checklist-progress.json"))
                .unwrap();
        for case in cases.as_array().unwrap() {
            let content = case["content"].as_str().unwrap();
            let (checked, total) = summarize_phase_leaves(content);
            assert_eq!(
                checked as u64,
                case["checked"].as_u64().unwrap(),
                "{}",
                case["name"]
            );
            assert_eq!(
                total as u64,
                case["total"].as_u64().unwrap(),
                "{}",
                case["name"]
            );
            assert_eq!(
                parse_task_status(content).2.map(u64::from),
                case["percent"].as_u64(),
                "{}",
                case["name"]
            );
        }
    }
    use super::*;
    use std::fs;
    use std::path::PathBuf;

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
    fn implementation_start_round_trips_and_legacy_absence_remains_valid() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../src/__tests__/fixtures/task-run-legacy.json"
        ))
        .unwrap();
        for value in [
            None,
            Some(serde_json::Value::Null),
            Some(serde_json::json!("2026-09-21T10:00:00Z")),
            Some(serde_json::json!("2026-09-21T12:00:00+02:00")),
        ] {
            let mut input = fixture.clone();
            if let Some(value) = value {
                input["implementationStartedAt"] = value;
            }
            let metadata: KanbanMetadata = serde_json::from_value(input.clone()).unwrap();
            metadata.validate_schema_v1().unwrap();
            let output = serde_json::to_value(metadata).unwrap();
            assert_eq!(
                output["implementationStartedAt"],
                input["implementationStartedAt"]
            );
        }
        for start in ["2026-02-30T10:00:00Z", "2026-09-21", "2026-09-21T10:00:00"] {
            let mut input = fixture.clone();
            input["implementationStartedAt"] = serde_json::json!(start);
            let metadata: KanbanMetadata = serde_json::from_value(input).unwrap();
            assert!(metadata.validate_schema_v1().is_err());
        }
    }

    #[test]
    fn shared_successor_declaration_round_trip() {
        let wire: serde_json::Value = serde_json::from_str(include_str!(
            "../../tools/pivan-harness/tests/fixtures/task-chain-v1.json"
        ))
        .unwrap();
        for value in wire["valid"].as_array().unwrap() {
            let mut metadata: serde_json::Value =
                serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
            metadata["successor"] = value.clone();
            let parsed: KanbanMetadata = serde_json::from_value(metadata).unwrap();
            parsed.validate_schema_v1().unwrap();
            assert_eq!(serde_json::to_value(parsed).unwrap()["successor"], *value);
        }
        for value in wire["invalid"].as_array().unwrap() {
            let mut metadata: serde_json::Value =
                serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
            metadata["successor"] = value.clone();
            assert!(
                serde_json::from_value::<KanbanMetadata>(metadata).is_err(),
                "{value}"
            );
        }
    }

    #[test]
    fn legacy_task_deadlines_are_inert_and_omitted_on_serialization() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../src/__tests__/fixtures/task-run-legacy.json"
        ))
        .unwrap();
        for value in [
            None,
            Some(serde_json::Value::Null),
            Some(serde_json::json!("2000-01-01T00:00:00Z")),
            Some(serde_json::json!("2099-01-01T00:00:00Z")),
            Some(serde_json::json!("malformed")),
            Some(serde_json::json!({"invalid": true})),
        ] {
            let mut input = fixture.clone();
            let scheduler = input["scheduler"].as_object_mut().unwrap();
            scheduler.remove("deadline");
            if let Some(value) = value {
                scheduler.insert("deadline".to_string(), value);
            }
            let metadata: KanbanMetadata = serde_json::from_value(input).unwrap();
            metadata.validate_schema_v1().unwrap();
            let output = serde_json::to_value(metadata).unwrap();
            assert!(output["scheduler"].get("deadline").is_none());
            assert_eq!(output["scheduler"]["runState"], "timeout");
            assert_eq!(output["hitlGates"], fixture["hitlGates"]);
            assert_eq!(
                output["historicalExecutionEvidence"],
                fixture["historicalExecutionEvidence"]
            );
        }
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
        let dir = tempfile::tempdir().unwrap();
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
        fs::write(dir.path().join("kanban.json"), value.to_string()).unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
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
        let dir = tempfile::tempdir().unwrap();
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["remoteCi"] = serde_json::json!({"activeRequests": {}, "runHistory": []});
        fs::write(dir.path().join("kanban.json"), value.to_string()).unwrap();
        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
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
            Err(
                "remoteCi.runHistory[0].observedAt is not a canonical ISO-8601 timestamp"
                    .to_string()
            )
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
        ]))).unwrap();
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

        let invalid_timestamp = canonical_kanban(serde_json::json!([]))
            .replace("2026-06-05T10:15:00Z", "2026-06-05 10:15");
        let metadata: KanbanMetadata = serde_json::from_str(&invalid_timestamp).unwrap();
        assert_eq!(
            metadata.validate_schema_v1(),
            Err("lastUpdated is not a canonical ISO-8601 timestamp".to_string())
        );
    }

    #[test]
    fn test_read_task_kanban_metadata_missing_file() {
        let dir = tempfile::tempdir().unwrap();
        assert!(read_task_kanban_metadata(dir.path()).is_none());
    }

    #[test]
    fn test_read_task_kanban_metadata_from_latest_version() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("kanban.json"),
            canonical_kanban(serde_json::json!([])),
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        assert_eq!(metadata.current_lane.as_deref(), Some("Review/PR"));
        assert!(metadata.read_warnings.is_empty());
    }

    #[test]
    fn test_stored_kanban_notes_survive_read_errors_without_persisting_diagnostics() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("kanban.json");
        let mut stored: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        stored["warnings"] = serde_json::json!(["Historical note"]);
        fs::write(&path, stored.to_string()).unwrap();
        let clean = read_task_kanban_metadata(dir.path()).unwrap();
        assert_eq!(clean.warnings, ["Historical note"]);
        assert!(clean.read_warnings.is_empty());

        fs::write(dir.path().join("checklist.md"), "PR: #42\n").unwrap();
        let fallback = read_task_kanban_metadata(dir.path()).unwrap();
        assert_eq!(fallback.warnings, clean.warnings);
        assert_eq!(fallback.read_warnings.len(), 1);
        assert!(fallback.read_warnings[0].contains("Checklist PR fallback"));
        let encoded = serde_json::to_value(fallback).unwrap();
        assert_eq!(encoded, serde_json::to_value(clean).unwrap());
        assert!(encoded.get("readWarnings").is_none());

        for (invalid, reason) in [
            ("{".to_string(), "Could not parse"),
            (
                {
                    stored["schemaVersion"] = 2.into();
                    stored.to_string()
                },
                "Invalid schemaVersion",
            ),
        ] {
            fs::write(&path, invalid).unwrap();
            let metadata = read_task_kanban_metadata(dir.path()).unwrap();
            assert!(metadata.warnings.is_empty());
            assert!(metadata.read_warnings[0].starts_with(reason));
        }
    }

    #[test]
    fn test_read_task_kanban_metadata_falls_back_to_checklist_pr() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("kanban.json"),
            canonical_kanban(serde_json::json!([{
                "name": "repohub-gui",
                "baseBranch": "main",
                "featureBranch": "e0007-t0542",
                "deployTarget": null,
                "pullRequests": []
            }])),
        )
        .unwrap();
        fs::write(
            dir.path().join("checklist.md"),
            "## Status: 🟡 In progress\n\nPR: https://github.com/OWNER/repohub-gui/pull/55\n",
        )
        .unwrap();

        let metadata = read_task_kanban_metadata(dir.path()).unwrap();
        let pull_request = &metadata.repositories[0].pull_requests[0];
        assert_eq!(
            pull_request.url.as_deref(),
            Some("https://github.com/OWNER/repohub-gui/pull/55")
        );
        assert_eq!(pull_request.number, Some(55));
        assert!(pull_request
            .task_link
            .as_deref()
            .is_some_and(|value| value.ends_with("checklist.md")));
    }

    fn completed_at_metadata(transitions: serde_json::Value) -> KanbanMetadata {
        let mut value: serde_json::Value =
            serde_json::from_str(&canonical_kanban(serde_json::json!([]))).unwrap();
        value["transitions"] = transitions;
        serde_json::from_value(value).unwrap()
    }

    #[test]
    fn test_derive_task_completed_at_uses_latest_valid_done_transition() {
        let dir = tempfile::tempdir().unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"older done"},
            {"at":"not-a-date","fromLane":"Review/PR","toLane":"Done","reason":"malformed newer"},
            {"at":"2026-07-20T13:30:00+02:00","fromLane":"Review/PR","toLane":"Done","reason":"latest valid done"},
            {"at":"2026-07-21T13:30:00Z","fromLane":"Coding","toLane":"Review/PR","reason":"not done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), Some(&metadata)).as_deref(),
            Some("2026-07-20T13:30:00+02:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_prefers_done_transition_over_later_trace() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-07-21 14:45 — later trace heading\n\n- closed\n",
        )
        .unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), Some(&metadata)).as_deref(),
            Some("2026-07-20T09:30:00+00:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_falls_back_only_to_affirmative_lifecycle_entry() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-02-30 09:15 — impossible date\n\n### 2026-07-18 09:15 — first valid\n\nNot a heading 2026-07-22 10:00\n### 2026-07-19 10:45\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.\n### 2026-07-20 10:45 — cleanup\n",
        )
        .unwrap();

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("✅ Done"), None).as_deref(),
            Some("2026-07-19T10:45:00")
        );
    }

    #[test]
    fn test_derive_task_completed_at_rejects_non_done_and_missing_evidence() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("trace.md"),
            "# Trace\n\n### 2026-07-19 10:45 — stale heading\n",
        )
        .unwrap();
        let metadata = completed_at_metadata(serde_json::json!([
            {"at":"2026-07-20T09:30:00Z","fromLane":"Review/PR","toLane":"Done","reason":"done"}
        ]));

        assert_eq!(
            derive_task_completed_at(dir.path(), Some("❌ Cancelled"), Some(&metadata)),
            None
        );
        assert_eq!(
            derive_task_completed_at(dir.path(), Some("🟡 In progress"), Some(&metadata)),
            None
        );
        let missing_evidence_dir = tempfile::tempdir().unwrap();
        assert_eq!(
            derive_task_completed_at(missing_evidence_dir.path(), Some("✅ Done"), None),
            None
        );
    }

    #[test]
    fn test_read_task_status_in_progress() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "# T0001\n\n**Status:** 🟡 In progress\n**Progress:** 60%\n\n## Phases\n- [-] Parent\n  - [x] Done\n  - [ ] Pending\n",
        )
        .unwrap();

        let (status, progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("🟡 In progress"));
        assert_eq!(progress_text.as_deref(), Some("50%"));
        assert_eq!(progress_percent, Some(50));
    }

    #[test]
    fn test_read_task_status_done() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(&checklist, "## Status: ✅ Done\n**Progress:** 100%\n").unwrap();

        let (status, _progress_text, progress_percent) = read_task_status(&checklist);
        assert_eq!(status.as_deref(), Some("✅ Done"));
        assert_eq!(progress_percent, Some(100));
    }

    #[test]
    fn test_read_task_status_missing_file() {
        let (status, progress_text, progress_percent) =
            read_task_status(&PathBuf::from("/nonexistent/checklist.md"));
        assert!(status.is_none());
        assert!(progress_text.is_none());
        assert!(progress_percent.is_none());
    }

    #[test]
    fn test_read_task_created_by_reads_canonical_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(
            read_task_created_by(&checklist).as_deref(),
            Some("Kanban Agent")
        );
    }

    #[test]
    fn test_read_task_created_by_absent_or_empty() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:**    \n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\nCreated by: prose only\n",
        )
        .unwrap();
        assert!(read_task_created_by(&checklist).is_none());
    }

    #[test]
    fn test_read_task_created_date_reads_explicit_metadata() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created:** 2026-07-16\n",
        )
        .unwrap();
        assert_eq!(
            read_task_created_date(&checklist).as_deref(),
            Some("2026-07-16")
        );

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created at:** 2026-07-16T10:15:00Z\n",
        )
        .unwrap();
        assert_eq!(
            read_task_created_date(&checklist).as_deref(),
            Some("2026-07-16T10:15:00+00:00")
        );
    }

    #[test]
    fn test_read_task_created_date_absent_or_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n",
        )
        .unwrap();
        assert!(read_task_created_date(&checklist).is_none());

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Created:** not-a-date\n",
        )
        .unwrap();
        assert!(read_task_created_date(&checklist).is_none());
    }

    #[test]
    fn test_read_task_creation_state_from_explicit_marker() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** finalized\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");

        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n**Task creation state:** creating\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "creating");
    }

    #[test]
    fn test_read_task_creation_state_treats_markerless_legacy_as_finalized() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nReal task.\n",
        )
        .unwrap();

        assert_eq!(read_task_creation_state(&checklist, None), "finalized");
    }

    #[test]
    fn test_read_task_creation_state_falls_back_for_known_stub_placeholders() {
        let dir = tempfile::tempdir().unwrap();
        let checklist = dir.path().join("checklist.md");
        let plan = dir.path().join("plan.md");
        fs::write(
            &checklist,
            "## Status: 🟡 Not started\n\n## Goal\n\nRemote-published stub for `demo`.\n",
        )
        .unwrap();
        fs::write(
            &plan,
            "## Stub notice\n\nThis is a remote-published Pivan task stub.\n",
        )
        .unwrap();

        assert_eq!(
            read_task_creation_state(&checklist, Some(&plan)),
            "creating"
        );
    }
}
