use super::*;
use crate::task::metadata::KanbanMetadata;
use crate::task::session_details::{SessionDetailsBuilder, SessionRole};
use chrono::{FixedOffset, MappedLocalTime, NaiveDateTime, Offset, Utc};

fn utc(millis: i64) -> Option<NaiveDate> {
    calendar_day(&Utc, millis)
}

fn date(day: &str) -> NaiveDate {
    day.parse().unwrap()
}

fn at(value: &str) -> i64 {
    DateTime::parse_from_rfc3339(value)
        .unwrap()
        .timestamp_millis()
}

fn header(timestamp: &str) -> Value {
    serde_json::json!({"type": "session", "id": "one", "timestamp": timestamp})
}

fn reply(timestamp: &str, cost: Option<f64>) -> Value {
    let usage = match cost {
        Some(total) => serde_json::json!({"cost": {"total": total}}),
        None => serde_json::json!({}),
    };
    serde_json::json!({"type": "message", "timestamp": timestamp, "message": {
        "role": "assistant", "provider": "p", "model": "m", "usage": usage,
    }})
}

fn read(entries: &[Value], reopened: Option<i64>) -> SessionCost {
    let mut file = SessionCost::new(cost_header(&entries[0]).unwrap());
    for entry in entries {
        file.add(entry, reopened, &utc);
    }
    file
}

fn rows(name: &str, file: SessionCost) -> Vec<DailyCostRow> {
    let mut cache = CostCache::empty();
    cache.files.insert(name.to_owned(), file);
    cache.daily_rows(&EpicRecords::default())
}

fn row(day: &str, kind: CostType, usd: Option<f64>, incomplete: bool) -> DailyCostRow {
    DailyCostRow {
        date: day.to_owned(),
        kind,
        model: Some("p/m".to_owned()),
        epic_id: matches!(kind, CostType::Implementation | CostType::FollowUp)
            .then(|| "E0001".to_owned()),
        known_cost_usd: usd,
        incomplete,
    }
}

const WORKER: &str = "kanban__workflow-1__attempt-1__E0001-epic__epic.md__T0001-thing.jsonl";

#[test]
fn days_add_up_to_the_card_rows_for_the_same_entries() {
    let entries = [
        header("2026-03-01T10:00:00Z"),
        reply("2026-03-01T10:01:00Z", Some(0.25)),
        serde_json::json!({"type": "usage", "timestamp": "2026-03-01T10:02:00Z",
            "usage": {"cost": {"total": 0.5}}}),
        serde_json::json!({"type": "compaction", "timestamp": "2026-03-02T10:00:00Z",
            "usage": {"cost": {"total": 1.0}}}),
        serde_json::json!({"type": "message", "timestamp": "2026-03-02T10:01:00Z", "message": {
            "role": "toolResult", "usage": {"cost": {"total": 2.0}}}}),
        reply("2026-03-02T10:02:00Z", None),
    ];
    let card = SessionDetailsBuilder::new(&KanbanMetadata::default())
        .session_rows(
            SessionRole::Worker,
            entries.iter().cloned().map(Ok::<_, ()>),
        )
        .unwrap();
    let card_total: f64 = card.iter().filter_map(|row| row.known_cost_usd).sum();
    let days = rows(WORKER, read(&entries, None));
    assert_eq!(
        days,
        [
            row("2026-03-01", CostType::Implementation, Some(0.75), false),
            row("2026-03-02", CostType::Implementation, Some(3.0), true),
        ]
    );
    let day_total: f64 = days.iter().filter_map(|row| row.known_cost_usd).sum();
    assert_eq!(day_total, card_total);
    assert!(card.iter().any(|row| row.incomplete));
}

#[test]
fn a_session_without_a_model_reply_counts_nothing() {
    let entries = [
        header("2026-03-01T10:00:00Z"),
        serde_json::json!({"type": "usage", "timestamp": "2026-03-01T10:02:00Z",
            "usage": {"cost": {"total": 0.5}}}),
    ];
    assert!(rows(WORKER, read(&entries, None)).is_empty());
}

#[test]
fn replies_from_the_first_reopening_on_are_follow_up() {
    let entries = [
        header("2026-03-01T10:00:00Z"),
        reply("2026-03-01T10:01:00Z", Some(1.0)),
        reply("2026-03-01T12:00:00Z", Some(2.0)),
    ];
    let reopened = Some(at("2026-03-01T12:00:00Z"));
    assert_eq!(
        rows(WORKER, read(&entries, reopened)),
        [
            row("2026-03-01", CostType::Implementation, Some(1.0), false),
            row("2026-03-01", CostType::FollowUp, Some(2.0), false),
        ]
    );
}

#[test]
fn a_fork_skips_the_replies_it_copied() {
    let entries = [
        serde_json::json!({"type": "session", "id": "two", "timestamp": "2026-03-02T00:00:00Z",
            "parentSession": "/sessions/one.jsonl"}),
        reply("2026-03-01T10:00:00Z", Some(5.0)),
        serde_json::json!({"type": "compaction", "timestamp": "2026-03-02T01:00:00Z",
            "usage": {"cost": {"total": 1.5}}}),
    ];
    assert_eq!(
        rows("fork.jsonl", read(&entries, None)),
        [row("2026-03-02", CostType::Other, Some(1.5), false)]
    );
}

#[test]
fn an_unknown_price_marks_the_day_and_an_unpriced_day_has_no_amount() {
    let entries = [
        header("2026-03-01T10:00:00Z"),
        reply("2026-03-01T10:01:00Z", None),
        reply("2026-03-02T10:01:00Z", Some(0.0)),
    ];
    assert_eq!(
        rows(WORKER, read(&entries, None)),
        [
            row("2026-03-01", CostType::Implementation, None, true),
            row("2026-03-02", CostType::Implementation, Some(0.0), false),
        ]
    );
}

#[derive(Clone, Copy, Debug)]
struct SpringForward;

impl SpringForward {
    fn offset(utc: NaiveDateTime) -> FixedOffset {
        let change = date("2026-03-29").and_hms_opt(1, 0, 0).unwrap();
        FixedOffset::east_opt(if utc < change { 3600 } else { 7200 }).unwrap()
    }
}

impl TimeZone for SpringForward {
    type Offset = FixedOffset;

    fn from_offset(_: &FixedOffset) -> Self {
        Self
    }

    fn offset_from_local_date(&self, local: &NaiveDate) -> MappedLocalTime<FixedOffset> {
        self.offset_from_local_datetime(&local.and_hms_opt(0, 0, 0).unwrap())
    }

    fn offset_from_local_datetime(&self, local: &NaiveDateTime) -> MappedLocalTime<FixedOffset> {
        MappedLocalTime::Single(Self::offset(*local))
    }

    fn offset_from_utc_date(&self, utc: &NaiveDate) -> FixedOffset {
        Self::offset(utc.and_hms_opt(0, 0, 0).unwrap())
    }

    fn offset_from_utc_datetime(&self, utc: &NaiveDateTime) -> FixedOffset {
        Self::offset(*utc).fix()
    }
}

#[test]
fn a_reply_counts_on_its_local_day_across_a_clock_change() {
    let day = |value: &str| calendar_day(&SpringForward, at(value)).unwrap();
    assert_eq!(day("2026-03-28T22:30:00Z"), date("2026-03-28"));
    assert_eq!(day("2026-03-28T23:30:00Z"), date("2026-03-29"));
    assert_eq!(day("2026-03-29T22:30:00Z"), date("2026-03-30"));
}

#[test]
fn the_file_name_decides_before_the_saved_role() {
    assert_eq!(cost_source("kanban__review-1__a.jsonl"), CostSource::Review);
    assert_eq!(
        cost_source("kanban__friction-1__a.jsonl"),
        CostSource::Friction
    );
    assert_eq!(
        cost_source(WORKER),
        CostSource::Worker(Some(("E0001-epic", "T0001-thing")))
    );
    assert_eq!(
        cost_source("guided-create-origin-ab.jsonl"),
        CostSource::Planning
    );
    let entries = [
        header("2026-03-01T10:00:00Z"),
        reply("2026-03-01T10:01:00Z", Some(1.0)),
    ];
    for (role, kind) in [
        (Some(Role::Epic), CostType::EpicAssistant),
        (Some(Role::Duty), CostType::Duty),
        (Some(Role::Friction), CostType::Friction),
        (Some(Role::Reviewer), CostType::Review),
        (Some(Role::Creator), CostType::Planning),
        (Some(Role::Task), CostType::Implementation),
        (Some(Role::Other), CostType::Other),
        (None, CostType::Other),
    ] {
        let mut file = read(&entries, None);
        file.role = role;
        assert_eq!(rows("plain.jsonl", file.clone())[0].kind, kind);
        assert_eq!(rows(WORKER, file)[0].kind, CostType::Implementation);
    }
}

#[test]
fn a_saved_record_keeps_reading_and_an_unknown_version_is_refused() {
    let entries = [
        header("2026-03-01T10:00:00Z"),
        reply("2026-03-01T10:01:00Z", Some(1.0)),
        reply("2026-03-02T10:01:00Z", Some(2.0)),
    ];
    let mut cache = CostCache::empty();
    cache.pending_through = Some("2026-03-04".into());
    cache
        .files
        .insert(WORKER.to_owned(), read(&entries[..2], None));
    let mut saved = CostCache::parse(&serde_json::to_vec(&cache).unwrap()).unwrap();
    assert_eq!(saved, cache);
    assert_eq!(saved.complete_from().as_deref(), Some("2026-03-05"));
    saved
        .files
        .get_mut(WORKER)
        .unwrap()
        .add(&entries[2], None, &utc);
    assert_eq!(saved.files[WORKER], read(&entries, None));
    assert!(CostCache::parse(br#"{"version":9,"files":{}}"#).is_err());
    assert!(CostCache::parse(b"{").is_err());
}

#[test]
fn each_cost_goes_to_the_model_the_sessions_card_names() {
    let priced = |total: f64| serde_json::json!({"cost": {"total": total}});
    let at = |minute: u32| format!("2026-03-01T10:{minute:02}:00Z");
    let entries = [
        header(&at(0)),
        reply(&at(1), Some(1.0)),
        serde_json::json!({"type": "model_change", "timestamp": at(2),
            "provider": "p", "modelId": "next"}),
        serde_json::json!({"type": "compaction", "timestamp": at(3), "usage": priced(2.0)}),
        serde_json::json!({"type": "branch_summary", "timestamp": at(4), "usage": priced(4.0)}),
        serde_json::json!({"type": "usage", "timestamp": at(5), "provider": "q",
            "model": "side", "usage": priced(8.0)}),
        serde_json::json!({"type": "message", "timestamp": at(6), "message": {
            "role": "toolResult", "usage": {"provider": "q", "model": "tool",
                "cost": {"total": 16.0}}}}),
        serde_json::json!({"type": "message", "timestamp": at(7), "message": {
            "role": "toolResult", "usage": priced(32.0)}}),
        reply(&at(8), Some(64.0)),
    ];
    let card = SessionDetailsBuilder::new(&KanbanMetadata::default())
        .session_rows(
            SessionRole::Worker,
            entries.iter().cloned().map(Ok::<_, ()>),
        )
        .unwrap();
    let card: BTreeMap<_, _> = card
        .into_iter()
        .map(|row| (row.model, row.known_cost_usd))
        .collect();
    let days: BTreeMap<_, _> = rows(WORKER, read(&entries, None))
        .into_iter()
        .map(|row| (row.model, row.known_cost_usd))
        .collect();
    let expected: BTreeMap<_, _> = [
        ("p/m", 65.0),
        ("p/next", 38.0),
        ("q/side", 8.0),
        ("q/tool", 16.0),
    ]
    .into_iter()
    .map(|(model, usd)| (Some(model.to_owned()), Some(usd)))
    .collect();
    assert_eq!(days, expected);
    assert_eq!(card, expected);
}

#[test]
fn a_version_1_file_converts_to_unknown_models_without_losing_cost() {
    let saved = br#"{"version":1,"pendingThrough":"2026-03-01","files":{"a.jsonl":{
        "headerId":"a","size":10,"modifiedNs":5,"consumed":10,"fingerprint":"f",
        "state":{"lastTime":1,"modelReply":true},
        "days":{"2026-03-02":{"usd":1.5},"2026-03-03":{"unknown":true}},
        "followUp":{"2026-03-04":{"usd":2.0,"unknown":true}}}}}"#;
    let cache = CostCache::parse(saved).unwrap();
    assert!(cache.converted && cache.models_pending);
    assert!(!cache.is_unchanged("a.jsonl", 10, 5));
    let unknown = |day, usd, incomplete| DailyCostRow {
        model: None,
        ..row(day, CostType::Other, usd, incomplete)
    };
    let expected = [
        unknown("2026-03-02", Some(1.5), false),
        unknown("2026-03-03", None, true),
        unknown("2026-03-04", Some(2.0), true),
    ];
    assert_eq!(cache.daily_rows(&EpicRecords::default()), expected);
    let again = CostCache::parse(&serde_json::to_vec(&cache).unwrap()).unwrap();
    assert!(!again.converted && again.models_pending);
    assert_eq!(again.daily_rows(&EpicRecords::default()), expected);
    assert_eq!(again.complete_from().as_deref(), Some("2026-03-02"));
}

#[test]
fn an_epic_comes_from_the_file_name_then_the_published_task_then_the_saved_record() {
    let mut epics = EpicRecords::default();
    epics.add_published("planner.jsonl".into(), "E0004");
    epics.add_published("planner.jsonl".into(), "E0002");
    epics.add_published("planner.jsonl".into(), "not-an-epic");
    for name in [WORKER, "planner.jsonl", "plain.jsonl"] {
        epics.add_saved(name.into(), "one".into(), Some("E0009".into()));
    }
    epics.add_saved("cleared.jsonl".into(), "one".into(), Some("E0009".into()));
    epics.add_saved("cleared.jsonl".into(), "one".into(), None);
    for (name, header_id, epic) in [
        (WORKER, "one", Some("E0001")),
        (
            "kanban__review-1__attempt-1__E0007-removed__epic.md__T0001-a.jsonl",
            "one",
            Some("E0007"),
        ),
        (
            "kanban__friction-1__attempt-1__E0008-x__epic.md__T0001-a.jsonl",
            "one",
            Some("E0008"),
        ),
        ("planner.jsonl", "one", Some("E0002")),
        ("plain.jsonl", "one", Some("E0009")),
        ("plain.jsonl", "another", None),
        ("cleared.jsonl", "one", None),
        ("unrecorded.jsonl", "one", None),
    ] {
        assert_eq!(epics.epic_of(name, header_id), epic, "{name} {header_id}");
    }
}
