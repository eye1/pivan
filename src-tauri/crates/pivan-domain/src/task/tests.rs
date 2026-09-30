use super::{identity::*, metadata::*};

#[test]
fn cancelled_parent_keeps_independent_children_and_terminal_counts() {
    let content = "## Status: ✅ Done\n## Phases\n- [-] Parent\n  - [x] Done\n  - [ ] Pending\n- [-] Removed\n";
    assert_eq!(super::progress::summarize_phase_leaves(content), (1, 2));
    assert_eq!(parse_task_status(content).2, Some(100));
    assert_eq!(
        parse_task_status(&content.replace("✅ Done", "🟡 In progress")).2,
        Some(50)
    );
}

#[test]
fn identity_and_aliases_are_content_only_and_distinct() {
    for id in ["T0001", "T0999", "T1000", "T9999"] {
        assert!(valid_task_id(id));
    }
    for id in ["T001", "T0000", "T10000", "T０００１", "T0001\n"] {
        assert!(!valid_task_id(id));
    }
    assert!(valid_task_reference("epics/E0001-example/T0001-example"));
    assert!(!valid_task_reference("epics/E0001-example/T001-example"));
    assert!(task_parts("T0001-../escape").is_none());
    let content = br#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example","epics/E0001-example/T002-example":"epics/E0001-example/T0003-example"}}"#;
    let results = parse_historical_paths(content).unwrap();
    assert_eq!(
        results[0].as_ref().unwrap().1,
        "epics/E0001-example/T0001-example"
    );
    assert_eq!(results[1].as_ref().unwrap_err(), "Invalid historical task association: epics/E0001-example/T002-example -> epics/E0001-example/T0003-example");
    assert_eq!(
        parse_historical_paths(br#"{"schemaVersion":2,"paths":{}}"#).unwrap_err(),
        "Unsupported task identity association schema"
    );
    assert!(parse_historical_paths(br#"{"schemaVersion":1,"paths":{},"unknown":true}"#).is_err());
}

#[test]
fn tolerant_text_rules_preserve_first_match_and_marker_precedence() {
    let (status, progress, percent) = parse_task_status(
        "## Status: ✅ Done\n**Status:** ignored\n**Progress:** abc 42 / 100\n**Progress:** 90%\n",
    );
    assert_eq!(status.as_deref(), Some("✅ Done"));
    assert_eq!(progress.as_deref(), Some("100%"));
    assert_eq!(percent, Some(100));
    assert_eq!(
        parse_task_status("**Progress:** 300%"),
        (None, Some("0%".into()), Some(0))
    );
    assert_eq!(parse_task_status(""), (None, Some("0%".into()), Some(0)));
    for marker in ["ready", "final", "FINALIZED"] {
        assert_eq!(
            parse_task_creation_state_marker(&format!("**Task creation state:** {marker}")),
            Some("finalized".into())
        );
    }
    for marker in ["creating", "unknown", ""] {
        assert_eq!(
            parse_task_creation_state_marker(&format!("**Creation state:** {marker}")),
            Some("creating".into())
        );
    }
    assert_eq!(parse_task_creation_state_marker(""), None);
    assert!(looks_like_remote_published_stub("", "## Stub notice"));
    assert!(!looks_like_remote_published_stub("", ""));
    assert_eq!(
        parse_task_created_by("**Created by:** \n**Created by:** Operator"),
        Some("Operator".into())
    );
    assert_eq!(
        parse_task_created_date("**Created:** nonsense\n**Created at:** 2026-09-22T09:10:30Z"),
        Some("2026-09-22T09:10:30+00:00".into())
    );
    assert_eq!(
        parse_epic_status("**Status:**\n**Status:** 🟡 In progress"),
        Some("🟡 In progress".into())
    );
    assert_eq!(
        extract_markdown_section("## Goal\n- [ ] **Keep** `bytes`\n\n## Notes\nOther", "Goal"),
        Some("Keep bytes".into())
    );
}

#[test]
fn explicit_phase_schema_round_trips_nullable_freshness_and_retained_journal() {
    let mut value = serde_json::to_value(KanbanMetadata {
        schema_version: 3,
        phase_declared_at: Some(None),
        local_validation: Some(Default::default()),
        current_lane: Some("QA".into()),
        substate: Some("Blocked".into()),
        ..Default::default()
    })
    .unwrap();
    let parsed = parse_kanban_metadata(&value.to_string());
    assert!(parsed.warnings.is_empty(), "{:?}", parsed.warnings);
    let round_trip = serde_json::to_value(parsed).unwrap();
    assert_eq!(round_trip, value);
    assert!(round_trip.get("phaseDeclaredAt").is_some());
    value.as_object_mut().unwrap().remove("phaseDeclaredAt");
    assert!(!parse_kanban_metadata(&value.to_string())
        .warnings
        .is_empty());
    value["phaseDeclaredAt"] = serde_json::json!("2026-09-30T10:00:00Z");
    value["schemaVersion"] = serde_json::json!(2);
    assert!(!parse_kanban_metadata(&value.to_string())
        .warnings
        .is_empty());
    value["schemaVersion"] = serde_json::json!(3);
    value.as_object_mut().unwrap().remove("localValidation");
    assert!(!parse_kanban_metadata(&value.to_string())
        .warnings
        .is_empty());
}

#[test]
fn kanban_serialization_fallback_and_completion_remain_tolerant() {
    let mut value = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        current_lane: Some("Done".into()),
        substate: Some("Complete".into()),
        ..Default::default()
    })
    .unwrap();
    // Any legacy deadline value stays inert and omitted.
    let mut scheduler = serde_json::to_value(KanbanScheduler::default()).unwrap();
    scheduler["deadline"] = serde_json::Value::String("not a timestamp".into());
    value["scheduler"] = scheduler;
    let parsed = parse_kanban_metadata(&value.to_string());
    assert!(parsed.warnings.is_empty());
    assert!(serde_json::to_value(parsed).unwrap()["scheduler"]
        .get("deadline")
        .is_none());
    value["successor"] = serde_json::Value::Null;
    assert!(parse_kanban_metadata(&value.to_string()).warnings[0]
        .starts_with("Could not parse schemaVersion 1 kanban.json:"));
    value.as_object_mut().unwrap().remove("successor");
    value["lastUpdated"] = serde_json::Value::String("2026-99-22T00:00:00Z".into());
    assert!(parse_kanban_metadata(&value.to_string()).warnings[0]
        .starts_with("Invalid schemaVersion 1 kanban.json:"));
    let mut metadata = KanbanMetadata {
        repositories: vec![KanbanRepository {
            name: "pivan".into(),
            ..Default::default()
        }],
        ..Default::default()
    };
    apply_checklist_pr_fallback(
        "PR: https://github.com/eye1/pivan/pull/42",
        "/ws/checklist.md",
        &mut metadata,
    );
    assert_eq!(metadata.repositories[0].pull_requests[0].number, Some(42));
    assert_eq!(
        metadata.repositories[0].pull_requests[0]
            .task_link
            .as_deref(),
        Some("/ws/checklist.md")
    );
    assert_eq!(
        latest_trace_heading_completed_at(
            "### 2026-09-22 10:20 — closed\n### malformed — ignored\n### 2026-09-22 10:30 — later"
        ),
        Some("2026-09-22T10:30:00".into())
    );
    assert!(!is_successful_done_status(Some("❌ Cancelled")));
}
