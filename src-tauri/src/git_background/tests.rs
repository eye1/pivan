use super::*;
#[test]
fn lifecycle_runs_without_frontend_and_rejects_obsolete_targets() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Arc::new(Runtime::default());
    runtime.reconcile(Some("/a".into()));
    let generation = runtime.snapshot().generation;
    runtime.reconcile(Some("/a".into()));
    assert_eq!(runtime.snapshot().generation, generation);
    let mut invocations = 0;
    runtime.run_due(999, |_| panic!("before startup delay"));
    runtime.run_due(1001, |received| {
        invocations += 1;
        assert_eq!(received.workspace_root, "/a");
        assert!(runtime.current(received));
        runtime.reconcile(Some("/b".into()));
        runtime.reconcile(Some("/a".into()));
        assert!(!runtime.current(received));
        Ok(vec!["late success".into()])
    });
    assert_eq!(invocations, 1);
    assert!(runtime.snapshot().outcome.is_none());
    runtime.run_due(1001, |_| {
        invocations += 1;
        Ok(vec!["current success".into()])
    });
    assert_eq!(invocations, 2);
    assert_eq!(
        runtime.snapshot().outcome.unwrap().messages,
        ["current success"]
    );
    let target = runtime.snapshot().target().unwrap();
    runtime.clear();
    assert!(runtime.snapshot().workspace_root.is_none());
    assert!(!runtime.current(&target));
    runtime.run_due(999999, |_| panic!("cleared workspace cannot invoke runner"));
}

#[test]
fn lock_observation_order_root_switch_and_dev_denial_are_read_only() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "0");
    let runtime = Runtime::default();
    runtime.reconcile(Some("/a".into()));
    runtime.run_due(999999, |_| {
        panic!("dev-denied workspace cannot invoke runner")
    });
    let snapshot = runtime.observed_snapshot_with(|root| {
        assert_eq!(root, Path::new("/a"));
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(!snapshot.enabled);
    assert_eq!(snapshot.lock_observation.unwrap()["presence"], "absent");
    assert!(snapshot.last_attempt_at.is_none());
    let snapshot = runtime.observed_snapshot_with(|_| {
        runtime.observed_snapshot_with(|_| Some(serde_json::json!({"presence": "present"})));
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(snapshot.sequence < runtime.snapshot().sequence);
    assert_eq!(
        runtime.snapshot().lock_observation.unwrap()["presence"],
        "present"
    );
    let snapshot = runtime.observed_snapshot_with(|_| {
        let mut state = runtime.lock_state();
        state.snapshot.sequence += 1;
        state.snapshot.lock_observation = None;
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(snapshot.sequence < runtime.snapshot().sequence);
    assert!(runtime.snapshot().lock_observation.is_none());
    let snapshot = runtime.observed_snapshot_with(|_| {
        runtime.reconcile(Some("/b".into()));
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(runtime.snapshot().lock_observation.is_none());
    assert_eq!(snapshot.workspace_root.as_deref(), Some("/a"));
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let snapshot = runtime.observed_snapshot_with(|_| {
        runtime.reconcile(Some("/b".into()));
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(runtime.snapshot().lock_observation.is_none());
    assert!(snapshot.sequence < runtime.snapshot().sequence);
    assert!(runtime
        .observed_snapshot_with(|_| None)
        .lock_observation
        .is_none());
    runtime.clear();
    runtime.observed_snapshot_with(|_| panic!("no selected root cannot inspect"));
}

#[test]
fn external_attempts_failure_episodes_and_snapshot_reads_are_bounded_facts() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Arc::new(Runtime::default());
    runtime.reconcile(Some("/a".into()));
    let a = runtime.snapshot().target().unwrap();
    let attempt = runtime.external_started(&a);
    runtime.run_due(60000, |_| panic!("external in-flight blocks runner"));
    assert!(runtime.snapshot().running);
    drop(attempt);
    assert!(!runtime.snapshot().running);
    let before = runtime.snapshot().sequence;
    assert_eq!(runtime.snapshot().sequence, before);
    runtime.run_due(60001, |_| {
        Err("Unable to create .git/index.lock: File exists".into())
    });
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 1);
    runtime.run_due(120001, |_| {
        Err("Unable to create .git/index.lock: File exists".into())
    });
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 2);
    runtime.run_due(180001, |_| Ok(vec!["success".into()]));
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 0);
    assert_eq!(runtime.snapshot().refresh_opportunity, 2);
    let obsolete = runtime.external_started(&a);
    runtime.clear();
    drop(obsolete);
    assert!(!runtime.snapshot().running);
}
#[test]
fn watcher_hints_exclude_external_legacy_noise_and_never_authorize_staging() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Runtime::default();
    runtime.reconcile(Some("/a".into()));
    for path in [
        "/b/file.md",
        "/a/repos/source/file.md",
        "/a/.git/index",
        "/a/node_modules/file",
        "/a/target/file",
    ] {
        runtime.hint(Path::new("/a"), Path::new(path));
    }
    runtime.run_due(999, |_| {
        panic!("filtered hint cannot advance startup deadline")
    });
    runtime.hint(Path::new("/a"), Path::new("/a/authored.md"));
    runtime.run_due(1, |_| Ok(vec!["runner still owns eligibility".into()]));
    assert_eq!(runtime.snapshot().outcome.unwrap().reason, "/a/authored.md");
}
#[test]
fn development_gate_requires_explicit_value() {
    for value in [None, Some(""), Some("0"), Some("false"), Some("enabled")] {
        assert!(!opt_in(value));
    }
    for value in ["1", "TRUE", " yes ", "On"] {
        assert!(opt_in(Some(value)));
    }
}
#[test]
fn poisoned_state_denies_future_work_and_cannot_reenable() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Arc::new(Runtime::default());
    runtime.reconcile(Some("/a".into()));
    let held = runtime.clone();
    assert!(std::thread::spawn(move || {
        let _state = held.state.lock().unwrap();
        panic!("fixture worker failure");
    })
    .join()
    .is_err());
    assert!(!runtime.snapshot().enabled);
    runtime.reconcile(Some("/b".into()));
    runtime.run_due(999999, |_| panic!("poisoned state cannot authorize Git"));
    assert!(!runtime.snapshot().running);
}
