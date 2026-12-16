use super::*;

#[test]
fn claim_rejects_malformed_task_paths_without_panic() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let bad_task = workspace.join("epics/E0001-valid/not-a-task");
    fs::create_dir_all(&bad_task).unwrap();
    let result = claim(&workspace, bad_task.to_str().unwrap(), None);
    assert!(result.is_err(), "expected error for invalid task part");
    let short = workspace.join("epics/E0001-valid");
    fs::create_dir_all(&short).unwrap();
    let result = claim(&workspace, short.to_str().unwrap(), None);
    assert!(result.is_err(), "expected error for short path");
    let non_ascii_epic = workspace.join("epics/E0001-émoji/T0001-task");
    fs::create_dir_all(&non_ascii_epic).unwrap();
    claim(&workspace, non_ascii_epic.to_str().unwrap(), None).ok();
}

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

#[test]
fn concurrent_claims_admit_one_and_never_expire() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let task = workspace.join("epics/E0005-test/T0952-race");
    fs::create_dir_all(&task).unwrap();
    let path = task.to_str().unwrap().to_owned();
    let barrier = std::sync::Barrier::new(8);
    let results: Vec<_> = std::thread::scope(|scope| {
        (0..8)
            .map(|_| {
                scope.spawn(|| {
                    barrier.wait();
                    claim(&workspace, &path, None)
                })
            })
            .collect::<Vec<_>>()
            .into_iter()
            .map(|handle| handle.join().unwrap())
            .collect()
    });
    let tokens: Vec<_> = results.iter().filter_map(|r| r.as_ref().ok()).collect();
    assert_eq!(tokens.len(), 1);
    for refusal in results.iter().filter_map(|r| r.as_ref().err()) {
        assert_eq!(refusal, STARTUP_RESERVED);
    }
    let record = workspace.join(".pivan/kanban-start-claims/E0005-test--T0952-race");
    let old = std::time::SystemTime::UNIX_EPOCH + std::time::Duration::from_secs(1);
    fs::File::options()
        .write(true)
        .open(&record)
        .unwrap()
        .set_modified(old)
        .unwrap();
    assert_eq!(
        claim(&workspace, &path, None).unwrap_err(),
        STARTUP_RESERVED
    );
    assert!(claim(&workspace, &path, Some("wrong-token")).is_err());
    assert_eq!(fs::read_to_string(&record).unwrap(), *tokens[0]);
}

#[test]
fn io_failure_is_not_reported_as_another_start() {
    let root = tempfile::tempdir().unwrap();
    let workspace = root.path().canonicalize().unwrap();
    let task = workspace.join("epics/E0005-test/T0953-io");
    fs::create_dir_all(&task).unwrap();
    let claims = workspace.join(".pivan/kanban-start-claims");
    fs::create_dir_all(&claims).unwrap();
    let outside = workspace.join("outside");
    std::os::unix::fs::symlink(&outside, claims.join("E0005-test--T0953-io")).unwrap();
    let refusal = claim(&workspace, task.to_str().unwrap(), None).unwrap_err();
    assert_eq!(refusal, STARTUP_RESERVED);
    assert!(!outside.exists());
    fs::remove_file(claims.join("E0005-test--T0953-io")).unwrap();
    use std::os::unix::fs::PermissionsExt;
    fs::set_permissions(&claims, fs::Permissions::from_mode(0o500)).unwrap();
    let refusal = claim(&workspace, task.to_str().unwrap(), None).unwrap_err();
    fs::set_permissions(&claims, fs::Permissions::from_mode(0o700)).unwrap();
    assert!(
        refusal.starts_with("Cannot create startup claim; no Start was attempted"),
        "{refusal}"
    );
    assert!(claim(&workspace, task.to_str().unwrap(), None).is_ok());
}
