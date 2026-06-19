use crate::exec_env::ExecResolution;
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc::{channel, Sender};
use std::sync::Mutex;
use std::time::Duration;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiCheckStatus {
    pub(crate) name: String,
    pub(crate) status: Option<String>,
    pub(crate) conclusion: Option<String>,
    pub(crate) details_url: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrCiStatus {
    pub(crate) state: String,
    pub(crate) summary: String,
    pub(crate) pr_number: Option<u64>,
    pub(crate) pr_url: Option<String>,
    pub(crate) head_ref_name: Option<String>,
    pub(crate) checked_at: String,
    pub(crate) failing_checks: Vec<CiCheckStatus>,
    pub(crate) pending_checks: Vec<CiCheckStatus>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiMonitorTaskCandidate {
    task_path: String,
    pr_ref: String,
    repo_path: Option<String>,
}

#[derive(Clone, Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiMonitorStartRequest {
    pub(crate) workspace_root: String,
    pub(crate) tracked_pr_tasks: Vec<CiMonitorTaskCandidate>,
    pub(crate) interval_ms: Option<u64>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiMonitorPrRecord {
    task_path: String,
    pr_ref: String,
    pr_url: Option<String>,
    pr_number: Option<u64>,
    head_ref_name: Option<String>,
    state: String,
    summary: String,
    checked_at: String,
    failing_checks: Vec<CiCheckStatus>,
    pending_checks: Vec<CiCheckStatus>,
    error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessCiStatus {
    source: String,
    repository: Option<String>,
    branch: String,
    state: String,
    summary: String,
    checked_at: String,
    run_id: Option<u64>,
    run_name: Option<String>,
    run_url: Option<String>,
    head_sha: Option<String>,
    failing_checks: Vec<CiCheckStatus>,
    pending_checks: Vec<CiCheckStatus>,
    error: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CiMonitorSnapshot {
    checked_at: String,
    pr_records: Vec<CiMonitorPrRecord>,
    workspace_health: HarnessCiStatus,
}

#[derive(Default)]
pub(crate) struct CiMonitorScheduler {
    stop_tx: Option<Sender<()>>,
}

pub(crate) type CiMonitorSchedulerState = Mutex<CiMonitorScheduler>;

const GH_INSTALL_AUTH_COMMAND: &str = "brew install gh && gh auth login";
const GH_AUTH_COMMAND: &str = "gh auth login";

impl CiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        if let Some(stop_tx) = self.stop_tx.take() {
            let _ = stop_tx.send(());
        }
    }

    pub(crate) fn replace(&mut self, stop_tx: Sender<()>) {
        self.stop();
        self.stop_tx = Some(stop_tx);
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

fn gh_not_found_message(action: &str) -> String {
    format!(
        "GitHub CLI (`gh`) is not installed or could not be found by RepoHub while trying to run {action}. Install and authenticate GitHub CLI for PR/CI monitoring: `{GH_INSTALL_AUTH_COMMAND}`."
    )
}

fn gh_spawn_error_message(
    action: &str,
    resolution: &ExecResolution,
    error: &std::io::Error,
) -> String {
    match resolution {
        ExecResolution::NotFound => gh_not_found_message(action),
        ExecResolution::InPath(path) => format!(
            "Failed to run {action}: {error}. GitHub CLI was resolved at `{path}` from the app PATH. Run `{GH_AUTH_COMMAND}` and check network/Git availability if the problem persists."
        ),
        ExecResolution::KnownLocation(path) => format!(
            "Failed to run {action}: {error}. GitHub CLI was found at `{path}` outside the app launch PATH and RepoHub injected its augmented PATH for the child process. Run `{GH_AUTH_COMMAND}` and check network/Git availability if the problem persists."
        ),
    }
}

fn gh_command_failure_message(action: &str, stderr: &str) -> String {
    let stderr = stderr.trim();
    if stderr.is_empty() {
        return format!(
            "{action} failed without stderr; GitHub CLI may be unauthenticated, offline, or unable to reach GitHub. Run `{GH_AUTH_COMMAND}` and check network connectivity."
        );
    }

    let lower = stderr.to_ascii_lowercase();
    let guidance = if lower.contains("auth login")
        || lower.contains("not logged")
        || lower.contains("not authenticated")
        || lower.contains("authentication")
        || lower.contains("could not authenticate")
    {
        format!(" Authenticate GitHub CLI with `{GH_AUTH_COMMAND}`.")
    } else if lower.contains("could not resolve host")
        || lower.contains("could not resolve hostname")
        || lower.contains("no such host")
        || lower.contains("connection timed out")
        || lower.contains("operation timed out")
        || lower.contains("network is unreachable")
        || lower.contains("connection refused")
        || lower.contains("failed to connect")
    {
        " Check network/VPN connectivity to GitHub, then retry.".to_string()
    } else {
        format!(
            " If GitHub CLI is not authenticated, run `{GH_AUTH_COMMAND}`; if it is missing, run `{GH_INSTALL_AUTH_COMMAND}`."
        )
    };

    format!("{action} failed: {stderr}.{guidance}")
}

fn run_gh_command(action: &str, args: &[&str], cwd: Option<&Path>) -> Result<Output, String> {
    let resolution = crate::exec_env::resolve_executable("gh");
    let Some(path) = resolution.path() else {
        return Err(gh_not_found_message(action));
    };

    let mut command = Command::new(path);
    command
        .args(args)
        .env("PATH", crate::exec_env::augmented_path())
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }

    command
        .output()
        .map_err(|error| gh_spawn_error_message(action, &resolution, &error))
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

    let cwd = repo_path
        .as_deref()
        .map(str::trim)
        .filter(|path| !path.is_empty())
        .map(PathBuf::from);
    let output = run_gh_command(
        "gh pr view",
        &[
            "pr",
            "view",
            &gh_pr_ref,
            "--json",
            "number,url,state,headRefName,statusCheckRollup",
        ],
        cwd.as_deref(),
    )?;
    let checked_at = now_iso_string();
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(gh_command_failure_message("gh pr view", &stderr));
    }
    parse_pr_ci_status(&String::from_utf8_lossy(&output.stdout), checked_at)
}

fn pr_error_record(candidate: &CiMonitorTaskCandidate, error: String) -> CiMonitorPrRecord {
    CiMonitorPrRecord {
        task_path: candidate.task_path.clone(),
        pr_ref: candidate.pr_ref.clone(),
        pr_url: None,
        pr_number: None,
        head_ref_name: None,
        state: "unavailable".to_string(),
        summary: "CI monitor unavailable".to_string(),
        checked_at: now_iso_string(),
        failing_checks: vec![],
        pending_checks: vec![],
        error: Some(error),
    }
}

fn query_pr_ci_record(candidate: &CiMonitorTaskCandidate) -> CiMonitorPrRecord {
    match query_pr_ci_status(candidate.pr_ref.clone(), candidate.repo_path.clone()) {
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
        Err(error) => pr_error_record(candidate, error),
    }
}

fn run_git(workspace_root: &Path, args: &[&str]) -> Option<String> {
    let output = Command::new("git")
        .args(args)
        .current_dir(workspace_root)
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if stdout.is_empty() {
        None
    } else {
        Some(stdout)
    }
}

fn github_repo_from_remote(remote: &str) -> Option<String> {
    let trimmed = remote.trim().trim_end_matches(".git");
    if trimmed.is_empty() {
        return None;
    }
    if let Some(rest) = trimmed.strip_prefix("git@github.com:") {
        return Some(rest.to_string());
    }
    for prefix in [
        "https://github.com/",
        "http://github.com/",
        "ssh://git@github.com/",
    ] {
        if let Some(rest) = trimmed.strip_prefix(prefix) {
            return Some(rest.to_string());
        }
    }
    None
}

fn harness_repo_slug(workspace_root: &Path) -> Option<String> {
    run_git(workspace_root, &["remote", "get-url", "origin"]).and_then(|remote| {
        github_repo_from_remote(&remote)
            .filter(|repo| repo.split('/').count() >= 2)
            .map(|repo| repo.trim_matches('/').to_string())
    })
}

fn harness_default_branch(workspace_root: &Path) -> String {
    run_git(
        workspace_root,
        &["symbolic-ref", "--short", "refs/remotes/origin/HEAD"],
    )
    .and_then(|branch| branch.strip_prefix("origin/").map(ToString::to_string))
    .unwrap_or_else(|| "main".to_string())
}

fn parse_harness_ci_status(
    stdout: &str,
    checked_at: String,
    repository: Option<String>,
    branch: String,
) -> Result<HarnessCiStatus, String> {
    let value: serde_json::Value = serde_json::from_str(stdout)
        .map_err(|err| format!("Failed to parse gh run list JSON: {err}"))?;
    let Some(run) = value.as_array().and_then(|runs| runs.first()) else {
        return Ok(HarnessCiStatus {
            source: "harness-control".to_string(),
            repository,
            branch,
            state: "unknown".to_string(),
            summary: "No harness/control workflow runs reported".to_string(),
            checked_at,
            run_id: None,
            run_name: None,
            run_url: None,
            head_sha: None,
            failing_checks: vec![],
            pending_checks: vec![],
            error: None,
        });
    };

    let check = normalize_check(run);
    let failing_checks = if is_failure(&check) {
        vec![check.clone()]
    } else {
        vec![]
    };
    let pending_checks = if is_pending(&check) {
        vec![check.clone()]
    } else {
        vec![]
    };
    let state = if !failing_checks.is_empty() {
        "failed"
    } else if !pending_checks.is_empty() {
        "pending"
    } else if matches!(
        check
            .conclusion
            .as_deref()
            .unwrap_or("")
            .to_ascii_uppercase()
            .as_str(),
        "SUCCESS" | "SKIPPED" | "NEUTRAL"
    ) {
        "passed"
    } else {
        "unknown"
    }
    .to_string();
    let run_name = as_string(run, "workflowName").or_else(|| as_string(run, "name"));
    let summary = match state.as_str() {
        "failed" => format!(
            "Harness/control CI failed{}",
            run_name
                .as_ref()
                .map(|name| format!(": {name}"))
                .unwrap_or_default()
        ),
        "pending" => format!(
            "Harness/control CI running{}",
            run_name
                .as_ref()
                .map(|name| format!(": {name}"))
                .unwrap_or_default()
        ),
        "passed" => format!(
            "Harness/control CI passed{}",
            run_name
                .as_ref()
                .map(|name| format!(": {name}"))
                .unwrap_or_default()
        ),
        _ => "Harness/control CI status unknown".to_string(),
    };

    Ok(HarnessCiStatus {
        source: "harness-control".to_string(),
        repository,
        branch,
        state,
        summary,
        checked_at,
        run_id: run
            .get("databaseId")
            .and_then(|item| item.as_u64())
            .or_else(|| run.get("id").and_then(|item| item.as_u64())),
        run_name,
        run_url: as_string(run, "url"),
        head_sha: as_string(run, "headSha"),
        failing_checks,
        pending_checks,
        error: None,
    })
}

pub(crate) fn query_harness_ci_status(workspace_root: String) -> HarnessCiStatus {
    let checked_at = now_iso_string();
    let workspace_path = PathBuf::from(workspace_root.trim());
    let repository = harness_repo_slug(&workspace_path);
    let branch = harness_default_branch(&workspace_path);
    let Some(repo) = repository.clone() else {
        return HarnessCiStatus {
            source: "harness-control".to_string(),
            repository: None,
            branch,
            state: "unavailable".to_string(),
            summary: "Harness/control CI monitor unavailable".to_string(),
            checked_at,
            run_id: None,
            run_name: None,
            run_url: None,
            head_sha: None,
            failing_checks: vec![],
            pending_checks: vec![],
            error: Some(
                "Could not infer GitHub repository from workspace origin remote".to_string(),
            ),
        };
    };

    let output = run_gh_command(
        "gh run list",
        &[
            "run",
            "list",
            "--repo",
            &repo,
            "--branch",
            &branch,
            "--limit",
            "1",
            "--json",
            "databaseId,workflowName,name,status,conclusion,event,headSha,url,createdAt,updatedAt",
        ],
        Some(&workspace_path),
    );
    match output {
        Ok(output) if output.status.success() => parse_harness_ci_status(
            &String::from_utf8_lossy(&output.stdout),
            checked_at,
            repository.clone(),
            branch.clone(),
        )
        .unwrap_or_else(|error| HarnessCiStatus {
            source: "harness-control".to_string(),
            repository,
            branch,
            state: "unavailable".to_string(),
            summary: "Harness/control CI monitor unavailable".to_string(),
            checked_at: now_iso_string(),
            run_id: None,
            run_name: None,
            run_url: None,
            head_sha: None,
            failing_checks: vec![],
            pending_checks: vec![],
            error: Some(error),
        }),
        Ok(output) => {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            HarnessCiStatus {
                source: "harness-control".to_string(),
                repository,
                branch,
                state: "unavailable".to_string(),
                summary: "Harness/control CI monitor unavailable".to_string(),
                checked_at,
                run_id: None,
                run_name: None,
                run_url: None,
                head_sha: None,
                failing_checks: vec![],
                pending_checks: vec![],
                error: Some(gh_command_failure_message("gh run list", &stderr)),
            }
        }
        Err(error) => HarnessCiStatus {
            source: "harness-control".to_string(),
            repository,
            branch,
            state: "unavailable".to_string(),
            summary: "Harness/control CI monitor unavailable".to_string(),
            checked_at,
            run_id: None,
            run_name: None,
            run_url: None,
            head_sha: None,
            failing_checks: vec![],
            pending_checks: vec![],
            error: Some(error),
        },
    }
}

pub(crate) fn query_ci_monitor_snapshot(request: CiMonitorStartRequest) -> CiMonitorSnapshot {
    let pr_records = request
        .tracked_pr_tasks
        .iter()
        .map(query_pr_ci_record)
        .collect::<Vec<_>>();
    let workspace_health = query_harness_ci_status(request.workspace_root);
    CiMonitorSnapshot {
        checked_at: now_iso_string(),
        pr_records,
        workspace_health,
    }
}

pub(crate) fn scheduler_interval(request: &CiMonitorStartRequest) -> Duration {
    Duration::from_millis(request.interval_ms.unwrap_or(5 * 60 * 1000).max(1_000))
}

pub(crate) fn stop_scheduler(state: &CiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn scheduler_channel() -> (Sender<()>, std::sync::mpsc::Receiver<()>) {
    channel()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{env_guard, HomeGuard};
    use std::ffi::OsString;
    use std::fs;

    struct PathGuard(Option<OsString>);
    impl PathGuard {
        fn set(value: &str) -> Self {
            let previous = std::env::var_os("PATH");
            std::env::set_var("PATH", value);
            Self(previous)
        }
    }
    impl Drop for PathGuard {
        fn drop(&mut self) {
            match &self.0 {
                Some(previous) => std::env::set_var("PATH", previous),
                None => std::env::remove_var("PATH"),
            }
        }
    }

    fn write_fake_gh(path: &Path, body: &str) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, body).unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = fs::metadata(path).unwrap().permissions();
            perms.set_mode(0o755);
            fs::set_permissions(path, perms).unwrap();
        }
    }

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

    #[test]
    fn parses_harness_control_failure_run() {
        let status = parse_harness_ci_status(
            r#"[{"databaseId":42,"workflowName":"Harness Guardrails","name":"Harness Guardrails","status":"completed","conclusion":"failure","headSha":"abc123","url":"https://github.com/acme/km-repo-tasks/actions/runs/42"}]"#,
            "2026-06-19T00:00:00Z".to_string(),
            Some("acme/km-repo-tasks".to_string()),
            "main".to_string(),
        )
        .unwrap();
        assert_eq!(status.source, "harness-control");
        assert_eq!(status.state, "failed");
        assert_eq!(status.run_id, Some(42));
        assert_eq!(status.failing_checks[0].name, "Harness Guardrails");
    }

    #[test]
    fn parses_harness_control_running_as_pending_independent_of_prs() {
        let status = parse_harness_ci_status(
            r#"[{"databaseId":43,"workflowName":"Harness Guardrails","status":"in_progress","conclusion":null,"url":"https://github.com/acme/km-repo-tasks/actions/runs/43"}]"#,
            "2026-06-19T00:00:00Z".to_string(),
            Some("acme/km-repo-tasks".to_string()),
            "main".to_string(),
        )
        .unwrap();
        assert_eq!(status.state, "pending");
        assert_eq!(status.pending_checks.len(), 1);
    }

    #[test]
    fn infers_github_repo_from_common_remote_formats() {
        assert_eq!(
            github_repo_from_remote("git@github.com:spletnik/km-repo-tasks.git").as_deref(),
            Some("spletnik/km-repo-tasks")
        );
        assert_eq!(
            github_repo_from_remote("https://github.com/spletnik/km-repo-tasks.git").as_deref(),
            Some("spletnik/km-repo-tasks")
        );
    }

    #[test]
    fn query_pr_ci_status_resolves_gh_from_known_location_with_limited_path() {
        let _env = env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/usr/bin:/bin");
        let fake_gh = home.path().join(".local/bin/gh");
        write_fake_gh(
            &fake_gh,
            r#"#!/bin/sh
case "$*" in
  "pr view 7 --json number,url,state,headRefName,statusCheckRollup")
    case ":$PATH:" in
      *":$HOME/.local/bin:"*) ;;
      *) echo "missing augmented PATH" >&2; exit 66 ;;
    esac
    printf '%s\n' '{"number":7,"url":"https://github.com/acme/repo/pull/7","headRefName":"feat","statusCheckRollup":[{"name":"Build","status":"COMPLETED","conclusion":"SUCCESS"}]}'
    ;;
  *) echo "unexpected gh args: $*" >&2; exit 2 ;;
esac
"#,
        );

        let status = query_pr_ci_status("#7".to_string(), None).unwrap();

        assert_eq!(status.state, "passed");
        assert_eq!(status.pr_number, Some(7));
        assert_eq!(status.summary, "1 check passed");
    }

    #[test]
    fn gh_missing_message_is_actionable_without_raw_os_error() {
        let message = gh_not_found_message("gh run list");

        assert!(message.contains("GitHub CLI (`gh`) is not installed"));
        assert!(message.contains("brew install gh && gh auth login"));
        assert!(!message.contains("os error 2"));
    }

    #[test]
    fn gh_failure_messages_include_auth_or_network_guidance() {
        let auth_message = gh_command_failure_message(
            "gh pr view",
            "You are not logged into any GitHub hosts. Run gh auth login to authenticate.",
        );
        assert!(auth_message.contains("gh auth login"));

        let network_message = gh_command_failure_message(
            "gh run list",
            "Post https://api.github.com/graphql: dial tcp: lookup api.github.com: no such host",
        );
        assert!(network_message.contains("gh auth login") || network_message.contains("network"));
    }
}
