//! Selected-workspace Git background ownership. Hints are bounded, never permits.
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use serde::Serialize;
use tauri::{AppHandle, Emitter};

use crate::workspace_auto_sync::{self, Preference};

const MINUTE: u64 = 60_000;
const COOLDOWN: u64 = 5 * MINUTE;

#[derive(Default)]
struct Schedule {
    pending: Option<(u64, String)>,
    periodic: Option<u64>,
    last_cleanup: Option<u64>,
    last_attempt: Option<u64>,
}
impl Schedule {
    fn start(now: u64) -> Self {
        Self {
            pending: Some((now + 1000, "startup".into())),
            periodic: Some(now + MINUTE),
            ..Self::default()
        }
    }
    fn hint(&mut self, now: u64, reason: String) {
        let deadline = self
            .last_cleanup
            .map_or(now, |last| (last + COOLDOWN).max(now));
        self.pending = Some((deadline, reason));
    }
    fn due(&mut self, now: u64, running: bool) -> Option<String> {
        let periodic = self.periodic.is_some_and(|deadline| now >= deadline);
        if periodic {
            // Suspend/resume never replays missed ticks.
            self.periodic = Some(now + MINUTE);
        }
        if running {
            return None;
        }
        let pending_due = self
            .pending
            .as_ref()
            .is_some_and(|(deadline, _)| now >= *deadline);
        let reason = if self
            .pending
            .as_ref()
            .is_some_and(|(deadline, _)| now >= *deadline)
        {
            self.pending.take().map(|(_, reason)| reason)
        } else if periodic
            && self
                .last_attempt
                .is_none_or(|last| now.saturating_sub(last) >= MINUTE)
        {
            Some("scheduled-refresh".into())
        } else {
            None
        };
        if reason.is_some() {
            if pending_due {
                self.last_cleanup = Some(now);
            }
            self.last_attempt = Some(now);
        }
        reason
    }
    fn wait(&self, now: u64, running: bool) -> Duration {
        let pending = if running {
            None
        } else {
            self.pending.as_ref().map(|(at, _)| *at)
        };
        Duration::from_millis(
            pending
                .into_iter()
                .chain(self.periodic)
                .min()
                .unwrap_or(now + MINUTE)
                .saturating_sub(now)
                .max(1),
        )
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Outcome {
    id: u64,
    reason: String,
    status: &'static str,
    messages: Vec<String>,
    error: Option<String>,
    failure_count: u64,
    completed_at: u64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    workspace_root: Option<String>,
    generation: u64,
    revision: Option<u64>,
    sequence: u64,
    enabled: bool,
    running: bool,
    last_attempt_at: Option<u64>,
    refresh_opportunity: u64,
    outcome: Option<Outcome>,
    lock_observation: Option<serde_json::Value>,
}
struct State {
    poisoned: bool,
    observer: Option<crate::scheduler_observations::Observer>,
    snapshot: Snapshot,
    request: Option<Preference>,
    schedule: Schedule,
    background_running: bool,
    external_running: usize,
    failure_kind: Option<&'static str>,
    failure_count: u64,
}
impl Default for State {
    fn default() -> Self {
        Self {
            poisoned: false,
            observer: None,
            snapshot: Snapshot {
                workspace_root: None,
                generation: 0,
                revision: None,
                sequence: 0,
                enabled: false,
                running: false,
                last_attempt_at: None,
                refresh_opportunity: 0,
                outcome: None,
                lock_observation: None,
            },
            request: None,
            schedule: Schedule::default(),
            background_running: false,
            external_running: 0,
            failure_kind: None,
            failure_count: 0,
        }
    }
}
#[derive(Default)]
pub(crate) struct Runtime {
    state: Mutex<State>,
    wake: Condvar,
    app: Mutex<Option<AppHandle>>,
    origin: std::sync::OnceLock<Instant>,
}
#[derive(Default)]
pub(crate) struct GitBackgroundState(pub Arc<Runtime>);

fn epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

/// Same explicit development opt-in as Vite; saved On alone never admits a dev job.
pub(crate) fn environment_allowed() -> bool {
    !cfg!(debug_assertions)
        || opt_in(
            std::env::var("VITE_PIVAN_DEV_NATIVE_GIT_SYNC")
                .ok()
                .as_deref()
                .or(option_env!("VITE_PIVAN_DEV_NATIVE_GIT_SYNC")),
        )
}
fn opt_in(value: Option<&str>) -> bool {
    value.is_some_and(|value| {
        matches!(
            value.trim().to_ascii_lowercase().as_str(),
            "1" | "true" | "yes" | "on"
        )
    })
}
impl Runtime {
    fn lock_state(&self) -> MutexGuard<'_, State> {
        match self.state.lock() {
            Ok(state) => state,
            Err(error) => {
                let mut state = error.into_inner();
                if !state.poisoned {
                    state.poisoned = true;
                    state.snapshot.generation = state.snapshot.generation.saturating_add(1);
                    state.snapshot.sequence = state.snapshot.sequence.saturating_add(1);
                    state.snapshot.enabled = false;
                    state.snapshot.running = false;
                    state.request = None;
                    state.schedule = Schedule::default();
                    eprintln!("Native Git background state unavailable after a worker failure; restart the app to recover.");
                }
                state
            }
        }
    }
    fn now(&self) -> u64 {
        self.origin.get_or_init(Instant::now).elapsed().as_millis() as u64
    }
    pub(crate) fn initialize(self: &Arc<Self>, app: AppHandle) {
        let Ok(mut sink) = self.app.lock() else {
            return;
        };
        if sink.is_some() {
            return;
        }
        *sink = Some(app);
        let owner = self.clone();
        std::thread::spawn(move || owner.work());
    }
    #[cfg(test)]
    pub(crate) fn snapshot(&self) -> Snapshot {
        self.lock_state().snapshot.clone()
    }
    pub(crate) fn observed_snapshot(&self) -> Snapshot {
        self.observed_snapshot_with(|root| crate::managed_git_tools::observe_index_lock(root).ok())
    }
    fn observed_snapshot_with(
        &self,
        observe: impl FnOnce(&Path) -> Option<serde_json::Value>,
    ) -> Snapshot {
        // Reserve order before IO. Concurrent completion/root/preference changes
        // invalidate this observation, including a delayed absence.
        let captured = {
            let mut state = self.lock_state();
            state.snapshot.sequence += 1;
            state.snapshot.clone()
        };
        let observation = captured
            .workspace_root
            .as_deref()
            .and_then(|root| observe(Path::new(root)));
        let mut state = self.lock_state();
        if state.snapshot.generation == captured.generation
            && state.snapshot.sequence == captured.sequence
        {
            state.snapshot.lock_observation = observation;
            state.snapshot.clone()
        } else {
            // Do not borrow a newer request's sequence while its observation is
            // still pending: the renderer would reject its real completion as
            // a duplicate. This obsolete response keeps its own reserved order.
            captured
        }
    }
    fn publish(&self, snapshot: Snapshot) {
        let Ok(sink) = self.app.lock() else {
            return;
        };
        if let Some(app) = sink.as_ref() {
            let _ = app.emit("workspace-git-background", snapshot);
        }
    }
    pub(crate) fn reconcile(&self, root: Option<String>, preference: Result<Preference, String>) {
        let request = preference.ok();
        let enabled =
            environment_allowed() && request.as_ref().is_some_and(|request| request.enabled);
        let revision = request.as_ref().map(|request| request.revision);
        let mut state = self.lock_state();
        if state.poisoned {
            return;
        }
        if state.snapshot.workspace_root == root
            && state.snapshot.revision == revision
            && state.snapshot.enabled == enabled
        {
            return;
        }
        state.observer = Some(crate::scheduler_observations::observe(
            "git-background",
            root.as_deref(),
            enabled,
            "Startup 1s; watcher cooldown 5 min; eligible 60s opportunities",
        ));
        state.snapshot.generation += 1;
        state.snapshot.sequence += 1;
        state.snapshot.workspace_root = root;
        state.snapshot.revision = revision;
        state.snapshot.enabled = enabled;
        state.snapshot.running = false;
        state.snapshot.last_attempt_at = None;
        state.snapshot.refresh_opportunity = 0;
        state.snapshot.outcome = None;
        state.snapshot.lock_observation = None;
        state.request = request;
        state.schedule = if enabled {
            Schedule::start(self.now())
        } else {
            Schedule::default()
        };
        state.external_running = 0;
        state.failure_kind = None;
        state.failure_count = 0;
        let snapshot = state.snapshot.clone();
        drop(state);
        self.wake.notify_one();
        self.publish(snapshot);
    }
    pub(crate) fn clear(&self) {
        self.reconcile(None, Err("No selected workspace".into()));
    }
    pub(crate) fn hint(&self, root: &Path, path: &Path) {
        // Watcher already filters noise/external roots. Exact live scratch file
        // interest may arrive here, but never follows aliases or grants staging.
        let Ok(relative) = path.strip_prefix(root) else {
            return;
        };
        if relative.as_os_str().is_empty()
            || relative.components().any(|part| {
                matches!(
                    part.as_os_str().to_str(),
                    Some(
                        ".git"
                            | "repos"
                            | "node_modules"
                            | "target"
                            | "dist"
                            | "coverage"
                            | ".pivan-state-log"
                            | "__pycache__"
                            | ".pytest_cache"
                            | ".idea"
                            | ".vscode"
                            | ".pi"
                            | ".DS_Store"
                    )
                )
            })
        {
            return;
        }
        let mut state = self.lock_state();
        if state.snapshot.enabled && state.snapshot.workspace_root.as_deref() == root.to_str() {
            state.schedule.hint(
                self.now(),
                path.to_string_lossy().chars().take(512).collect(),
            );
            self.wake.notify_one();
        }
    }
    fn current(&self, generation: u64, request: &Preference) -> bool {
        let state = self.lock_state();
        state.snapshot.generation == generation
            && state.snapshot.enabled
            && state.snapshot.workspace_root.as_deref() == Some(&request.workspace_root)
            && state.snapshot.revision == Some(request.revision)
    }
    /// A live creator may submit one exact publication to this existing owner.
    /// This is not a watcher hint and never invokes broad cleanup/rebase/push.
    pub(crate) fn reconcile_publication(
        self: &Arc<Self>,
        root: &Path,
        publication: &Path,
        origin: &str,
    ) -> Result<serde_json::Value, String> {
        let (generation, request) = {
            let state = self.lock_state();
            if state.poisoned
                || !state.snapshot.enabled
                || state.snapshot.workspace_root.as_deref() != root.to_str()
            {
                return Err("publication owner unavailable: workspace sync Off, dev-disabled or workspace changed".into());
            }
            (
                state.snapshot.generation,
                state
                    .request
                    .clone()
                    .ok_or("publication owner unavailable")?,
            )
        };
        let _attempt = self.external_started(&request);
        crate::git_ops::reconcile_pending_publication(request.clone(), publication, origin, || {
            self.current(generation, &request)
        })
    }
    pub(crate) fn external_started(self: &Arc<Self>, request: &Preference) -> ExternalAttempt {
        let mut state = self.lock_state();
        let generation = state.snapshot.generation;
        let matches = state.snapshot.enabled
            && state.snapshot.workspace_root.as_deref() == Some(&request.workspace_root)
            && state.snapshot.revision == Some(request.revision);
        if matches {
            state.external_running += 1;
            state.schedule.last_attempt = Some(self.now());
            state.snapshot.last_attempt_at = Some(epoch_ms());
            state.snapshot.running = true;
            state.snapshot.sequence += 1;
        }
        let snapshot = state.snapshot.clone();
        drop(state);
        if matches {
            self.publish(snapshot);
        }
        ExternalAttempt {
            runtime: self.clone(),
            generation: matches.then_some(generation),
        }
    }
    fn begin(&self, now: u64) -> Option<(u64, Preference, String)> {
        let mut state = self.lock_state();
        let running = state.background_running || state.external_running > 0;
        let reason = state.schedule.due(now, running)?;
        let request = state.request.clone()?;
        if !state.snapshot.enabled {
            return None;
        }
        state.background_running = true;
        if reason == "scheduled-refresh" {
            state.snapshot.refresh_opportunity += 1;
        }
        state.snapshot.running = true;
        state.snapshot.last_attempt_at = Some(epoch_ms());
        state.snapshot.sequence += 1;
        let generation = state.snapshot.generation;
        let snapshot = state.snapshot.clone();
        drop(state);
        self.publish(snapshot);
        Some((generation, request, reason))
    }
    fn finish(&self, generation: u64, reason: String, result: Result<Vec<String>, String>) {
        let mut state = self.lock_state();
        state.background_running = false;
        if state.snapshot.generation != generation {
            drop(state);
            self.wake.notify_one();
            return;
        }
        state.snapshot.running = state.external_running > 0;
        state.snapshot.sequence += 1;
        let (status, messages, error) = match result {
            Ok(messages)
                if messages
                    .iter()
                    .any(|message| message == workspace_auto_sync::SKIPPED) =>
            {
                ("skipped", messages, None)
            }
            Ok(messages) => {
                state.failure_kind = None;
                state.failure_count = 0;
                ("success", messages, None)
            }
            Err(error) => {
                let kind = transient_kind(&error, &reason);
                state.failure_count = if kind.is_some() && state.failure_kind == kind {
                    state.failure_count + 1
                } else {
                    1
                };
                state.failure_kind = kind;
                ("error", vec![], Some(error.chars().take(4096).collect()))
            }
        };
        state.snapshot.outcome = Some(Outcome {
            id: state.snapshot.sequence,
            reason,
            status,
            messages: messages
                .into_iter()
                .map(|message| message.chars().take(4096).collect())
                .collect(),
            error,
            failure_count: state.failure_count,
            completed_at: epoch_ms(),
        });
        let snapshot = state.snapshot.clone();
        drop(state);
        self.publish(snapshot);
        self.wake.notify_one();
    }
    fn run_due(&self, now: u64, run: impl FnOnce(u64, Preference) -> Result<Vec<String>, String>) {
        if let Some((generation, request, reason)) = self.begin(now) {
            let result =
                crate::managed_git_tools::with_operation_references(|| run(generation, request));
            self.finish(generation, reason, result);
        }
    }
    fn work(&self) {
        loop {
            self.run_due(self.now(), |generation, request| {
                let observer = self.lock_state().observer.clone();
                let mut attempt = None;
                let result = crate::git_ops::sync_workspace_background_observed(
                    request.clone(),
                    || self.current(generation, &request),
                    || {
                        if attempt.is_none() {
                            attempt = observer.as_ref().and_then(|observer| observer.start());
                        }
                    },
                );
                if let Some(observer) = observer {
                    let outcome = if !self.current(generation, &request) {
                        "cancelled"
                    } else {
                        match &result {
                            Err(_) => "failure",
                            Ok(messages)
                                if messages
                                    .iter()
                                    .any(|message| message == workspace_auto_sync::SKIPPED) =>
                            {
                                "cancelled"
                            }
                            Ok(_) => "success",
                        }
                    };
                    observer.finish(attempt, outcome);
                }
                result
            });
            let state = self.lock_state();
            if state.poisoned {
                return;
            }
            let delay = state.schedule.wait(
                self.now(),
                state.background_running || state.external_running > 0,
            );
            if self.wake.wait_timeout(state, delay).is_err() {
                return;
            }
        }
    }
}

pub(crate) struct ExternalAttempt {
    runtime: Arc<Runtime>,
    generation: Option<u64>,
}
impl Drop for ExternalAttempt {
    fn drop(&mut self) {
        let mut state = self.runtime.lock_state();
        if self.generation != Some(state.snapshot.generation) {
            return;
        }
        state.external_running = state.external_running.saturating_sub(1);
        state.snapshot.running = state.background_running || state.external_running > 0;
        state.snapshot.sequence += 1;
        let snapshot = state.snapshot.clone();
        drop(state);
        self.runtime.wake.notify_one();
        self.runtime.publish(snapshot);
    }
}
fn transient_kind(error: &str, reason: &str) -> Option<&'static str> {
    let message = error.replace('\\', "/").to_lowercase();
    if message.contains("unable to create")
        && message.contains(".git/index.lock")
        && message.contains("file exists")
    {
        Some("index-lock")
    } else if message.contains("primary checkout has")
        && message.contains("unpushed commit")
        && message.contains("refusing to move main before harness sync")
    {
        Some("unpushed-commits")
    } else if reason == "scheduled-refresh"
        && (message.contains("cannot pull with rebase") || message.contains("cannot rebase"))
        && (message.contains("unstaged changes") || message.contains("uncommitted changes"))
    {
        Some("dirty-rebase")
    } else {
        None
    }
}

#[cfg(test)]
mod tests {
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
}
