use std::path::Path;

use pivan_domain::session_idle::Role;
use pivan_domain::task::{
    metadata::{is_terminal_task_status, parse_task_status},
    recorded_facts,
};
use serde_json::Value;

use super::channel;
use crate::duty::work::read_optional;

pub(super) fn read_kanban(folder: &Path) -> Option<Value> {
    channel::read_json(&folder.join("kanban.json"), 1024 * 1024).ok()
}

pub(super) fn for_idle(role: Role, folder: &Path, kanban: Option<&Value>) -> Option<String> {
    if role != Role::Implementation {
        return None;
    }
    let checklist = read_optional(&folder.join("checklist.md")).ok()??;
    is_terminal_task_status(parse_task_status(&checklist).0.as_deref())
        .then(|| summarize(folder, kanban))
}

pub(super) fn summarize(folder: &Path, kanban: Option<&Value>) -> String {
    let friction = read_optional(&folder.join("friction.md"))
        .ok()
        .map(Option::unwrap_or_default);
    recorded_facts::summarize(kanban, friction.as_deref())
}
