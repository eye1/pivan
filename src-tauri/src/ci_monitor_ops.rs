//! Native Check/GitHub adapters; query policy lives in the CI application capability.
mod delivery;
pub(crate) use delivery::deliver_snapshot;
mod github;
mod scheduler;
pub(crate) use github::query_pr_ci_status;
use pivan_application::ci_monitor::{self as application, LocalCheck, Monitor};
use pivan_domain::ci_monitor::CiMonitorTaskCandidate;
#[cfg(test)]
use pivan_domain::ci_monitor::HarnessCiStatus;
pub(crate) use pivan_domain::ci_monitor::{
    local_history_observation, CiMonitorSnapshot, CiMonitorStartRequest, PrCiStatus,
};
pub(crate) use scheduler::{
    request_scheduler_run, run_ci_monitor_scheduler, scheduler_channel, scheduler_interval,
    stop_scheduler, CiMonitorSchedulerState,
};
#[cfg(test)]
use scheduler::{CiMonitorScheduler, CiMonitorSchedulerCommand};
use std::path::Path;
use std::sync::atomic::AtomicBool;

struct NativeMonitor<'a> {
    cancelled: Option<&'a AtomicBool>,
}
impl LocalCheck for NativeMonitor<'_> {
    fn timestamp(&mut self) -> String {
        github::now_iso_string()
    }
    fn workspace_directory(&mut self, path: &Path) -> bool {
        path.is_dir()
    }
    fn check_and_repair(&mut self, path: &Path) -> Result<(), String> {
        let value = crate::app_operations::call_cancellable(
            path,
            crate::app_operations::Operation::CheckAndRepair,
            self.cancelled,
        )?;
        crate::app_operations::require_validation_success(&value)
    }
}
impl Monitor for NativeMonitor<'_> {
    fn query_pr(&mut self, candidate: &CiMonitorTaskCandidate) -> Result<PrCiStatus, String> {
        query_pr_ci_status(candidate.pr_ref.clone(), candidate.repo_path.clone())
    }
}

#[cfg(test)]
pub(crate) fn query_harness_ci_status(workspace_root: String) -> HarnessCiStatus {
    application::query_harness_ci_status(workspace_root, &mut NativeMonitor { cancelled: None })
}

pub(crate) fn query_ci_monitor_snapshot(request: CiMonitorStartRequest) -> CiMonitorSnapshot {
    query_ci_monitor_snapshot_cancellable(request, None)
}

pub(crate) fn query_ci_monitor_snapshot_cancellable(
    request: CiMonitorStartRequest,
    cancelled: Option<&AtomicBool>,
) -> CiMonitorSnapshot {
    application::query_snapshot(request, &mut NativeMonitor { cancelled })
}

#[cfg(test)]
mod tests;
