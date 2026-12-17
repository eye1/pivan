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

fn work_order(previous: &[Category; 7]) -> [usize; 5] {
    let key = |i: usize, row: &Category| {
        (
            row.allocated_bytes.is_some(),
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
    let [r0, r1, r2, r3, r4, r5, _system_temp] = previous;
    let mut keyed = [
        (key(0, r0), 0),
        (key(1, r1), 1),
        (key(2, r2), 2),
        (key(3, r3), 3),
        (key(4, r4).min(key(5, r5)), 5),
    ];
    keyed.sort_by_key(|&(order_key, _)| order_key);
    keyed.map(|(_, i)| i)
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
        return next;
    }
    next.observed_at = next.allocated_bytes.map(|_| at);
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
    scratch_definition: &'static str,
    categories: [Category; 7],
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
            .map_err(|_e| "Storage snapshot unavailable".into())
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
            let repositories = crate::app_paths::pivan_repositories_root();
            let worktrees = crate::app_paths::pivan_worktrees_root();
            let cycle = session.borrow_mut().cycle(
                root,
                generation,
                repositories.as_deref(),
                worktrees.as_deref(),
                cancelled,
            );
            (cycle, scan::system_temp::measure_app_temp(cancelled))
        },
    );
}

fn run_with<R: Into<scan::Cycle>>(
    owner: Arc<Owner>,
    now: impl Fn() -> Instant,
    mut discard: impl FnMut(),
    mut measure: impl FnMut(&std::path::Path, &AtomicBool, [usize; 5], u64) -> (R, Category),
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
        if !record_cycle_measurement(
            &owner,
            &root,
            generation,
            &cancelled,
            previous,
            ordinal,
            &now,
            &mut measure,
        ) {
            return;
        }
    }
}

#[cfg(test)]
mod tests;

#[allow(
    clippy::too_many_arguments,
    reason = "helper consolidates measurement loop parameters"
)]
fn record_cycle_measurement<R: Into<scan::Cycle>>(
    owner: &Arc<Owner>,
    root: &std::path::Path,
    generation: u64,
    cancelled: &AtomicBool,
    previous: [Category; 7],
    ordinal: u64,
    now: &impl Fn() -> Instant,
    measure: &mut impl FnMut(&std::path::Path, &AtomicBool, [usize; 5], u64) -> (R, Category),
) -> bool {
    let observer = crate::scheduler_observations::observe(
        "storage-usage",
        root.to_str(),
        true,
        "Initial; 5 min after completion (read-only)",
    );
    let attempt = observer.start();
    let started = Instant::now();
    let (cycle, system_temp) = measure(root, cancelled, work_order(&previous), generation);
    let cycle: scan::Cycle = cycle.into();
    let complete =
        cycle.rows.iter().all(|c| c.status == "complete") && system_temp.status == "complete";
    let Ok(mut state) = owner.state.lock() else {
        return false;
    };
    if !current(&state, &root.to_path_buf(), generation) || cancelled.load(Ordering::Acquire) {
        observer.finish(attempt, "cancelled");
        return true;
    }
    let observed_at = chrono::Utc::now().timestamp_millis();
    let mut categories = previous;
    for (row, next) in categories[..6].iter_mut().zip(cycle.rows) {
        *row = merge_category(row, next, observed_at, ordinal);
    }
    if system_temp.status == "unavailable" {
        categories[6] = Category::unknown();
    }
    categories[6] = merge_category(&categories[6], system_temp, observed_at, ordinal);
    state.next_at = Some(now() + INTERVAL);
    state.snapshot = Some(Snapshot {
        workspace_root: root.to_string_lossy().into_owned(),
        generation,
        observed_at: Some(observed_at),
        refreshing: false,
        stale: false,
        duration_ms: u64::try_from(started.elapsed().as_millis()).unwrap_or(u64::MAX),
        scratch_definition: "physical-v1",
        error: (!complete)
            .then(|| "Some allocated usage is incomplete or unavailable; estimates are not complete totals.".into()),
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
    true
}
