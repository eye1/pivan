mod wire_tests;

use super::{identity::*, metadata::*};

#[test]
fn planner_model_is_optional_validated_and_lossless() {
    let mut base = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Intake".into()),
        substate: Some("Ready".into()),
        ..Default::default()
    })
    .unwrap();
    assert!(parse_kanban_metadata(&base.to_string())
        .planner_model
        .is_none());
    for value in [
        serde_json::Value::Null,
        serde_json::json!("p/model.v2+(preview)/variant:latest"),
    ] {
        base["plannerModel"] = value.clone();
        base["opaque"] = serde_json::json!({"future": [1, false]});
        let parsed = parse_kanban_metadata(&base.to_string());
        assert!(
            parsed.read_warnings.is_empty(),
            "{:?}",
            parsed.read_warnings
        );
        let output = serde_json::to_value(parsed).unwrap();
        assert_eq!(output["plannerModel"], value);
        assert_eq!(output["opaque"], base["opaque"]);
    }
}

#[test]
fn version_provenance_is_optional_typed_and_lossless() {
    let base = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Intake".into()),
        substate: Some("Ready".into()),
        ..Default::default()
    })
    .unwrap();
    assert!(parse_kanban_metadata(&base.to_string())
        .created_with_pivan_version
        .is_none());
    for key in ["createdWithPivanVersion", "firstImplementationPivanVersion"] {
        for version in [
            serde_json::Value::Null,
            serde_json::json!("2.7.0-preview+build"),
        ] {
            let mut value = base.clone();
            value[key] = version.clone();
            value["opaque"] = serde_json::json!({"future": [1, false]});
            let parsed = parse_kanban_metadata(&value.to_string());
            assert!(
                parsed.read_warnings.is_empty(),
                "{:?}",
                parsed.read_warnings
            );
            let roundtrip = serde_json::to_value(parsed).unwrap();
            assert_eq!(roundtrip[key], version);
            assert_eq!(roundtrip["opaque"], value["opaque"]);
        }
        for bad in [
            serde_json::json!(3),
            serde_json::json!(false),
            serde_json::json!([]),
            serde_json::json!({}),
        ] {
            let mut value = base.clone();
            value[key] = bad;
            assert!(!parse_kanban_metadata(&value.to_string())
                .read_warnings
                .is_empty());
        }
    }
}

#[test]
fn delivery_disposition_is_known_validated_and_retained() {
    let mut value = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("QA".into()),
        substate: Some("Running".into()),
        repositories: vec![KanbanRepository {
            name: "pivan".into(),
            pull_requests: vec![KanbanPullRequest {
                number: Some(42),
                ..Default::default()
            }],
            ..Default::default()
        }],
        ..Default::default()
    })
    .unwrap();
    let disposition =
        serde_json::json!({"kind":"accepted-unmerged", "reason":"Separate review", "future":42});
    value["repositories"][0]["pullRequests"][0]["deliveryDisposition"] = disposition.clone();
    let parsed = parse_kanban_metadata(&value.to_string());
    assert!(
        parsed.read_warnings.is_empty(),
        "{:?}",
        parsed.read_warnings
    );
    assert_eq!(
        serde_json::to_value(parsed).unwrap()["repositories"][0]["pullRequests"][0]
            ["deliveryDisposition"],
        disposition
    );
    for bad in [
        serde_json::json!({}),
        serde_json::json!([]),
        serde_json::json!("accepted-unmerged"),
        serde_json::json!({"kind":"other", "reason":"why"}),
        serde_json::json!({"kind":"accepted-unmerged", "reason":" "}),
        serde_json::json!({"kind":"accepted-unmerged", "reason":4}),
    ] {
        value["repositories"][0]["pullRequests"][0]["deliveryDisposition"] = bad;
        assert!(!parse_kanban_metadata(&value.to_string())
            .read_warnings
            .is_empty());
    }
    value["repositories"][0]["pullRequests"][0]["deliveryDisposition"] = serde_json::Value::Null;
    assert!(parse_kanban_metadata(&value.to_string())
        .read_warnings
        .is_empty());
}

#[test]
fn unsupported_kanban_versions_have_no_executable_or_timing_metadata() {
    for version in [0, 2, 3, 4] {
        let mut value = serde_json::to_value(KanbanMetadata {
            current_lane: Some("Done".into()),
            substate: Some("Complete".into()),
            implementation_started_at: Some("2026-09-30T07:41:58Z".into()),
            ..Default::default()
        })
        .unwrap();
        value["schemaVersion"] = serde_json::json!(version);
        let parsed = parse_kanban_metadata(&value.to_string());
        assert!(!parsed.read_warnings.is_empty());
        assert!(parsed.implementation_started_at.is_none());
        assert!(parsed.repositories.is_empty());
        assert!(latest_kanban_done_transition_at(Some(&parsed)).is_none());
    }
    for content in ["malformed", "null", "{}", r#"{"schemaVersion":"3"}"#] {
        assert!(!parse_kanban_metadata(content).read_warnings.is_empty());
    }
}

#[test]
fn migrated_v1_keeps_stored_starts_and_latest_done_instants() {
    for (start, done, duration) in [
        ("2026-09-30T07:41:58Z", "2026-09-30T10:39:38Z", 10_660),
        ("2026-10-02T10:32:31Z", "2026-10-02T11:51:23Z", 4_732),
    ] {
        let mut value = serde_json::to_value(KanbanMetadata {
            schema_version: 1,
            classification: Some(KanbanClassification {
                work_type: "test".into(),
                area: "kanban".into(),
                extensions: Default::default(),
            }),
            current_lane: Some("Done".into()),
            substate: Some("Complete".into()),
            implementation_started_at: Some(start.into()),
            ..Default::default()
        })
        .unwrap();
        value["transitions"] = serde_json::json!([
            {"toLane":"Done", "at":done},
            {"toLane":"Coding", "at":"2026-10-03T00:00:00Z"}
        ]);
        let parsed = parse_kanban_metadata(&value.to_string());
        assert!(
            parsed.read_warnings.is_empty(),
            "{:?}",
            parsed.read_warnings
        );
        assert_eq!(parsed.implementation_started_at.as_deref(), Some(start));
        let completed = latest_kanban_done_transition_at(Some(&parsed)).unwrap();
        assert_eq!(
            (chrono::DateTime::parse_from_rfc3339(&completed).unwrap()
                - chrono::DateTime::parse_from_rfc3339(start).unwrap())
            .num_seconds(),
            duration
        );
        value["localValidation"] = serde_json::json!({"observations": []});
        let extended = parse_kanban_metadata(&value.to_string());
        assert!(extended.read_warnings.is_empty());
        assert_eq!(
            serde_json::to_value(extended).unwrap()["localValidation"],
            value["localValidation"]
        );
    }
    let mut value = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Done".into()),
        substate: Some("Complete".into()),
        ..Default::default()
    })
    .unwrap();
    value["implementationStartedAt"] = serde_json::json!("2026-03-29T01:30:00+01:00");
    value["transitions"] = serde_json::json!([
        {"toLane":"Done","at":"2026-03-29T03:30:00+02:00"},
        {"toLane":"Done","at":"2026-03-29T01:45:00Z"}
    ]);
    let parsed = parse_kanban_metadata(&value.to_string());
    assert!(
        parsed.read_warnings.is_empty(),
        "{:?}",
        parsed.read_warnings
    );
    assert_eq!(
        latest_kanban_done_transition_at(Some(&parsed)).as_deref(),
        Some("2026-03-29T01:45:00+00:00")
    );
    value["implementationStartedAt"] = serde_json::json!("2026-03-29T01:30:00.123+01:00");
    assert!(!parse_kanban_metadata(&value.to_string())
        .read_warnings
        .is_empty());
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
fn full_brief_sections_preserve_all_text_without_changing_excerpts() {
    let token = "界".repeat(300);
    let content = format!(
        "## Goal\n**Read** `everything`.\n\nSecond paragraph {token}\n### Detail\n- [ ] Keep this detail too.\n## Notes\nNot part of Goal."
    );
    assert_eq!(
        extract_full_markdown_section(&content, "Goal"),
        Some(format!(
            "Read everything. Second paragraph {token} Keep this detail too."
        ))
    );
    assert_eq!(
        extract_markdown_section(&content, "Goal"),
        Some("Read everything.".into())
    );
    assert_eq!(
        extract_full_markdown_section("## Goal\n\n## Notes\nOther", "Goal"),
        None
    );
    assert_eq!(extract_full_markdown_section(&content, "Absent"), None);
    let long = format!("## Goal\n{token}");
    assert_eq!(extract_full_markdown_section(&long, "Goal"), Some(token));
    assert_eq!(
        extract_markdown_section(&long, "Goal"),
        Some(format!("{}…", "界".repeat(220)))
    );
}

#[test]
fn kanban_serialization_fallback_and_completion_remain_tolerant() {
    let mut value = serde_json::to_value(KanbanMetadata {
        schema_version: 1,
        classification: Some(KanbanClassification {
            work_type: "test".into(),
            area: "kanban".into(),
            extensions: Default::default(),
        }),
        current_lane: Some("Done".into()),
        substate: Some("Complete".into()),
        ..Default::default()
    })
    .unwrap();
    let mut scheduler = serde_json::to_value(KanbanScheduler::default()).unwrap();
    scheduler["deadline"] = serde_json::Value::String("not a timestamp".into());
    value["scheduler"] = scheduler;
    let parsed = parse_kanban_metadata(&value.to_string());
    assert!(parsed.read_warnings.is_empty());
    assert!(serde_json::to_value(parsed).unwrap()["scheduler"]
        .get("deadline")
        .is_none());
    value["successor"] = serde_json::Value::Null;
    assert!(parse_kanban_metadata(&value.to_string()).read_warnings[0]
        .starts_with("Could not parse schemaVersion 1 kanban.json:"));
    value.as_object_mut().unwrap().remove("successor");
    value["lastUpdated"] = serde_json::Value::String("2026-99-22T00:00:00Z".into());
    assert!(parse_kanban_metadata(&value.to_string()).read_warnings[0]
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

#[test]
fn successful_trace_evidence_is_affirmative_bounded_and_maintenance_stable() {
    for heading in [
        "### 2026-10-09 07:52",
        "### 2026-10-09 07:52 — Attributed close",
    ] {
        for result in [
            "- Canonical task-finalize returned RESULT: finalized, accepted by operator; lifecycle persisted, lock removed.",
            "- Canonical finalizer returned RESULT finalized, accepted by operator, lifecycle persisted and lock removed.",
            "- Canonical task-finalize returned RESULT: finalized-partial; lifecycle persisted; native tail pending.",
        ] {
            let trace = format!("{heading}\n{result}\n");
            assert_eq!(trace_lifecycle_completed_at(&trace).as_deref(), Some("2026-10-09T07:52:00"), "{trace}");
            let maintenance = format!("{trace}\n### 2026-10-28 18:42 — Manual scratch removal\n- CI succeeded; resources removed. No lifecycle mutation.\n### 2026-10-29 10:00 — Bookkeeping\n- Lane/state: Done / Complete. Next action: none.\n");
            assert_eq!(trace_lifecycle_completed_at(&maintenance), trace_lifecycle_completed_at(&trace));
            let example = format!("{maintenance}\n### 2026-10-29 11:00 — Example finalizer output\n{result}");
            assert_eq!(trace_lifecycle_completed_at(&example), trace_lifecycle_completed_at(&trace));
        }
    }
}

#[test]
fn successful_trace_evidence_rejects_activity_examples_intentions_and_conflicts() {
    let close = "- Canonical finalizer returned RESULT finalized, lifecycle persisted.";
    for trace in [
        "### 2026-10-09 07:52 — Done".to_string(),
        "### 2026-10-09 07:52 — close\n- Next: canonical finalizer; CI succeeded; PR merged.".into(),
        "### 2026-10-09 07:52 — close\n- Canonical finalizer returned RESULT finalized=false, lifecycle persisted.".into(),
        "### 2026-10-09 07:52 — close\n- Canonical finalizer returned RESULT finalized, lifecycle not persisted.".into(),
        format!("### 2026-10-09 07:52\n> {close}"),
        format!("### 2026-10-09 07:52\n    {close}"),
        format!("```md\n### 2026-10-09 07:52\n{close}\n```"),
        format!("~~~md\n### 2026-10-09 07:52\n{close}\n~~~"),
        format!("<!--\n### 2026-10-09 07:52\n{close}\n-->"),
        format!("### 2026-02-30 07:52\n{close}"),
        format!("### 2026-10-09\n{close}"),
        format!("### 2026-1-09 07:52\n{close}"),
        format!("### 2026-10-09 07:52 — Example result\n{close}"),
        format!("### 2026-10-09 07:52\n#### Example\n{close}"),
        close.to_string(),
        format!("### 2026-10-09 07:52\n{close}\n### 2026-10-10 07:52\n{close}"),
        format!("### 2026-10-09 07:52\n{close}\n### 2026-10-08 07:52\n- Canonical checklist status: 🟡 In progress."),
        format!("### 2026-10-09 07:52\n{close}\n### 2026-10-10 07:52\n- Canonical checklist status: 🟡 In progress."),
        format!("### 2026-10-09 07:52\n{close}\n### 2026-10-10 07:52\n- Canonical checklist status: ❌ Cancelled."),
    ] {
        assert_eq!(trace_lifecycle_completed_at(&trace), None, "{trace}");
    }
    let reclosed = format!("### 2026-10-09 07:52\n{close}\n### 2026-10-10 08:00\n- Canonical checklist status: 🟡 In progress.\n### 2026-10-10 09:00\n{close}");
    assert_eq!(
        trace_lifecycle_completed_at(&reclosed).as_deref(),
        Some("2026-10-10T09:00:00")
    );
}

#[test]
fn terminal_age_selects_latest_valid_event_without_changing_successful_completion() {
    let kanban = KanbanMetadata {
        transitions: vec![
            ("Done", "2026-09-22T10:00:00Z"),
            ("Cancelled", "2026-09-22T13:00:00+02:00"),
            ("Done", "bad"),
            ("Cancelled", "2026-02-30T00:00:00Z"),
            ("Coding", "2026-10-01T00:00:00Z"),
            ("Done", "2026-09-01T00:00:00Z"),
        ]
        .into_iter()
        .map(|(lane, at)| KanbanTransition {
            to_lane: Some(lane.into()),
            at: Some(at.into()),
            ..Default::default()
        })
        .collect(),
        ..Default::default()
    };
    assert_eq!(
        latest_kanban_terminal_transition_at(Some(&kanban)).as_deref(),
        Some("2026-09-22T13:00:00+02:00")
    );
    assert_eq!(
        latest_kanban_done_transition_at(Some(&kanban)).as_deref(),
        Some("2026-09-22T10:00:00+00:00")
    );
    assert!(latest_kanban_terminal_transition_at(None).is_none());
    for status in ["✅ Done", "❌ Cancelled", "Cancelled"] {
        assert!(is_terminal_task_status(Some(status)));
    }
    for status in [None, Some("🟡 In progress"), Some("🔴 Blocked")] {
        assert!(!is_terminal_task_status(status));
    }
    assert_eq!(latest_trace_heading_completed_at(
        "### 2026-09-22 10:30 — latest\n### 2026-09-01 10:20 — older\n### 2026-99-99 10:20 — invalid\n2027-01-01 00:00 body\n### 2027-01-01 00:00 — "
    ).as_deref(), Some("2026-09-22T10:30:00"));
}

#[test]
fn historical_path_parser_handles_invalid_input_without_panic() {
    let content = serde_json::json!({
        "schemaVersion": 1,
        "paths": {
            "epics/E0001-example/T01é-task": "epics/E0001-example/T0001-task",
            "epics/E0001-example/T001-valid": "epics/E0001-example/T0001-valid",
        }
    })
    .to_string();
    let results = parse_historical_paths(content.as_bytes()).unwrap();
    assert!(
        results.iter().any(|r| r.is_err()),
        "expected at least one error entry"
    );
}
