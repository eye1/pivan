use crate::exec_env::ExecResolution;
use pivan_domain::ci_monitor::{parse_pr_ci_status, PrCiStatus};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
const GH_INSTALL_AUTH_COMMAND: &str = "brew install gh && gh auth login";
const GH_AUTH_COMMAND: &str = "gh auth login";
pub(super) fn now_iso_string() -> String {
    chrono::Utc::now().format("%Y-%m-%dT%H:%M:%SZ").to_string()
}

pub(super) fn gh_not_found_message(action: &str) -> String {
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

pub(super) fn gh_command_failure_message(action: &str, stderr: &str) -> String {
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

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PullRequestState {
    state: String,
    pr_number: u64,
    pr_url: String,
    checked_at: String,
}

#[derive(serde::Deserialize)]
struct GhPullRequestState {
    state: String,
    number: u64,
    url: String,
}

fn positive_pr_number(value: &str) -> Option<u64> {
    if !value.bytes().all(|byte| byte.is_ascii_digit()) {
        return None;
    }
    value.parse().ok().filter(|number| *number > 0)
}

fn github_pr_number(url: &str) -> Option<u64> {
    let mut parts = url.strip_prefix("https://github.com/")?.split('/');
    let valid_name = |name: &str| {
        !matches!(name, "" | "." | "..")
            && name
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    };
    if !valid_name(parts.next()?) || !valid_name(parts.next()?) || parts.next()? != "pull" {
        return None;
    }
    let number = positive_pr_number(parts.next()?)?;
    parts.next().is_none().then_some(number)
}

pub(crate) fn query_pull_request_state(
    pr_ref: String,
    repo_path: Option<String>,
) -> Result<PullRequestState, String> {
    let reference = pr_ref.trim();
    let number_ref = reference.strip_prefix('#').unwrap_or(reference);
    let cwd = repo_path
        .as_deref()
        .map(Path::new)
        .filter(|path| path.is_absolute());
    let (reference, expected_number, cwd) = if let Some(number) = github_pr_number(reference) {
        (reference, number, None)
    } else if let Some(number) = positive_pr_number(number_ref) {
        let cwd =
            cwd.ok_or_else(|| "No local Git repository matches this PR number".to_string())?;
        (number_ref, number, Some(cwd))
    } else {
        return Err("PR reference must be a positive number or a GitHub pull request URL".into());
    };
    let output = run_gh_command(
        "gh pr view",
        &["pr", "view", reference, "--json", "number,url,state"],
        cwd,
    )?;
    if !output.status.success() {
        return Err(gh_command_failure_message(
            "gh pr view",
            &String::from_utf8_lossy(&output.stderr),
        ));
    }
    let pr: GhPullRequestState = serde_json::from_slice(&output.stdout)
        .map_err(|error| format!("Could not read GitHub PR state: {error}"))?;
    if pr.number != expected_number || github_pr_number(&pr.url) != Some(expected_number) {
        return Err("GitHub returned an unexpected PR identity".into());
    }
    Ok(PullRequestState {
        state: pr.state,
        pr_number: pr.number,
        pr_url: pr.url,
        checked_at: now_iso_string(),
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
