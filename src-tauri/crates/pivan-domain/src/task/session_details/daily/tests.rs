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
    cache.daily_rows()
}

fn row(day: &str, kind: CostType, usd: Option<f64>, incomplete: bool) -> DailyCostRow {
    DailyCostRow {
        date: day.to_owned(),
        kind,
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
    assert!(CostCache::parse(br#"{"version":2,"files":{}}"#).is_err());
    assert!(CostCache::parse(b"{").is_err());
}
