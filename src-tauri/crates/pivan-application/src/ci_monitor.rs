//! Local Check may repair generated summaries; PR reads do not acquire that authority.
use pivan_domain::ci_monitor::{
    local_check_error_stage, local_check_status, local_history_observation,
    unavailable_local_harness_status, CiMonitorPrRecord, CiMonitorSnapshot, CiMonitorStartRequest,
    CiMonitorTaskCandidate, HarnessCiStatus, PrCiStatus,
};
use std::path::{Path, PathBuf};
const LOCAL_CHECK_SOURCE: &str = "local-harness";
const LOCAL_CHECK_BRANCH: &str = "selected workspace";
pub trait LocalCheck {
    fn timestamp(&mut self) -> String;
    fn workspace_directory(&mut self, path: &Path) -> bool;
    fn check_and_repair(&mut self, path: &Path) -> Result<(), String>;
}
pub trait Monitor: LocalCheck {
    fn query_pr(&mut self, candidate: &CiMonitorTaskCandidate) -> Result<PrCiStatus, String>;
}

pub trait SnapshotDelivery {
    fn cancelled(&self) -> bool;
    fn record(&mut self, observation: &pivan_domain::local_ci_history::LocalCiHistoryObservation);
    fn emit(&mut self, snapshot: CiMonitorSnapshot) -> Result<(), String>;
    fn record_error(&mut self, request: pivan_domain::local_ci_history::LocalCiHistoryErrorRequest);
}

/// The existing single cancellation check precedes both retained history and publication.
/// Delivery errors remain diagnostic-only; this is not an atomic publish/stop guarantee.
pub fn publish_snapshot(
    workspace: &str,
    snapshot: CiMonitorSnapshot,
    delivery: &mut impl SnapshotDelivery,
) {
    if delivery.cancelled() {
        return;
    }
    if let Some(observation) = local_history_observation(workspace, &snapshot.workspace_health) {
        delivery.record(&observation);
    }
    if let Err(error) = delivery.emit(snapshot) {
        delivery.record_error(pivan_domain::local_ci_history::LocalCiHistoryErrorRequest {
            workspace_root: workspace.to_string(),
            monitor_stage: "snapshot-emit".to_string(),
            summary: "Local harness check snapshot could not be emitted".to_string(),
            error,
        });
    }
}
fn pr_error_record(
    candidate: &CiMonitorTaskCandidate,
    error: String,
    checked_at: String,
) -> CiMonitorPrRecord {
    CiMonitorPrRecord {
        task_path: candidate.task_path.clone(),
        pr_ref: candidate.pr_ref.clone(),
        pr_url: None,
        pr_number: None,
        head_ref_name: None,
        state: "unavailable".to_string(),
        summary: "CI monitor unavailable".to_string(),
        checked_at,
        failing_checks: vec![],
        pending_checks: vec![],
        error: Some(error),
    }
}

fn query_pr_record(
    candidate: &CiMonitorTaskCandidate,
    effects: &mut impl Monitor,
) -> CiMonitorPrRecord {
    match effects.query_pr(candidate) {
        Ok(status) => CiMonitorPrRecord {
            task_path: candidate.task_path.clone(),
            pr_ref: candidate.pr_ref.clone(),
            pr_url: status.pr_url,
            pr_number: status.pr_number,
            head_ref_name: status.head_ref_name,
            state: status.state,
            summary: status.summary,
            checked_at: status.checked_at,
            failing_checks: status.failing_checks,
            pending_checks: status.pending_checks,
            error: None,
        },
        Err(error) => pr_error_record(candidate, error, effects.timestamp()),
    }
}

pub fn query_harness_ci_status(
    workspace_root: String,
    effects: &mut impl LocalCheck,
) -> HarnessCiStatus {
    let checked_at = effects.timestamp();
    let workspace_path = PathBuf::from(workspace_root.trim());
    if !effects.workspace_directory(&workspace_path) {
        return unavailable_local_harness_status(
            checked_at,
            "workspace-prerequisite",
            "Local harness checks unavailable",
            format!(
                "Workspace root does not exist or is not a directory: {}",
                workspace_path.display()
            ),
        );
    }

    let checks = ["Harness validation"];
    let mut passed_checks = Vec::new();
    let mut failing_checks = Vec::new();
    let mut errors = Vec::new();
    for name in checks {
        match effects.check_and_repair(&workspace_path) {
            Ok(()) => passed_checks.push(local_check_status(name, true)),
            Err(error) => {
                failing_checks.push(local_check_status(name, false));
                errors.push(error);
            }
        }
    }

    if !errors.is_empty() {
        let monitor_stage = errors
            .first()
            .map(|error| local_check_error_stage(error))
            .unwrap_or("local-validation");
        return HarnessCiStatus {
            monitor_stage,
            source: LOCAL_CHECK_SOURCE.to_string(),
            repository: None,
            branch: LOCAL_CHECK_BRANCH.to_string(),
            state: "failed".to_string(),
            summary: format!(
                "Local harness checks failed: {}",
                failing_checks
                    .iter()
                    .map(|check| check.name.as_str())
                    .collect::<Vec<_>>()
                    .join(", ")
            ),
            checked_at,
            run_id: None,
            run_name: Some("Local harness checks".to_string()),
            run_url: None,
            head_sha: None,
            failing_checks,
            pending_checks: vec![],
            error: Some(errors.join("\n")),
        };
    }

    HarnessCiStatus {
        monitor_stage: "local-validation",
        source: LOCAL_CHECK_SOURCE.to_string(),
        repository: None,
        branch: LOCAL_CHECK_BRANCH.to_string(),
        state: "passed".to_string(),
        summary: "Local harness check passed: harness validation".to_string(),
        checked_at,
        run_id: None,
        run_name: Some("Local harness checks".to_string()),
        run_url: None,
        head_sha: None,
        failing_checks: vec![],
        pending_checks: vec![],
        error: None,
    }
}

pub fn query_snapshot(
    request: CiMonitorStartRequest,
    effects: &mut impl Monitor,
) -> CiMonitorSnapshot {
    let pr_records = request
        .tracked_pr_tasks
        .iter()
        .map(|candidate| query_pr_record(candidate, effects))
        .collect();
    let workspace_health = query_harness_ci_status(request.workspace_root.clone(), effects);
    CiMonitorSnapshot {
        workspace_root: request.workspace_root,
        checked_at: effects.timestamp(),
        pr_records,
        workspace_health,
    }
}

#[cfg(test)]
mod tests;
