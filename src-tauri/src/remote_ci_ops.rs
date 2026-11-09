//! Native fact-only remote observer transport and independent scheduler.
mod delivery;
pub(crate) use delivery::deliver_observation;
mod scheduler;
use pivan_application::remote_ci::{
    self as application, Observation, RemoteCiCommandResult, RemoteEffects,
};
use pivan_domain::remote_ci::unavailable_snapshot;
use pivan_domain::remote_ci::{
    RemoteCiMonitorObservation, RemoteCiMonitorSnapshot, RemoteCiMonitorStartRequest,
};
#[cfg(test)]
use scheduler::RemoteCiMonitorScheduler;
pub(crate) use scheduler::{
    request_scheduler_run, run_remote_ci_monitor_scheduler, scheduler_channel, scheduler_interval,
    stop_scheduler, RemoteCiMonitorSchedulerState,
};
use serde_json::Value;
use std::path::Path;
use std::process::Command;
use std::sync::atomic::AtomicBool;
use std::time::Duration;

const REMOTE_CI_OBSERVER_TRANSIENT_RETRY_DELAY_MS: u64 = 50;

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

struct NativeRemote<'a> {
    workspace: &'a Path,
    cancelled: Option<&'a AtomicBool>,
    refresh_metadata: bool,
}
impl RemoteEffects for NativeRemote<'_> {
    fn observe(&mut self) -> Result<Value, String> {
        crate::app_operations::call_cancellable(
            self.workspace,
            crate::app_operations::Operation::ObserveRemoteCi {
                refresh_metadata: self.refresh_metadata,
            },
            self.cancelled,
        )
    }
}
fn run_remote_ci_observer(
    workspace: &Path,
    cancelled: Option<&AtomicBool>,
    refresh_metadata: bool,
) -> Result<RemoteCiCommandResult, String> {
    application::observe_only(&mut NativeRemote {
        workspace,
        cancelled,
        refresh_metadata,
    })
}

struct NativeObservation<F> {
    run: F,
    retry_delay: Duration,
}
impl<F: FnMut(&Path) -> Result<RemoteCiCommandResult, String>> Observation
    for NativeObservation<F>
{
    fn timestamp(&mut self) -> String {
        now_iso_string()
    }
    fn workspace_directory(&mut self, path: &Path) -> bool {
        path.is_dir()
    }
    fn executable_available(&mut self, path: &Path) -> bool {
        crate::app_operations::executable(path).is_some()
    }
    fn run_observer(&mut self, path: &Path) -> Result<RemoteCiCommandResult, String> {
        (self.run)(path)
    }
    fn retry_pause(&mut self) {
        std::thread::sleep(self.retry_delay);
    }
}

#[cfg(test)]
fn query_remote_ci_monitor_observation_with_runner<
    F: FnMut() -> Result<RemoteCiCommandResult, String>,
>(
    request: RemoteCiMonitorStartRequest,
    mut run_observer: F,
    retry_delay: Duration,
) -> RemoteCiMonitorObservation {
    application::query_with_runner(
        request,
        &mut NativeObservation {
            run: move |_: &Path| run_observer(),
            retry_delay,
        },
    )
}

pub(crate) fn query_remote_ci_monitor_observation(
    request: RemoteCiMonitorStartRequest,
) -> RemoteCiMonitorObservation {
    query_remote_ci_monitor_observation_cancellable(request, None, false)
}
pub(crate) fn query_remote_ci_monitor_observation_cancellable(
    mut request: RemoteCiMonitorStartRequest,
    cancelled: Option<&AtomicBool>,
    refresh_metadata: bool,
) -> RemoteCiMonitorObservation {
    // The helper and workspace owner use canonical identity (not /var aliases).
    if let Ok(root) = Path::new(&request.workspace_root).canonicalize() {
        request.workspace_root = root.to_string_lossy().into_owned();
    }
    application::query(
        request,
        &mut NativeObservation {
            run: move |path: &Path| run_remote_ci_observer(path, cancelled, refresh_metadata),
            retry_delay: Duration::from_millis(REMOTE_CI_OBSERVER_TRANSIENT_RETRY_DELAY_MS),
        },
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

/// Read the complete current failed-run snapshot for explicit repair; never dispatch.
pub(crate) fn inspect_repair(workspace: &Path, payload: &Value) -> Result<Value, String> {
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::InspectRemoteCiRepair(payload),
    )
}

/// Explicit native operator producer; observation never calls it.
pub(crate) fn control_merge(workspace: &Path, payload: &Value) -> Result<Value, String> {
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::MergeControl(payload),
    )
}

#[cfg(test)]
mod repair_tests;
#[cfg(test)]
mod tests;
