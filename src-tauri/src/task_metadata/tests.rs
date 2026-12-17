use crate::test_support::task_world::{kanban, write_kanban, TaskWorld};
use crate::workspace_scan::FsWorkspaceCatalog;
use pivan_application::workspace::metadata::{read_task_kanban_metadata, read_task_status};
use pivan_domain::task::metadata::{parse_kanban_metadata, KanbanMetadata};
use std::fs;

#[test]
fn native_checklist_reads_real_utf8() {
    let root = tempfile::tempdir().unwrap();
    let task = TaskWorld::new(root.path()).task("E0005-metadata", "T0001-card", "🟡 In progress");
    let path = task.join("checklist.md");
    let read = || read_task_status(&FsWorkspaceCatalog, &path);
    assert_eq!(
        read(),
        (Some("🟡 In progress".into()), Some("0%".into()), Some(0))
    );
    fs::write(&path, [0xff]).unwrap();
    assert_eq!(read(), (None, None, None));
    fs::remove_file(&path).unwrap();
    assert_eq!(read(), (None, None, None));
}

#[test]
fn native_kanban_reads_canonical_cards_and_keeps_diagnostics_transient() {
    let root = tempfile::tempdir().unwrap();
    let task = TaskWorld::new(root.path())
        .epic("E0005-metadata")
        .join("T0001-card");
    fs::create_dir(&task).unwrap();
    let path = task.join("kanban.json");
    let read = || read_task_kanban_metadata(&FsWorkspaceCatalog, &task);
    assert!(read().is_none());

    let mut card = kanban("Review/PR", "PR open");
    card.warnings.push("Historical note".into());
    write_kanban(&task, &card);
    let clean = read().unwrap();
    assert_eq!(clean, card);
    assert_eq!(clean.current_lane.as_deref(), Some("Review/PR"));
    assert_eq!(clean.warnings, ["Historical note"]);

    fs::write(task.join("checklist.md"), "PR: #42\n").unwrap();
    let fallback = read().unwrap();
    assert_eq!(fallback.warnings, clean.warnings);
    assert_eq!(fallback.read_warnings.len(), 1);
    assert!(fallback.read_warnings[0].contains("Checklist PR fallback"));
    let encoded = serde_json::to_value(fallback).unwrap();
    assert_eq!(encoded, serde_json::to_value(clean).unwrap());
    assert!(encoded.get("readWarnings").is_none());

    let mut unsupported = serde_json::to_value(card).unwrap();
    unsupported["schemaVersion"] = 2.into();
    for (input, reason) in [
        ("{".into(), "Could not parse"),
        (unsupported.to_string(), "Invalid schemaVersion"),
    ] {
        fs::write(&path, input).unwrap();
        let metadata = read().unwrap();
        assert!(metadata.warnings.is_empty());
        assert!(metadata.read_warnings[0].starts_with(reason));
    }
}

#[test]
fn opaque_v1_fixture_roundtrips_and_preserves_known_adverse_controls() {
    let mut value: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json"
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

fn fixture_mutation(mutation: &serde_json::Value) -> serde_json::Value {
    let mut value: serde_json::Value = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json"
    ))
    .unwrap();
    let pointer = mutation["pointer"].as_str().unwrap();
    let (parent, key) = pointer.rsplit_once('/').unwrap();
    let parent = value.pointer_mut(parent).unwrap().as_object_mut().unwrap();
    if mutation["remove"] == true {
        assert!(
            parent.remove(key).is_some(),
            "missing fixture field {pointer}"
        );
    } else {
        parent.insert(key.to_string(), mutation["value"].clone());
    }
    value
}

#[test]
fn shared_known_invalid_fixture_refuses_even_with_opaque_extensions() {
    let mutations: Vec<serde_json::Value> = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/kanban-v1-invalid.json"
    ))
    .unwrap();
    for mutation in mutations {
        let value = fixture_mutation(&mutation);
        let parsed = parse_kanban_metadata(&value.to_string());
        assert_eq!(parsed.read_warnings.len(), 1, "{mutation}");
        assert!(parsed.repositories.is_empty(), "{mutation}");
    }
}

#[test]
fn shared_profile_cases_keep_informational_data_out_of_read_admission() {
    let cases: Vec<serde_json::Value> = serde_json::from_str(include_str!(
        "../../../tools/pivan-harness/tests/fixtures/kanban-v1-profiles.json"
    ))
    .unwrap();
    for case in cases {
        let mut value = fixture_mutation(&case);
        let parsed = parse_kanban_metadata(&value.to_string());
        let label = &case["name"];
        if case.get("localCheckWarning").is_some() {
            assert_eq!(parsed.read_warnings.len(), 1, "{label}");
            assert!(
                parsed.read_warnings[0].starts_with("Could not parse"),
                "{label}"
            );
            assert!(parsed.repositories.is_empty(), "{label}");
            continue;
        }
        assert!(
            parsed.read_warnings.is_empty(),
            "{label}: {:?}",
            parsed.read_warnings
        );
        value["scheduler"]
            .as_object_mut()
            .unwrap()
            .remove("deadline");
        if case.get("rustOmits").is_some() {
            let (parent, key) = case["pointer"].as_str().unwrap().rsplit_once('/').unwrap();
            value
                .pointer_mut(parent)
                .unwrap()
                .as_object_mut()
                .unwrap()
                .remove(key);
        }
        assert_eq!(serde_json::to_value(parsed).unwrap(), value, "{label}");
    }
}

#[test]
fn shared_exact_merge_control_wire_is_preserved() {
    for source in [
        include_str!("../../../tools/pivan-harness/tests/fixtures/exact-merge-control-v1.json"),
        include_str!("../../../tools/pivan-harness/tests/fixtures/exact-merge-control-v2.json"),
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
    let cases: serde_json::Value = serde_json::from_str(include_str!(
        "../../../test-fixtures/checklist-progress.json"
    ))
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
#[test]
fn implementation_start_round_trips_and_legacy_absence_remains_valid() {
    let fixture: serde_json::Value = serde_json::from_str(include_str!(
        "../../../src/__tests__/fixtures/task-run-legacy.json"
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
        "../../../tools/pivan-harness/tests/fixtures/task-chain-v1.json"
    ))
    .unwrap();
    for value in wire["valid"].as_array().unwrap() {
        let mut metadata: serde_json::Value =
            serde_json::to_value(kanban("Intake", "Ready")).unwrap();
        metadata["successor"] = value.clone();
        let parsed: KanbanMetadata = serde_json::from_value(metadata).unwrap();
        parsed.validate_schema_v1().unwrap();
        assert_eq!(serde_json::to_value(parsed).unwrap()["successor"], *value);
    }
    for value in wire["invalid"].as_array().unwrap() {
        let mut metadata: serde_json::Value =
            serde_json::to_value(kanban("Intake", "Ready")).unwrap();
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
        "../../../src/__tests__/fixtures/task-run-legacy.json"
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
