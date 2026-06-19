use serde::Serialize;
use std::path::PathBuf;
use std::process::Command;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiCheckStatus {
    name: String,
    status: Option<String>,
    conclusion: Option<String>,
    details_url: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrCiStatus {
    state: String,
    summary: String,
    pr_number: Option<u64>,
    pr_url: Option<String>,
    head_ref_name: Option<String>,
    checked_at: String,
    failing_checks: Vec<CiCheckStatus>,
    pending_checks: Vec<CiCheckStatus>,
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

fn parse_pr_ci_status(stdout: &str, checked_at: String) -> Result<PrCiStatus, String> {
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

pub(crate) fn query_pr_ci_status(
    pr_ref: String,
    repo_path: Option<String>,
) -> Result<PrCiStatus, String> {
    let trimmed = pr_ref.trim().to_string();
    if trimmed.is_empty() || trimmed.eq_ignore_ascii_case("pending") || trimmed == "—" {
        return Err("PR reference is missing".to_string());
    }
    let gh_pr_ref = trimmed.strip_prefix('#').unwrap_or(&trimmed).to_string();

    let mut command = Command::new("gh");
    command.args([
        "pr",
        "view",
        &gh_pr_ref,
        "--json",
        "number,url,state,headRefName,statusCheckRollup",
    ]);
    if let Some(path) = repo_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
    {
        command.current_dir(PathBuf::from(path));
    }

    let output = command
        .output()
        .map_err(|err| format!("Failed to run gh pr view: {err}"))?;
    let checked_at = now_iso_string();
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            "gh pr view failed without stderr; GitHub CLI may be unauthenticated or offline"
                .to_string()
        } else {
            format!("gh pr view failed: {stderr}")
        });
    }
    parse_pr_ci_status(&String::from_utf8_lossy(&output.stdout), checked_at)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_failure_status_rollup() {
        let status = parse_pr_ci_status(
            r#"{"number":17,"url":"https://github.com/acme/repo/pull/17","headRefName":"feat","statusCheckRollup":[{"name":"Harness Guardrails","status":"COMPLETED","conclusion":"FAILURE","detailsUrl":"https://example.test/log"},{"name":"Lint","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
            "2026-06-19T00:00:00Z".to_string(),
        )
        .unwrap();
        assert_eq!(status.state, "failed");
        assert_eq!(status.failing_checks.len(), 1);
        assert_eq!(status.failing_checks[0].name, "Harness Guardrails");
        assert_eq!(status.pending_checks.len(), 0);
    }

    #[test]
    fn parse_pending_and_passed_status_rollups() {
        let pending = parse_pr_ci_status(
            r#"{"statusCheckRollup":[{"name":"Build","status":"IN_PROGRESS","conclusion":null}]}"#,
            "now".to_string(),
        )
        .unwrap();
        assert_eq!(pending.state, "pending");
        assert_eq!(pending.pending_checks.len(), 1);

        let passed = parse_pr_ci_status(
            r#"{"statusCheckRollup":[{"name":"Build","status":"COMPLETED","conclusion":"SUCCESS"}]}"#,
            "now".to_string(),
        )
        .unwrap();
        assert_eq!(passed.state, "passed");
    }
}
