//! Selected-workspace read-only measurement owner. One native thread serializes
//! all generations, independently of Files visibility and mutating schedulers.
mod scan;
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
}
impl Category {
    fn empty() -> Self {
        Self {
            allocated_bytes: Some(0),
            status: "complete",
            issues: 0,
        }
    }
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
    categories: [Category; 6],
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
            categories: std::array::from_fn(|_| Category {
                allocated_bytes: None,
                status: "unavailable",
                issues: 0,
            }),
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
    run_with(owner, Instant::now, |root, cancelled| {
        let repositories = crate::workspace_ops::pivan_repositories_root();
        let worktrees = crate::workspace_ops::pivan_worktrees_root();
        let proof = crate::app_operations::call_cancellable(
            root,
            crate::app_operations::Operation::StorageDisposableInventory,
            Some(cancelled),
        )
        .and_then(|value| {
            serde_json::from_value::<scan::Proof>(value)
                .map_err(|e| format!("Disposable proof unavailable: {e}"))
        });
        scan::measure(
            root,
            repositories.as_deref(),
            worktrees.as_deref(),
            proof,
            cancelled,
        )
    });
}

// Clock and slow/error measurement injection exercise the real serialized owner,
// not a parallel test-only scheduler. Neither collaborator can be supplied by UI.
fn run_with(
    owner: Arc<Owner>,
    now: impl Fn() -> Instant,
    measure: impl Fn(&std::path::Path, &AtomicBool) -> [Category; 6],
) {
    loop {
        let (root, generation, cancelled) = {
            let Ok(mut state) = owner.state.lock() else {
                return;
            };
            loop {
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
            (root, state.generation, state.cancellation.clone())
        };
        let observer = crate::scheduler_observations::observe(
            "storage-usage",
            root.to_str(),
            true,
            "Initial; 5 min after completion (read-only)",
        );
        let attempt = observer.start();
        let started = Instant::now();
        let categories = measure(&root, &cancelled);
        let complete = categories.iter().all(|c| c.status == "complete");
        let Ok(mut state) = owner.state.lock() else {
            return;
        };
        if !current(&state, &root, generation) || cancelled.load(Ordering::Acquire) {
            observer.finish(attempt, "cancelled");
            continue;
        }
        state.next_at = Some(now() + INTERVAL);
        state.snapshot = Some(Snapshot {
            workspace_root: root.to_string_lossy().into_owned(), generation,
            observed_at: Some(chrono::Utc::now().timestamp_millis()), refreshing: false, stale: false,
            duration_ms: started.elapsed().as_millis().min(u64::MAX as u128) as u64,
            error: (!complete).then(|| "Some allocated usage is incomplete or unavailable; estimates are not complete totals.".into()),
            categories,
        });
        observer.finish(attempt, if complete { "success" } else { "failure" });
        owner.wake.notify_all();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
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
        let base = Instant::now();
        let worker = std::thread::spawn(move || {
            run_with(
                shared,
                || base + Duration::from_secs(time.load(Ordering::Acquire)),
                |root, cancellation| {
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
        assert!(owner.snapshot().unwrap().is_none());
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
