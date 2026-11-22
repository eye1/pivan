use super::*;
#[test]
fn cadence_cooldown_latest_reason_and_suspend_are_distinct() {
    let mut schedule = Schedule::start(0);
    assert_eq!(schedule.due(999, false), None);
    assert_eq!(schedule.due(1000, false).as_deref(), Some("startup"));
    schedule.hint(2000, "a".into());
    schedule.hint(3000, "b".into());
    assert_eq!(schedule.pending.as_ref().unwrap().0, 301000);
    assert_eq!(schedule.due(60000, false), None);
    assert_eq!(
        schedule.due(120000, false).as_deref(),
        Some("scheduled-refresh")
    );
    assert_eq!(schedule.due(301000, false).as_deref(), Some("b"));
    assert_eq!(
        schedule.due(9 * MINUTE, false).as_deref(),
        Some("scheduled-refresh")
    );
    assert_eq!(schedule.due(9 * MINUTE, false), None);
}
#[test]
fn running_and_recent_failed_attempts_skip_periodic_without_stacking() {
    let mut schedule = Schedule::start(0);
    schedule.due(1000, false);
    schedule.last_attempt = Some(55000);
    assert_eq!(schedule.due(60000, false), None);
    assert_eq!(schedule.due(120000, true), None);
    assert_eq!(schedule.due(120001, false), None);
    assert_eq!(
        schedule.due(180000, false).as_deref(),
        Some("scheduled-refresh")
    );
}
fn request(root: &str, revision: u64, enabled: bool) -> Preference {
    Preference {
        workspace_root: root.into(),
        revision,
        enabled,
    }
}
#[test]
fn lifecycle_runs_without_frontend_and_rejects_old_generations_and_revisions() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Arc::new(Runtime::default());
    let a = request("/a", 1, true);
    runtime.reconcile(Some("/a".into()), Ok(a.clone()));
    let generation = runtime.snapshot().generation;
    runtime.reconcile(Some("/a".into()), Ok(a.clone()));
    assert_eq!(runtime.snapshot().generation, generation);
    let mut invocations = 0;
    runtime.run_due(999, |_, _| panic!("before startup delay"));
    runtime.run_due(1001, |observed, received| {
        invocations += 1;
        assert_eq!(received.workspace_root, "/a");
        assert!(runtime.current(observed, &received));
        // Hold an admitted operation across A -> B -> A.
        runtime.reconcile(Some("/b".into()), Ok(request("/b", 1, true)));
        runtime.reconcile(Some("/a".into()), Ok(a.clone()));
        assert!(!runtime.current(observed, &received));
        Ok(vec!["late success".into()])
    });
    assert_eq!(invocations, 1);
    assert!(runtime.snapshot().outcome.is_none());
    runtime.run_due(1001, |_, _| {
        invocations += 1;
        Ok(vec!["current success".into()])
    });
    assert_eq!(invocations, 2);
    assert_eq!(
        runtime.snapshot().outcome.unwrap().messages,
        ["current success"]
    );
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 2, false)));
    runtime.run_due(999999, |_, _| panic!("Off cannot invoke runner"));
    assert!(!runtime.snapshot().running);
    runtime.reconcile(Some("/a".into()), Err("malformed storage".into()));
    runtime.run_due(999999, |_, _| {
        panic!("storage failure cannot invoke runner")
    });
    runtime.clear();
    assert!(runtime.snapshot().workspace_root.is_none());
}
#[test]
fn lock_observation_order_root_revision_off_and_failure_are_read_only() {
    let _env = crate::test_support::env_guard();
    let runtime = Runtime::default();
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 1, false)));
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
        // A newer request has reserved order but has not completed yet.
        let mut state = runtime.lock_state();
        state.snapshot.sequence += 1;
        state.snapshot.lock_observation = None;
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(snapshot.sequence < runtime.snapshot().sequence);
    assert!(runtime.snapshot().lock_observation.is_none());
    let snapshot = runtime.observed_snapshot_with(|_| {
        runtime.reconcile(Some("/b".into()), Ok(request("/b", 1, false)));
        Some(serde_json::json!({"presence": "absent"}))
    });
    assert!(runtime.snapshot().lock_observation.is_none());
    assert_eq!(snapshot.workspace_root.as_deref(), Some("/a"));
    let snapshot = runtime.observed_snapshot_with(|_| {
        runtime.reconcile(Some("/b".into()), Ok(request("/b", 2, true)));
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
    let a = request("/a", 1, true);
    runtime.reconcile(Some("/a".into()), Ok(a.clone()));
    let attempt = runtime.external_started(&a);
    runtime.run_due(60000, |_, _| panic!("external in-flight blocks runner"));
    assert!(runtime.snapshot().running);
    drop(attempt);
    assert!(!runtime.snapshot().running);
    let before = runtime.snapshot().sequence;
    assert_eq!(runtime.snapshot().sequence, before);
    runtime.run_due(60001, |_, _| {
        Err("Unable to create .git/index.lock: File exists".into())
    });
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 1);
    runtime.run_due(120001, |_, _| {
        Err("Unable to create .git/index.lock: File exists".into())
    });
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 2);
    runtime.run_due(180001, |_, _| Ok(vec!["success".into()]));
    assert_eq!(runtime.snapshot().outcome.unwrap().failure_count, 0);
    assert_eq!(runtime.snapshot().refresh_opportunity, 2);
    let obsolete = runtime.external_started(&a);
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 2, false)));
    drop(obsolete);
    assert!(!runtime.snapshot().running);
}
#[test]
fn watcher_hints_exclude_external_legacy_noise_and_never_authorize_staging() {
    let _env = crate::test_support::env_guard();
    let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
    let runtime = Runtime::default();
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 1, true)));
    for path in [
        "/b/file.md",
        "/a/repos/source/file.md",
        "/a/.git/index",
        "/a/node_modules/file",
        "/a/target/file",
    ] {
        runtime.hint(Path::new("/a"), Path::new(path));
    }
    assert_eq!(
        runtime
            .state
            .lock()
            .unwrap()
            .schedule
            .pending
            .as_ref()
            .unwrap()
            .1,
        "startup"
    );
    runtime.hint(Path::new("/a"), Path::new("/a/authored.md"));
    runtime.run_due(1, |_, _| Ok(vec!["runner still owns eligibility".into()]));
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
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 1, true)));
    let held = runtime.clone();
    assert!(std::thread::spawn(move || {
        let _state = held.state.lock().unwrap();
        panic!("fixture worker failure");
    })
    .join()
    .is_err());
    assert!(!runtime.snapshot().enabled);
    runtime.reconcile(Some("/a".into()), Ok(request("/a", 2, true)));
    runtime.run_due(999999, |_, _| panic!("poisoned state cannot authorize Git"));
    assert!(!runtime.snapshot().running);
}
#[test]
fn storm_is_one_latest_pending_hint() {
    let mut schedule = Schedule::start(0);
    schedule.due(1000, false);
    for index in 0..10000 {
        schedule.hint(2000 + index, index.to_string());
    }
    assert_eq!(schedule.due(301000, false).as_deref(), Some("9999"));
    assert!(schedule.pending.is_none());
}
