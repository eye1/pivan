use super::*;
use std::os::unix::fs::PermissionsExt;

#[test]
fn delayed_workspace_source_access_is_not_a_content_mutation() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("review.ts");
    fs::write(&path, "before").unwrap();
    let plan = Plan::from([(path.clone(), super::super::node(&path).unwrap().unwrap())]);
    let mut native = Native::new().unwrap();
    native.reconcile(&Plan::new(), &plan).unwrap();
    let before = mutation_stamp(&path, native.files.get(&path).unwrap())
        .expect("admitted source files need a non-access mutation signature");
    // APFS can leave an immediate same-tick read quiet. Exercise a later
    // access update, as selected-content/status follow-ups do in the app.
    std::thread::sleep(Duration::from_millis(1100));
    fs::read(&path).unwrap();
    assert_eq!(
        mutation_stamp(&path, native.files.get(&path).unwrap()),
        Some(before)
    );
    assert!(native
        .receive(Duration::from_millis(500))
        .unwrap()
        .0
        .is_empty());
    fs::write(&path, "after!").unwrap();
    assert!(native
        .receive(Duration::from_millis(500))
        .unwrap()
        .0
        .contains(&path));
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    assert!(native
        .receive(Duration::from_millis(500))
        .unwrap()
        .0
        .contains(&path));
}

#[test]
fn git_read_attributes_are_quiet_but_write_and_permission_changes_remain_facts() {
    let dir = tempfile::tempdir().unwrap();
    fs::create_dir(dir.path().join(".git")).unwrap();
    let path = dir.path().join(".git/index");
    fs::write(&path, "index fixture").unwrap();
    let plan = Plan::from([(path.clone(), super::super::node(&path).unwrap().unwrap())]);
    let mut native = Native::new().unwrap();
    native.reconcile(&Plan::new(), &plan).unwrap();
    for _ in 0..3 {
        fs::read(&path).unwrap();
    }
    assert!(native
        .receive(Duration::from_millis(250))
        .unwrap()
        .0
        .is_empty());
    fs::write(&path, "same size new").unwrap();
    assert!(native
        .receive(Duration::from_millis(250))
        .unwrap()
        .0
        .contains(&path));
    fs::set_permissions(&path, fs::Permissions::from_mode(0o400)).unwrap();
    assert!(native
        .receive(Duration::from_millis(250))
        .unwrap()
        .0
        .contains(&path));
}
