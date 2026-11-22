use super::*;
#[test]
fn only_one_start_can_claim_and_only_its_owner_can_release() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let task = workspace.join("epics/E0005-test/T0951-test");
    fs::create_dir_all(&task).unwrap();
    let path = task.to_str().unwrap();
    let token = claim(&workspace, path, None).unwrap();
    assert!(claim(&workspace, path, None).is_err());
    assert!(claim(&workspace, path, Some("foreign")).is_err());
    claim(&workspace, path, Some(&token)).unwrap();
    assert!(claim(&workspace, path, None).is_ok());
}
