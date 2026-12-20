use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, MutexGuard};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

use pivan_application::git_sync::schedule::Schedule;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter};

use crate::git_ops::AUTO_SYNC_SKIPPED;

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
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct SyncTarget {
    workspace_root: String,
    generation: u64,
}

impl SyncTarget {
    pub(crate) fn root(&self) -> &Path {
        Path::new(&self.workspace_root)
    }
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    workspace_root: Option<String>,
    generation: u64,
    sequence: u64,
    enabled: bool,
    running: bool,
    last_attempt_at: Option<u64>,
    refresh_opportunity: u64,
    outcome: Option<Outcome>,
    lock_observation: Option<serde_json::Value>,
}
impl Snapshot {
    fn target(&self) -> Option<SyncTarget> {
        Some(SyncTarget {
            workspace_root: self.workspace_root.clone().filter(|_| self.enabled)?,
            generation: self.generation,
        })
    }

    fn admits(&self, target: &SyncTarget) -> bool {
        self.enabled
            && self.workspace_root.as_deref() == Some(&target.workspace_root)
            && self.generation == target.generation
    }
}

struct State {
    poisoned: bool,
    observer: Option<crate::scheduler_observations::Observer>,
    snapshot: Snapshot,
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
                sequence: 0,
                enabled: false,
                running: false,
                last_attempt_at: None,
                refresh_opportunity: 0,
                outcome: None,
                lock_observation: None,
            },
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
    let since_epoch = SystemTime::now().duration_since(UNIX_EPOCH);
    u64::try_from(since_epoch.unwrap_or_default().as_millis()).unwrap_or(u64::MAX)
}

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
                    state.schedule = Schedule::default();
                    eprintln!("Native Git background state unavailable after a worker failure; restart the app to recover.");
                }
                state
            }
        }
    }
    fn now(&self) -> u64 {
        u64::try_from(self.origin.get_or_init(Instant::now).elapsed().as_millis())
            .unwrap_or(u64::MAX)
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
    pub(crate) fn observed_snapshot(&self) -> Snapshot {
        self.observed_snapshot_with(|root| crate::managed_git_tools::observe_index_lock(root).ok())
    }
    fn observed_snapshot_with(
        &self,
        observe: impl FnOnce(&Path) -> Option<serde_json::Value>,
    ) -> Snapshot {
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
            captured
        }
    }
    fn publish(&self, snapshot: Snapshot) {
        let Ok(sink) = self.app.lock() else {
            return;
        };
        if let Some(app) = sink.as_ref() {
            if app.emit("workspace-git-background", snapshot).is_err() {
                eprintln!("[git-background] Could not emit Git background snapshot");
            }
        }
    }
    pub(crate) fn reconcile(&self, root: Option<String>) {
        let enabled = root.is_some() && environment_allowed();
        let mut state = self.lock_state();
        if state.poisoned {
            return;
        }
        if state.snapshot.workspace_root == root && state.snapshot.enabled == enabled {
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
        state.snapshot.enabled = enabled;
        state.snapshot.running = false;
        state.snapshot.last_attempt_at = None;
        state.snapshot.refresh_opportunity = 0;
        state.snapshot.outcome = None;
        state.snapshot.lock_observation = None;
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
        self.reconcile(None);
    }
    pub(crate) fn hint(&self, root: &Path, path: &Path) {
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
    pub(crate) fn current(&self, target: &SyncTarget) -> bool {
        self.lock_state().snapshot.admits(target)
    }
    pub(crate) fn reconcile_publication(
        self: &Arc<Self>,
        root: &Path,
        publication: &Path,
        origin: &str,
    ) -> Result<serde_json::Value, String> {
        let target = self
            .lock_state()
            .snapshot
            .target()
            .filter(|target| target.root() == root)
            .ok_or("publication owner unavailable: dev-disabled or workspace changed")?;
        let _attempt = self.external_started(&target);
        crate::git_ops::reconcile_pending_publication(root, publication, origin, || {
            self.current(&target)
        })
    }
    pub(crate) fn external_started(self: &Arc<Self>, target: &SyncTarget) -> ExternalAttempt {
        let mut state = self.lock_state();
        let matches = state.snapshot.admits(target);
        if matches {
            state.external_running += 1;
            state.schedule.mark_attempt(self.now());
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
            generation: matches.then_some(target.generation),
        }
    }
    fn begin(&self, now: u64) -> Option<(SyncTarget, String)> {
        let mut state = self.lock_state();
        let running = state.background_running || state.external_running > 0;
        let reason = state.schedule.due(now, running)?;
        let target = state.snapshot.target()?;
        state.background_running = true;
        if reason == "scheduled-refresh" {
            state.snapshot.refresh_opportunity += 1;
        }
        state.snapshot.running = true;
        state.snapshot.last_attempt_at = Some(epoch_ms());
        state.snapshot.sequence += 1;
        let snapshot = state.snapshot.clone();
        drop(state);
        self.publish(snapshot);
        Some((target, reason))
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
            Ok(messages) if messages.iter().any(|message| message == AUTO_SYNC_SKIPPED) => {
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
    fn run_due(&self, now: u64, run: impl FnOnce(&SyncTarget) -> Result<Vec<String>, String>) {
        if let Some((target, reason)) = self.begin(now) {
            let result = crate::managed_git_tools::with_operation_references(|| run(&target));
            self.finish(target.generation, reason, result);
        }
    }
    fn work(&self) {
        loop {
            self.run_due(self.now(), |target| {
                let observer = self.lock_state().observer.clone();
                let mut attempt = None;
                let result = crate::git_ops::sync_workspace_background_observed(
                    target.root(),
                    || self.current(target),
                    || {
                        if attempt.is_none() {
                            attempt = observer.as_ref().and_then(|observer| observer.start());
                        }
                    },
                );
                if let Some(observer) = observer {
                    let outcome = if !self.current(target) {
                        "cancelled"
                    } else {
                        match &result {
                            Err(_) => "failure",
                            Ok(messages)
                                if messages.iter().any(|message| message == AUTO_SYNC_SKIPPED) =>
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
            let delay = Duration::from_millis(state.schedule.wait_ms(
                self.now(),
                state.background_running || state.external_running > 0,
            ));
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
mod tests;

#[cfg(test)]
mod test_support;
