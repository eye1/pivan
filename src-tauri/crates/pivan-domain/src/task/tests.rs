use super::{identity::*, metadata::*};

#[test]
fn historical_display_is_separate_bounded_and_conservative() {
    for version in [2, 3] {
        let record = serde_json::json!({
            "schemaVersion": version, "currentLane": "Done", "substate": "Complete",
            "scheduler": {"runState": "succeeded", "futureWorkerKey": true},
            "future": {"retain": [1,2,3]},
            "repositories": [{"name": "pivan", "baseBranch": "main", "extra": true,
                "pullRequests": [{"number": 352, "url": "https://github.com/eye1/pivan/pull/352", "state": "MERGED", "extra": true},
                    {"url": "javascript:alert(1)"}, {"url": 123}, {"number": -1}]}]
        });
        let content = record.to_string();
        let display = parse_historical_kanban(&content, Some("✅ Done"), false).unwrap();
        assert_eq!(display.schema_version, version);
        assert_eq!(display.kind, "completed-read-only");
        assert_eq!(display.repositories[0].pull_requests.len(), 1);
        assert_eq!(display.repositories[0].pull_requests[0].number, Some(352));
        assert!(
            serde_json::from_value::<KanbanMetadata>(serde_json::to_value(&display).unwrap())
                .is_err()
        );
        assert!(!parse_kanban_metadata(&content).warnings.is_empty());
        assert!(parse_historical_kanban(&content, Some("🟡 In progress"), false).is_none());
        assert!(parse_historical_kanban(&content, Some("✅ Done"), true).is_none());
        for (key, bad) in [
            ("schemaVersion", serde_json::json!(4)),
            ("currentLane", serde_json::json!("QA")),
            ("substate", serde_json::json!("Stopped")),
            ("ownerSession", serde_json::json!("worker")),
            ("scheduler", serde_json::json!({"runState":"running"})),
            ("scheduler", serde_json::json!({"runState":"blocked"})),
            (
                "scheduler",
                serde_json::json!({"runState":"succeeded","pauseRequested":true}),
            ),
            (
                "scheduler",
                serde_json::json!({"runState":"succeeded","stopRequested":"timestamp"}),
            ),
            ("scheduler", serde_json::json!([])),
        ] {
            let mut changed = record.clone();
            changed[key] = bad;
            assert!(
                parse_historical_kanban(&changed.to_string(), Some("✅ Done"), false).is_none(),
                "{key}: {changed}"
            );
        }
        let mut minimal = record.clone();
        minimal.as_object_mut().unwrap().remove("scheduler");
        minimal.as_object_mut().unwrap().remove("repositories");
        assert!(
            parse_historical_kanban(&minimal.to_string(), Some("✅ Done"), false)
                .unwrap()
                .repositories
                .is_empty()
        );
    }
    for content in ["malformed", "null", "{}", r#"{"schemaVersion":"3"}"#] {
        assert!(parse_historical_kanban(content, Some("✅ Done"), false).is_none());
    }
}

#[test]
fn historical_timing_is_a_separate_validated_statistical_fact() {
    let fixtures = serde_json::json!([
        {"record":{"schemaVersion":2,"currentLane":"Done","substate":"Complete","scheduler":{"runState":"succeeded"},
            "implementationStartedAt":"2026-09-30T07:41:58Z","transitions":[{"toLane":"Done","at":"2026-09-30T10:39:38Z"}],"opaque":true},
         "timing":{"schemaVersion":2,"implementationStartedAt":"2026-09-30T07:41:58Z","completedAt":"2026-09-30T10:39:38+00:00"},"displayAdmitted":true},
        {"record":{"schemaVersion":3,"currentLane":"Done","substate":"Complete","scheduler":{"runState":"running"},
            "implementationStartedAt":"2026-10-02T10:32:31Z","transitions":[{"toLane":"Done","at":"2026-10-02T11:51:23Z"}],"journal":{"opaque":true}},
         "timing":{"schemaVersion":3,"implementationStartedAt":"2026-10-02T10:32:31Z","completedAt":"2026-10-02T11:51:23+00:00"},"displayAdmitted":false}
    ]);
    for fixture in fixtures.as_array().unwrap() {
        let content = fixture["record"].to_string();
        let timing = parse_historical_execution_timing(&content, Some("✅ Done"), false).unwrap();
        assert_eq!(serde_json::to_value(&timing).unwrap(), fixture["timing"]);
        assert!(
            serde_json::from_value::<KanbanMetadata>(serde_json::to_value(&timing).unwrap())
                .is_err()
        );
        assert!(!parse_kanban_metadata(&content).warnings.is_empty());
        assert_eq!(
            parse_historical_kanban(&content, Some("✅ Done"), false).is_some(),
            fixture["displayAdmitted"] == true
        );
        assert!(parse_historical_execution_timing(&content, Some("✅ Done"), true).is_none());
        for status in [
            None,
            Some("🟡 In progress"),
            Some("❌ Cancelled"),
            Some("✅ Done extra"),
        ] {
            assert!(parse_historical_execution_timing(&content, status, false).is_none());
        }
    }
    let record = fixtures[1]["record"].clone();
    for (field, bad) in [
        ("schemaVersion", serde_json::json!(1)),
        ("schemaVersion", serde_json::json!(4)),
        ("schemaVersion", serde_json::json!("3")),
        ("ownerSession", serde_json::json!("worker")),
        ("ownerSession", serde_json::json!(false)),
        ("currentLane", serde_json::json!("QA")),
        ("substate", serde_json::json!("Stopped")),
        ("scheduler", serde_json::json!([])),
        ("scheduler", serde_json::json!({})),
        ("scheduler", serde_json::json!({"runState":"failed"})),
        ("scheduler", serde_json::json!({"runState":"blocked"})),
        ("scheduler", serde_json::json!({"runState":"paused"})),
        ("scheduler", serde_json::json!({"runState":"stopped"})),
        (
            "scheduler",
            serde_json::json!({"runState":"running","pauseRequested":true}),
        ),
        (
            "scheduler",
            serde_json::json!({"runState":"succeeded","stopRequested":"timestamp"}),
        ),
    ] {
        let mut changed = record.clone();
        changed[field] = bad;
        assert!(
            parse_historical_execution_timing(&changed.to_string(), Some("✅ Done"), false)
                .is_none(),
            "{field}: {changed}"
        );
    }
    for bad in [
        serde_json::Value::Null,
        serde_json::json!(42),
        serde_json::json!("invalid"),
        serde_json::json!("2026-10-02"),
        serde_json::json!("2026-10-02T10:00:00"),
        serde_json::json!("2026-02-30T10:00:00Z"),
    ] {
        let mut changed = record.clone();
        changed["implementationStartedAt"] = bad;
        let timing =
            parse_historical_execution_timing(&changed.to_string(), Some("✅ Done"), false)
                .unwrap();
        assert_eq!(timing.implementation_started_at, None);
        assert!(timing.completed_at.is_some());
    }
    for content in ["malformed", "null", "{}"] {
        assert!(parse_historical_execution_timing(content, Some("✅ Done"), false).is_none());
    }
    // RFC3339 offsets/DST are compared as instants; malformed later history is ignored.
    let mut dst = record;
    dst["implementationStartedAt"] = serde_json::json!("2026-03-29T01:30:00.123+01:00");
    dst["transitions"] = serde_json::json!([
        {"toLane":"Done","at":"2026-03-29T03:30:00+02:00"},
        {"toLane":" Done ","at":"2026-03-29T01:45:00Z"},
        {"toLane":"Done","at":"2026-03-30"}
    ]);
    let timing =
        parse_historical_execution_timing(&dst.to_string(), Some("✅ Done"), false).unwrap();
    assert_eq!(
        timing.implementation_started_at.as_deref(),
        Some("2026-03-29T01:30:00.123+01:00")
    );
    assert_eq!(
        timing.completed_at.as_deref(),
        Some("2026-03-29T01:45:00+00:00")
    );
}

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
