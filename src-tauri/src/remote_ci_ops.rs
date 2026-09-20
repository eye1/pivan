use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteCiMonitorStartRequest {
    pub(crate) workspace_root: String,
    pub(crate) interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RemoteCiMonitorSnapshot {
    checked_at: String,
    workspace_root: String,
    state: String,
    summary: String,
    active: u64,
    resolved: u64,
    failed: u64,
    unavailable: u64,
    merge_pending: u64,
    changed_tasks: u64,
    raw: Value,
    error: Option<String>,
}

#[derive(Debug)]
pub(crate) enum RemoteCiMonitorObservation {
    Snapshot(RemoteCiMonitorSnapshot),
    SuppressedTransient {
        checked_at: String,
        workspace_root: String,
        error: String,
    },
}

#[derive(Debug)]
pub(crate) enum RemoteCiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

#[derive(Default)]
pub(crate) struct RemoteCiMonitorScheduler {
    command_tx: Option<Sender<RemoteCiMonitorSchedulerCommand>>,
    cancelled: Arc<AtomicBool>,
}

pub(crate) type RemoteCiMonitorSchedulerState = Mutex<RemoteCiMonitorScheduler>;

const MIN_REMOTE_CI_INTERVAL_MS: u64 = 60 * 1000;
const REMOTE_CI_OBSERVER_MAX_ATTEMPTS: usize = 3;
const REMOTE_CI_OBSERVER_TRANSIENT_RETRY_DELAY_MS: u64 = 50;
const CONCURRENT_KANBAN_OVERWRITE_MARKER: &str =
    "refusing to overwrite concurrently changed kanban.json:";

impl RemoteCiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        self.cancelled.store(true, Ordering::Release);
        if let Some(command_tx) = self.command_tx.take() {
            let _ = command_tx.send(RemoteCiMonitorSchedulerCommand::Stop);
        }
    }

    pub(crate) fn replace(&mut self, command_tx: Sender<RemoteCiMonitorSchedulerCommand>) {
        self.stop();
        self.cancelled = Arc::new(AtomicBool::new(false));
        self.command_tx = Some(command_tx);
    }

    pub(crate) fn cancellation(&self) -> Arc<AtomicBool> {
        self.cancelled.clone()
    }

    pub(crate) fn request_run(&self) -> Result<(), String> {
        let Some(command_tx) = &self.command_tx else {
            return Err("Remote CI monitor scheduler is not running".to_string());
        };
        command_tx
            .send(RemoteCiMonitorSchedulerCommand::RunRequested)
            .map_err(|err| format!("Failed to request remote CI observation: {err}"))
    }
}

fn now_iso_string() -> String {
    Command::new("date")
        .args(["-u", "+%Y-%m-%dT%H:%M:%SZ"])
        .output()
        .ok()
        .and_then(|output| {
            if output.status.success() {
                Some(String::from_utf8_lossy(&output.stdout).trim().to_string())
            } else {
                None
            }
        })
        .filter(|value| !value.is_empty())
        .unwrap_or_else(|| "unknown".to_string())
}

fn unavailable_snapshot(
    workspace_root: String,
    checked_at: String,
    error: String,
) -> RemoteCiMonitorSnapshot {
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root,
        state: "unavailable".to_string(),
        summary: "Remote CI observation unavailable".to_string(),
        active: 0,
        resolved: 0,
        failed: 0,
        unavailable: 1,
        merge_pending: 0,
        changed_tasks: 0,
        raw: Value::Null,
        error: Some(error),
    }
}

fn value_u64(raw: &Value, key: &str) -> u64 {
    raw.get(key).and_then(Value::as_u64).unwrap_or(0)
}

#[derive(Debug)]
struct RemoteCiCommandResult {
    success: bool,
    stdout: Vec<u8>,
    stderr: Vec<u8>,
}

fn is_exact_concurrent_kanban_overwrite_error(message: &str) -> bool {
    let Some(marker_index) = message.find(CONCURRENT_KANBAN_OVERWRITE_MARKER) else {
        return false;
    };
    let path = message[marker_index + CONCURRENT_KANBAN_OVERWRITE_MARKER.len()..]
        .trim()
        .lines()
        .next()
        .unwrap_or("")
        .trim();

    !path.is_empty() && (path == "kanban.json" || path.ends_with("/kanban.json"))
}

fn observer_error_message(output: &RemoteCiCommandResult) -> String {
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    if stderr.is_empty() {
        "Remote CI observer failed without stderr".to_string()
    } else {
        stderr
    }
}

fn run_remote_ci_observer(
    workspace_path: &Path,
    cancelled: Option<&AtomicBool>,
) -> Result<RemoteCiCommandResult, String> {
    use crate::app_operations::{call_cancellable, Operation};
    let mut observed = call_cancellable(workspace_path, Operation::ObserveRemoteCi, cancelled)?;
    // Explicit app-owned handoff, not an observation side effect. Every identity
    // is revalidated against persisted policy and current GitHub state by producer.
    let delegations = observed
        .get("delegations")
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    for identity in delegations {
        let mut result = call_cancellable(
            workspace_path,
            Operation::ExecuteDelegation(&identity),
            cancelled,
        )?;
        if let Some(items) = observed.get_mut("items").and_then(Value::as_array_mut) {
            if let Some(item) = items
                .iter_mut()
                .find(|item| item.get("path") == result.get("path"))
            {
                result["changed"] = Value::Bool(
                    item.get("changed")
                        .and_then(Value::as_bool)
                        .unwrap_or(false)
                        || result
                            .get("changed")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                );
                result["resolved"] =
                    Value::from(value_u64(item, "resolved") + value_u64(&result, "resolved"));
                *item = result;
            }
        }
    }
    if let Some(items) = observed.get("items").and_then(Value::as_array).cloned() {
        for key in [
            "active",
            "resolved",
            "failed",
            "unavailable",
            "mergePending",
        ] {
            observed[key] = Value::from(items.iter().map(|item| value_u64(item, key)).sum::<u64>());
        }
        observed["changed"] = Value::from(
            items
                .iter()
                .filter(|item| item.get("changed").and_then(Value::as_bool) == Some(true))
                .count(),
        );
    }
    Ok(RemoteCiCommandResult {
        success: true,
        stdout: serde_json::to_vec(&observed).map_err(|err| err.to_string())?,
        stderr: Vec::new(),
    })
}

fn snapshot_from_raw(
    request: RemoteCiMonitorStartRequest,
    checked_at: String,
    raw: Value,
) -> RemoteCiMonitorSnapshot {
    let active = value_u64(&raw, "active");
    let resolved = value_u64(&raw, "resolved");
    let failed = value_u64(&raw, "failed");
    let unavailable = value_u64(&raw, "unavailable");
    let merge_pending = value_u64(&raw, "mergePending");
    let changed_tasks = value_u64(&raw, "changed");
    let state = if failed > 0 {
        "failed"
    } else if unavailable > 0 {
        "unavailable"
    } else if merge_pending > 0 {
        "merge-pending"
    } else if active > 0 {
        "pending"
    } else {
        "passed"
    };
    RemoteCiMonitorSnapshot {
        checked_at,
        workspace_root: request.workspace_root,
        state: state.to_string(),
        summary: format!(
            "Remote CI hygiene: {active} active, {resolved} resolved, {failed} failed, {unavailable} unavailable, {merge_pending} runner merge pending"
        ),
        active,
        resolved,
        failed,
        unavailable,
        merge_pending,
        changed_tasks,
        raw,
        error: None,
    }
}

fn query_remote_ci_monitor_observation_with_runner<F>(
    request: RemoteCiMonitorStartRequest,
    mut run_observer: F,
    retry_delay: Duration,
) -> RemoteCiMonitorObservation
where
    F: FnMut() -> Result<RemoteCiCommandResult, String>,
{
    let checked_at = now_iso_string();
    let workspace_path = PathBuf::from(request.workspace_root.trim());
    if !workspace_path.is_dir() {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        ));
    }

    let mut last_transient_error: Option<String> = None;
    for attempt in 1..=REMOTE_CI_OBSERVER_MAX_ATTEMPTS {
        let output = match run_observer() {
            Ok(output) => output,
            Err(error) => RemoteCiCommandResult {
                success: false,
                stdout: Vec::new(),
                stderr: error.into_bytes(),
            },
        };

        if !output.success {
            let error = observer_error_message(&output);
            if is_exact_concurrent_kanban_overwrite_error(&error) {
                last_transient_error = Some(error);
                if attempt < REMOTE_CI_OBSERVER_MAX_ATTEMPTS {
                    thread::sleep(retry_delay);
                    continue;
                }
                break;
            }
            return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
                request.workspace_root,
                checked_at,
                error,
            ));
        }

        let raw: Value = match serde_json::from_slice(&output.stdout) {
            Ok(raw) => raw,
            Err(error) => {
                return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
                    request.workspace_root,
                    checked_at,
                    format!("Failed to parse remote CI observer JSON: {error}"),
                ));
            }
        };
        return RemoteCiMonitorObservation::Snapshot(snapshot_from_raw(request, checked_at, raw));
    }

    RemoteCiMonitorObservation::SuppressedTransient {
        checked_at,
        workspace_root: request.workspace_root,
        error: last_transient_error.unwrap_or_else(|| {
            "Remote CI observation skipped after transient kanban.json contention".to_string()
        }),
    }
}

pub(crate) fn query_remote_ci_monitor_observation(
    request: RemoteCiMonitorStartRequest,
) -> RemoteCiMonitorObservation {
    query_remote_ci_monitor_observation_cancellable(request, None)
}

pub(crate) fn query_remote_ci_monitor_observation_cancellable(
    request: RemoteCiMonitorStartRequest,
    cancelled: Option<&AtomicBool>,
) -> RemoteCiMonitorObservation {
    let checked_at = now_iso_string();
    let workspace_path = PathBuf::from(request.workspace_root.trim());
    if !workspace_path.is_dir() {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        ));
    }
    let Some(_path) = crate::app_operations::executable(&workspace_path) else {
        return RemoteCiMonitorObservation::Snapshot(unavailable_snapshot(
            request.workspace_root,
            checked_at,
            "Required installed command is missing: pivan-harness".to_string(),
        ));
    };
    let workspace_path_for_runner = workspace_path.clone();
    query_remote_ci_monitor_observation_with_runner(
        request,
        move || run_remote_ci_observer(&workspace_path_for_runner, cancelled),
        Duration::from_millis(REMOTE_CI_OBSERVER_TRANSIENT_RETRY_DELAY_MS),
    )
}

pub(crate) fn query_remote_ci_monitor_snapshot(
    request: RemoteCiMonitorStartRequest,
) -> RemoteCiMonitorSnapshot {
    match query_remote_ci_monitor_observation(request) {
        RemoteCiMonitorObservation::Snapshot(snapshot) => snapshot,
        RemoteCiMonitorObservation::SuppressedTransient {
            checked_at,
            workspace_root,
            error,
        } => unavailable_snapshot(workspace_root, checked_at, error),
    }
}

pub(crate) fn scheduler_interval(request: &RemoteCiMonitorStartRequest) -> Duration {
    Duration::from_millis(
        request
            .interval_ms
            .unwrap_or(MIN_REMOTE_CI_INTERVAL_MS)
            .max(MIN_REMOTE_CI_INTERVAL_MS),
    )
}

fn wait_for_scheduler_cooldown(
    command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>,
    last_started: Option<Instant>,
    interval: Duration,
) -> bool {
    let Some(last_started) = last_started else {
        return true;
    };
    loop {
        let elapsed = last_started.elapsed();
        if elapsed >= interval {
            return true;
        }
        match command_rx.recv_timeout(interval - elapsed) {
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => return false,
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

fn drain_scheduler_commands(command_rx: &Receiver<RemoteCiMonitorSchedulerCommand>) -> bool {
    loop {
        match command_rx.try_recv() {
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested) => continue,
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::TryRecvError::Disconnected) => return false,
            Err(std::sync::mpsc::TryRecvError::Empty) => return true,
        }
    }
}

pub(crate) fn run_remote_ci_monitor_scheduler<F>(
    command_rx: Receiver<RemoteCiMonitorSchedulerCommand>,
    interval: Duration,
    mut run_once: F,
) where
    F: FnMut(),
{
    let mut last_started: Option<Instant> = None;
    loop {
        if !wait_for_scheduler_cooldown(&command_rx, last_started, interval) {
            break;
        }
        if !drain_scheduler_commands(&command_rx) {
            break;
        }
        last_started = Some(Instant::now());
        run_once();

        match command_rx.recv_timeout(interval) {
            Ok(RemoteCiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(RemoteCiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

pub(crate) fn stop_scheduler(state: &RemoteCiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn request_scheduler_run(state: &RemoteCiMonitorSchedulerState) -> Result<(), String> {
    let scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
    scheduler.request_run()
}

pub(crate) fn scheduler_channel() -> (
    Sender<RemoteCiMonitorSchedulerCommand>,
    Receiver<RemoteCiMonitorSchedulerCommand>,
) {
    channel()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scheduler_replacement_revokes_old_workspace_operation() {
        let mut scheduler = RemoteCiMonitorScheduler::default();
        let (first, _) = scheduler_channel();
        scheduler.replace(first);
        let old = scheduler.cancellation();
        let (second, _) = scheduler_channel();
        scheduler.replace(second);
        assert!(old.load(Ordering::Acquire));
        let current = scheduler.cancellation();
        assert!(!current.load(Ordering::Acquire));
        scheduler.stop();
        assert!(current.load(Ordering::Acquire));
    }

    #[test]
    fn structured_app_contention_retains_bounded_retry_and_suppression() {
        let workspace = tempfile::tempdir().unwrap();
        let request = RemoteCiMonitorStartRequest {
            workspace_root: workspace.path().display().to_string(),
            interval_ms: None,
        };
        let mut calls = 0;
        let observation = query_remote_ci_monitor_observation_with_runner(
            request,
            || {
                calls += 1;
                Err(format!("conflict: refusing to overwrite concurrently changed kanban.json: {}/kanban.json", workspace.path().display()))
            },
            Duration::ZERO,
        );
        assert_eq!(calls, REMOTE_CI_OBSERVER_MAX_ATTEMPTS);
        assert!(matches!(
            observation,
            RemoteCiMonitorObservation::SuppressedTransient { .. }
        ));
    }

    fn request_with_interval(interval_ms: Option<u64>) -> RemoteCiMonitorStartRequest {
        RemoteCiMonitorStartRequest {
            workspace_root: "/workspace".to_string(),
            interval_ms,
        }
    }

    fn temp_workspace(label: &str) -> PathBuf {
        let unique = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .expect("system time should be after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!(
            "repohub-gui-remote-ci-{label}-{}-{unique}",
            std::process::id()
        ));
        std::fs::create_dir_all(&path).expect("temp workspace should be created");
        path
    }

    fn command_result(success: bool, stdout: &str, stderr: &str) -> RemoteCiCommandResult {
        RemoteCiCommandResult {
            success,
            stdout: stdout.as_bytes().to_vec(),
            stderr: stderr.as_bytes().to_vec(),
        }
    }

    fn transient_error() -> String {
        "Error: refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json".to_string()
    }

    #[test]
    fn exact_concurrent_kanban_overwrite_classifier_is_narrow() {
        for accepted in [
            "refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json",
            "Error: refusing to overwrite concurrently changed kanban.json: /workspace/epics/E0007-repohub-gui/T0784-default-installer-signing-identity/kanban.json",
            "refusing to overwrite concurrently changed kanban.json: kanban.json",
        ] {
            assert!(
                is_exact_concurrent_kanban_overwrite_error(accepted),
                "accepted error should classify as exact transient: {accepted}"
            );
        }

        for rejected in [
            "gh auth status failed",
            "Failed to parse remote CI observer JSON: expected value",
            "Remote CI observer failed without stderr",
            "refusing to overwrite concurrently changed checklist.md: /workspace/checklist.md",
            "refusing to overwrite concurrently changed kanban.json without a path",
            "refusing to overwrite concurrently changed kanban.json: /workspace/not-kanban.txt",
        ] {
            assert!(
                !is_exact_concurrent_kanban_overwrite_error(rejected),
                "rejected error should remain visible: {rejected}"
            );
        }
    }

    #[test]
    fn exact_transient_observer_error_retries_and_stores_success() {
        let workspace = temp_workspace("retry-success");
        let request = RemoteCiMonitorStartRequest {
            workspace_root: workspace.display().to_string(),
            interval_ms: None,
        };
        let mut attempts = 0;

        let observation = query_remote_ci_monitor_observation_with_runner(
            request,
            || {
                attempts += 1;
                if attempts < 3 {
                    Ok(command_result(false, "", &transient_error()))
                } else {
                    Ok(command_result(
                        true,
                        r#"{"active":0,"resolved":1,"failed":0,"unavailable":0,"mergePending":0,"changed":2}"#,
                        "",
                    ))
                }
            },
            Duration::ZERO,
        );

        let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
            panic!("retry success should produce a normal snapshot");
        };
        assert_eq!(attempts, 3);
        assert_eq!(snapshot.state, "passed");
        assert_eq!(snapshot.resolved, 1);
        assert_eq!(snapshot.changed_tasks, 2);
        assert_eq!(snapshot.error, None);
        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn exhausted_exact_transient_observer_error_is_suppressed() {
        let workspace = temp_workspace("transient-exhausted");
        let request = RemoteCiMonitorStartRequest {
            workspace_root: workspace.display().to_string(),
            interval_ms: None,
        };
        let mut attempts = 0;

        let observation = query_remote_ci_monitor_observation_with_runner(
            request,
            || {
                attempts += 1;
                Ok(command_result(false, "", &transient_error()))
            },
            Duration::ZERO,
        );

        let RemoteCiMonitorObservation::SuppressedTransient { error, .. } = observation else {
            panic!("exhausted exact transient should be suppressed before event emission");
        };
        assert_eq!(attempts, REMOTE_CI_OBSERVER_MAX_ATTEMPTS);
        assert!(is_exact_concurrent_kanban_overwrite_error(&error));
        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn non_transient_after_retry_surfaces_as_unavailable() {
        let workspace = temp_workspace("transient-then-real-error");
        let request = RemoteCiMonitorStartRequest {
            workspace_root: workspace.display().to_string(),
            interval_ms: None,
        };
        let mut attempts = 0;

        let observation = query_remote_ci_monitor_observation_with_runner(
            request,
            || {
                attempts += 1;
                if attempts == 1 {
                    Ok(command_result(false, "", &transient_error()))
                } else {
                    Ok(command_result(false, "", "gh auth status failed"))
                }
            },
            Duration::ZERO,
        );

        let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
            panic!("non-transient observer failure should surface normally");
        };
        assert_eq!(attempts, 2);
        assert_eq!(snapshot.state, "unavailable");
        assert_eq!(snapshot.unavailable, 1);
        assert_eq!(snapshot.error.as_deref(), Some("gh auth status failed"));
        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn observer_parse_errors_remain_visible_without_retry() {
        let workspace = temp_workspace("parse-error");
        let request = RemoteCiMonitorStartRequest {
            workspace_root: workspace.display().to_string(),
            interval_ms: None,
        };
        let mut attempts = 0;

        let observation = query_remote_ci_monitor_observation_with_runner(
            request,
            || {
                attempts += 1;
                Ok(command_result(true, "not json", ""))
            },
            Duration::ZERO,
        );

        let RemoteCiMonitorObservation::Snapshot(snapshot) = observation else {
            panic!("parse error should surface normally");
        };
        assert_eq!(attempts, 1);
        assert_eq!(snapshot.state, "unavailable");
        assert_eq!(snapshot.unavailable, 1);
        assert!(snapshot
            .error
            .as_deref()
            .unwrap_or_default()
            .starts_with("Failed to parse remote CI observer JSON:"),);
        let _ = std::fs::remove_dir_all(workspace);
    }

    #[test]
    fn scheduler_interval_allows_one_minute_active_cadence() {
        let interval = scheduler_interval(&request_with_interval(Some(60 * 1000)));

        assert_eq!(interval, Duration::from_secs(60));
    }

    #[test]
    fn scheduler_interval_clamps_sub_minute_requests() {
        let interval = scheduler_interval(&request_with_interval(Some(5 * 1000)));

        assert_eq!(interval, Duration::from_secs(60));
    }
}
