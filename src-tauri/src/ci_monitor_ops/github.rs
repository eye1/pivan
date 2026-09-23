use crate::exec_env::ExecResolution;
use pivan_domain::ci_monitor::{parse_pr_ci_status, PrCiStatus};
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};
const GH_INSTALL_AUTH_COMMAND: &str = "brew install gh && gh auth login";
const GH_AUTH_COMMAND: &str = "gh auth login";
pub(super) fn now_iso_string() -> String {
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
