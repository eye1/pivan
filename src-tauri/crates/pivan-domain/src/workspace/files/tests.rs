use super::screenshot_task_parts;
use std::path::Path;

#[test]
fn screenshot_task_parts_handles_invalid_input_without_panic() {
    let root = Path::new("/workspace");
    assert!(
        screenshot_task_parts(root, Path::new("/workspace/epics/E123é-demo/T0001-task")).is_err()
    );
    assert!(
        screenshot_task_parts(root, Path::new("/workspace/epics/E0001-valid/T0001-task")).is_ok()
    );
    assert!(
        screenshot_task_parts(root, Path::new("/workspace/epics/E0001-émoji/T0001-task")).is_ok()
    );
    assert!(
        screenshot_task_parts(root, Path::new("/workspace/epics/E0001-valid/T0000-zero")).is_err()
    );
    assert!(screenshot_task_parts(root, Path::new("/workspace/epics/E0001-valid")).is_err());
    assert!(screenshot_task_parts(
        root,
        Path::new("/workspace/epics/E0001-valid/T0001-task/child")
    )
    .is_err());
}
