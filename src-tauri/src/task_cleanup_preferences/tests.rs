use super::*;
#[test]
fn absent_read_atomic_save_restart_unknown_fields_and_stale_save() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("task-cleanup.json");
    assert_eq!(read(&path).unwrap().policy, Policy::default());
    assert!(!path.exists());
    let mut saved = Saved::default();
    saved
        .unrelated
        .insert("other".into(), serde_json::json!({"keep": true}));
    let mut legacy = serde_json::to_value(&saved).unwrap();
    legacy["policy"]
        .as_object_mut()
        .unwrap()
        .remove("systemTempSeconds");
    legacy["policy"]["worktreeSeconds"] = 7200.into();
    fs::write(&path, serde_json::to_vec(&legacy).unwrap()).unwrap();
    assert_eq!(
        read(&path).unwrap().policy,
        Policy {
            worktree_seconds: 7200,
            ..Policy::default()
        }
    );
    assert_eq!(read(&path).unwrap().policy.system_temp_seconds, 86400);
    let policy = Policy {
        worktree_seconds: 3600,
        disposable_scratch_seconds: 10800,
        evidence_scratch_seconds: 3600,
        origin_branch_seconds: MAX_SECONDS,
        system_temp_seconds: 172800,
    };
    let acknowledged = save_at(&path, policy.clone(), 0).unwrap();
    assert_eq!(snapshot(read(&path).unwrap()), acknowledged);
    assert_eq!(read(&path).unwrap().unrelated["other"]["keep"], true);
    assert!(save_at(&path, Policy::default(), 0).is_err());
    assert_eq!(read(&path).unwrap().policy, policy);
    fs::write(&path, "broken").unwrap();
    assert!(read(&path).is_err());
    assert!(save_at(&path, Policy::default(), 1).is_err());
    assert_eq!(fs::read_to_string(path).unwrap(), "broken");
}
#[test]
fn invalid_inputs_and_failed_commit_preserve_acknowledgment() {
    for value in [
        serde_json::json!(true),
        serde_json::json!(3600.0),
        serde_json::json!(-1),
        serde_json::json!("3600"),
    ] {
        let mut policy = serde_json::to_value(Policy::default()).unwrap();
        policy["systemTempSeconds"] = value;
        assert!(serde_json::from_value::<Policy>(policy).is_err());
    }
    for seconds in [0, 1, MAX_SECONDS + 3600] {
        let invalid = Policy {
            system_temp_seconds: seconds,
            ..Policy::default()
        };
        assert!(invalid.validate().is_err());
    }
    let dir = tempfile::tempdir().unwrap();
    let blocked = dir.path().join("not-a-directory");
    fs::write(&blocked, "untouched").unwrap();
    assert!(write(&blocked.join("policy.json"), &Saved::default()).is_err());
    assert_eq!(fs::read_to_string(blocked).unwrap(), "untouched");
    let path = dir.path().join("destination");
    fs::create_dir(&path).unwrap();
    assert!(write(&path, &Saved::default()).is_err());
    assert!(path.is_dir());
}
