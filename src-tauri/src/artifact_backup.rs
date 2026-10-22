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
}
impl Schedule {
    fn configure(&mut self, now: u64, enabled: bool) {
        self.pending = None;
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
        self.last_start.map_or(now, |at| (at + COOLDOWN).max(now))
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
}
struct State {
    snapshot: Snapshot,
    schedule: Schedule,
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
            },
            schedule: Schedule::default(),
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
            let running = state.snapshot.running.is_some();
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
            let mut result = transfer(Path::new(&request.workspace_root), Some(&run.target));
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
            observer.finish(attempt, if result.is_ok() { "success" } else { "failure" });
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
                state.snapshot.outcome = Some(Outcome {
                    run,
                    completed_at,
                    result: result.as_ref().ok().cloned(),
                    error: result.err(),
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

/// Bounded, non-secret subprocess seam. Existing immutable command is untouched.
pub(crate) fn transfer(root: &Path, destination: Option<&str>) -> Result<Value, String> {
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
        _ => {
            #[cfg(unix)]
            unsafe {
                libc::kill(-(child.id() as i32), libc::SIGKILL);
            }
            let _ = child.kill();
            let _ = child.wait();
            return Err("Artifact adapter timeout/output limit; earlier effects retained".into());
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
        let partial = ["verified", "identical", "uploaded", "replaced", "excluded"]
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
        return Err(format!("Artifact backup failed: check dedicated config/auth, rclone availability, stable inputs and unambiguous remote size/MD5. Earlier effects may remain. Known counts: {partial}"));
    }
    let value = value
        .get("result")
        .ok_or("Artifact adapter result missing")?
        .clone();
    if destination.is_some()
        && !["verified", "identical", "uploaded", "replaced", "excluded"]
            .iter()
            .all(|key| value.get(key).and_then(Value::as_u64).is_some())
    {
        return Err("Artifact adapter verification result malformed".into());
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
