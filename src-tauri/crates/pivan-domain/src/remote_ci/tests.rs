use super::is_exact_concurrent_kanban_overwrite_error;

fn detailed(path: &str) -> String {
    format!("conflict: refusing to overwrite concurrently changed kanban.json: {path}: Task state changed since read: {path}; reread before retrying\nReconcile persisted and authoritative state before retrying mutation")
}

#[test]
fn legacy_wrappers_and_detailed_paths_remain_supported() {
    for path in [
        "kanban.json",
        "/workspace/epics/task/kanban.json",
        "/workspace/Team: alpha's (CI); café [1]/kanban.json",
    ] {
        assert!(is_exact_concurrent_kanban_overwrite_error(&detailed(path)));
        for wrapper in ["", "Error: ", "conflict: "] {
            assert!(is_exact_concurrent_kanban_overwrite_error(&format!(
                "{wrapper}refusing to overwrite concurrently changed kanban.json: {path}"
            )));
        }
    }
}

#[test]
fn unknown_and_safety_refusals_remain_visible() {
    let path = "/workspace/task/kanban.json";
    for reason in [
        format!("Task state changed since read: {path}"),
        format!("Task state changed since read: {path}; retry later"),
        format!("Task state changed since read: {path}; reread before retrying extra"),
        "Task state changed since read: /other/kanban.json; reread before retrying".into(),
        "Incomplete checkpoint: inspect/reconcile checkpoint-incomplete.json before writing task state".into(),
        format!("Refusing redirected task state: {path}"),
        "Task directory identity changed; reread before retrying".into(),
        format!("Unknown refusal: {path}"),
        "Task writer busy".into(),
    ] {
        let message = format!("conflict: refusing to overwrite concurrently changed kanban.json: {path}: {reason}\nReconcile persisted and authoritative state before retrying mutation");
        assert!(!is_exact_concurrent_kanban_overwrite_error(&message), "{message}");
    }
    for path in ["", "/workspace/not-kanban.json", "/workspace/checklist.md"] {
        assert!(!is_exact_concurrent_kanban_overwrite_error(&detailed(path)));
    }
    for message in [
        "conflict: Task state changed since read: /workspace/kanban.json; reread before retrying",
        "refusing to overwrite concurrently changed kanban.json:\n/workspace/kanban.json",
        "refusing to overwrite concurrently changed checklist.md: /workspace/kanban.json",
        "gh auth status failed",
        "network unavailable",
        "Failed to parse remote CI observer JSON: expected value",
    ] {
        assert!(
            !is_exact_concurrent_kanban_overwrite_error(message),
            "{message}"
        );
    }
}

#[test]
fn complete_reported_stale_read_is_transient() {
    assert!(is_exact_concurrent_kanban_overwrite_error(&detailed(
        "/Users/eye1/work/pivan-workspace/epics/E0005-pivan/T1069-fix-worktree-removal-unrelated-metadata/kanban.json"
    )));
}
