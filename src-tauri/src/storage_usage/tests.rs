use super::*;
use std::sync::atomic::AtomicU64;

pub(super) fn advance_clock_and_wake(owner: &StorageUsageState, clock: &AtomicU64, seconds: u64) {
    let _state = owner.0.state.lock().unwrap();
    clock.store(seconds, Ordering::Release);
    owner.0.wake.notify_all();
}

#[test]
fn unknown_oldest_and_failed_ties_rotate_by_actual_attempt() {
    let mut rows = std::array::from_fn(|_| Category::unknown());
    assert_eq!(work_order(&rows), [0, 1, 2, 3, 5]);
    let failed = Category {
        attempted: true,
        ..Category::unknown()
    };
    rows[0] = merge_category(&rows[0], failed.clone(), 100, 1);
    assert_eq!(work_order(&rows), [1, 2, 3, 5, 0]);
    for row in &mut rows {
        *row = merge_category(row, Category::empty(), 200, 2);
    }
    rows[2].observed_at = Some(100);
    rows[4].observed_at = Some(50);
    assert_eq!(work_order(&rows), [5, 2, 0, 1, 3]);
    rows[3] = Category::unknown();
    assert_eq!(work_order(&rows)[0], 3);
    rows[3] = merge_category(&rows[3], Category::empty(), 200, 2);
    rows[4] = merge_category(
        &rows[4],
        Category {
            status: "partial",
            ..Category::empty()
        },
        300,
        3,
    );
    assert_eq!(rows[4].observed_at, Some(50));
    assert_eq!(work_order(&rows)[0], 2);
}

#[test]
fn merge_distinguishes_skipped_empty_partial_failure_and_retained_observation() {
    let unknown = Category::unknown();
    let skipped = merge_category(&unknown, Category::unknown(), 100, 1);
    assert!(skipped.allocated_bytes.is_none());
    assert!(skipped.observed_at.is_none());
    assert!(skipped.attempted_at.is_none());
    let empty = merge_category(&unknown, Category::empty(), 100, 1);
    assert_eq!(empty.allocated_bytes, Some(0));
    assert_eq!(empty.observed_at, Some(100));
    let full = merge_category(
        &unknown,
        Category {
            allocated_bytes: Some(4096),
            ..Category::empty()
        },
        100,
        1,
    );
    let partial = Category {
        allocated_bytes: Some(512),
        status: "partial",
        reasons: vec!["time-budget"],
        ..Category::empty()
    };
    let retained = merge_category(&full, partial.clone(), 200, 2);
    assert_eq!(retained.allocated_bytes, Some(4096));
    assert_eq!(retained.observed_at, Some(100));
    assert_eq!(retained.attempted_at, Some(200));
    assert_eq!(retained.attempt_status, "partial");
    assert!(retained.retained);
    assert_eq!(retained.reasons, ["time-budget"]);
    let lower = merge_category(&unknown, partial, 200, 2);
    assert_eq!(lower.allocated_bytes, Some(512));
    assert_eq!(lower.observed_at, Some(200));
    assert_eq!(lower.status, "partial");
    let smaller = merge_category(
        &lower,
        Category {
            allocated_bytes: Some(128),
            status: "partial",
            ..Category::empty()
        },
        250,
        3,
    );
    assert_eq!(smaller.allocated_bytes, Some(128));
    assert_eq!(smaller.observed_at, Some(250));
    assert!(!smaller.retained);
    check_merge_failure_replacement_and_reuse(&full);
}

#[cfg(test)]
fn check_merge_failure_replacement_and_reuse(full: &Category) {
    let failed = merge_category(
        full,
        Category {
            attempted: true,
            ..Category::unknown()
        },
        300,
        3,
    );
    assert!(failed.retained);
    assert_eq!(failed.observed_at, Some(100));
    let replaced = merge_category(full, Category::empty(), 400, 4);
    assert!(!replaced.retained);
    assert_eq!(replaced.allocated_bytes, Some(0));
    assert_eq!(replaced.observed_at, Some(400));
    let reused = merge_category(
        full,
        Category {
            attempted: false,
            ..full.clone()
        },
        500,
        5,
    );
    assert_eq!(reused.observed_at, full.observed_at);
    assert_eq!(reused.attempted_at, full.attempted_at);
    assert_eq!(reused.attempt_order, full.attempt_order);
}
#[test]
fn monotonic_completion_cooldown_never_catches_up() {
    let now = Instant::now();
    assert!(due(None, now));
    let next = Some(now + INTERVAL);
    for seconds in [0, 1, 179, 299] {
        assert!(!due(next, now + Duration::from_secs(seconds)));
    }
    assert!(due(next, now + INTERVAL));
    let wake = now + Duration::from_secs(7200);
    assert!(due(next, wake));
    assert!(!due(Some(wake + INTERVAL), wake));
}
#[test]
fn same_root_old_generation_and_closed_results_are_rejected() {
    let root = PathBuf::from("/fixture/A");
    let mut state = State {
        root: Some(root.clone()),
        generation: 3,
        ..State::default()
    };
    assert!(!current(&state, &root, 1));
    assert!(current(&state, &root, 3));
    state.root = None;
    assert!(!current(&state, &root, 3));
}
#[test]
fn real_owner_serializes_replacements_slow_scans_close_and_fake_clock_wake() {
    use std::sync::mpsc;
    let owner = StorageUsageState::default();
    owner.0.state.lock().unwrap().worker_started = true;
    let clock = Arc::new(AtomicU64::new(0));
    let (starts, observed) = mpsc::channel();
    let (release, permits) = mpsc::channel();
    owner.select(PathBuf::from("/fixture/A")).unwrap();
    let shared = owner.0.clone();
    let time = clock.clone();
    let disposals = Arc::new(AtomicU64::new(0));
    let worker_disposals = disposals.clone();
    let base = Instant::now();
    let worker = std::thread::spawn(move || {
        run_owner_fixture_scan(shared, starts, permits, base, time, worker_disposals)
    });
    assert_eq!(
        observed.recv_timeout(Duration::from_secs(3)).unwrap().0,
        PathBuf::from("/fixture/A")
    );
    for root in ["/fixture/B", "/fixture/A", "/fixture/A"] {
        owner.select(PathBuf::from(root)).unwrap();
    }
    assert!(observed.try_recv().is_err());
    assert!(owner.snapshot().unwrap().unwrap().observed_at.is_none());
    release.send(()).unwrap();
    assert_eq!(
        observed.recv_timeout(Duration::from_secs(3)).unwrap().0,
        PathBuf::from("/fixture/A")
    );
    assert!(owner.snapshot().unwrap().unwrap().observed_at.is_none());
    release.send(()).unwrap();
    let state = owner.0.state.lock().unwrap();
    let (state, _) = owner
        .0
        .wake
        .wait_timeout_while(state, Duration::from_secs(3), |s| {
            s.snapshot.as_ref().unwrap().observed_at.is_none()
        })
        .unwrap();
    assert_eq!(state.next_at, Some(base + INTERVAL));
    let snapshot = serde_json::to_value(state.snapshot.as_ref().unwrap()).unwrap();
    let rows = snapshot["categories"].as_array().unwrap();
    assert_eq!(rows.len(), 7);
    assert!(rows[..6].iter().all(|row| row["allocatedBytes"] == 0));
    assert_eq!(rows[6]["allocatedBytes"], 4096);
    drop(state);
    advance_clock_and_wake(&owner, &clock, 7200);
    observed.recv_timeout(Duration::from_secs(3)).unwrap();
    assert!(observed.try_recv().is_err());
    release.send(()).unwrap();
    let state = owner.0.state.lock().unwrap();
    let (state, _) = owner
        .0
        .wake
        .wait_timeout_while(state, Duration::from_secs(3), |s| {
            s.next_at != Some(base + Duration::from_secs(7500))
        })
        .unwrap();
    assert_eq!(state.next_at, Some(base + Duration::from_secs(7500)));
    drop(state);
    assert!(observed.try_recv().is_err());
    advance_clock_and_wake(&owner, &clock, 7500);
    observed.recv_timeout(Duration::from_secs(3)).unwrap();
    owner.shutdown();
    release.send(()).unwrap();
    worker.join().unwrap();
    assert!(disposals.load(Ordering::Acquire) >= 3);
    assert!(owner.snapshot().unwrap().is_none());
}

#[cfg(test)]
fn run_owner_fixture_scan(
    shared: std::sync::Arc<crate::storage_usage::Owner>,
    starts: std::sync::mpsc::Sender<(std::path::PathBuf, bool)>,
    permits: std::sync::mpsc::Receiver<()>,
    base: std::time::Instant,
    time: std::sync::Arc<std::sync::atomic::AtomicU64>,
    worker_disposals: std::sync::Arc<std::sync::atomic::AtomicU64>,
) {
    run_with(
        shared,
        || base + Duration::from_secs(time.load(Ordering::Acquire)),
        || {
            worker_disposals.fetch_add(1, Ordering::AcqRel);
        },
        |root, cancellation, _order, _generation| {
            starts
                .send((root.to_path_buf(), cancellation.load(Ordering::Acquire)))
                .unwrap();
            permits.recv_timeout(Duration::from_secs(3)).unwrap();
            (
                std::array::from_fn(|_| Category::empty()),
                Category {
                    allocated_bytes: Some(4096),
                    ..Category::empty()
                },
            )
        },
    )
}

#[test]
fn passive_read_derives_row_staleness_independently_of_latest_scan() {
    let owner = StorageUsageState::default();
    owner.0.state.lock().unwrap().worker_started = true;
    owner.select(PathBuf::from("/fixture/A")).unwrap();
    let now = chrono::Utc::now().timestamp_millis();
    {
        let mut state = owner.0.state.lock().unwrap();
        let snapshot = state.snapshot.as_mut().unwrap();
        snapshot.observed_at = Some(now);
        snapshot.categories[0] = Category {
            observed_at: Some(now - 600_001),
            ..Category::empty()
        };
        snapshot.categories[1] = Category {
            observed_at: Some(now),
            ..Category::empty()
        };
    }
    let snapshot = owner.snapshot().unwrap().unwrap();
    assert!(!snapshot.stale);
    assert!(snapshot.categories[0].stale);
    assert!(!snapshot.categories[1].stale);
    assert!(!snapshot.categories[2].stale);
}
#[test]
fn lifecycle_provenance_keeps_old_within_policy_values_and_passive_clock_facts() {
    let owner = StorageUsageState::default();
    owner.0.state.lock().unwrap().worker_started = true;
    owner.select(PathBuf::from("/fixture/A")).unwrap();
    let now = chrono::Utc::now().timestamp_millis();
    let provenance = scan::Provenance {
        version: 1,
        oldest_at: Some(now - 12 * 3_600_000),
        newest_at: Some(now - 3_600_000),
        due_at: Some(now + 12 * 3_600_000),
        roots: 2,
        unknown_roots: 0,
        reused_roots: 2,
        historical_roots: 0,
        native_due: None,
        clock_uncertain: false,
    };
    let next = Category {
        allocated_bytes: Some(8192),
        observed_at: provenance.oldest_at,
        provenance: Some(provenance),
        status: "partial",
        retained: true,
        ..Category::empty()
    };
    let merged = merge_category(
        &Category {
            allocated_bytes: Some(4096),
            ..Category::empty()
        },
        next,
        now,
        1,
    );
    assert_eq!(merged.allocated_bytes, Some(8192));
    assert_eq!(merged.observed_at, Some(now - 12 * 3_600_000));
    {
        let mut state = owner.0.state.lock().unwrap();
        let snapshot = state.snapshot.as_mut().unwrap();
        snapshot.categories[0] = Category {
            retained: false,
            status: "complete",
            ..merged
        };
    }
    let value = owner.snapshot().unwrap().unwrap();
    assert!(!value.categories[0].stale);
    assert_eq!(value.categories[0].observed_at, Some(now - 12 * 3_600_000));
    {
        let mut state = owner.0.state.lock().unwrap();
        state.snapshot.as_mut().unwrap().categories[0]
            .provenance
            .as_mut()
            .unwrap()
            .oldest_at = Some(now + 3_600_000);
    }
    assert!(owner.snapshot().unwrap().unwrap().categories[0].stale);
    {
        let mut state = owner.0.state.lock().unwrap();
        let provenance = state.snapshot.as_mut().unwrap().categories[0]
            .provenance
            .as_mut()
            .unwrap();
        provenance.oldest_at = Some(now - 12 * 3_600_000);
        provenance.native_due = Some(
            Instant::now()
                .checked_sub(Duration::from_millis(1))
                .unwrap(),
        );
    }
    let value = owner.snapshot().unwrap().unwrap();
    assert!(value.categories[0].stale);
    assert!(
        serde_json::to_value(value).unwrap()["categories"][0]["provenance"]
            .get("nativeDue")
            .is_none()
    );
    assert!(owner.0.state.lock().unwrap().next_at.is_none());
}
#[test]
fn passive_reads_do_not_start_or_schedule() {
    let owner = StorageUsageState::default();
    assert!(owner.snapshot().unwrap().is_none());
    let state = owner.0.state.lock().unwrap();
    assert!(!state.worker_started);
    assert!(state.next_at.is_none());
}
