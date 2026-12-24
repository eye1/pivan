use crate::session_idle::Role;
use crate::task::{
    friction::count_unprocessed_entries,
    metadata::{
        checklist_lifecycle, is_successful_done_status, parse_task_status, ChecklistLifecycle,
    },
    progress::visible_lines,
};
use serde::Serialize;

#[cfg(test)]
mod tests;

const DECIDED: &str = "Review decided";
const REOPENED: &str = "task reopened";

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OpenItem {
    pub task: String,
    pub closed_at_ms: i64,
    pub review_decided: bool,
    pub unprocessed_friction: u32,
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

pub fn review_decided(trace: &str) -> bool {
    visible_lines(trace)
        .into_iter()
        .filter_map(entry_note)
        .fold(false, |decided, note| match note {
            DECIDED => true,
            REOPENED => false,
            _ => decided,
        })
}

fn entry_note(line: &str) -> Option<&str> {
    let (_stamp, note) = line.strip_prefix("### ")?.split_once(" — ")?;
    Some(note.trim_end())
}

pub fn open_item(task: &str, closed_at_ms: i64, trace: &str, friction: &str) -> Option<OpenItem> {
    let item = OpenItem {
        task: task.into(),
        closed_at_ms,
        review_decided: review_decided(trace),
        unprocessed_friction: count_unprocessed_entries(friction),
    };
    (!item.review_decided || item.unprocessed_friction > 0).then_some(item)
}

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum ItemState {
    Current,
    Earlier,
    Never,
}

#[derive(Clone, Copy)]
pub struct StartTarget {
    pub item: ItemState,
    pub done: bool,
    pub coordinator_watched: bool,
}

pub fn check_start(action: &str, target: StartTarget) -> Result<(), &'static str> {
    if !matches!(action, "start" | "review") {
        return Err("A duty session may only review an open item or start a task it reopened");
    }
    if target.coordinator_watched {
        return Err("A coordinator watches this task now; leave it to that session");
    }
    if action == "review" && target.item != ItemState::Current {
        return Err("Only a current duty item can be reviewed");
    }
    if action == "start" && (target.item == ItemState::Never || target.done) {
        return Err("Only a task this duty session reopened can be started");
    }
    Ok(())
}

pub fn may_close(role: Role, started_here: bool, current_item: bool) -> bool {
    match role {
        Role::Review | Role::Planning => started_here,
        Role::Implementation => current_item,
    }
}
