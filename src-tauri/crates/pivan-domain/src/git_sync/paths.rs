//! Lexical rules only: selected-root authorization, orphan locks, and Git diff
//! observations belong to the outer adapter. Preserve the legacy parser grammar.

pub fn is_operational_state_path(rel: &str) -> bool {
    rel == "README.md"
        || is_epic_state_path(rel)
        || is_task_lock_path(rel)
        || is_root_task_state_path(rel)
        || is_lifecycle_record_path(rel)
}

fn is_epic_state_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() == 3
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && matches!(parts[2], "INDEX.md" | "epic.md" | "repos.md" | "notes.md")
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

/// Only these exact legacy/canonical paths; never recursively enroll state/.
pub fn is_lifecycle_record_path(rel: &str) -> bool {
    let parts: Vec<&str> = rel.split('/').collect();
    parts.len() >= 4
        && parts[0] == "epics"
        && parts[1].starts_with('E')
        && parts[2].starts_with('T')
        && ((parts.len() == 4 && lifecycle_name(parts[3]))
            || (parts.len() == 5 && parts[3] == "state" && lifecycle_name(parts[4])))
}

fn lifecycle_name(name: &str) -> bool {
    matches!(
        name,
        "delivery-facts.json" | "close-operation.json" | "closure.json"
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
    } else if is_task_lock_path(rel)
        || is_root_task_state_path(rel)
        || is_lifecycle_record_path(rel)
    {
        LocalAheadPath::Operational
    } else {
        LocalAheadPath::Unsafe
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lifecycle_paths_are_exact_and_legacy_compatible() {
        for name in [
            "delivery-facts.json",
            "close-operation.json",
            "closure.json",
        ] {
            for prefix in [
                "epics/E0005-pivan/T1125-task",
                "epics/E0005-pivan/T1125-task/state",
            ] {
                let path = format!("{prefix}/{name}");
                assert!(is_operational_state_path(&path));
                assert_eq!(local_ahead_path(&path), LocalAheadPath::Operational);
            }
            for prefix in [
                "epics/E0005-pivan/T1125-task/content",
                "epics/E0005-pivan/T1125-task/state/nested",
                "epics/E0005-pivan",
                "repos/pivan",
            ] {
                let path = format!("{prefix}/{name}");
                assert!(!is_operational_state_path(&path));
                assert_eq!(local_ahead_path(&path), LocalAheadPath::Unsafe);
            }
        }
        for name in [
            "unknown.json",
            ".lifecycle-migration.json",
            "closure.json.bak",
        ] {
            assert!(!is_operational_state_path(&format!(
                "epics/E0005-pivan/T1125-task/state/{name}"
            )));
        }
    }

    #[test]
    fn operational_and_local_ahead_allowlists_remain_distinct() {
        use LocalAheadPath::{NeedsStatusOnlyDiff, Operational, Unsafe};
        for (path, pending, ahead) in [
            ("README.md", true, Operational),
            ("epics/E0001-demo/INDEX.md", true, Operational),
            ("epics/E0001-demo/epic.md", true, NeedsStatusOnlyDiff),
            ("epics/E0001-demo/repos.md", true, Unsafe),
            ("epics/E0001-demo/notes.md", true, Unsafe),
            ("epics/E0001-demo/T0001-task/.lock", true, Operational),
            (
                "epics/E0001-demo/T0001-task/checklist.md",
                true,
                Operational,
            ),
            ("epics/E0001-demo/T0001-task/plan.md", true, Operational),
            ("epics/E0001-demo/T0001-task/trace.md", true, Operational),
            ("epics/E0001-demo/T0001-task/kanban.json", true, Operational),
            ("epics/E0001-demo/T0001-task/friction.md", true, Operational),
            (
                "epics/E0001-demo/T0001-task/tech-spec.md",
                true,
                Operational,
            ),
            ("epics/E0001-demo/T0001-task/notes.md", false, Unsafe),
            ("epics/E0001-demo/T0001-task/v2/checklist.md", false, Unsafe),
            ("epics/E0001-demo/T0001-task/content/plan.md", false, Unsafe),
            ("repos/pivan/README.md", false, Unsafe),
            ("worktrees/pivan/README.md", false, Unsafe),
            ("/external/pivan/README.md", false, Unsafe),
            ("src/lib.rs", false, Unsafe),
            (".git/index", false, Unsafe),
            (".pivan/task-id-associations.json", false, Unsafe),
            (".pivan/task-successors/ledger.json", false, Unsafe),
            (".pivan/task-successors/owner.lock", false, Unsafe),
            (".pivan/task-successors/run-1/context.json", false, Unsafe),
            (".pivan/task-successors/run-1/request.json", false, Unsafe),
            (
                ".pivan/task-successors/run-1/completion.json",
                false,
                Unsafe,
            ),
            (".pivan/kanban-start-claims/E0001--T0001", false, Unsafe),
            (".pivan/other.json", false, Unsafe),
            ("epics/other/INDEX.md", false, Unsafe),
            // Preserve prefix grammar, not a new task-id validator.
            ("epics/E/T/plan.md", true, Operational),
        ] {
            assert_eq!(is_operational_state_path(path), pending, "{path}");
            assert_eq!(local_ahead_path(path), ahead, "{path}");
        }
    }
}
