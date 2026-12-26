use super::{cost, handoff, timestamp, SessionHandoff, SessionObservation, SessionRow};
use crate::task::metadata::{
    checklist_lifecycle, parse_task_status, ChecklistLifecycle, KanbanMetadata,
};
use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

const FIELD: &str = "savedSessions";

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct SavedSession {
    pub file: String,
    pub bytes: u64,
    pub rows: Vec<SessionRow>,
    #[serde(
        default,
        deserialize_with = "handoff::deserialize_optional",
        skip_serializing_if = "Option::is_none"
    )]
    pub handoff: Option<SessionHandoff>,
}

impl SavedSession {
    pub fn observation(&self) -> SessionObservation {
        SessionObservation {
            rows: self.rows.clone(),
            handoff: self.handoff.clone(),
        }
    }
}

pub fn saved_sessions(metadata: &KanbanMetadata) -> BTreeMap<String, SavedSession> {
    metadata
        .extensions
        .get(FIELD)
        .and_then(serde_json::Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|entry| SavedSession::deserialize(entry).ok())
        .filter(|session| session.file.ends_with(".jsonl") && !session.file.contains('/'))
        .map(|mut session| {
            for row in &mut session.rows {
                row.known_cost_usd = cost(row.known_cost_usd);
            }
            (session.file.clone(), session)
        })
        .collect()
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum CopyState {
    Outdated,
    Current,
    Shrunk,
}

pub fn copy_state(copy: Option<&SavedSession>, file_bytes: u64) -> CopyState {
    match copy.map(|copy| file_bytes.cmp(&copy.bytes)) {
        None | Some(std::cmp::Ordering::Greater) => CopyState::Outdated,
        Some(std::cmp::Ordering::Equal) => CopyState::Current,
        Some(std::cmp::Ordering::Less) => CopyState::Shrunk,
    }
}

const HEARTBEAT_WINDOW_MS: i64 = 6 * 60 * 60 * 1000;

fn run_is_active(metadata: &KanbanMetadata, now_ms: i64) -> bool {
    metadata.scheduler.as_ref().is_some_and(|run| {
        matches!(
            run.run_state.as_deref(),
            Some(
                "queued"
                    | "preflight"
                    | "starting"
                    | "running"
                    | "pausing"
                    | "stopping"
                    | "handoff-writing"
            )
        ) && run
            .last_heartbeat
            .as_deref()
            .and_then(timestamp)
            .is_some_and(|heartbeat| heartbeat >= now_ms - HEARTBEAT_WINDOW_MS)
    })
}

pub fn closed_for_saving(checklist: &str, metadata: &KanbanMetadata, now_ms: i64) -> Option<i64> {
    let status = parse_task_status(checklist).0?;
    let lane = if status.starts_with('✅') {
        "Done"
    } else if status.starts_with('❌') {
        "Cancelled"
    } else {
        return None;
    };
    if metadata.current_lane.as_deref() != Some(lane) || run_is_active(metadata, now_ms) {
        return None;
    }
    Some(match checklist_lifecycle(checklist) {
        ChecklistLifecycle::Closed(at) => at,
        ChecklistLifecycle::Active | ChecklistLifecycle::Unknown => 0,
    })
}
