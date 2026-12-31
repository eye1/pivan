#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PathClass {
    State,
    EpicStatus,
    Authored,
    Other,
}

pub fn path_class(rel: &str) -> PathClass {
    let parts: Vec<&str> = rel.split('/').collect();
    match parts.as_slice() {
        ["README.md"] => PathClass::State,
        ["epics", epic, name] if epic.starts_with('E') => match *name {
            "INDEX.md" | "decisions.md" => PathClass::State,
            "epic.md" => PathClass::EpicStatus,
            "notes.md" | "repos.json" => PathClass::Authored,
            _ => PathClass::Other,
        },
        ["epics", epic, "briefs", name]
            if epic.starts_with('E')
                && epic.len() > 1
                && name.len() > 3
                && name.ends_with(".md") =>
        {
            PathClass::State
        }
        ["epics", epic, task, name]
            if epic.starts_with('E')
                && task.starts_with('T')
                && matches!(
                    *name,
                    "checklist.md"
                        | "plan.md"
                        | "trace.md"
                        | "kanban.json"
                        | "friction.md"
                        | "tech-spec.md"
                        | "review.md"
                        | ".lock"
                ) =>
        {
            PathClass::State
        }
        _ => PathClass::Other,
    }
}

pub fn is_operational_state_path(rel: &str) -> bool {
    path_class(rel) != PathClass::Other
}

pub fn epic_index_conflict_slug(rel: &str) -> Option<String> {
    let parts = rel.split('/').collect::<Vec<_>>();
    let [root, epic, name] = parts.as_slice() else {
        return None;
    };
    (*root == "epics" && epic.starts_with('E') && *name == "INDEX.md").then(|| (*epic).to_string())
}

pub fn epic_status_path_slug(rel: &str) -> Option<String> {
    let parts = rel.split('/').collect::<Vec<_>>();
    let [root, epic, name] = parts.as_slice() else {
        return None;
    };
    (*root == "epics" && epic.starts_with('E') && *name == "epic.md").then(|| (*epic).to_string())
}

#[cfg(test)]
mod tests;
