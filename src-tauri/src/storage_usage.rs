//! Selected-workspace read-only measurement owner. One native thread serializes
//! all generations, independently of Files visibility and mutating schedulers.
mod scan;
use crate::scheduler_observations::StorageRefreshFacts as RefreshFacts;
use serde::Serialize;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Condvar, Mutex};
use std::time::{Duration, Instant};

const INTERVAL: Duration = Duration::from_secs(300);

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Category {
    allocated_bytes: Option<u64>,
    status: &'static str,
    issues: u32,
    observed_at: Option<i64>,
    attempted_at: Option<i64>,
    attempt_status: &'static str,
    retained: bool,
    stale: bool,
    reasons: Vec<&'static str>,
    #[serde(skip_serializing_if = "Option::is_none")]
    provenance: Option<scan::Provenance>,
    #[serde(skip)]
    attempted: bool,
    #[serde(skip)]
    attempt_order: u64,
}
impl Default for Category {
    fn default() -> Self {
        Self::unknown()
    }
}
impl Category {
    fn unknown() -> Self {
        Self {
            allocated_bytes: None,
            status: "unavailable",
            attempt_status: "unvisited",
            attempted: false,
            ..Self::empty()
        }
    }
    fn empty() -> Self {
        Self {
            allocated_bytes: Some(0),
            status: "complete",
            issues: 0,
            observed_at: None,
            attempted_at: None,
            attempt_status: "complete",
            retained: false,
            stale: false,
            reasons: vec![],
            provenance: None,
            attempted: true,
            attempt_order: 0,
        }
    }
}

/// Scratch is one traversal with two outputs. The neediest row selects its slot.
fn work_order(previous: &[Category; 6]) -> [usize; 5] {
    let key = |i: usize| {
        let row = &previous[i];
        (
            row.allocated_bytes.is_some(),
            // Failed/partial refreshes rotate by attempt recency without falsifying
            // the retained value's observation time or repeatedly blocking older peers.
            if row.retained {
                row.observed_at.max(row.attempted_at)
            } else {
                row.observed_at
            }
            .unwrap_or(i64::MIN),
            row.attempt_order,
            i,
        )
    };
    let mut order = [0, 1, 2, 3, 5];
    order.sort_by_key(|&i| if i == 5 { key(4).min(key(5)) } else { key(i) });
    order
}

fn merge_category(previous: &Category, mut next: Category, at: i64, attempt: u64) -> Category {
    if !next.attempted {
        return previous.clone();
    }
    next.attempt_status = if next.attempted {
        next.status
    } else {
        "unvisited"
    };
    next.attempted_at = if next.attempted {
        Some(at)
    } else {
        previous.attempted_at
    };
    next.attempt_order = if next.attempted {
        attempt
    } else {
        previous.attempt_order
    };
    if next.provenance.is_some() {
        // The root owner has already reconciled retained and mixed-age samples.
        // Passive publication must not stamp them with this attempt's time.
        return next;
    }
    next.observed_at = next.allocated_bytes.map(|_| at);
    // Retain complete readings during incomplete attempts, with their original
    // time. Partial interval samples are not lower bounds: prefer recency, not max.
    if next.status != "complete"
        && previous.allocated_bytes.is_some()
        && (previous.status == "complete" || next.allocated_bytes.is_none())
    {
        next.allocated_bytes = previous.allocated_bytes;
        next.observed_at = previous.observed_at;
        next.status = previous.status;
        next.retained = true;
    }
    next
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    workspace_root: String,
    generation: u64,
    observed_at: Option<i64>,
    refreshing: bool,
    stale: bool,
    duration_ms: u64,
    // Transient sample semantics, not retention registration or a durable schema.
    scratch_definition: &'static str,
    categories: [Category; 6],
    #[serde(skip_serializing_if = "Option::is_none")]
    refresh: Option<RefreshFacts>,
    error: Option<String>,
}
#[derive(Default)]
struct State {
    root: Option<PathBuf>,
    generation: u64,
    cancellation: Arc<AtomicBool>,
    snapshot: Option<Snapshot>,
    next_at: Option<Instant>,
    worker_started: bool,
    shutdown: bool,
    attempts: u64,
}
#[derive(Default)]
struct Owner {
    state: Mutex<State>,
    wake: Condvar,
}
#[derive(Default)]
pub(crate) struct StorageUsageState(Arc<Owner>);
impl StorageUsageState {
    pub(crate) fn select(&self, root: PathBuf) -> Result<(), String> {
        let mut state = self.0.state.lock().map_err(|e| e.to_string())?;
        if state.root.as_ref() == Some(&root) {
            return Ok(());
        }
        state.cancellation.store(true, Ordering::Release);
        state.cancellation = Arc::new(AtomicBool::new(false));
        state.generation = state.generation.saturating_add(1);
        state.root = Some(root.clone());
        state.next_at = None;
        state.snapshot = Some(Snapshot {
            workspace_root: root.to_string_lossy().into_owned(),
            generation: state.generation,
            observed_at: None,
            refreshing: true,
            stale: false,
            duration_ms: 0,
            scratch_definition: "physical-v1",
            categories: std::array::from_fn(|_| Category::unknown()),
            refresh: None,
            error: None,
        });
        if !state.worker_started {
            let owner = self.0.clone();
            std::thread::Builder::new()
                .name("pivan-storage".into())
                .spawn(move || run(owner))
                .map_err(|e| {
                    state.root = None;
                    state.snapshot = None;
                    format!("Storage observation worker unavailable: {e}")
                })?;
            state.worker_started = true;
        }
        self.0.wake.notify_one();
        Ok(())
    }
    pub(crate) fn clear(&self) {
        if let Ok(mut state) = self.0.state.lock() {
            state.cancellation.store(true, Ordering::Release);
            state.generation = state.generation.saturating_add(1);
            state.root = None;
            state.snapshot = None;
            state.next_at = None;
            self.0.wake.notify_one();
        }
        crate::scheduler_observations::inactive("storage-usage");
    }
    pub(crate) fn shutdown(&self) {
        self.clear();
        if let Ok(mut state) = self.0.state.lock() {
            state.shutdown = true;
            self.0.wake.notify_one();
        }
    }
    /// In-memory read only. It cannot wake/start a worker or enumerate files.
    pub(crate) fn snapshot(&self) -> Result<Option<Snapshot>, String> {
        self.0
            .state
            .lock()
            .map(|state| {
                state.snapshot.clone().map(|mut snapshot| {
                    let now = chrono::Utc::now().timestamp_millis();
                    for row in &mut snapshot.categories {
                        row.stale = if let Some(provenance) = &row.provenance {
                            row.stale
                                || provenance.native_due.is_some_and(|at| Instant::now() >= at)
                                || provenance.due_at.is_some_and(|at| now >= at)
                                || provenance.oldest_at.is_some_and(|at| at > now)
                        } else {
                            row.retained
                                || row
                                    .observed_at
                                    .is_some_and(|at| now.saturating_sub(at) >= 600_000)
                        };
                    }
                    snapshot.stale = state
                        .next_at
                        .is_some_and(|at| Instant::now().saturating_duration_since(at) >= INTERVAL);
                    snapshot
                })
            })
            .map_err(|_| "Storage snapshot unavailable".into())
    }
}

fn due(next_at: Option<Instant>, now: Instant) -> bool {
    next_at.is_none_or(|at| now >= at)
}
fn current(state: &State, root: &PathBuf, generation: u64) -> bool {
    state.root.as_ref() == Some(root) && state.generation == generation && !state.shutdown
}
fn run(owner: Arc<Owner>) {
    let session = std::cell::RefCell::new(scan::Session::default());
    run_with(
        owner,
        Instant::now,
        || {
            session.replace(scan::Session::default());
        },
        |root, cancelled, _order, generation| {
            let repositories = crate::workspace_ops::pivan_repositories_root();
            let worktrees = crate::workspace_ops::pivan_worktrees_root();
            session.borrow_mut().cycle(
                root,
                generation,
                repositories.as_deref(),
                worktrees.as_deref(),
                cancelled,
            )
        },
    );
}

// Clock and slow/error measurement injection exercise the real serialized owner,
// not a parallel test-only scheduler. Neither collaborator can be supplied by UI.
fn run_with<R: Into<scan::Cycle>>(
    owner: Arc<Owner>,
    now: impl Fn() -> Instant,
    mut discard: impl FnMut(),
    mut measure: impl FnMut(&std::path::Path, &AtomicBool, [usize; 5], u64) -> R,
) {
    let mut measurement_generation = None;
    loop {
        let (root, generation, cancelled, previous, ordinal) = {
            let Ok(mut state) = owner.state.lock() else {
                return;
            };
            loop {
                if state.root.is_none()
                    || measurement_generation != Some(state.generation)
                    || state.shutdown
                {
                    discard();
                    measurement_generation = Some(state.generation);
                }
                if state.shutdown {
                    return;
                }
                if state.root.is_some() && due(state.next_at, now()) {
                    break;
                }
                let delay = state
                    .next_at
                    .map(|at| at.saturating_duration_since(now()))
                    .unwrap_or(Duration::from_secs(60));
                let Ok((next, _)) = owner
                    .wake
                    .wait_timeout(state, delay.min(Duration::from_secs(60)))
                else {
                    return;
                };
                state = next;
            }
            if let Some(snapshot) = &mut state.snapshot {
                snapshot.refreshing = true;
            }
            let Some(root) = state.root.clone() else {
                continue;
            };
            let previous = state
                .snapshot
                .as_ref()
                .map(|s| s.categories.clone())
                .unwrap_or_else(|| std::array::from_fn(|_| Category::unknown()));
            state.attempts = state.attempts.saturating_add(1);
            (
                root,
                state.generation,
                state.cancellation.clone(),
                previous,
                state.attempts,
            )
        };
        let observer = crate::scheduler_observations::observe(
            "storage-usage",
            root.to_str(),
            true,
            "Initial; 5 min after completion (read-only)",
        );
        let attempt = observer.start();
        let started = Instant::now();
        let cycle: scan::Cycle =
            measure(&root, &cancelled, work_order(&previous), generation).into();
        let complete = cycle.rows.iter().all(|c| c.status == "complete");
        let Ok(mut state) = owner.state.lock() else {
            return;
        };
        if !current(&state, &root, generation) || cancelled.load(Ordering::Acquire) {
            observer.finish(attempt, "cancelled");
            continue;
        }
        let observed_at = chrono::Utc::now().timestamp_millis();
        let categories = std::array::from_fn(|i| {
            merge_category(&previous[i], cycle.rows[i].clone(), observed_at, ordinal)
        });
        state.next_at = Some(now() + INTERVAL);
        state.snapshot = Some(Snapshot {
            workspace_root: root.to_string_lossy().into_owned(), generation,
            observed_at: Some(observed_at), refreshing: false, stale: false,
            duration_ms: started.elapsed().as_millis().min(u64::MAX as u128) as u64,
            scratch_definition: "physical-v1",
            error: (!complete).then(|| "Some allocated usage is incomplete or unavailable; estimates are not complete totals.".into()),
            categories,
            refresh: cycle.refresh.clone(),
        });
        observer.finish_storage(
            attempt,
            cycle.outcome,
            crate::scheduler_observations::StorageAttempt {
                sampling: Some("best-effort-v1"),
                churn_observed: Some(cycle.churn_observed),
                stage: cycle.stage,
                cause: cycle.cause,
                steps: cycle.steps,
                covered_steps: cycle.covered_steps,
                shared_inodes: cycle.shared_inodes,
                unresolved_shared: cycle.unresolved_shared,
                refresh: cycle.refresh,
            },
        );
        owner.wake.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;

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
        assert_eq!(rows[4].observed_at, Some(50)); // display stays truthful
        assert_eq!(work_order(&rows)[0], 2); // failed oldest does not monopolize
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
        // A smaller newer partial interval is not replaced by an older maximum.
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
        let failed = merge_category(
            &full,
            Category {
                attempted: true,
                ..Category::unknown()
            },
            300,
            3,
        );
        assert!(failed.retained);
        assert_eq!(failed.observed_at, Some(100));
        let replaced = merge_category(&full, Category::empty(), 400, 4);
        assert!(!replaced.retained);
        assert_eq!(replaced.allocated_bytes, Some(0));
        assert_eq!(replaced.observed_at, Some(400));
        let reused = merge_category(
            &full,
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
        // Completion, not the missed deadline, determines the next opportunity.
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
        use std::sync::{atomic::AtomicU64, mpsc};
        let owner = StorageUsageState::default();
        // The test drives the exact worker with injected clock/measurement.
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
                    std::array::from_fn(|_| Category::empty())
                },
            )
        });
        assert_eq!(
            observed.recv_timeout(Duration::from_secs(3)).unwrap().0,
            PathBuf::from("/fixture/A")
        );
        for root in ["/fixture/B", "/fixture/A", "/fixture/A"] {
            owner.select(PathBuf::from(root)).unwrap();
        }
        assert!(observed.try_recv().is_err()); // no overlapping replacement traversal
        assert!(owner.snapshot().unwrap().unwrap().observed_at.is_none());
        release.send(()).unwrap();
        assert_eq!(
            observed.recv_timeout(Duration::from_secs(3)).unwrap().0,
            PathBuf::from("/fixture/A")
        );
        assert!(owner.snapshot().unwrap().unwrap().observed_at.is_none()); // old same-root result rejected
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
        drop(state);
        // A long sleep admits one scan, not one per missed opportunity.
        clock.store(7200, Ordering::Release);
        owner.0.wake.notify_all();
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
        clock.store(7500, Ordering::Release);
        owner.0.wake.notify_all();
        observed.recv_timeout(Duration::from_secs(3)).unwrap();
        owner.shutdown();
        release.send(()).unwrap();
        worker.join().unwrap();
        assert!(disposals.load(Ordering::Acquire) >= 3); // initial bind, replacement, close/shutdown
        assert!(owner.snapshot().unwrap().is_none());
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
            provenance.native_due = Some(Instant::now() - Duration::from_millis(1));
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
}
