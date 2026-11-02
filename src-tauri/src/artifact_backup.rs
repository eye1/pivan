//! One native selected-workspace artifact job. Dialog reads have no effect capability.
use crate::artifact_backup_preferences::{self as preferences, Configuration, Preference};
use serde::Serialize;
use serde_json::Value;
use std::{
    io::Read,
    path::Path,
    process::{Command, Stdio},
    sync::{Arc, Condvar, Mutex},
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter};
const HOUR: u64 = 3_600_000;
const COOLDOWN: u64 = 300_000;

#[derive(Clone, Copy, Debug, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
enum Reason {
    Event,
    Hourly,
    Manual,
}
#[derive(Default)]
struct Schedule {
    pending: Option<Reason>,
    hourly: Option<u64>,
    last_start: Option<u64>,
    deferred_until: Option<u64>,
}
impl Schedule {
    fn configure(&mut self, now: u64, enabled: bool) {
        self.pending = None;
        self.deferred_until = None;
        self.hourly = enabled.then_some(now + HOUR);
        // All roots, targets, failures and manual actions share this start clock.
    }
    fn wake(&mut self, now: u64) {
        self.hourly = self.hourly.map(|_| now + HOUR);
        if self.pending == Some(Reason::Hourly) {
            self.pending = None;
        }
    }
    fn hint(&mut self, reason: Reason) {
        if self.pending != Some(Reason::Manual) {
            self.pending = Some(reason);
        }
    }
    fn earliest(&self, now: u64) -> u64 {
        self.last_start
            .map_or(now, |at| (at + COOLDOWN).max(now))
            .max(self.deferred_until.unwrap_or(now))
    }
    fn defer(&mut self, now: u64, reason: Reason, delay: u64, previous_start: Option<u64>) {
        self.last_start = previous_start;
        self.deferred_until = Some(now + delay);
        if reason == Reason::Manual {
            self.hint(Reason::Manual);
        }
    }
    fn due(&mut self, now: u64, running: bool) -> Option<Reason> {
        if self.hourly.is_some_and(|at| now >= at) {
            self.hourly = Some(now + HOUR);
            self.hint(Reason::Hourly);
        }
        if running || self.earliest(now) > now {
            return None;
        }
        self.pending.take()
    }
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Run {
    id: u64,
    workspace_root: String,
    target: String,
    started_at: u64,
    reason: Reason,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Outcome {
    run: Run,
    completed_at: u64,
    result: Option<Value>,
    error: Option<String>,
    authentication_rejected: bool,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Recovery {
    id: u64,
    revision: u64,
    target: String,
    status: String,
    command: Option<String>,
    error: Option<String>,
}
struct RecoveryLease {
    directory: Arc<tempfile::TempDir>,
    preference: Preference,
    generation: u64,
    started: u64,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Snapshot {
    workspace_root: Option<String>,
    generation: u64,
    sequence: u64,
    preference: Option<Preference>,
    error: Option<String>,
    running: Option<Run>,
    queued: Option<Reason>,
    earliest_start_at: Option<u64>,
    outcome: Option<Outcome>,
    recovery: Option<Recovery>,
}
impl Snapshot {
    fn backup_completed(&mut self, outcome: Outcome) {
        // Access verification belongs to the prior recovery operation, not a
        // later attempt. In particular, a recurring auth failure must offer a
        // fresh reconnect rather than reuse an old verified-access status.
        self.recovery = None;
        self.outcome = Some(outcome);
    }
}
struct State {
    snapshot: Snapshot,
    schedule: Schedule,
    recovery_lease: Option<RecoveryLease>,
}
impl Default for State {
    fn default() -> Self {
        Self {
            snapshot: Snapshot {
                workspace_root: None,
                generation: 0,
                sequence: 0,
                preference: None,
                error: None,
                running: None,
                queued: None,
                earliest_start_at: None,
                outcome: None,
                recovery: None,
            },
            schedule: Schedule::default(),
            recovery_lease: None,
        }
    }
}
#[derive(Default)]
pub(crate) struct Runtime {
    state: Mutex<State>,
    wake: Condvar,
    app: std::sync::OnceLock<AppHandle>,
    origin: std::sync::OnceLock<Instant>,
}
#[derive(Default)]
pub(crate) struct ArtifactBackupState(pub Arc<Runtime>);
fn epoch() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
impl Runtime {
    fn now(&self) -> u64 {
        self.origin.get_or_init(Instant::now).elapsed().as_millis() as u64
    }
    fn lock(&self) -> Result<std::sync::MutexGuard<'_, State>, String> {
        self.state
            .lock()
            .map_err(|_| "Artifact job unavailable after worker failure; restart to recover".into())
    }
    pub(crate) fn initialize(self: &Arc<Self>, app: AppHandle) {
        if self.app.set(app).is_ok() {
            let owner = self.clone();
            std::thread::spawn(move || owner.work());
        }
    }
    fn project(&self, state: &mut State) -> Snapshot {
        state.snapshot.sequence += 1;
        state.snapshot.queued = state.schedule.pending;
        state.snapshot.earliest_start_at = state.schedule.pending.map(|_| {
            epoch()
                + state
                    .schedule
                    .earliest(self.now())
                    .saturating_sub(self.now())
        });
        let queued = state
            .snapshot
            .queued
            .map(|reason| {
                format!(
                    "; queued {reason:?}, earliest {} (epoch ms), after current run",
                    state.snapshot.earliest_start_at.unwrap_or_default()
                )
            })
            .unwrap_or_default();
        crate::scheduler_observations::describe(
            "artifact-backup",
            state.snapshot.workspace_root.as_deref(),
            state
                .snapshot
                .preference
                .as_ref()
                .is_some_and(|p| p.configuration.enabled)
                || state.snapshot.queued.is_some(),
            format!("Artifacts events + hourly fallback; all starts at least 5 min apart{queued}"),
        );
        state.snapshot.clone()
    }
    fn publish(&self, snapshot: Snapshot) {
        if let Some(app) = self.app.get() {
            let _ = app.emit("artifact-backup", snapshot);
        }
    }
    pub(crate) fn snapshot(&self) -> Result<Snapshot, String> {
        Ok(self.lock()?.snapshot.clone())
    }
    pub(crate) fn reconcile(
        &self,
        root: Option<String>,
        preference: Result<Preference, String>,
    ) -> Result<(), String> {
        let mut state = self.lock()?;
        let (preference, error) = match preference {
            Ok(p) => (Some(p), None),
            Err(e) => (None, Some(e)),
        };
        if state.snapshot.workspace_root == root
            && state.snapshot.preference.as_ref().map(|p| p.revision)
                == preference.as_ref().map(|p| p.revision)
            && state.snapshot.error == error
        {
            return Ok(());
        }
        let same_target = state.snapshot.workspace_root == root
            && state
                .snapshot
                .preference
                .as_ref()
                .map(|p| p.configuration.target())
                == preference.as_ref().map(|p| p.configuration.target());
        let manual_pending = same_target && state.schedule.pending == Some(Reason::Manual);
        if !same_target {
            state.snapshot.outcome = None;
            state.snapshot.generation += 1;
        }
        if state.recovery_lease.is_some() {
            // A busy verification retains exclusion until its captured helper
            // settles; guided (external snapshot-only) auth can retire immediately.
            if state
                .snapshot
                .recovery
                .as_ref()
                .is_none_or(|r| r.status != "verifying" && r.status != "preparing")
            {
                state.recovery_lease = None;
            }
            state.snapshot.recovery = None;
        }
        state.snapshot.workspace_root = root;
        let enabled = preference.as_ref().is_some_and(|p| p.configuration.enabled);
        state.snapshot.preference = preference;
        state.snapshot.error = error;
        state.schedule.configure(self.now(), enabled);
        if manual_pending {
            state.schedule.hint(Reason::Manual);
        }
        // An admitted run remains globally in flight, even across A -> B -> A.
        let snapshot = self.project(&mut state);
        drop(state);
        self.wake.notify_one();
        self.publish(snapshot);
        Ok(())
    }
    pub(crate) fn clear(&self) {
        let _ = self.reconcile(None, Err("No selected workspace".into()));
    }
    pub(crate) fn hint(&self, root: &Path) {
        let Ok(mut state) = self.lock() else { return };
        if state.snapshot.workspace_root.as_deref() != root.to_str()
            || !state
                .snapshot
                .preference
                .as_ref()
                .is_some_and(|p| p.configuration.enabled)
        {
            return;
        }
        if state.recovery_lease.is_some() {
            return;
        }
        // One pending intent also means one fact publication, not an unbounded
        // WebView event backlog for every file in a native notification storm.
        if state.schedule.pending.is_some() {
            return;
        }
        state.schedule.hint(Reason::Event);
        let snapshot = self.project(&mut state);
        drop(state);
        self.wake.notify_one();
        self.publish(snapshot);
    }
    pub(crate) fn manual(&self, root: &str, revision: u64) -> Result<Snapshot, String> {
        let mut state = self.lock()?;
        let current = preferences::get(root)?;
        if current.revision != revision
            || state.snapshot.workspace_root.as_deref() != Some(root)
            || state.snapshot.preference.as_ref().map(|p| p.revision) != Some(revision)
            || !current.configuration.configured()
        {
            return Err(
                "Artifact configuration changed or unavailable; reload before requesting backup"
                    .into(),
            );
        }
        if state.schedule.pending == Some(Reason::Manual) {
            return Ok(state.snapshot.clone());
        }
        state.schedule.hint(Reason::Manual);
        let snapshot = self.project(&mut state);
        drop(state);
        self.wake.notify_one();
        self.publish(snapshot.clone());
        Ok(snapshot)
    }
    pub(crate) fn recover(
        &self,
        root: &str,
        revision: u64,
        generation: u64,
        action: &str,
        operation: Option<u64>,
    ) -> Result<Snapshot, String> {
        let mut state = self.lock()?;
        let preference = preferences::get(root)?;
        if state.snapshot.workspace_root.as_deref() != Some(root)
            || state.snapshot.generation != generation
            || preference.revision != revision
            || state.snapshot.preference.as_ref().map(|p| p.revision) != Some(revision)
            || !preference.configuration.configured()
        {
            return Err("Recovery target changed; reload status".into());
        }
        if action == "cancel" {
            let recovery = state
                .snapshot
                .recovery
                .as_ref()
                .ok_or("No recovery operation")?;
            if Some(recovery.id) != operation
                || matches!(recovery.status.as_str(), "preparing" | "verifying")
            {
                return Err("Recovery is busy or changed; wait for its bounded operation".into());
            }
            state.recovery_lease = None;
            if let Some(recovery) = state.snapshot.recovery.as_mut() {
                recovery.status = "cancelled".into();
                recovery.command = None;
            }
            rebase_after_recovery(&mut state, self.now());
            let snapshot = self.project(&mut state);
            drop(state);
            self.publish(snapshot.clone());
            self.wake.notify_one();
            return Ok(snapshot);
        }
        let (directory, id) = if action == "begin" {
            if state.snapshot.running.is_some()
                || state.recovery_lease.is_some()
                || !state.snapshot.outcome.as_ref().is_some_and(|o| {
                    o.authentication_rejected
                        && o.error.is_some()
                        && o.run.workspace_root == root
                        && o.run.target == preference.configuration.target()
                })
            {
                return Err("Recovery unavailable: backup/reconnect busy or no matching authentication rejection".into());
            }
            let directory = Arc::new(
                tempfile::Builder::new()
                    .prefix("pivan-drive-recovery-")
                    .tempdir()
                    .map_err(|_| "Private recovery storage unavailable")?,
            );
            let id = state.snapshot.sequence + 1;
            #[cfg(unix)]
            {
                use std::os::unix::fs::PermissionsExt;
                std::fs::set_permissions(directory.path(), std::fs::Permissions::from_mode(0o700))
                    .map_err(|_| "Cannot secure private recovery storage")?;
            }
            state.recovery_lease = Some(RecoveryLease {
                directory: directory.clone(),
                preference: preference.clone(),
                generation,
                started: self.now(),
            });
            state.snapshot.recovery = Some(Recovery {
                id,
                revision,
                target: preference.configuration.target(),
                status: "preparing".into(),
                command: None,
                error: None,
            });
            rebase_after_recovery(&mut state, self.now());
            (directory, id)
        } else if action == "finish" {
            let recovery = state
                .snapshot
                .recovery
                .as_ref()
                .ok_or("No recovery operation")?;
            let lease = state
                .recovery_lease
                .as_ref()
                .ok_or("Recovery expired; begin again")?;
            if Some(recovery.id) != operation
                || recovery.status != "guided"
                || lease.generation != generation
                || lease.preference.revision != revision
                || lease.preference.configuration != preference.configuration
            {
                return Err("Recovery operation changed or busy".into());
            }
            let directory = lease.directory.clone();
            let id = recovery.id;
            if let Some(recovery) = state.snapshot.recovery.as_mut() {
                recovery.status = "verifying".into();
                recovery.command = None;
            }
            (directory, id)
        } else {
            return Err("Unsupported recovery action".into());
        };
        let snapshot = self.project(&mut state);
        drop(state);
        self.publish(snapshot);
        let path = directory.path().canonicalize().ok();
        let path = path.as_deref().and_then(Path::to_str);
        let target = preference.configuration.target();
        let result = if let Some(path) = path {
            transfer_internal(
                Path::new(root),
                Some(&target),
                &[
                    "--recovery",
                    if action == "begin" {
                        "prepare"
                    } else {
                        "finish"
                    },
                    "--recovery-directory",
                    path,
                ],
                &mut false,
            )
        } else {
            Err("Private recovery storage unavailable".into())
        };
        let mut state = self.lock()?;
        let current = state.snapshot.workspace_root.as_deref() == Some(root)
            && state.snapshot.generation == generation
            && state.snapshot.preference.as_ref().map(|p| p.revision) == Some(revision)
            && preferences::get(root).is_ok_and(|p| {
                p.revision == revision && p.configuration == preference.configuration
            })
            && state.snapshot.recovery.as_ref().is_some_and(|r| r.id == id);
        let mut successful = result.as_ref().is_ok_and(|value| {
            value[if action == "begin" {
                "prepared"
            } else {
                "accessVerified"
            }] == true
        });
        if current {
            let command = if successful && action == "begin" {
                crate::app_operations::executable(Path::new(root)).and_then(|executable| {
                    let path = path?;
                    executable.to_str().map(|executable| {
                        [
                            executable,
                            "--workspace",
                            root,
                            "artifact-folder-backup",
                            "--destination",
                            &target,
                            "--recovery",
                            "authenticate",
                            "--recovery-directory",
                            path,
                        ]
                        .iter()
                        .map(|word| shell_word(word))
                        .collect::<Vec<_>>()
                        .join(" ")
                    })
                })
            } else {
                None
            };
            if action == "begin" && command.is_none() {
                successful = false;
            }
            if let Some(recovery) = state.snapshot.recovery.as_mut() {
                recovery.status = if successful {
                    if action == "begin" {
                        "guided"
                    } else {
                        "verified"
                    }
                } else {
                    "failed"
                }
                .into();
                recovery.command = command;
                recovery.error = if successful {
                    None
                } else {
                    Some(result.as_ref().err().cloned().unwrap_or_else(|| {
                        "Compatible recovery result unavailable; no access recovery claimed".into()
                    }))
                };
            }
        }
        if !current || !successful || action == "finish" {
            state.recovery_lease = None;
            rebase_after_recovery(&mut state, self.now());
        }
        let snapshot = self.project(&mut state);
        drop(state);
        self.publish(snapshot.clone());
        self.wake.notify_one();
        if !current {
            return Err("Recovery target changed; no access recovery claimed".into());
        }
        Ok(snapshot)
    }
    fn work(&self) {
        let mut wall = epoch();
        loop {
            let Ok(mut state) = self.lock() else { return };
            let now = self.now();
            let current_wall = epoch();
            if current_wall.saturating_sub(wall) > 10_000 {
                state.schedule.wake(now);
            }
            wall = current_wall;
            if state
                .recovery_lease
                .as_ref()
                .is_some_and(|lease| now.saturating_sub(lease.started) >= 900_000)
                && state
                    .snapshot
                    .recovery
                    .as_ref()
                    .is_some_and(|r| r.status == "guided")
            {
                state.recovery_lease = None;
                if let Some(recovery) = state.snapshot.recovery.as_mut() {
                    recovery.status = "expired".into();
                    recovery.command = None;
                }
                rebase_after_recovery(&mut state, now);
                let snapshot = self.project(&mut state);
                self.publish(snapshot);
            }
            let running = state.snapshot.running.is_some() || state.recovery_lease.is_some();
            let reason = state.schedule.due(now, running);
            let Some(reason) = reason else {
                let Ok((guard, _)) = self.wake.wait_timeout(state, Duration::from_secs(1)) else {
                    return;
                };
                drop(guard);
                continue;
            };
            let Some(request) = state.snapshot.preference.clone() else {
                continue;
            };
            let admitted = preferences::get(&request.workspace_root).is_ok_and(|p| {
                p.revision == request.revision
                    && p.configuration == request.configuration
                    && p.configuration.configured()
                    && (reason == Reason::Manual || p.configuration.enabled)
            });
            if !admitted {
                state.snapshot.error =
                    Some("Artifact admission changed; reload configuration".into());
                let snapshot = self.project(&mut state);
                drop(state);
                self.publish(snapshot);
                continue;
            }
            let previous_start = state.schedule.last_start;
            state.schedule.last_start = Some(now);
            let generation = state.snapshot.generation;
            let run = Run {
                id: state.snapshot.sequence + 1,
                workspace_root: request.workspace_root.clone(),
                target: request.configuration.target(),
                started_at: epoch(),
                reason,
            };
            state.snapshot.running = Some(run.clone());
            let observer = crate::scheduler_observations::observe(
                "artifact-backup",
                Some(&request.workspace_root),
                true,
                "Artifacts events + hourly fallback; all starts at least 5 min apart",
            );
            let attempt = observer.start();
            let snapshot = self.project(&mut state);
            drop(state);
            self.publish(snapshot);
            // The single worker executes synchronously; no second thread/process route
            // can overlap a root retired while this captured attempt finishes.
            let before_transfer = self.now();
            let wall_before_transfer = epoch();
            let mut authentication_rejected = false;
            let mut result = transfer_internal(
                Path::new(&request.workspace_root),
                Some(&run.target),
                &[],
                &mut authentication_rejected,
            );
            let completed_at = epoch();
            let slept = completed_at
                .saturating_sub(wall_before_transfer)
                .saturating_sub(self.now().saturating_sub(before_transfer))
                > 10_000;
            if result.as_ref().is_ok_and(|value| {
                value
                    .get("verified")
                    .and_then(Value::as_u64)
                    .is_some_and(|n| n > 0)
            }) {
                if let Err(error) = preferences::success(&request, completed_at) {
                    result = Err(error);
                }
            }
            if let Some(delay) = result
                .as_ref()
                .ok()
                .filter(|value| value["deferred"] == true)
                .and_then(|value| value["retryAfterMs"].as_u64())
            {
                // Shared contention/cadence did not admit a transfer. Preserve
                // the previous failure/success and any explicit manual intent.
                observer.finish(attempt, "cancelled");
                let Ok(mut state) = self.lock() else { return };
                state.snapshot.running = None;
                if state.snapshot.generation == generation {
                    state
                        .schedule
                        .defer(self.now(), reason, delay, previous_start);
                }
                let snapshot = self.project(&mut state);
                drop(state);
                self.publish(snapshot);
                continue;
            }
            observer.finish_artifact(
                attempt,
                if result.is_ok() { "success" } else { "failure" },
                crate::scheduler_observations::ArtifactAttempt {
                    run_id: run.id,
                    target: run.target.clone(),
                    error: result.as_ref().err().cloned(),
                },
            );
            let Ok(mut state) = self.lock() else { return };
            state.snapshot.running = None;
            if state.snapshot.generation == generation {
                if result.as_ref().is_ok_and(|value| {
                    value
                        .get("verified")
                        .and_then(Value::as_u64)
                        .is_some_and(|n| n > 0)
                }) {
                    if let Some(p) = state.snapshot.preference.as_mut() {
                        p.last_success_at = Some(completed_at);
                    }
                }
                state.snapshot.backup_completed(Outcome {
                    run,
                    completed_at,
                    result: result.as_ref().ok().cloned(),
                    error: result.err(),
                    authentication_rejected,
                });
            }
            // Transfer duration is not a system wake. Preserve real events that
            // arrived during it; missed periodic opportunities are not replayed.
            if slept {
                state.schedule.wake(self.now());
            }
            if state.schedule.hourly.is_some_and(|at| at <= self.now()) {
                state.schedule.hourly = Some(self.now() + HOUR);
            }
            wall = epoch();
            let snapshot = self.project(&mut state);
            drop(state);
            self.publish(snapshot);
        }
    }
}

fn shell_word(word: &str) -> String {
    format!("'{}'", word.replace('\'', "'\\''"))
}
fn rebase_after_recovery(state: &mut State, now: u64) {
    // Preserve deliberate queued manual intent and the all-start clock. Never
    // replay automatic work immediately because authentication completed.
    if state.schedule.pending != Some(Reason::Manual) {
        state.schedule.pending = None;
    }
    state.schedule.hourly = state
        .snapshot
        .preference
        .as_ref()
        .filter(|p| p.configuration.enabled)
        .map(|_| now + HOUR);
}

/// Never display adapter strings, even when they claim to be curated diagnostics.
fn adapter_failure(value: &Value) -> String {
    let diagnostic = value.get("diagnostic");
    let code = diagnostic
        .and_then(|d| d.get("code"))
        .and_then(Value::as_str);
    let stage = diagnostic
        .and_then(|d| d.get("stage"))
        .and_then(Value::as_str);
    let (code, stage) = match (code, stage) {
        (Some(code), Some(stage))
            if matches!(
                code,
                "configuration"
                    | "dependency"
                    | "remote-operation"
                    | "authentication-rejected"
                    | "timeout"
                    | "capacity"
                    | "local-mutation"
                    | "local-input"
                    | "verification"
                    | "malformed"
                    | "unknown"
            ) && matches!(
                stage,
                "configuration"
                    | "dependency"
                    | "discovery"
                    | "selection"
                    | "comparison"
                    | "copy"
                    | "verification"
                    | "unknown"
            ) && (code != "authentication-rejected" || adapter_auth_rejected(value)) =>
        {
            (code, stage)
        }
        _ => ("unknown", "unknown"),
    };
    let action = match Some(code) {
        Some("configuration") => "Dedicated configuration refused. Check the private config permissions, ignored/untracked status and selected Drive alias/folder locally; reload configuration after repair.",
        Some("dependency") => "rclone unavailable or incompatible. Install/check rclone 1.70+ locally; no software or authentication was changed.",
        Some("authentication-rejected") => "Drive authentication was rejected. Reconnect the existing dedicated remote privately, finish and save its configuration, then verify read-only destination access before a separate ordinary backup retry. This does not establish why credentials were rejected.",
        Some("remote-operation") => "Remote operation failed; provider cause is unknown. Check connectivity and the dedicated remote's authentication/permissions privately before an ordinary retry.",
        Some("timeout") => "Operation deadline exceeded. Check connectivity and input size/activity before an ordinary retry; no early retry was scheduled.",
        Some("capacity") => "A bounded output/inventory limit was exceeded. Review artifact tree or remote directory size before retrying; limits were not relaxed.",
        Some("local-mutation") => "Local inputs changed during reconciliation. Finish writing the artifacts before an ordinary retry; this attempt is not current verified success.",
        Some("local-input") => "Local inputs could not be read safely. Check local readability, non-symlink paths and unambiguous safe names before retrying.",
        Some("verification") => "Remote identity verification refused. Check duplicate/case-colliding paths and fresh size/MD5 evidence privately; do not delete or overwrite to bypass this refusal.",
        Some("malformed") => "A dependency returned malformed data. Check compatible helper/rclone versions and retain this category for diagnosis; untrusted output was suppressed.",
        _ => "Failure cause is unavailable. Check compatible helper/rclone versions and retain the next attempt's safe category; legacy/raw provider output is not displayed.",
    };
    format!(
        "Artifact backup failed [{code} / {stage}]. {action} Earlier effects may remain.{}",
        known_counts(value)
    )
}
fn known_counts(value: &Value) -> String {
    let counts = ["verified", "identical", "uploaded", "replaced", "excluded"]
        .iter()
        .filter_map(|key| {
            value
                .get("result")?
                .get(key)?
                .as_u64()
                .map(|n| format!("{key}={n}"))
        })
        .collect::<Vec<_>>()
        .join(", ");
    if counts.is_empty() {
        String::new()
    } else {
        format!(" Known counts: {counts}")
    }
}

/// Bounded, non-secret subprocess seam. Existing immutable command is untouched.
pub(crate) fn transfer(root: &Path, destination: Option<&str>) -> Result<Value, String> {
    transfer_internal(root, destination, &[], &mut false)
}
fn adapter_auth_rejected(value: &Value) -> bool {
    value["diagnostic"]["code"] == "authentication-rejected"
        && matches!(
            value["diagnostic"]["stage"].as_str(),
            Some("discovery" | "comparison" | "copy" | "verification")
        )
}
fn transfer_internal(
    root: &Path,
    destination: Option<&str>,
    extra: &[&str],
    authentication_rejected: &mut bool,
) -> Result<Value, String> {
    let executable =
        crate::app_operations::executable(root).ok_or("Compatible pivan-harness unavailable")?;
    let mut command = Command::new(executable);
    command.args([
        "--workspace",
        root.to_str().ok_or("Invalid workspace encoding")?,
        "artifact-folder-backup",
    ]);
    if let Some(destination) = destination {
        command.args(["--destination", destination]);
    } else {
        command.arg("--list-remotes");
    }
    command.args(extra);
    command
        .current_dir(root)
        .env("PATH", crate::exec_env::startup_safe_augmented_path())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        command.process_group(0);
    }
    let mut child = command
        .spawn()
        .map_err(|_| "Cannot start compatible artifact transfer adapter")?;
    let stdout = child
        .stdout
        .take()
        .ok_or("Artifact adapter output unavailable")?;
    let (send, receive) = std::sync::mpsc::channel();
    std::thread::spawn(move || {
        let mut bytes = Vec::new();
        let result = stdout.take(65_537).read_to_end(&mut bytes).map(|_| bytes);
        let _ = send.send(result);
    });
    let deadline = Instant::now() + Duration::from_secs(930);
    let result = receive.recv_timeout(deadline.saturating_duration_since(Instant::now()));
    let bytes = match result {
        Ok(Ok(bytes)) if bytes.len() <= 65_536 => bytes,
        failure => {
            let (code, explanation) = match failure {
                Ok(Ok(_)) => (
                    "capacity",
                    "output exceeded 64 KiB; check helper compatibility",
                ),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => (
                    "timeout",
                    "output deadline exceeded; check helper/dependency responsiveness",
                ),
                _ => (
                    "malformed",
                    "output unavailable; check helper compatibility",
                ),
            };
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err(format!("Artifact adapter failed [{code} / native]: {explanation}. Earlier effects may remain."));
        }
    };
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|_| "Artifact adapter settlement unavailable")?
        {
            break status;
        }
        if Instant::now() >= deadline {
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err("Artifact adapter settlement timed out; earlier effects retained".into());
        }
        std::thread::sleep(Duration::from_millis(20));
    };
    let value: Value = serde_json::from_slice(&bytes)
        .map_err(|_| "Compatible artifact adapter returned malformed output")?;
    if !status.success() || value.get("ok") != Some(&Value::Bool(true)) {
        *authentication_rejected = adapter_auth_rejected(&value);
        return Err(adapter_failure(&value));
    }
    let value = value
        .get("result")
        .ok_or("Artifact adapter result missing")?
        .clone();
    if destination.is_some()
        && extra.is_empty()
        && !["verified", "identical", "uploaded", "replaced", "excluded"]
            .iter()
            .all(|key| value.get(key).and_then(Value::as_u64).is_some())
    {
        return Err("Artifact adapter verification result malformed".into());
    }
    if value.get("deferred").is_some()
        && (value["deferred"] != true
            || value["retryAfterMs"]
                .as_u64()
                .is_none_or(|delay| delay == 0 || delay > COOLDOWN)
            || ["verified", "identical", "uploaded", "replaced", "excluded"]
                .iter()
                .any(|key| value[*key] != 0))
    {
        return Err("Artifact adapter returned malformed deferral; no recovery claimed".into());
    }
    Ok(value)
}

pub(crate) fn save(
    root: &str,
    configuration: Configuration,
    revision: u64,
) -> Result<Preference, String> {
    preferences::save(root, configuration, revision)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn authentication_eligibility_is_structured_allowlisted_and_never_error_text() {
        for stage in ["discovery", "comparison", "copy", "verification"] {
            let value = serde_json::json!({"diagnostic":{"code":"authentication-rejected","stage":stage},"error":"SECRET"});
            assert!(adapter_auth_rejected(&value));
            let text = adapter_failure(&value);
            assert!(text.contains("authentication was rejected"));
            assert!(!text.contains("SECRET"));
        }
        for value in [
            serde_json::json!({"error":"couldn't fetch token: invalid_grant"}),
            serde_json::json!({"diagnostic":{"code":"authentication-rejected","stage":"configuration"}}),
            serde_json::json!({"diagnostic":{"code":"authentication-rejected","stage":1}}),
        ] {
            assert!(!adapter_auth_rejected(&value));
            assert!(adapter_failure(&value).contains("unknown / unknown"));
        }
        assert_eq!(shell_word("a'b $(secret)"), "'a'\\''b $(secret)'");
    }

    #[test]
    fn completed_backup_retires_prior_access_verification_for_recurring_auth_failure() {
        let mut snapshot = State::default().snapshot;
        snapshot.recovery = Some(Recovery {
            id: 1,
            revision: 1,
            target: "drive:folder".into(),
            status: "verified".into(),
            command: None,
            error: None,
        });
        snapshot.backup_completed(Outcome {
            run: Run {
                id: 2,
                workspace_root: "/fixture".into(),
                target: "drive:folder".into(),
                started_at: 1,
                reason: Reason::Manual,
            },
            completed_at: 2,
            result: None,
            error: Some("New authentication rejection; earlier effects retained".into()),
            authentication_rejected: true,
        });
        assert!(snapshot.recovery.is_none());
        let outcome = snapshot.outcome.unwrap();
        assert_eq!(outcome.run.id, 2);
        assert!(outcome.authentication_rejected);
        assert!(outcome.error.unwrap().contains("earlier effects retained"));
    }

    #[test]
    fn recovery_release_preserves_manual_intent_cooldown_and_prior_outcome() {
        let mut state = State::default();
        state.schedule.last_start = Some(123);
        state.schedule.hint(Reason::Event);
        rebase_after_recovery(&mut state, 200);
        assert_eq!(state.schedule.pending, None);
        assert_eq!(state.schedule.last_start, Some(123));
        state.schedule.hint(Reason::Manual);
        rebase_after_recovery(&mut state, 300);
        assert_eq!(state.schedule.pending, Some(Reason::Manual));
        assert_eq!(state.schedule.due(400, false), None);
        assert_eq!(state.schedule.due(300_123, true), None);
        assert_eq!(state.schedule.due(300_123, false), Some(Reason::Manual));
    }

    #[cfg(unix)]
    #[test]
    fn identity_bound_recovery_finish_cancel_and_single_flight_preserve_backup_facts() {
        use std::os::unix::fs::PermissionsExt;
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path().canonicalize().unwrap();
        std::fs::write(root.join("README.md"), "# Fixture").unwrap();
        std::fs::write(root.join("AGENTS.md"), "# Fixture").unwrap();
        std::fs::create_dir_all(root.join("epics")).unwrap();
        std::fs::create_dir_all(root.join(".agents/skills")).unwrap();
        let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, home.path());
        let root = root.to_str().unwrap();
        let fresh = preferences::get(root).unwrap();
        let preference = preferences::save(
            root,
            Configuration {
                enabled: false,
                remote: "fixture".into(),
                folder: "folder".into(),
            },
            fresh.revision,
        )
        .unwrap();
        let runtime = Runtime::default();
        runtime
            .reconcile(Some(root.into()), Ok(preference.clone()))
            .unwrap();
        let run = Run {
            id: 1,
            workspace_root: root.into(),
            target: preference.configuration.target(),
            started_at: 1,
            reason: Reason::Manual,
        };
        {
            let mut state = runtime.lock().unwrap();
            state.snapshot.outcome = Some(Outcome {
                run: run.clone(),
                completed_at: 2,
                result: None,
                error: Some("Original failure; uploaded=1".into()),
                authentication_rejected: true,
            });
            state.schedule.last_start = Some(10);
        }
        let bin = Path::new(root).join(".test-bin");
        std::fs::create_dir(&bin).unwrap();
        let helper = bin.join("pivan-harness");
        std::fs::write(&helper, r#"#!/usr/bin/env python3
import json, os, stat, sys
path = sys.argv[sys.argv.index('--recovery-directory') + 1]
private = stat.S_IMODE(os.stat(path).st_mode) == 0o700
print(json.dumps({'ok': private, 'result': {'prepared': private, 'accessVerified': private}, 'diagnostic': {'code':'configuration', 'stage':'configuration'}}))
"#).unwrap();
        std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o700)).unwrap();
        let generation = runtime.snapshot().unwrap().generation;
        assert!(runtime
            .recover(root, preference.revision + 1, generation, "begin", None)
            .is_err());
        assert!(runtime
            .recover(root, preference.revision, generation + 1, "begin", None)
            .is_err());
        runtime.lock().unwrap().snapshot.running = Some(run);
        assert!(runtime
            .recover(root, preference.revision, generation, "begin", None)
            .is_err());
        runtime.lock().unwrap().snapshot.running = None;
        let guided = runtime
            .recover(root, preference.revision, generation, "begin", None)
            .unwrap();
        let operation = guided.recovery.as_ref().unwrap().id;
        assert_eq!(guided.recovery.as_ref().unwrap().status, "guided");
        assert!(guided
            .recovery
            .as_ref()
            .unwrap()
            .command
            .as_ref()
            .unwrap()
            .contains("'authenticate'"));
        assert!(runtime
            .recover(root, preference.revision, generation, "begin", None)
            .is_err());
        assert!(runtime
            .recover(
                root,
                preference.revision,
                generation,
                "finish",
                Some(operation + 1)
            )
            .is_err());
        runtime.manual(root, preference.revision).unwrap();
        assert!(runtime.lock().unwrap().recovery_lease.is_some());
        let verified = runtime
            .recover(
                root,
                preference.revision,
                generation,
                "finish",
                Some(operation),
            )
            .unwrap();
        assert_eq!(verified.recovery.unwrap().status, "verified");
        assert_eq!(verified.queued, Some(Reason::Manual));
        assert_eq!(
            verified.outcome.unwrap().error.as_deref(),
            Some("Original failure; uploaded=1")
        );
        assert_eq!(verified.preference.unwrap().last_success_at, None);
        assert_eq!(runtime.lock().unwrap().schedule.last_start, Some(10));
        let guided = runtime
            .recover(root, preference.revision, generation, "begin", None)
            .unwrap();
        let cancelled = runtime
            .recover(
                root,
                preference.revision,
                generation,
                "cancel",
                Some(guided.recovery.unwrap().id),
            )
            .unwrap();
        assert_eq!(cancelled.recovery.unwrap().status, "cancelled");
        assert!(runtime.lock().unwrap().recovery_lease.is_none());
        let guided = runtime
            .recover(root, preference.revision, generation, "begin", None)
            .unwrap();
        runtime.clear();
        runtime
            .reconcile(Some(root.into()), Ok(preference.clone()))
            .unwrap();
        assert!(runtime
            .recover(
                root,
                preference.revision,
                generation,
                "finish",
                Some(guided.recovery.unwrap().id)
            )
            .is_err());
        assert!(runtime.lock().unwrap().recovery_lease.is_none());
    }

    #[test]
    fn shared_deferral_keeps_manual_intent_and_does_not_restart_local_cooldown() {
        let mut schedule = Schedule::default();
        schedule.configure(0, true);
        schedule.last_start = Some(10);
        schedule.hint(Reason::Event);
        schedule.defer(400_000, Reason::Manual, 20_000, Some(10));
        assert_eq!(schedule.last_start, Some(10));
        assert_eq!(schedule.pending, Some(Reason::Manual));
        assert_eq!(schedule.due(410_000, false), None);
        assert_eq!(schedule.due(420_000, false), Some(Reason::Manual));
        schedule.configure(430_000, false);
        assert_eq!(schedule.deferred_until, None);
    }
    #[cfg(unix)]
    #[test]
    fn subprocess_diagnostics_are_curated_not_provider_messages() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        let bin = root.path().join(".test-bin");
        std::fs::create_dir(&bin).unwrap();
        let helper = bin.join("pivan-harness");
        std::fs::write(&helper, r##"#!/bin/sh
printf '%s\n' '{"ok":false,"diagnostic":{"code":"remote-operation","stage":"comparison","message":"SECRET"},"error":"SECRET","result":{"uploaded":1,"verified":0}}'
exit 1
"##).unwrap();
        std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o700)).unwrap();
        let error = transfer(root.path(), Some("fixture:folder")).unwrap_err();
        assert!(error.contains("remote-operation / comparison"), "{error}");
        assert!(error.contains("uploaded=1"));
        assert!(!error.contains("SECRET"));
    }

    #[test]
    fn malformed_unknown_and_legacy_diagnostics_keep_counts_but_never_strings() {
        for diagnostic in [
            Value::Null,
            serde_json::json!({"code":"SECRET", "stage":"copy"}),
            serde_json::json!({"code":"verification", "stage":"SECRET"}),
            serde_json::json!({"code":1, "stage":[]}),
        ] {
            let error = adapter_failure(
                &serde_json::json!({"diagnostic":diagnostic,"error":"SECRET","result":{"verified":0,"uploaded":2,"replaced":"SECRET","identical":-1}}),
            );
            assert!(error.contains("unknown / unknown"));
            assert!(error.contains("uploaded=2"));
            assert!(!error.contains("SECRET"));
            assert!(!error.contains("identical="));
        }
        for code in [
            "configuration",
            "dependency",
            "remote-operation",
            "timeout",
            "capacity",
            "local-mutation",
            "local-input",
            "verification",
            "malformed",
        ] {
            let error = adapter_failure(
                &serde_json::json!({"diagnostic":{"code":code,"stage":"verification"}}),
            );
            assert!(error.contains(&format!("{code} / verification")));
            assert!(error.len() < 1024);
        }
    }

    #[cfg(unix)]
    #[test]
    fn subprocess_malformed_failure_and_verified_recovery_remain_distinct() {
        use std::os::unix::fs::PermissionsExt;
        let root = tempfile::tempdir().unwrap();
        std::fs::create_dir(root.path().join(".test-bin")).unwrap();
        let helper = root.path().join(".test-bin/pivan-harness");
        for (output, exit, expected) in [
            ("SECRET malformed", 1, Some("malformed output")),
            (
                r#"{"ok":false,"error":"SECRET"}"#,
                1,
                Some("unknown / unknown"),
            ),
            (
                r#"{"ok":true,"result":{"verified":1,"identical":0,"uploaded":1,"replaced":0,"excluded":0}}"#,
                0,
                None,
            ),
            (
                r#"{"ok":true,"result":{"verified":"SECRET"}}"#,
                0,
                Some("verification result malformed"),
            ),
        ] {
            std::fs::write(
                &helper,
                format!("#!/bin/sh\nprintf '%s\\n' '{output}'\nexit {exit}\n"),
            )
            .unwrap();
            std::fs::set_permissions(&helper, std::fs::Permissions::from_mode(0o700)).unwrap();
            let result = transfer(root.path(), Some("fixture:folder"));
            if let Some(expected) = expected {
                let error = result.unwrap_err();
                assert!(error.contains(expected), "{error}");
                assert!(!error.contains("SECRET"));
            } else {
                assert_eq!(result.unwrap()["verified"], 1);
            }
        }
    }

    #[test]
    fn starts_share_exact_cooldown_and_long_run_retains_one_manual_followup() {
        let mut s = Schedule::default();
        s.configure(0, true);
        assert_eq!(s.due(0, false), None);
        assert_eq!(s.hourly, Some(HOUR));
        s.hint(Reason::Event);
        assert_eq!(s.due(0, false), Some(Reason::Event));
        s.last_start = Some(0);
        for _ in 0..10000 {
            s.hint(Reason::Event);
        }
        s.hint(Reason::Manual);
        s.hint(Reason::Event);
        assert_eq!(s.earliest(1), 300_000);
        assert_eq!(s.due(299_999, false), None);
        assert_eq!(s.due(300_000, true), None);
        // Even a run longer than the interval remains globally single flight.
        assert_eq!(s.due(600_000, true), None);
        assert_eq!(s.due(600_000, false), Some(Reason::Manual));
        assert_eq!(s.due(600_000, false), None);
    }
    #[test]
    fn off_root_target_changes_cancel_pending_but_not_cooldown_and_wake_skips_ticks() {
        let mut s = Schedule::default();
        s.configure(0, true);
        s.last_start = Some(10);
        s.hint(Reason::Event);
        s.configure(20, false);
        assert_eq!(s.pending, None);
        assert_eq!(s.hourly, None);
        s.hint(Reason::Manual);
        assert_eq!(s.due(300_009, false), None);
        assert_eq!(s.due(300_010, false), Some(Reason::Manual));
        s.configure(30, true);
        s.wake(HOUR * 5);
        assert_eq!(s.due(HOUR * 5, false), None);
        assert_eq!(s.due(HOUR * 6, false), Some(Reason::Hourly));
        assert_eq!(s.due(HOUR * 6, false), None);
    }
    #[test]
    fn every_admitted_reason_including_failed_attempts_uses_start_not_completion() {
        for reason in [Reason::Event, Reason::Hourly, Reason::Manual] {
            let mut s = Schedule::default();
            s.configure(0, reason != Reason::Manual); // Manual works Off.
            s.hint(reason);
            assert_eq!(s.due(10, false), Some(reason));
            // Runtime records this at admission, regardless of transfer outcome.
            s.last_start = Some(10);
            s.hint(reason);
            assert_eq!(s.due(300_009, false), None);
            assert_eq!(s.due(300_010, false), Some(reason));
            assert_eq!(s.due(300_010, false), None);
        }
    }
    #[test]
    fn disable_preserves_explicit_manual_only_and_target_changes_invalidate_late_results() {
        let runtime = Runtime::default();
        let mut preference = Preference {
            workspace_root: "/A".into(),
            revision: 1,
            configuration: Configuration {
                enabled: true,
                remote: "drive".into(),
                folder: "folder".into(),
            },
            last_success_at: Some(10),
        };
        runtime
            .reconcile(Some("/A".into()), Ok(preference.clone()))
            .unwrap();
        runtime.hint(Path::new("/outside"));
        assert!(runtime.snapshot().unwrap().queued.is_none());
        runtime.hint(Path::new("/A"));
        assert_eq!(runtime.snapshot().unwrap().queued, Some(Reason::Event));
        let sequence = runtime.snapshot().unwrap().sequence;
        for _ in 0..10_000 {
            runtime.hint(Path::new("/A"));
        }
        assert_eq!(runtime.snapshot().unwrap().sequence, sequence);
        preference.revision += 1;
        preference.configuration.enabled = false;
        runtime
            .reconcile(Some("/A".into()), Ok(preference.clone()))
            .unwrap();
        assert!(runtime.snapshot().unwrap().queued.is_none());
        runtime.lock().unwrap().schedule.hint(Reason::Manual);
        preference.revision += 1;
        runtime
            .reconcile(Some("/A".into()), Ok(preference.clone()))
            .unwrap();
        assert_eq!(runtime.snapshot().unwrap().queued, Some(Reason::Manual));
        let generation = runtime.snapshot().unwrap().generation;
        preference.revision += 1;
        preference.configuration.folder = "other".into();
        runtime
            .reconcile(Some("/A".into()), Ok(preference))
            .unwrap();
        assert!(runtime.snapshot().unwrap().queued.is_none());
        assert!(runtime.snapshot().unwrap().generation > generation);
        runtime.lock().unwrap().schedule.last_start = Some(100);
        runtime.clear();
        assert_eq!(runtime.lock().unwrap().schedule.last_start, Some(100));
    }

    #[test]
    fn snapshots_do_not_enqueue_and_generation_retires_without_clearing_inflight() {
        let runtime = Runtime::default();
        assert!(runtime.snapshot().unwrap().queued.is_none());
        let request = Preference {
            workspace_root: "/A".into(),
            revision: 1,
            configuration: Configuration::default(),
            last_success_at: None,
        };
        runtime.reconcile(Some("/A".into()), Ok(request)).unwrap();
        runtime.lock().unwrap().snapshot.running = Some(Run {
            id: 1,
            workspace_root: "/A".into(),
            target: "d:f".into(),
            started_at: 1,
            reason: Reason::Manual,
        });
        runtime.clear();
        assert!(runtime.snapshot().unwrap().running.is_some());
        assert!(runtime.snapshot().unwrap().queued.is_none());
    }
}
