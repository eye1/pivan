use super::*;

#[test]
fn invalid_input_returns_false_not_panic() {
    for path in [
        "epics/E0001-demo/INDEX.md/extra/parts",
        "",
        "epics",
        "epics/",
    ] {
        assert!(!is_operational_state_path(path), "{path}");
        assert_eq!(epic_index_conflict_slug(path), None, "{path}");
        assert_eq!(epic_status_path_slug(path), None, "{path}");
    }
    let _ = is_operational_state_path("epics/E123é-demo/T0001-task/checklist.md");
    let _ = epic_index_conflict_slug("epics/E123é-demo/INDEX.md");
    let _ = epic_status_path_slug("epics/E123é-demo/epic.md");
    assert!(is_operational_state_path("epics/E0001-émoji/INDEX.md"));
}

#[test]
fn operational_and_local_ahead_allowlists_remain_distinct() {
    use LocalAheadPath::{NeedsStatusOnlyDiff, Operational, Unsafe};
    for (path, pending, ahead) in [
        ("README.md", true, Operational),
        ("epics/E0001-demo/INDEX.md", true, Operational),
        ("epics/E0001-demo/epic.md", true, NeedsStatusOnlyDiff),
        ("epics/E0001-demo/repos.json", true, Unsafe),
        ("epics/E0001-demo/notes.md", true, Unsafe),
        ("epics/E0001-demo/trace.md", true, Unsafe),
        ("epics/E0001-demo/nested/trace.md", false, Unsafe),
        ("epics/E0001-demo/content/trace.md", false, Unsafe),
        ("epics/E0001-demo/trace.md/child", false, Unsafe),
        ("epics/trace.md", false, Unsafe),
        ("trace.md", false, Unsafe),
        ("src/trace.md", false, Unsafe),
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
        ("epics/E/T/plan.md", true, Operational),
    ] {
        assert_eq!(is_operational_state_path(path), pending, "{path}");
        assert_eq!(local_ahead_path(path), ahead, "{path}");
    }
}
