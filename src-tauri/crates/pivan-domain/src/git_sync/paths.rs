pub fn is_operational_state_path(rel: &str) -> bool {
    rel == "README.md"
        || is_epic_state_path(rel)
        || is_task_lock_path(rel)
        || is_root_task_state_path(rel)
}

fn is_epic_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    let [root, epic, name] = parts.as_slice() else {
        return false;
    };
    *root == "epics"
        && epic.starts_with('E')
        && matches!(
            *name,
            "INDEX.md" | "epic.md" | "repos.json" | "notes.md" | "trace.md"
        )
}

fn is_task_lock_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    let [root, epic, task, name] = parts.as_slice() else {
        return false;
    };
    *root == "epics" && epic.starts_with('E') && task.starts_with('T') && *name == ".lock"
}

fn is_root_task_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    let [root, epic, task, name] = parts.as_slice() else {
        return false;
    };
    *root == "epics"
        && epic.starts_with('E')
        && task.starts_with('T')
        && matches!(
            *name,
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
    let [root, epic, name] = parts.as_slice() else {
        return None;
    };
    (*root == "epics" && epic.starts_with('E') && *name == "INDEX.md")
        .then(|| (*epic).to_string())
}

pub fn epic_status_path_slug(rel: &str) -> Option<String> {
    let parts = rel.split('/').collect::<Vec<_>>();
    let [root, epic, name] = parts.as_slice() else {
        return None;
    };
    (*root == "epics" && epic.starts_with('E') && *name == "epic.md").then(|| (*epic).to_string())
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum LocalAheadPath {
    Operational,
    NeedsStatusOnlyDiff,
    Unsafe,
}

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
