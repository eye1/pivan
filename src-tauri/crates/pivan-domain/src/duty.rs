use crate::task::{
    friction::count_unprocessed_entries,
    metadata::{
        checklist_lifecycle, is_successful_done_status, is_terminal_task_status,
        parse_task_creation_state_marker, parse_task_status, ChecklistLifecycle,
    },
    review_decision::review_decided_since_reopen,
};
use serde::Serialize;

pub mod runs;
#[cfg(test)]
mod tests;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenItem {
    pub task: String,
    pub closed_at_ms: i64,
    pub review_decided: bool,
    pub unprocessed_friction: u32,
}

pub fn epic_finished(epic: &str) -> bool {
    is_terminal_task_status(parse_task_status(epic).0.as_deref())
}

pub fn autostart_packet(checklist: &str) -> bool {
    parse_task_status(checklist).0.as_deref() == Some("🟡 Not started")
        && parse_task_creation_state_marker(checklist).as_deref() == Some("finalized")
        && !checklist
            .lines()
            .any(|line| line.trim_start().starts_with("Blocked by:"))
}

pub fn start_held(trace: &str) -> bool {
    trace.lines().any(|line| line.starts_with("- Start held:"))
}

pub fn finished_since(checklist: &str, since_ms: i64) -> Option<i64> {
    if !is_successful_done_status(parse_task_status(checklist).0.as_deref()) {
        return None;
    }
    let ChecklistLifecycle::Closed(at) = checklist_lifecycle(checklist) else {
        return None;
    };
    (at > since_ms).then_some(at)
}

pub fn open_item(task: &str, closed_at_ms: i64, trace: &str, friction: &str) -> Option<OpenItem> {
    let item = OpenItem {
        task: task.into(),
        closed_at_ms,
        review_decided: review_decided_since_reopen(trace),
        unprocessed_friction: count_unprocessed_entries(friction),
    };
    (!item.review_decided || item.unprocessed_friction > 0).then_some(item)
}
