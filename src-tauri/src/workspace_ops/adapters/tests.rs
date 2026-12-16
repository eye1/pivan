use super::refuse_newer_task_write;
use std::path::Path;

#[test]
fn refuse_newer_task_write_handles_non_ascii_path_components_without_panic() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path();
    let non_ascii = workspace.join("epics/E123é-x/T0001-task/kanban.json");
    assert!(refuse_newer_task_write(workspace, &non_ascii).is_ok());
    let short = workspace.join("epics/E0001-valid/kanban.json");
    assert!(refuse_newer_task_write(workspace, &short).is_ok());
    let outside = Path::new("/other/epics/E0001-valid/T0001-task/kanban.json");
    assert!(refuse_newer_task_write(workspace, outside).is_ok());
}
