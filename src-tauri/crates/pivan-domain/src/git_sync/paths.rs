//! Lexical rules only: selected-root authorization, orphan locks, and Git diff
//! observations belong to the outer adapter. Preserve the legacy parser grammar.

pub fn is_operational_state_path(rel: &str) -> bool {
    rel == "README.md"
        || is_epic_state_path(rel)
        || is_task_lock_path(rel)
        || is_root_task_state_path(rel)
}

fn is_epic_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 3
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && matches!(parts[2], "INDEX.md" | "epic.md" | "repos.json" | "notes.md")
}

fn is_task_lock_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 4
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && parts[3] == ".lock"
}

fn is_root_task_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 4
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && matches!(
            parts[3],
            "checklist.md"
                | "plan.md"
                | "trace.md"
                | "kanban.json"
                | "friction.md"
                | "tech-spec.md"
        )
}

pub fn epic_index_conflict_slug(rel: &str) -> Option<String> {
    let parts = rel.split('/').collect::<Vec<_>>();
    if parts.len() == 3
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2] == "INDEX.md"
    {
        Some(parts[1].to_string())
    } else {
        None
    }
}

pub fn epic_status_path_slug(rel: &str) -> Option<String> {
    let parts = rel.split('/').collect::<Vec<_>>();
    if parts.len() == 3 && parts[0] == "epics" && parts[1].starts_with('E') && parts[2] == "epic.md"
    {
        Some(parts[1].to_string())
    } else {
        None
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocalAheadPath {
    Operational,
    NeedsStatusOnlyDiff,
    Unsafe,
}

/// This allowlist is intentionally narrower than pending operational state.
/// Never infer that authored epic content is status-only from its filename.
pub fn local_ahead_path(rel: &str) -> LocalAheadPath {
    if rel == "README.md" || epic_index_conflict_slug(rel).is_some() {
        LocalAheadPath::Operational
    } else if epic_status_path_slug(rel).is_some() {
        LocalAheadPath::NeedsStatusOnlyDiff
    } else if is_task_lock_path(rel) || is_root_task_state_path(rel) {
        LocalAheadPath::Operational
    } else {
        LocalAheadPath::Unsafe
    }
}

#[cfg(test)]
mod tests;
