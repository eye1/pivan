use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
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
pub(crate) enum RemoteCiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

#[derive(Default)]
pub(crate) struct RemoteCiMonitorScheduler {
    command_tx: Option<Sender<RemoteCiMonitorSchedulerCommand>>,
}

pub(crate) type RemoteCiMonitorSchedulerState = Mutex<RemoteCiMonitorScheduler>;

const MIN_REMOTE_CI_INTERVAL_MS: u64 = 60 * 1000;

impl RemoteCiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        if let Some(command_tx) = self.command_tx.take() {
            let _ = command_tx.send(RemoteCiMonitorSchedulerCommand::Stop);
        }
    }

    pub(crate) fn replace(&mut self, command_tx: Sender<RemoteCiMonitorSchedulerCommand>) {
        self.stop();
        self.command_tx = Some(command_tx);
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

fn pivan_harness_cli(_workspace_path: &Path) -> Option<PathBuf> {
    #[cfg(test)]
    {
        let fixture = _workspace_path.join(".test-bin/pivan-harness");
        if fixture.is_file() {
            return Some(fixture);
        }
    }
    crate::exec_env::resolved_path("pivan-harness").map(PathBuf::from)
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

pub(crate) fn query_remote_ci_monitor_snapshot(
    request: RemoteCiMonitorStartRequest,
) -> RemoteCiMonitorSnapshot {
    let checked_at = now_iso_string();
    let workspace_path = PathBuf::from(request.workspace_root.trim());
    if !workspace_path.is_dir() {
        return unavailable_snapshot(
            request.workspace_root,
            checked_at,
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        );
    }
    let Some(path) = pivan_harness_cli(&workspace_path) else {
        return unavailable_snapshot(
            request.workspace_root,
            checked_at,
            "Required installed command is missing: pivan-harness".to_string(),
        );
    };
    let output = Command::new(path)
        .args([
            "--workspace",
            &request.workspace_root,
            "kanban-remote-ci",
            "observe",
            "--workspace",
            &request.workspace_root,
        ])
        .current_dir(&workspace_path)
        .env("PATH", crate::exec_env::augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output();
    let output = match output {
        Ok(output) => output,
        Err(error) => {
            return unavailable_snapshot(
                request.workspace_root,
                checked_at,
                format!("Failed to start remote CI observer: {error}"),
            )
        }
    };
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return unavailable_snapshot(
            request.workspace_root,
            checked_at,
            if stderr.is_empty() {
                "Remote CI observer failed without stderr".to_string()
            } else {
                stderr
            },
        );
    }
    let raw: Value = match serde_json::from_slice(&output.stdout) {
        Ok(raw) => raw,
        Err(error) => {
            return unavailable_snapshot(
                request.workspace_root,
                checked_at,
                format!("Failed to parse remote CI observer JSON: {error}"),
            )
        }
    };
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

    fn request_with_interval(interval_ms: Option<u64>) -> RemoteCiMonitorStartRequest {
        RemoteCiMonitorStartRequest {
            workspace_root: "/workspace".to_string(),
            interval_ms,
        }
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
