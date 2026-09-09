use crate::exec_env::ExecResolution;
use crate::local_ci_history::{LocalCiHistoryCheck, LocalCiHistoryObservation};
use serde::{Deserialize, Serialize};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
use std::sync::mpsc::{channel, Receiver, Sender};
use std::sync::Mutex;
use std::time::{Duration, Instant};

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
    #[serde(skip)]
    monitor_stage: &'static str,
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
    pub(crate) workspace_health: HarnessCiStatus,
}

#[derive(Debug)]
pub(crate) enum CiMonitorSchedulerCommand {
    RunRequested,
    Stop,
}

#[derive(Default)]
pub(crate) struct CiMonitorScheduler {
    command_tx: Option<Sender<CiMonitorSchedulerCommand>>,
}

pub(crate) type CiMonitorSchedulerState = Mutex<CiMonitorScheduler>;

const GH_INSTALL_AUTH_COMMAND: &str = "brew install gh && gh auth login";
const GH_AUTH_COMMAND: &str = "gh auth login";

impl CiMonitorScheduler {
    pub(crate) fn stop(&mut self) {
        if let Some(command_tx) = self.command_tx.take() {
            let _ = command_tx.send(CiMonitorSchedulerCommand::Stop);
        }
    }

    pub(crate) fn replace(&mut self, command_tx: Sender<CiMonitorSchedulerCommand>) {
        self.stop();
        self.command_tx = Some(command_tx);
    }

    pub(crate) fn request_run(&self) -> Result<(), String> {
        let Some(command_tx) = &self.command_tx else {
            return Err("CI monitor scheduler is not running".to_string());
        };
        command_tx
            .send(CiMonitorSchedulerCommand::RunRequested)
            .map_err(|err| format!("Failed to request local harness check: {err}"))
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
        "GitHub CLI (`gh`) is not installed or could not be found by Pivan while trying to run {action}. Install and authenticate GitHub CLI for PR/CI monitoring: `{GH_INSTALL_AUTH_COMMAND}`."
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
            "Failed to run {action}: {error}. GitHub CLI was found at `{path}` outside the app launch PATH and Pivan injected its augmented PATH for the child process. Run `{GH_AUTH_COMMAND}` and check network/Git availability if the problem persists."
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
        .env(
            "PATH",
            crate::managed_git_tools::child_path(&crate::exec_env::augmented_path())?,
        )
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

const LOCAL_CHECK_SOURCE: &str = "local-harness";
const LOCAL_CHECK_BRANCH: &str = "selected workspace";
const MIN_LOCAL_CHECK_INTERVAL_MS: u64 = 60_000;
const MAX_LOCAL_CHECK_OUTPUT_CHARS: usize = 4_000;

fn bounded_command_output(output: &Output) -> String {
    let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
    let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
    let combined = match (stdout.is_empty(), stderr.is_empty()) {
        (true, true) => "<no output>".to_string(),
        (false, true) => stdout,
        (true, false) => stderr,
        (false, false) => format!("stdout:\n{stdout}\nstderr:\n{stderr}"),
    };
    if combined.chars().count() <= MAX_LOCAL_CHECK_OUTPUT_CHARS {
        return combined;
    }
    let tail = combined
        .chars()
        .rev()
        .take(MAX_LOCAL_CHECK_OUTPUT_CHARS)
        .collect::<String>()
        .chars()
        .rev()
        .collect::<String>();
    format!("… output truncated to last {MAX_LOCAL_CHECK_OUTPUT_CHARS} characters …\n{tail}")
}

fn local_check_status(name: &str, success: bool) -> CiCheckStatus {
    CiCheckStatus {
        name: name.to_string(),
        status: Some("completed".to_string()),
        conclusion: Some(if success { "success" } else { "failure" }.to_string()),
        details_url: None,
    }
}

fn unavailable_local_harness_status(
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

fn local_harness_cli(_workspace_path: &Path) -> Option<PathBuf> {
    #[cfg(test)]
    {
        let fixture = _workspace_path.join(".test-bin/pivan-harness");
        if fixture.is_file() {
            return Some(fixture);
        }
    }
    crate::exec_env::resolved_path("pivan-harness").map(PathBuf::from)
}

fn local_check_error_stage(error: &str) -> &'static str {
    if error.starts_with("Required installed command is missing") {
        "command-prerequisite"
    } else if error.starts_with("Failed to start") {
        "runner-launch"
    } else {
        "runner-exit"
    }
}

fn run_local_check_command(workspace_path: &Path, name: &str, args: &[&str]) -> Result<(), String> {
    let Some(path) = local_harness_cli(workspace_path) else {
        return Err("Required installed command is missing: pivan-harness".to_string());
    };
    let workspace = workspace_path.display().to_string();
    let output = Command::new(path)
        .args(["--workspace", &workspace, "validate-harness"])
        .args(args)
        .current_dir(workspace_path)
        .env(
            "PATH",
            crate::managed_git_tools::child_path(&crate::exec_env::augmented_path())?,
        )
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .output()
        .map_err(|error| format!("Failed to start {name}: {error}"))?;
    if output.status.success() {
        Ok(())
    } else {
        let code = output
            .status
            .code()
            .map(|code| code.to_string())
            .unwrap_or_else(|| "signal".to_string());
        Err(format!(
            "{name} exited with {code}: {}",
            bounded_command_output(&output)
        ))
    }
}

pub(crate) fn query_harness_ci_status(workspace_root: String) -> HarnessCiStatus {
    let checked_at = now_iso_string();
    let workspace_path = PathBuf::from(workspace_root.trim());
    if !workspace_path.is_dir() {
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

    let checks: [(&str, &[&str]); 1] = [(
        "Harness validation",
        &["--repair-generated-progress", "--local-check-noise-policy"],
    )];
    let mut passed_checks = Vec::new();
    let mut failing_checks = Vec::new();
    let mut errors = Vec::new();
    for (name, args) in checks {
        match run_local_check_command(&workspace_path, name, args) {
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

pub(crate) fn local_history_observation(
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

pub(crate) fn scheduler_interval(request: &CiMonitorStartRequest) -> Duration {
    Duration::from_millis(
        request
            .interval_ms
            .unwrap_or(MIN_LOCAL_CHECK_INTERVAL_MS)
            .max(MIN_LOCAL_CHECK_INTERVAL_MS),
    )
}

fn wait_for_scheduler_cooldown(
    command_rx: &Receiver<CiMonitorSchedulerCommand>,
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
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => {
                return false;
            }
            Ok(CiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

fn drain_scheduler_commands(command_rx: &Receiver<CiMonitorSchedulerCommand>) -> bool {
    loop {
        match command_rx.try_recv() {
            Ok(CiMonitorSchedulerCommand::RunRequested) => continue,
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::TryRecvError::Disconnected) => {
                return false;
            }
            Err(std::sync::mpsc::TryRecvError::Empty) => return true,
        }
    }
}

pub(crate) fn run_ci_monitor_scheduler<F>(
    command_rx: Receiver<CiMonitorSchedulerCommand>,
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
            Ok(CiMonitorSchedulerCommand::Stop)
            | Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
            Ok(CiMonitorSchedulerCommand::RunRequested)
            | Err(std::sync::mpsc::RecvTimeoutError::Timeout) => continue,
        }
    }
}

pub(crate) fn stop_scheduler(state: &CiMonitorSchedulerState) -> Result<(), String> {
    let mut scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
    scheduler.stop();
    Ok(())
}

pub(crate) fn request_scheduler_run(state: &CiMonitorSchedulerState) -> Result<(), String> {
    let scheduler = state
        .lock()
        .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
    scheduler.request_run()
}

pub(crate) fn scheduler_channel() -> (
    Sender<CiMonitorSchedulerCommand>,
    Receiver<CiMonitorSchedulerCommand>,
) {
    channel()
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{env_guard, HomeGuard};
    use std::ffi::OsString;
    use std::fs;
    use std::thread;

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

    fn write_local_check_scripts(root: &Path, validate_body: &str, _tests_body: &str) {
        fs::create_dir_all(root.join(".test-bin")).unwrap();
        let script = root.join(".test-bin/pivan-harness");
        let body = validate_body
            .strip_prefix("#!/usr/bin/env bash\n")
            .unwrap_or(validate_body);
        fs::write(&script, format!("#!/usr/bin/env bash\nshift 3\n{body}")).unwrap();
        let mut permissions = fs::metadata(&script).unwrap().permissions();
        std::os::unix::fs::PermissionsExt::set_mode(&mut permissions, 0o755);
        fs::set_permissions(&script, permissions).unwrap();
    }

    #[test]
    fn query_harness_ci_status_runs_local_harness_validation_only() {
        let workspace = tempfile::tempdir().unwrap();
        write_local_check_scripts(workspace.path(), "#!/usr/bin/env bash\nexit 0\n", "");

        let status = query_harness_ci_status(workspace.path().display().to_string());

        assert_eq!(status.source, "local-harness");
        assert_eq!(status.state, "passed");
        assert_eq!(status.run_url, None);
        assert_eq!(
            status.summary,
            "Local harness check passed: harness validation"
        );
    }

    #[test]
    fn query_harness_ci_status_repairs_generated_progress_before_failed_state() {
        let workspace = tempfile::tempdir().unwrap();
        let index_path = workspace.path().join("epics/E0007-repohub-gui/INDEX.md");
        fs::create_dir_all(index_path.parent().unwrap()).unwrap();
        fs::write(&index_path, "stale-version-link\n").unwrap();
        write_local_check_scripts(
            workspace.path(),
            r#"#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--repair-generated-progress" ]; then
  echo "missing generated-progress repair flag" >&2
  exit 7
fi
if [ "${2:-}" != "--local-check-noise-policy" ]; then
  echo "missing local-check noise policy flag" >&2
  exit 7
fi
if grep -q "stale-version-link" "epics/E0007-repohub-gui/INDEX.md"; then
  echo "Repairing generated progress summaries before strict harness validation..."
  printf 'fixed-version-link\n' > "epics/E0007-repohub-gui/INDEX.md"
fi
grep -q "fixed-version-link" "epics/E0007-repohub-gui/INDEX.md"
"#,
            r#"#!/usr/bin/env bash
set -euo pipefail
grep -q "fixed-version-link" "epics/E0007-repohub-gui/INDEX.md"
"#,
        );

        let status = query_harness_ci_status(workspace.path().display().to_string());

        assert_eq!(status.source, "local-harness");
        assert_eq!(status.state, "passed");
        assert_eq!(status.failing_checks.len(), 0);
        assert_eq!(
            fs::read_to_string(index_path).unwrap(),
            "fixed-version-link\n"
        );
    }

    #[test]
    fn query_harness_ci_status_preserves_non_trivial_repair_failures() {
        let workspace = tempfile::tempdir().unwrap();
        write_local_check_scripts(
            workspace.path(),
            r#"#!/usr/bin/env bash
set -euo pipefail
if [ "${1:-}" != "--repair-generated-progress" ]; then
  echo "missing generated-progress repair flag" >&2
  exit 7
fi
if [ "${2:-}" != "--local-check-noise-policy" ]; then
  echo "missing local-check noise policy flag" >&2
  exit 7
fi
echo "non-trivial harness failure remains after generated repair" >&2
exit 3
"#,
            "#!/usr/bin/env bash\nprintf 'script tests still runnable\\n'\nexit 0\n",
        );

        let status = query_harness_ci_status(workspace.path().display().to_string());

        assert_eq!(status.source, "local-harness");
        assert_eq!(status.state, "failed");
        assert_eq!(status.failing_checks.len(), 1);
        assert_eq!(status.failing_checks[0].name, "Harness validation");
        assert!(status
            .error
            .unwrap()
            .contains("non-trivial harness failure remains after generated repair"));
    }

    #[test]
    fn query_harness_ci_status_reports_bounded_local_failure_details() {
        let workspace = tempfile::tempdir().unwrap();
        write_local_check_scripts(
            workspace.path(),
            "#!/usr/bin/env bash\nprintf 'harness-validation-failure\\n' >&2\nexit 9\n",
            "#!/usr/bin/env bash\nprintf 'script tests must not run\\n' >&2\nexit 99\n",
        );

        let status = query_harness_ci_status(workspace.path().display().to_string());

        assert_eq!(status.source, "local-harness");
        assert_eq!(status.state, "failed");
        assert_eq!(status.failing_checks.len(), 1);
        assert_eq!(status.failing_checks[0].name, "Harness validation");
        assert!(status.error.unwrap().contains("harness-validation-failure"));
    }

    #[test]
    fn local_history_observation_preserves_stage_and_excludes_remote_ci() {
        let workspace = tempfile::tempdir().unwrap();
        write_local_check_scripts(
            workspace.path(),
            "#!/usr/bin/env bash\nprintf 'failed validation\\n' >&2\nexit 9\n",
            "",
        );
        let local_status = query_harness_ci_status(workspace.path().display().to_string());
        let local =
            local_history_observation(workspace.path().to_str().unwrap(), &local_status).unwrap();
        assert_eq!(local.monitor_stage, "runner-exit");
        assert_eq!(local.state, "failed");
        assert_eq!(local.failing_checks.len(), 1);

        let remote_status = HarnessCiStatus {
            monitor_stage: "remote-ci",
            source: "harness-control".to_string(),
            repository: Some("acme/workspace".to_string()),
            branch: "main".to_string(),
            state: "failed".to_string(),
            summary: "Remote CI failed".to_string(),
            checked_at: "2026-07-14T00:00:00Z".to_string(),
            run_id: Some(7),
            run_name: Some("CI".to_string()),
            run_url: Some("https://example.test/run/7".to_string()),
            head_sha: Some("abc".to_string()),
            failing_checks: vec![],
            pending_checks: vec![],
            error: Some("remote failure".to_string()),
        };
        assert!(local_history_observation("/workspace", &remote_status).is_none());
    }

    #[test]
    fn local_monitor_stage_classifies_prerequisite_launch_and_exit_failures() {
        assert_eq!(
            local_check_error_stage("Required installed command is missing: pivan-harness"),
            "command-prerequisite"
        );
        assert_eq!(
            local_check_error_stage("Failed to start Harness validation: denied"),
            "runner-launch"
        );
        assert_eq!(
            local_check_error_stage("Harness validation exited with 9: failed"),
            "runner-exit"
        );

        let missing = query_harness_ci_status("/definitely/missing/workspace".to_string());
        let observation =
            local_history_observation("/definitely/missing/workspace", &missing).unwrap();
        assert_eq!(observation.monitor_stage, "workspace-prerequisite");
        assert_eq!(observation.state, "unavailable");
    }

    #[test]
    fn scheduler_interval_enforces_one_minute_minimum() {
        let request = CiMonitorStartRequest {
            workspace_root: "/tmp/ws".to_string(),
            tracked_pr_tasks: vec![],
            interval_ms: Some(1_000),
        };

        assert_eq!(scheduler_interval(&request), Duration::from_millis(60_000));
    }

    #[test]
    fn scheduler_run_requests_during_cooldown_wait_for_interval() {
        let (command_tx, command_rx) = scheduler_channel();
        let (started_tx, started_rx) = channel();
        let interval = Duration::from_millis(80);
        let handle = thread::spawn(move || {
            run_ci_monitor_scheduler(command_rx, interval, || {
                started_tx.send(Instant::now()).unwrap();
            });
        });

        let first_started = started_rx.recv_timeout(Duration::from_millis(250)).unwrap();
        thread::sleep(Duration::from_millis(10));
        command_tx
            .send(CiMonitorSchedulerCommand::RunRequested)
            .unwrap();
        let second_started = started_rx.recv_timeout(Duration::from_millis(500)).unwrap();

        assert!(second_started.duration_since(first_started) >= Duration::from_millis(60));
        command_tx.send(CiMonitorSchedulerCommand::Stop).unwrap();
        handle.join().unwrap();
    }

    #[test]
    fn scheduler_burst_requests_coalesce_into_one_deferred_run() {
        let (command_tx, command_rx) = scheduler_channel();
        let (started_tx, started_rx) = channel();
        let interval = Duration::from_millis(80);
        let handle = thread::spawn(move || {
            run_ci_monitor_scheduler(command_rx, interval, || {
                started_tx.send(Instant::now()).unwrap();
            });
        });

        started_rx.recv_timeout(Duration::from_millis(250)).unwrap();
        for _ in 0..5 {
            command_tx
                .send(CiMonitorSchedulerCommand::RunRequested)
                .unwrap();
        }
        started_rx.recv_timeout(Duration::from_millis(500)).unwrap();
        command_tx.send(CiMonitorSchedulerCommand::Stop).unwrap();
        handle.join().unwrap();

        assert!(started_rx.try_recv().is_err());
    }

    #[test]
    fn query_pr_ci_status_resolves_gh_from_known_location_with_limited_path() {
        if std::env::var("GITHUB_ACTIONS").is_ok() {
            return;
        }
        let _env = env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/bin");
        let fake_gh = home.path().join(".local/bin/gh");
        write_fake_gh(
            &fake_gh,
            r#"#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.98.0" ;;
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
