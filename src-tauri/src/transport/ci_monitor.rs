use crate::ci_monitor_ops::{self, CiMonitorSchedulerState};
use crate::local_ci_history::LocalCiHistoryState;
use crate::remote_ci_ops::{self, RemoteCiMonitorSchedulerState};
use pivan_domain::local_ci_history::LocalCiHistoryErrorRequest;
use tauri::{AppHandle, State};

#[tauri::command]
pub(crate) async fn record_local_ci_history_error(
    state: State<'_, LocalCiHistoryState>,
    request: LocalCiHistoryErrorRequest,
) -> Result<(), String> {
    let history = state.inner().clone();
    tauri::async_runtime::spawn_blocking(move || history.record_orchestration_error(request))
        .await
        .ok();
    Ok(())
}

fn delivery_execution_outcome(outcome: &'static str, delivered: Option<bool>) -> &'static str {
    match delivered {
        Some(true) => outcome,
        Some(false) => "failure",
        None => "cancelled",
    }
}

fn local_execution_outcome(
    snapshot: &pivan_domain::ci_monitor::CiMonitorSnapshot,
    cancelled: bool,
) -> &'static str {
    if cancelled {
        "cancelled"
    } else if snapshot.workspace_health.error.is_some()
        || snapshot.workspace_health.state == "unavailable"
        || snapshot
            .pr_records
            .iter()
            .any(|record| record.error.is_some())
    {
        "failure"
    } else {
        "success"
    }
}
fn remote_execution_outcome(
    observation: &pivan_domain::remote_ci::RemoteCiMonitorObservation,
    cancelled: bool,
) -> &'static str {
    if cancelled {
        return "cancelled";
    }
    match observation {
        pivan_domain::remote_ci::RemoteCiMonitorObservation::Snapshot(snapshot)
            if snapshot.error.is_some() =>
        {
            "failure"
        }
        pivan_domain::remote_ci::RemoteCiMonitorObservation::Snapshot(_) => "success",
        pivan_domain::remote_ci::RemoteCiMonitorObservation::SuppressedTransient { .. } => {
            "cancelled"
        }
    }
}

#[tauri::command]
pub(crate) fn get_scheduler_observations(
) -> Result<Vec<crate::scheduler_observations::Observation>, String> {
    crate::scheduler_observations::snapshot()
}

#[tauri::command]
pub(crate) async fn query_pull_request_state(
    pr_ref: String,
    repo_path: Option<String>,
) -> Result<ci_monitor_ops::PullRequestState, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::query_pull_request_state(pr_ref, repo_path)
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) fn start_ci_monitor_scheduler(
    app: AppHandle,
    state: State<CiMonitorSchedulerState>,
    request: pivan_domain::ci_monitor::CiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = ci_monitor_ops::scheduler_channel();
    let interval = ci_monitor_ops::scheduler_interval(&request);
    let (cancelled, observer) = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        let observer = crate::scheduler_observations::observe(
            "local-check",
            Some(&request.workspace_root),
            true,
            format!("Immediate; {}s minimum between starts", interval.as_secs()),
        );
        (scheduler.cancellation(), observer)
    };

    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::run_ci_monitor_scheduler(command_rx, interval, || {
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            let attempt = observer.start();
            let snapshot = ci_monitor_ops::query_ci_monitor_snapshot_cancellable(
                request.clone(),
                Some(&cancelled),
            );
            let outcome = local_execution_outcome(
                &snapshot,
                cancelled.load(std::sync::atomic::Ordering::Acquire),
            );
            let delivered = ci_monitor_ops::deliver_snapshot(
                &app,
                &cancelled,
                &request.workspace_root,
                snapshot,
            );
            observer.finish(attempt, delivery_execution_outcome(outcome, delivered));
        });
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn request_ci_monitor_run(state: State<CiMonitorSchedulerState>) -> Result<(), String> {
    ci_monitor_ops::request_scheduler_run(&state)
}

#[tauri::command]
pub(crate) fn stop_ci_monitor_scheduler(
    state: State<CiMonitorSchedulerState>,
) -> Result<(), String> {
    ci_monitor_ops::stop_scheduler(&state)
}

#[tauri::command]
pub(crate) fn start_remote_ci_monitor_scheduler(
    app: AppHandle,
    state: State<RemoteCiMonitorSchedulerState>,
    request: pivan_domain::remote_ci::RemoteCiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = remote_ci_ops::scheduler_channel();
    let interval = remote_ci_ops::scheduler_interval(&request);
    let (cancelled, observer) = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        let observer = crate::scheduler_observations::observe(
            "remote-ci",
            Some(&request.workspace_root),
            true,
            format!("Immediate; {}s minimum between starts", interval.as_secs()),
        );
        (scheduler.cancellation(), observer)
    };

    tauri::async_runtime::spawn_blocking(move || {
        remote_ci_ops::run_remote_ci_monitor_scheduler(command_rx, interval, |refresh_metadata| {
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            let attempt = observer.start();
            let observation = remote_ci_ops::query_remote_ci_monitor_observation_cancellable(
                request.clone(),
                Some(&cancelled),
                refresh_metadata,
            );
            let outcome = remote_execution_outcome(
                &observation,
                cancelled.load(std::sync::atomic::Ordering::Acquire),
            );
            if let pivan_domain::remote_ci::RemoteCiMonitorObservation::Snapshot(snapshot) =
                &observation
            {
                if !cancelled.load(std::sync::atomic::Ordering::Acquire) {
                    crate::duty::runs::observe(snapshot);
                }
            }
            let delivered = remote_ci_ops::deliver_observation(&app, &cancelled, observation);
            observer.finish(attempt, delivery_execution_outcome(outcome, delivered));
        });
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn stop_remote_ci_monitor_scheduler(
    state: State<RemoteCiMonitorSchedulerState>,
) -> Result<(), String> {
    remote_ci_ops::stop_scheduler(&state)
}

#[cfg(test)]
mod tests;
