//! Local Check and PR observation values; classification grants no mutation authority.

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn rollup_precedence_normalization_and_malformed_evidence() {
        for (input, expected) in [
            (r#"{}"#, "unknown"),
            (
                r#"{"statusCheckRollup":[{"workflowName":" Build ","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
                "passed",
            ),
            (
                r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS"}]}"#,
                "pending",
            ),
            (
                r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS"},{"name":"Test","conclusion":"CANCELLED"}]}"#,
                "failed",
            ),
        ] {
            let result = parse_pr_ci_status(input, "fixed".into()).unwrap();
            assert_eq!(result.state, expected);
            assert_eq!(result.checked_at, "fixed");
        }
        assert!(parse_pr_ci_status("not JSON", "fixed".into())
            .unwrap_err()
            .starts_with("Failed to parse gh PR status JSON:"));
    }
}
use crate::local_ci_history::{LocalCiHistoryCheck, LocalCiHistoryObservation};
use serde::{Deserialize, Serialize};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiCheckStatus {
    pub name: String,
    pub status: Option<String>,
    pub conclusion: Option<String>,
    pub details_url: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrCiStatus {
    pub state: String,
    pub summary: String,
    pub pr_number: Option<u64>,
    pub pr_url: Option<String>,
    pub head_ref_name: Option<String>,
    pub checked_at: String,
    pub failing_checks: Vec<CiCheckStatus>,
    pub pending_checks: Vec<CiCheckStatus>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiMonitorTaskCandidate {
    pub task_path: String,
    pub pr_ref: String,
    pub repo_path: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CiMonitorStartRequest {
    pub workspace_root: String,
    pub tracked_pr_tasks: Vec<CiMonitorTaskCandidate>,
    pub interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiMonitorPrRecord {
    pub task_path: String,
    pub pr_ref: String,
    pub pr_url: Option<String>,
    pub pr_number: Option<u64>,
    pub head_ref_name: Option<String>,
    pub state: String,
    pub summary: String,
    pub checked_at: String,
    pub failing_checks: Vec<CiCheckStatus>,
    pub pending_checks: Vec<CiCheckStatus>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HarnessCiStatus {
    #[serde(skip)]
    pub monitor_stage: &'static str,
    pub source: String,
    pub repository: Option<String>,
    pub branch: String,
    pub state: String,
    pub summary: String,
    pub checked_at: String,
    pub run_id: Option<u64>,
    pub run_name: Option<String>,
    pub run_url: Option<String>,
    pub head_sha: Option<String>,
    pub failing_checks: Vec<CiCheckStatus>,
    pub pending_checks: Vec<CiCheckStatus>,
    pub error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CiMonitorSnapshot {
    pub workspace_root: String,
    pub checked_at: String,
    pub pr_records: Vec<CiMonitorPrRecord>,
    pub workspace_health: HarnessCiStatus,
}

fn as_string(value: &serde_json::Value, key: &str) -> Option<String> {
    value
        .get(key)
        .and_then(|item| item.as_str())
        .map(str::trim)
        .filter(|item| !item.is_empty())
        .map(ToString::to_string)
}

fn normalize_check(item: &serde_json::Value) -> CiCheckStatus {
    let name = as_string(item, "name")
        .or_else(|| as_string(item, "workflowName"))
        .or_else(|| as_string(item, "title"))
        .unwrap_or_else(|| "Unnamed check".to_string());
    CiCheckStatus {
        name,
        status: as_string(item, "status"),
        conclusion: as_string(item, "conclusion"),
        details_url: as_string(item, "detailsUrl").or_else(|| as_string(item, "url")),
    }
}

fn is_failure(check: &CiCheckStatus) -> bool {
    let conclusion = check
        .conclusion
        .as_deref()
        .unwrap_or("")
        .to_ascii_uppercase();
    matches!(
        conclusion.as_str(),
        "FAILURE" | "FAILED" | "TIMED_OUT" | "CANCELLED" | "ACTION_REQUIRED" | "ERROR"
    )
}

fn is_pending(check: &CiCheckStatus) -> bool {
    if is_failure(check) {
        return false;
    }
    let status = check.status.as_deref().unwrap_or("").to_ascii_uppercase();
    let conclusion = check
        .conclusion
        .as_deref()
        .unwrap_or("")
        .to_ascii_uppercase();
    matches!(
        status.as_str(),
        "QUEUED" | "IN_PROGRESS" | "REQUESTED" | "WAITING" | "PENDING"
    ) || (conclusion.is_empty()
        && !matches!(
            status.as_str(),
            "COMPLETED" | "SUCCESS" | "SKIPPED" | "NEUTRAL"
        ))
}

pub fn parse_pr_ci_status(stdout: &str, checked_at: String) -> Result<PrCiStatus, String> {
    let value: serde_json::Value = serde_json::from_str(stdout)
        .map_err(|err| format!("Failed to parse gh PR status JSON: {err}"))?;
    let checks = value
        .get("statusCheckRollup")
        .and_then(|item| item.as_array())
        .map(|items| items.iter().map(normalize_check).collect::<Vec<_>>())
        .unwrap_or_default();
    let failing_checks = checks
        .iter()
        .filter(|check| is_failure(check))
        .cloned()
        .collect::<Vec<_>>();
    let pending_checks = checks
        .iter()
        .filter(|check| is_pending(check))
        .cloned()
        .collect::<Vec<_>>();
    let state = if !failing_checks.is_empty() {
        "failed"
    } else if !pending_checks.is_empty() {
        "pending"
    } else if checks.is_empty() {
        "unknown"
    } else {
        "passed"
    }
    .to_string();
    let summary = match state.as_str() {
        "failed" => format!(
            "{} failing check{}",
            failing_checks.len(),
            if failing_checks.len() == 1 { "" } else { "s" }
        ),
        "pending" => format!(
            "{} pending check{}",
            pending_checks.len(),
            if pending_checks.len() == 1 { "" } else { "s" }
        ),
        "passed" => format!(
            "{} check{} passed",
            checks.len(),
            if checks.len() == 1 { "" } else { "s" }
        ),
        _ => "No PR checks reported".to_string(),
    };

    Ok(PrCiStatus {
        state,
        summary,
        pr_number: value.get("number").and_then(|item| item.as_u64()),
        pr_url: as_string(&value, "url"),
        head_ref_name: as_string(&value, "headRefName"),
        checked_at,
        failing_checks,
        pending_checks,
    })
}

const LOCAL_CHECK_SOURCE: &str = "local-harness";
const LOCAL_CHECK_BRANCH: &str = "selected workspace";

pub fn local_check_status(name: &str, success: bool) -> CiCheckStatus {
    CiCheckStatus {
        name: name.to_string(),
        status: Some("completed".to_string()),
        conclusion: Some(if success { "success" } else { "failure" }.to_string()),
        details_url: None,
    }
}

pub fn unavailable_local_harness_status(
    checked_at: String,
    monitor_stage: &'static str,
    summary: &str,
    error: String,
) -> HarnessCiStatus {
    HarnessCiStatus {
        monitor_stage,
        source: LOCAL_CHECK_SOURCE.to_string(),
        repository: None,
        branch: LOCAL_CHECK_BRANCH.to_string(),
        state: "unavailable".to_string(),
        summary: summary.to_string(),
        checked_at,
        run_id: None,
        run_name: None,
        run_url: None,
        head_sha: None,
        failing_checks: vec![],
        pending_checks: vec![],
        error: Some(error),
    }
}

pub fn local_check_error_stage(error: &str) -> &'static str {
    if error.starts_with("Required installed command is missing") {
        "command-prerequisite"
    } else if error.starts_with("Failed to start") {
        "runner-launch"
    } else {
        "runner-exit"
    }
}

pub fn local_history_observation(
    workspace_root: &str,
    status: &HarnessCiStatus,
) -> Option<LocalCiHistoryObservation> {
    if status.source != LOCAL_CHECK_SOURCE {
        return None;
    }
    Some(LocalCiHistoryObservation {
        workspace_root: workspace_root.to_string(),
        timestamp: status.checked_at.clone(),
        monitor_stage: status.monitor_stage.to_string(),
        state: status.state.clone(),
        summary: status.summary.clone(),
        failing_checks: status
            .failing_checks
            .iter()
            .map(|check| LocalCiHistoryCheck {
                name: check.name.clone(),
                status: check.status.clone(),
                conclusion: check.conclusion.clone(),
            })
            .collect(),
        diagnostic: status.error.clone(),
    })
}
