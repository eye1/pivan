use serde::Serialize;
use std::env;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const INSTALL_DOCS_URL: &str =
    "https://github.com/spletnik/km-repo-tasks/blob/main/docs/install-new-machine.md";
const GITHUB_SSH_DOCS_URL: &str =
    "https://docs.github.com/en/authentication/connecting-to-github-with-ssh";
const GH_DOCS_URL: &str = "https://cli.github.com/manual/gh_auth_login";
const PI_DOCS_URL: &str = "https://github.com/earendil-works/pi-coding-agent";
const RELEASE_DOCS_URL: &str = "https://github.com/spletnik/repohub-gui/releases/latest";

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrerequisiteCheckReport {
    checks: Vec<PrerequisiteCheckResult>,
    setup_log: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PrerequisiteCheckResult {
    id: String,
    title: String,
    severity: String,
    status: String,
    explanation: String,
    command: Option<String>,
    output_summary: Option<String>,
    remediation_command: Option<String>,
    docs_url: Option<String>,
    retryable: bool,
}

struct CommandRun {
    command: String,
    exit_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
    spawn_error: Option<String>,
}

macro_rules! result {
    (
        $id:expr,
        $title:expr,
        $severity:expr,
        $status:expr,
        $explanation:expr,
        $command:expr,
        $output_summary:expr,
        $remediation_command:expr,
        $docs_url:expr,
        $retryable:expr $(,)?
    ) => {
        PrerequisiteCheckResult {
            id: $id.to_string(),
            title: $title.to_string(),
            severity: $severity.to_string(),
            status: $status.to_string(),
            explanation: $explanation.to_string(),
            command: $command,
            output_summary: $output_summary,
            remediation_command: $remediation_command.map(str::to_string),
            docs_url: $docs_url.map(str::to_string),
            retryable: $retryable,
        }
    };
}

impl CommandRun {
    fn success(&self) -> bool {
        self.exit_code == Some(0) && !self.timed_out && self.spawn_error.is_none()
    }

    fn combined_output(&self) -> String {
        [self.stdout.trim(), self.stderr.trim()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }
}

pub(crate) fn run_prerequisite_checks(workspace_path: Option<String>) -> PrerequisiteCheckReport {
    let workspace_path = workspace_path
        .filter(|path| !path.trim().is_empty())
        .map(|path| expand_home_path(&path));

    let checks = vec![
        check_git(),
        check_github_ssh(),
        check_gh_auth(),
        check_pi_cli(),
        check_app_identity(),
        check_harness_validation(workspace_path.as_deref()),
    ];

    let setup_log = checks
        .iter()
        .map(|check| {
            let command = check
                .command
                .as_deref()
                .map(|value| format!(" via `{value}`"))
                .unwrap_or_default();
            let action = check
                .remediation_command
                .as_deref()
                .map(|value| format!(" Next: `{value}`"))
                .unwrap_or_default();
            format!("{}: {}{}{}", check.title, check.status, command, action)
        })
        .collect();

    PrerequisiteCheckReport { checks, setup_log }
}

fn check_git() -> PrerequisiteCheckResult {
    let run = run_command("git", &["--version"], None, Duration::from_secs(3));
    if run.success() {
        result!(
            "git",
            "Git",
            "required",
            "passed",
            "Git is available for cloning and syncing the RepoHub workspace.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(INSTALL_DOCS_URL),
            true,
        )
    } else {
        result!(
            "git",
            "Git",
            "required",
            "failed",
            "Git is required to clone km-repo-tasks and keep task state synced.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("xcode-select --install"),
            Some(INSTALL_DOCS_URL),
            true,
        )
    }
}

fn check_github_ssh() -> PrerequisiteCheckResult {
    let args = [
        "-T",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=5",
        "-o",
        "StrictHostKeyChecking=no",
        "-o",
        "UserKnownHostsFile=/dev/null",
        "git@github.com",
    ];
    let run = run_command("ssh", &args, None, Duration::from_secs(7));
    let output = run.combined_output();
    let authenticated = github_ssh_authenticated(&output);

    if authenticated {
        result!(
            "github-ssh",
            "GitHub SSH",
            "required",
            "passed",
            "GitHub SSH authentication is ready for git clone/push operations.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(GITHUB_SSH_DOCS_URL),
            true,
        )
    } else {
        result!(
            "github-ssh",
            "GitHub SSH",
            "required",
            "failed",
            "GitHub SSH access is required for cloning km-repo-tasks and pushing task work. The check is non-interactive and timed out/fails instead of prompting.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("ssh -T git@github.com"),
            Some(GITHUB_SSH_DOCS_URL),
            true,
        )
    }
}

fn check_gh_auth() -> PrerequisiteCheckResult {
    let version = run_command("gh", &["--version"], None, Duration::from_secs(3));
    if !version.success() {
        return result!(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "warning",
            "GitHub CLI is recommended for PR and CI workflows, but it is not required for the first useful RepoHub session.",
            Some(version.command.clone()),
            Some(summarize_run(&version)),
            Some("brew install gh && gh auth login"),
            Some(GH_DOCS_URL),
            true,
        );
    }

    let auth = run_command(
        "gh",
        &["auth", "status", "--hostname", "github.com"],
        None,
        Duration::from_secs(5),
    );
    if auth.success() {
        result!(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "passed",
            "GitHub CLI is installed and authenticated for GitHub PR/CI workflows.",
            Some(auth.command.clone()),
            Some(summarize_run(&auth)),
            None,
            Some(GH_DOCS_URL),
            true,
        )
    } else {
        result!(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "warning",
            "GitHub CLI is installed but not authenticated. PR/CI actions may need terminal setup later.",
            Some(auth.command.clone()),
            Some(summarize_run(&auth)),
            Some("gh auth login"),
            Some(GH_DOCS_URL),
            true,
        )
    }
}

fn check_pi_cli() -> PrerequisiteCheckResult {
    let Some(pi_path) = locate_pi_binary() else {
        return result!(
            "pi-cli",
            "Pi CLI",
            "required",
            "failed",
            "Pi CLI is required because RepoHub GUI starts AI sessions through `pi --mode rpc`.",
            Some("which pi".to_string()),
            Some("pi binary not found in PATH or known locations".to_string()),
            Some("npm install -g --ignore-scripts @earendil-works/pi-coding-agent"),
            Some(PI_DOCS_URL),
            true,
        );
    };

    let run = run_command(&pi_path, &["--version"], None, Duration::from_secs(5));
    if run.success() {
        result!(
            "pi-cli",
            "Pi CLI",
            "required",
            "passed",
            "Pi CLI is available for RepoHub GUI Pi RPC sessions.",
            Some(run.command.clone()),
            Some(format!("{}\nfound at {}", summarize_run(&run), pi_path)),
            None,
            Some(PI_DOCS_URL),
            true,
        )
    } else {
        result!(
            "pi-cli",
            "Pi CLI",
            "required",
            "failed",
            "Pi was found but did not return a version within the bounded check.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("npm install -g --ignore-scripts @earendil-works/pi-coding-agent"),
            Some(PI_DOCS_URL),
            true,
        )
    }
}

fn check_app_identity() -> PrerequisiteCheckResult {
    let exe = env::current_exe();
    match exe {
        Ok(path) => {
            let path_text = path.display().to_string();
            let stable_app = path_text.contains("/Applications/RepoHub GUI.app/")
                || path_text.contains("/Applications/RepoHub\\ GUI.app/")
                || path_text.contains("/Applications/RepoHub GUI.app/Contents/MacOS/")
                || path_text.contains("/Applications/RepoHub GUI.app");
            if stable_app {
                result!(
                    "app-identity",
                    "App identity",
                    "required",
                    "passed",
                    "RepoHub GUI is running from the stable installed app path, which keeps macOS permissions durable.",
                    None,
                    Some(path_text),
                    None,
                    Some(RELEASE_DOCS_URL),
                    true,
                )
            } else {
                result!(
                    "app-identity",
                    "App identity",
                    "required",
                    "warning",
                    "RepoHub GUI is running, but not from the stable installed app path. This is okay for development; normal operators should install to ~/Applications/RepoHub GUI.app for durable macOS permissions.",
                    None,
                    Some(path_text),
                    Some("Install RepoHub GUI.app to ~/Applications/RepoHub GUI.app"),
                    Some(RELEASE_DOCS_URL),
                    true,
                )
            }
        }
        Err(err) => result!(
            "app-identity",
            "App identity",
            "required",
            "failed",
            "RepoHub GUI could not inspect its current executable path.",
            None,
            Some(err.to_string()),
            Some("Install RepoHub GUI.app to ~/Applications/RepoHub GUI.app"),
            Some(RELEASE_DOCS_URL),
            true,
        ),
    }
}

fn check_harness_validation(workspace_path: Option<&Path>) -> PrerequisiteCheckResult {
    let Some(workspace_path) = workspace_path else {
        return result!(
            "harness-validation",
            "Harness validation",
            "required",
            "pending",
            "Connect or validate a km-repo-tasks workspace before running harness validation.",
            None,
            None,
            Some("Select an existing km-repo-tasks folder or confirm the workspace clone flow"),
            Some(INSTALL_DOCS_URL),
            true,
        );
    };

    let script = workspace_path.join("scripts/rh-validate-harness.py");
    if !script.is_file() {
        return result!(
            "harness-validation",
            "Harness validation",
            "required",
            "failed",
            "The selected workspace is missing scripts/rh-validate-harness.py, so RepoHub harness validation cannot run.",
            None,
            Some(format!("missing {}", script.display())),
            Some("Select the km-repo-tasks checkout root, not a nested folder"),
            Some(INSTALL_DOCS_URL),
            true,
        );
    }

    let run = run_command(
        "python3",
        &["scripts/rh-validate-harness.py"],
        Some(workspace_path),
        Duration::from_secs(10),
    );
    if run.success() {
        result!(
            "harness-validation",
            "Harness validation",
            "required",
            "passed",
            "The selected km-repo-tasks workspace passed the RepoHub harness validation script.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(INSTALL_DOCS_URL),
            true,
        )
    } else {
        result!(
            "harness-validation",
            "Harness validation",
            "required",
            "failed",
            "RepoHub harness validation failed. Fix the reported workspace issue, then retry.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("python3 scripts/rh-validate-harness.py"),
            Some(INSTALL_DOCS_URL),
            true,
        )
    }
}

fn run_command(program: &str, args: &[&str], cwd: Option<&Path>, timeout: Duration) -> CommandRun {
    let command_text = display_command(program, args);
    let mut command = Command::new(program);
    command
        .args(args)
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    if let Some(cwd) = cwd {
        command.current_dir(cwd);
    }

    let mut child = match command.spawn() {
        Ok(child) => child,
        Err(err) => {
            return CommandRun {
                command: command_text,
                exit_code: None,
                stdout: String::new(),
                stderr: String::new(),
                timed_out: false,
                spawn_error: Some(err.to_string()),
            }
        }
    };

    let start = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(_status)) => break,
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let output = child.wait_with_output().ok();
                return CommandRun {
                    command: command_text,
                    exit_code: output.as_ref().and_then(|out| out.status.code()),
                    stdout: output
                        .as_ref()
                        .map(|out| String::from_utf8_lossy(&out.stdout).to_string())
                        .unwrap_or_default(),
                    stderr: output
                        .as_ref()
                        .map(|out| String::from_utf8_lossy(&out.stderr).to_string())
                        .unwrap_or_default(),
                    timed_out: true,
                    spawn_error: None,
                };
            }
            Err(err) => {
                let _ = child.kill();
                return CommandRun {
                    command: command_text,
                    exit_code: None,
                    stdout: String::new(),
                    stderr: String::new(),
                    timed_out: false,
                    spawn_error: Some(err.to_string()),
                };
            }
        }
    }

    match child.wait_with_output() {
        Ok(output) => CommandRun {
            command: command_text,
            exit_code: output.status.code(),
            stdout: String::from_utf8_lossy(&output.stdout).to_string(),
            stderr: String::from_utf8_lossy(&output.stderr).to_string(),
            timed_out: false,
            spawn_error: None,
        },
        Err(err) => CommandRun {
            command: command_text,
            exit_code: None,
            stdout: String::new(),
            stderr: String::new(),
            timed_out: false,
            spawn_error: Some(err.to_string()),
        },
    }
}

fn display_command(program: &str, args: &[&str]) -> String {
    std::iter::once(program)
        .chain(args.iter().copied())
        .map(shell_quote)
        .collect::<Vec<_>>()
        .join(" ")
}

fn shell_quote(value: &str) -> String {
    if value.chars().all(|ch| {
        ch.is_ascii_alphanumeric() || matches!(ch, '/' | '.' | '-' | '_' | ':' | '=' | '@')
    }) {
        value.to_string()
    } else {
        format!("'{}'", value.replace('\'', "'\\''"))
    }
}

fn summarize_run(run: &CommandRun) -> String {
    if run.timed_out {
        return "command timed out before it could prompt or hang".to_string();
    }
    if let Some(error) = &run.spawn_error {
        return format!("failed to start command: {error}");
    }

    let output = run.combined_output();
    let mut summary = if output.is_empty() {
        match run.exit_code {
            Some(code) => format!("exit code {code}; no output"),
            None => "no output".to_string(),
        }
    } else {
        output
    };
    if summary.chars().count() > 600 {
        summary = summary.chars().take(600).collect::<String>();
        summary.push('…');
    }
    summary
}

fn github_ssh_authenticated(output: &str) -> bool {
    output.contains("successfully authenticated")
        || output.contains("You've successfully authenticated")
}

fn locate_pi_binary() -> Option<String> {
    let which = run_command("which", &["pi"], None, Duration::from_secs(2));
    if which.success() {
        let candidate = which.stdout.trim();
        if !candidate.is_empty() {
            return Some(candidate.to_string());
        }
    }

    let mut candidates = Vec::new();
    if let Ok(home) = env::var("HOME") {
        let nvm_root = Path::new(&home).join(".nvm/versions/node");
        if let Ok(entries) = std::fs::read_dir(nvm_root) {
            let mut entries = entries.flatten().collect::<Vec<_>>();
            entries.sort_by_key(|entry| entry.file_name());
            entries.reverse();
            candidates.extend(
                entries
                    .into_iter()
                    .map(|entry| entry.path().join("bin/pi"))
                    .collect::<Vec<_>>(),
            );
        }
        candidates.push(Path::new(&home).join(".local/bin/pi"));
    }
    candidates.push(PathBuf::from("/usr/local/bin/pi"));

    candidates
        .into_iter()
        .find(|candidate| candidate.is_file())
        .map(|candidate| candidate.display().to_string())
}

fn expand_home_path(path: &str) -> PathBuf {
    if path == "~" {
        return env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(path));
    }
    if let Some(rest) = path.strip_prefix("~/") {
        if let Ok(home) = env::var("HOME") {
            return PathBuf::from(home).join(rest);
        }
    }
    PathBuf::from(path)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn test_github_ssh_authenticated_detects_github_success_message() {
        assert!(github_ssh_authenticated(
            "Hi user! You've successfully authenticated, but GitHub does not provide shell access."
        ));
        assert!(!github_ssh_authenticated(
            "git@github.com: Permission denied (publickey)."
        ));
    }

    #[test]
    fn test_summarize_run_reports_timeout_without_output_noise() {
        let run = CommandRun {
            command: "example".to_string(),
            exit_code: None,
            stdout: "partial".to_string(),
            stderr: String::new(),
            timed_out: true,
            spawn_error: None,
        };

        assert_eq!(
            summarize_run(&run),
            "command timed out before it could prompt or hang"
        );
    }

    #[test]
    fn test_shell_quote_preserves_simple_commands_and_quotes_spaces() {
        assert_eq!(shell_quote("git"), "git");
        assert_eq!(shell_quote("RepoHub GUI.app"), "'RepoHub GUI.app'");
    }
}
