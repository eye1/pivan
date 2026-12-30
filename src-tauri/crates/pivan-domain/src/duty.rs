use crate::session_idle::Role;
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

pub fn is_not_started(checklist: &str) -> bool {
    parse_task_status(checklist).0.as_deref() == Some("🟡 Not started")
}

pub fn autostart_packet(checklist: &str, allow_dependencies: bool) -> bool {
    is_not_started(checklist)
        && parse_task_creation_state_marker(checklist).as_deref() == Some("finalized")
        && (allow_dependencies
            || !checklist
                .lines()
                .any(|line| line.trim_start().starts_with("Blocked by:")))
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
    pub unstarted_repair: bool,
}

pub fn check_start(action: &str, target: StartTarget) -> Result<(), &'static str> {
    if !matches!(action, "start" | "review" | "friction") {
        return Err("A duty session may only inspect an open item or start a task it reopened");
    }
    if target.coordinator_watched {
        return Err("A coordinator watches this task now; leave it to that session");
    }
    if action == "start" && target.unstarted_repair {
        return Ok(());
    }
    if matches!(action, "review" | "friction") && target.item != ItemState::Current {
        return Err("Only a current duty item can be reviewed or inspected for friction");
    }
    if action == "start" && (target.item == ItemState::Never || target.done) {
        return Err("Only a task this duty session reopened can be started");
    }
    Ok(())
}

#[derive(Clone, Copy, Debug)]
pub enum CloseTarget {
    Helper(Role),
    ReplacedWorker,
}

pub fn may_close(target: CloseTarget, started_here: bool) -> bool {
    match target {
        CloseTarget::Helper(Role::Implementation) => false,
        CloseTarget::Helper(Role::Review | Role::Friction | Role::Planning)
        | CloseTarget::ReplacedWorker => started_here,
    }
}
