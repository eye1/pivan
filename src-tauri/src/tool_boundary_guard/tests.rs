use super::*;

fn read(guard: &SessionToolBoundaryGuard) -> serde_json::Value {
    serde_json::from_str(&std::fs::read_to_string(guard.config_path()).unwrap()).unwrap()
}

#[test]
fn new_and_resumed_workers_are_enabled_and_update_drop_isolated() {
    let cache = tempfile::tempdir().unwrap();
    let mut a = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    let b = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    assert_ne!(a.config_path(), b.config_path());
    assert_eq!(
        read(&a),
        serde_json::json!({"schemaVersion":1,"enabled":true,"mode":"baseline"})
    );
    let path = a.config_path();
    for enabled in [false, true, false] {
        a.publish(enabled).unwrap();
        assert_eq!(a.config_path(), path);
        assert_eq!(read(&a)["enabled"], enabled);
        assert_eq!(read(&b)["enabled"], true);
    }
    drop(a);
    assert!(!path.exists());
    assert_eq!(read(&b)["enabled"], true);
    let resumed = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    assert_eq!(read(&resumed)["enabled"], true);
}

#[test]
fn modes_are_atomic_session_local_nonpersistent_and_survive_enabled_toggle() {
    let cache = tempfile::tempdir().unwrap();
    let mut a = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    let b = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    a.publish_options(true, Some("strict")).unwrap();
    a.publish(false).unwrap();
    assert_eq!(read(&a)["mode"], "strict");
    assert_eq!(read(&b)["mode"], "baseline");
    let before = read(&a);
    assert!(a.publish_options(true, Some("invalid")).is_err());
    assert_eq!(read(&a), before);
    a.publish_options(true, Some("baseline")).unwrap();
    assert_eq!(read(&a)["mode"], "baseline");
    let resumed = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    assert_eq!(read(&resumed)["mode"], "baseline");
}

#[test]
fn failed_initialization_refuses_startup() {
    let file = tempfile::NamedTempFile::new().unwrap();
    assert!(SessionToolBoundaryGuard::new(file.path()).is_err());
}

#[test]
fn failed_replacement_keeps_confirmed_value_and_allows_retry() {
    let cache = tempfile::tempdir().unwrap();
    let mut guard = SessionToolBoundaryGuard::new(cache.path()).unwrap();
    let path = guard.config_path();
    std::fs::remove_file(&path).unwrap();
    std::fs::create_dir(&path).unwrap();
    assert!(guard.publish(false).is_err());
    assert!(guard.enabled());
    std::fs::remove_dir(&path).unwrap();
    guard.publish(false).unwrap();
    assert!(!guard.enabled());
    assert_eq!(read(&guard)["enabled"], false);
}
