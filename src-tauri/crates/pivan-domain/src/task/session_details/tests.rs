use super::*;
use crate::task::metadata::{KanbanScheduler, KanbanTransition};

fn at(minute: u8) -> String {
    format!("2026-12-24T11:{minute:02}:00Z")
}

fn json(text: &str) -> Value {
    serde_json::from_str(text).unwrap()
}

fn usage(amount: f64) -> Value {
    json(&format!(r#"{{"cost":{{"total":{amount}}}}}"#))
}

fn reply(minute: u8, id: &str, usage: Value) -> Value {
    let at = at(minute);
    json(&format!(
        r#"{{"type":"message","timestamp":"{at}","message":{{"role":"assistant","provider":"p","model":"{id}","usage":{usage}}}}}"#
    ))
}

fn add(builder: &mut SessionDetailsBuilder, review: bool, entries: Vec<Value>) {
    builder
        .add_transcript(review, entries.into_iter().map(Ok::<_, ()>))
        .unwrap();
}

fn reopen(minute: u8) -> KanbanTransition {
    KanbanTransition {
        from_lane: Some("Done".into()),
        to_lane: Some("Coding".into()),
        at: Some(at(minute)),
        ..Default::default()
    }
}

#[test]
fn sums_all_pi_usage_by_model_and_splits_resumed_work_at_first_reopening() {
    let metadata = KanbanMetadata {
        planner_model: Some("p/planner".into()),
        planning_session_cost_usd: Some(0.5),
        transitions: vec![reopen(20), reopen(30)],
        ..Default::default()
    };
    let mut builder = SessionDetailsBuilder::new(&metadata);
    add(
        &mut builder,
        false,
        vec![
            json(r#"{"type":"session","timestamp":"2026-12-24T11:01:00Z"}"#),
            reply(2, "build", usage(1.0)),
            json(
                r#"{"type":"message","message":{"role":"toolResult","usage":{"cost":{"total":0.25}}}}"#,
            ),
            json(r#"{"type":"model_change","provider":"p","modelId":"second"}"#),
            json(r#"{"type":"compaction","usage":{"cost":{"total":0.5}}}"#),
            json(
                r#"{"type":"usage","provider":"p","model":"build","usage":{"cost":{"total":0.25}}}"#,
            ),
            reply(9, "second", usage(1.0)),
            json(
                r#"{"type":"branch_summary","timestamp":"2026-12-24T11:20:00Z","usage":{"cost":{"total":0.25}}}"#,
            ),
            reply(25, "second", usage(2.0)),
            reply(35, "second", usage(0.25)),
        ],
    );
    add(&mut builder, true, vec![reply(16, "reviewer", usage(0.25))]);
    let details = builder.finish("### 2026-12-24 13:15 — Review decided");
    assert_eq!(details.reviewed, Reviewed::Yes);
    assert!(details.extra_fixes);
    assert_eq!(
        details
            .rows
            .iter()
            .map(|row| (
                row.kind,
                row.model.as_deref().unwrap(),
                row.known_cost_usd.unwrap(),
                row.incomplete
            ))
            .collect::<Vec<_>>(),
        [
            (SessionKind::Planning, "p/planner", 0.5, false),
            (SessionKind::Implementation, "p/build", 1.5, false),
            (SessionKind::Implementation, "p/second", 1.5, false),
            (SessionKind::Review, "p/reviewer", 0.25, false),
            (SessionKind::FollowUpFixes, "p/second", 2.5, false),
        ]
    );
}

#[test]
fn times_completed_entries_without_waiting_and_keeps_tools_with_their_reply() {
    let mut builder = SessionDetailsBuilder::new(&KanbanMetadata {
        transitions: vec![reopen(20)],
        ..Default::default()
    });
    let timed_entry = |minute, mut entry: Value| {
        entry["timestamp"] = at(minute).into();
        entry
    };
    let user = |minute| {
        timed_entry(
            minute,
            json(r#"{"type":"message","message":{"role":"user"}}"#),
        )
    };
    let mut calling = reply(3, "build", usage(1.0));
    calling["message"]["timestamp"] = timestamp(&at(1)).unwrap().into();
    calling["message"]["stopReason"] = "toolUse".into();
    add(
        &mut builder,
        false,
        vec![
            user(1),
            calling,
            timed_entry(4, json(r#"{"type":"compaction"}"#)),
            timed_entry(
                5,
                json(r#"{"type":"model_change","provider":"p","modelId":"second"}"#),
            ),
            timed_entry(
                6,
                json(r#"{"type":"message","message":{"role":"toolResult"}}"#),
            ),
            timed_entry(7, json(r#"{"type":"branch_summary"}"#)),
            user(8),
            reply(10, "second", usage(0.0)),
            timed_entry(18, json(r#"{"type":"compaction"}"#)),
            user(21),
            reply(22, "second", Value::Null),
        ],
    );
    let facts = builder.finish("");
    let times: Vec<_> = facts
        .rows
        .iter()
        .map(|row| {
            (
                row.kind,
                row.model.as_deref(),
                row.working_ms,
                row.time_incomplete,
                row.incomplete,
            )
        })
        .collect();
    assert_eq!(
        times,
        [
            (
                SessionKind::Implementation,
                Some("p/build"),
                Some(5 * 60_000),
                false,
                false
            ),
            (
                SessionKind::Implementation,
                Some("p/second"),
                Some(2 * 60_000),
                false,
                false
            ),
            (
                SessionKind::FollowUpFixes,
                Some("p/second"),
                Some(60_000),
                false,
                true
            ),
        ]
    );
}

#[test]
fn missing_or_reversed_entry_times_preserve_unknown_and_measured_zero() {
    let mut builder = SessionDetailsBuilder::new(&KanbanMetadata::default());
    let mut untimed = reply(1, "partial", usage(0.0));
    untimed.as_object_mut().unwrap().remove("timestamp");
    untimed["message"]["timestamp"] = timestamp(&at(1)).unwrap().into();
    let mut unknown = untimed.clone();
    unknown["message"]["model"] = "unknown".into();
    builder.add_planner_transcript(
        [
            unknown,
            untimed,
            reply(2, "partial", usage(0.0)),
            reply(1, "partial", usage(0.0)),
            reply(1, "partial", usage(0.0)),
        ]
        .into_iter()
        .map(Ok::<_, ()>),
    );
    let facts = builder.finish("");
    assert_eq!(facts.rows.len(), 2);
    assert_eq!(facts.rows[0].model.as_deref(), Some("p/partial"));
    assert_eq!(facts.rows[0].working_ms, Some(0));
    assert!(facts.rows[0].time_incomplete);
    assert_eq!(facts.rows[1].working_ms, None);
    assert!(facts.rows[1].time_incomplete);
    assert!(!facts.rows[1].incomplete);
}

#[test]
fn missing_usage_is_not_zero_and_model_changes_alone_do_not_count_as_reviews() {
    let mut builder = SessionDetailsBuilder::new(&KanbanMetadata::default());
    add(
        &mut builder,
        true,
        vec![json(
            r#"{"type":"model_change","provider":"p","modelId":"empty"}"#,
        )],
    );
    add(
        &mut builder,
        false,
        vec![
            reply(1, "build", Value::Null),
            reply(2, "build", usage(0.25)),
            reply(3, "free", usage(0.0)),
        ],
    );
    let details = builder.finish("");
    assert_eq!(details.reviewed, Reviewed::No);
    assert!(!details.extra_fixes);
    assert_eq!(details.rows.len(), 2);
    assert_eq!(details.rows[0].known_cost_usd, Some(0.25));
    assert!(details.rows[0].incomplete);
    assert_eq!(details.rows[1].known_cost_usd, Some(0.0));
    assert!(!details.rows[1].incomplete);
}

#[test]
fn uses_latest_saved_observation_for_a_missing_worker_and_respects_review_precedence() {
    let path = "/pi/sessions/one.jsonl";
    let metadata = KanbanMetadata {
        transitions: vec![reopen(20)],
        historical_execution_evidence: vec![json(
            r#"{"field":"scheduler","value":{
                "piSessionPath":"/pi/sessions/one.jsonl","sessionCostUsd":0.125,"executionModel":"p/old"
            }}"#,
        )],
        scheduler: Some(KanbanScheduler {
            pi_session_path: Some(path.into()),
            execution_model: Some("p/last".into()),
            session_cost_usd: Some(0.25),
            started: Some(at(21)),
            ..Default::default()
        }),
        ..Default::default()
    };
    let saved = saved_workers(&metadata);
    assert_eq!(saved.len(), 1);
    for (trace, reviewed) in [
        ("", Reviewed::Unknown),
        ("### 2026-12-24 13:15 — Review decided", Reviewed::NotNeeded),
    ] {
        let mut builder = SessionDetailsBuilder::new(&metadata);
        builder.add_missing(&saved[path]);
        builder.add_missing(&SavedWorker::default());
        let details = builder.finish(trace);
        assert_eq!(details.reviewed, reviewed);
        assert_eq!(details.rows.len(), 1);
        let row = &details.rows[0];
        assert_eq!(row.kind, SessionKind::FollowUpFixes);
        assert_eq!(row.model.as_deref(), Some("p/last"));
        assert_eq!(row.known_cost_usd, Some(0.25));
        assert_eq!(row.working_ms, None);
        assert!(row.time_incomplete);
        assert!(!row.incomplete);
    }
}
