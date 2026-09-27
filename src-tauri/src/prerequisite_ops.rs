use crate::{exec_env::ExecResolution, pi_runtime, workspace_ops};
#[cfg(test)]
use pivan_domain::readiness::{
    check_github_access, classify_github_ssh, credential_helper_uses_keychain,
    default_model_check_status, github_ssh_authenticated, pi_models_check, pi_readiness_outcome,
    python_version_is_supported, resolve_pi_auth_target, summarize_credential_helper,
    GithubSshState, PiAuthCheckStatus, PiAuthReason, PiAuthType,
};
use pivan_domain::readiness::{
    check_result, display_exit_code, evaluate_git, evaluate_github_ssh, evaluate_keychain,
    evaluate_managed_python, evaluate_node, evaluate_npm, pi_auth_check_from_parsed,
    pi_runtime_unavailable_check, summarize_found_command, summarize_run, CommandRun,
    PiAuthCheckResult, PiAuthTarget, RpcModelsRun, GH_DOCS_URL, GH_FOUND_OFF_PATH_EXPLANATION,
    GH_NOT_FOUND_SUMMARY, GH_OFF_PATH_NOTE, INSTALL_DOCS_URL, PI_CLI_DOCS_URL,
    PI_FOUND_OFF_PATH_EXPLANATION, PI_INSTALL_COMMAND, PI_NOT_FOUND_SUMMARY, PI_OFF_PATH_NOTE,
    PI_PROVIDERS_DOCS_URL, UNIFIED_INSTALLER_DOCS_URL,
};
use pivan_domain::readiness::{
    PiReadinessReport, PrerequisiteCheckReport, PrerequisiteCheckResult,
};
use serde_json::Value as JsonValue;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const PI_VERSION_TIMEOUT: Duration = Duration::from_secs(15);
const PI_AUTH_CHECK_TIMEOUT: Duration = Duration::from_secs(7);
const PI_AUTH_OUTPUT_LIMIT_BYTES: usize = 16 * 1024;

use crate::harness_runtime::INSTALLED_HARNESS_PYTHON;

pub(crate) fn run_prerequisite_checks(
    resource_dir: Option<PathBuf>,
    workspace_path: Option<String>,
) -> PrerequisiteCheckReport {
    let workspace_path = workspace_path
        .filter(|path| !path.trim().is_empty())
        .map(|path| expand_home_path(&path));

    pivan_application::readiness::run_prerequisite_checks(&NativePrerequisites {
        resource_dir: resource_dir.as_deref(),
        workspace_path: workspace_path.as_deref(),
    })
}

pub(crate) fn run_github_auth_setup_git(
    confirmed: bool,
) -> Result<PrerequisiteCheckResult, String> {
    if !confirmed {
        return Err("GitHub setup-git requires explicit confirmation before changing Git credential configuration".to_string());
    }
    let run = run_command("gh", &["auth", "setup-git"], None, Duration::from_secs(10));
    if run.success() {
        Ok(check_result(
            "gh-setup-git",
            "GitHub Git credential setup",
            "warning",
            "passed",
            "GitHub CLI configured Git credential integration for authenticated HTTPS operations.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(GH_DOCS_URL),
            true,
        ))
    } else {
        Ok(check_result(
            "gh-setup-git",
            "GitHub Git credential setup",
            "warning",
            "failed",
            "GitHub CLI could not configure Git credential integration. Run the terminal fallback after completing `gh auth login`, then retry checks.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("gh auth login && gh auth setup-git"),
            Some(GH_DOCS_URL),
            true,
        ))
    }
}

pub(crate) fn run_pi_readiness_check(resource_dir: Option<PathBuf>) -> PiReadinessReport {
    pivan_application::readiness::run_pi_readiness_check(&NativePiReadiness { resource_dir })
}

fn pi_auth_check_status(
    pi_command: &pi_runtime::PiCommandSpec,
    target: PiAuthTarget,
) -> PrerequisiteCheckResult {
    let (mode_flag, target_value) = match &target {
        PiAuthTarget::Model(model) => ("--model", model.as_str()),
        PiAuthTarget::Provider(provider) => ("--provider", provider.as_str()),
    };
    let args = [
        "auth",
        "check",
        mode_flag,
        target_value,
        "--json",
        "--no-refresh",
    ];
    let run = run_pi_command(pi_command, &args, None, PI_AUTH_CHECK_TIMEOUT);
    map_pi_auth_check_run(&run)
}

fn map_pi_auth_check_run(run: &CommandRun) -> PrerequisiteCheckResult {
    let command = Some(run.command.clone());
    if run.timed_out || run.spawn_error.is_some() {
        return check_result(
            "pi-auth",
            "Provider authentication",
            "warning",
            "warning",
            "Pi auth readiness could not complete within the bounded non-interactive check.",
            command,
            Some(summarize_run(run)),
            Some("pi"),
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        );
    }

    match parse_pi_auth_check_result(&run.stdout, run.exit_code) {
        Ok(parsed) => pi_auth_check_from_parsed(run, &parsed),
        Err(err) => check_result(
            "pi-auth",
            "Provider authentication",
            "warning",
            "warning",
            "Pi auth readiness returned an unsupported or malformed structured response. Pivan discarded raw output and did not treat credentials as ready.",
            command,
            Some(err),
            Some("pi"),
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        ),
    }
}

fn parse_pi_auth_check_result(
    raw_stdout: &str,
    exit_code: Option<i32>,
) -> Result<PiAuthCheckResult, String> {
    if raw_stdout.len() > PI_AUTH_OUTPUT_LIMIT_BYTES {
        return Err(
            "auth-check output exceeded the bounded parser limit; raw output discarded".to_string(),
        );
    }
    let trimmed = raw_stdout.trim();
    if trimmed.is_empty() {
        return Err(format!(
            "auth-check returned no JSON output; exit code {}",
            display_exit_code(exit_code)
        ));
    }
    let value: JsonValue = serde_json::from_str(trimmed).map_err(|_| {
        "auth-check output was not a single valid JSON object; raw output discarded".to_string()
    })?;
    let object = value
        .as_object()
        .ok_or_else(|| "auth-check JSON was not an object; raw output discarded".to_string())?;
    if object.contains_key("credentials") {
        return Err(
            "auth-check JSON included credential-bearing fields; raw output discarded".to_string(),
        );
    }
    let parsed: PiAuthCheckResult = serde_json::from_value(value)
        .map_err(|_| "auth-check JSON used unsupported status, reason, auth type, or provider fields; raw output discarded".to_string())?;
    let provider = parsed.provider.trim();
    if provider.is_empty() || provider.len() > 128 {
        return Err(
            "auth-check JSON provider was empty or oversized; raw output discarded".to_string(),
        );
    }
    Ok(PiAuthCheckResult {
        provider: provider.to_string(),
        ..parsed
    })
}

fn check_git() -> PrerequisiteCheckResult {
    let run = run_command("git", &["--version"], None, Duration::from_secs(3));
    evaluate_git(&run)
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

    evaluate_github_ssh(&run)
}

/// Read-only classification of the macOS Git credential helper so setup can
/// explain the `git-credential-osxkeychain` prompt before it surprises the
/// operator. Inspects local git config only — it never reads keychain secrets
/// and never performs a network credential lookup.
fn check_github_keychain() -> PrerequisiteCheckResult {
    let general = run_command(
        "git",
        &["config", "--get", "credential.helper"],
        None,
        Duration::from_secs(3),
    );
    let scoped = run_command(
        "git",
        &["config", "--get", "credential.https://github.com.helper"],
        None,
        Duration::from_secs(3),
    );
    let helper_text = format!("{}\n{}", general.stdout.trim(), scoped.stdout.trim());

    evaluate_keychain(&helper_text)
}

fn check_gh_auth() -> PrerequisiteCheckResult {
    let resolution = crate::exec_env::resolve_executable("gh");
    let path_only_known = matches!(resolution, ExecResolution::KnownLocation(_));
    let Some(gh_path) = resolution.path().map(str::to_string) else {
        return check_result(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "warning",
            "GitHub CLI is used for PR and CI workflows. Install Pivan.pkg can install `gh` through an existing Homebrew setup, but `gh auth login` remains an interactive operator-owned step.",
            Some("which gh".to_string()),
            Some(crate::managed_git_tools::select("gh").err().unwrap_or_else(|| GH_NOT_FOUND_SUMMARY.to_string())),
            Some("brew install gh && gh auth login && gh auth setup-git"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        );
    };

    let version = run_command("gh", &["--version"], None, Duration::from_secs(3));
    if !version.success() {
        return check_result(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "warning",
            "GitHub CLI was found, but the bounded version check failed. It is recommended for PR and CI workflows, but not required for the first useful Pivan session.",
            Some(version.command.clone()),
            Some(summarize_found_command(
                &version,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            Some("brew install gh && gh auth login && gh auth setup-git"),
            Some(GH_DOCS_URL),
            true,
        );
    }

    let mut auth = run_command(
        "gh",
        &["auth", "status", "--hostname", "github.com"],
        None,
        Duration::from_secs(5),
    );
    auth.stderr.push_str(&format!("\n{}", version.stdout));
    if auth.success() {
        check_result(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "passed",
            if path_only_known {
                GH_FOUND_OFF_PATH_EXPLANATION
            } else {
                "GitHub CLI is installed and authenticated for GitHub PR/CI workflows."
            },
            Some(auth.command.clone()),
            Some(summarize_found_command(
                &auth,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            None,
            Some(GH_DOCS_URL),
            true,
        )
    } else {
        check_result(
            "gh-auth",
            "GitHub CLI",
            "warning",
            "warning",
            if path_only_known {
                "GitHub CLI is installed outside the app launch PATH, but it is not authenticated. PR/CI actions may need terminal setup later."
            } else {
                "GitHub CLI is installed but not authenticated. PR/CI actions may need terminal setup later."
            },
            Some(auth.command.clone()),
            Some(summarize_found_command(
                &auth,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            Some("gh auth login && gh auth setup-git"),
            Some(GH_DOCS_URL),
            true,
        )
    }
}

fn check_gui_pi_runtime(resource_dir: Option<&Path>) -> PrerequisiteCheckResult {
    let diagnostics = pi_runtime::diagnostics(resource_dir);
    match pi_runtime::resolve_pi_command(resource_dir) {
        Ok(command) => check_result(
            "pi-runtime",
            "GUI Pi runtime",
            "required",
            "passed",
            if command.source == "bundled" {
                "GUI RPC sessions will use the bundled pinned Pi CLI by default and execute it with external Node. npm is not required at runtime."
            } else {
                "GUI RPC sessions are using the explicit system-Pi override for development/testing."
            },
            Some(command.command_display(&["--version"])),
            Some(format!(
                "active source: {}; bundled: {} at {}; system: {}; node: {}; npm role: {}",
                command.source,
                diagnostics.bundled.status,
                diagnostics.bundled.path.as_deref().unwrap_or("not found"),
                diagnostics.system.path.as_deref().unwrap_or("not found"),
                diagnostics.node.path.as_deref().unwrap_or("not found"),
                diagnostics.npm_role,
            )),
            None,
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        ),
        Err(error) => pi_runtime_unavailable_check(&diagnostics, &error),
    }
}

fn check_system_pi_cli() -> PrerequisiteCheckResult {
    let resolution = locate_pi_binary();
    let path_only_known = matches!(resolution, ExecResolution::KnownLocation(_));
    let Some(pi_path) = resolution.path().map(str::to_string) else {
        return check_result(
            "system-pi-cli",
            "System Pi CLI",
            "warning",
            "warning",
            "System Pi is optional for GUI RPC because Pivan uses bundled Pi by default. Install or expose system Pi only for Terminal convenience or PIVAN_PI_RPC_SOURCE=system development/testing.",
            Some("which pi".to_string()),
            Some(PI_NOT_FOUND_SUMMARY.to_string()),
            Some(PI_INSTALL_COMMAND),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        );
    };

    let run = run_command(&pi_path, &["--version"], None, PI_VERSION_TIMEOUT);
    if run.success() {
        check_result(
            "system-pi-cli",
            "System Pi CLI",
            "warning",
            "passed",
            if path_only_known {
                PI_FOUND_OFF_PATH_EXPLANATION
            } else {
                "System Pi CLI is available for Terminal convenience and explicit PIVAN_PI_RPC_SOURCE=system testing."
            },
            Some(run.command.clone()),
            Some(summarize_found_command(
                &run,
                &pi_path,
                path_only_known,
                PI_OFF_PATH_NOTE,
            )),
            None,
            Some(PI_CLI_DOCS_URL),
            true,
        )
    } else {
        check_result(
            "system-pi-cli",
            "System Pi CLI",
            "warning",
            "warning",
            "System Pi was found but did not return a version within the bounded check; bundled Pi remains the GUI RPC default.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some(PI_INSTALL_COMMAND),
            Some(PI_CLI_DOCS_URL),
            true,
        )
    }
}

fn check_python3() -> PrerequisiteCheckResult {
    check_managed_python(INSTALLED_HARNESS_PYTHON, Duration::from_secs(3))
}

fn check_managed_python(program: &str, timeout: Duration) -> PrerequisiteCheckResult {
    // Bypass executable discovery: PATH Python cannot repair or mask the package-owned runtime.
    let run = run_resolved_command(
        program,
        &["--version".to_string()],
        display_command(program, &["--version"]),
        None,
        timeout,
    );
    evaluate_managed_python(program, &run)
}

fn check_node() -> PrerequisiteCheckResult {
    let run = run_command("node", &["--version"], None, Duration::from_secs(3));
    evaluate_node(&run)
}

fn check_npm() -> PrerequisiteCheckResult {
    let run = run_command("npm", &["--version"], None, Duration::from_secs(3));
    evaluate_npm(&run)
}

fn join_bounded_paths(paths: &[String]) -> String {
    const MAX_PATHS: usize = 8;
    let mut output = paths
        .iter()
        .take(MAX_PATHS)
        .cloned()
        .collect::<Vec<_>>()
        .join(", ");
    if paths.len() > MAX_PATHS {
        output.push_str(&format!(", … +{} more", paths.len() - MAX_PATHS));
    }
    output
}

/// Check exactly the requested root, without readiness, auth, setup or selection effects.
pub(crate) fn run_workspace_template_check(
    workspace_path: &str,
) -> Result<PrerequisiteCheckResult, String> {
    let root = Path::new(workspace_path);
    if !root.is_absolute() || !root.is_dir() {
        return Err(
            "Workspace template check requires an accessible absolute workspace directory"
                .to_string(),
        );
    }
    Ok(check_workspace_template_drift(Some(root)))
}

fn check_workspace_template_drift(workspace_path: Option<&Path>) -> PrerequisiteCheckResult {
    let Some(workspace_path) = workspace_path else {
        return check_result(
            "workspace-template",
            "Workspace template drift",
            "warning",
            "pending",
            "Pivan has not selected a workspace yet, so template drift cannot be checked.",
            None,
            None,
            None,
            Some(INSTALL_DOCS_URL),
            true,
        );
    };

    let report = workspace_ops::check_workspace_template_drift(workspace_path);
    let extra_summary = if report.extra_workspace_file_count == 0 {
        "No workspace-side extra files under template-inspected roots.".to_string()
    } else {
        format!(
            "{} workspace-side extra file(s) under template-inspected roots ignored as informational{}.",
            report.extra_workspace_file_count,
            if report.extra_workspace_files_sample.is_empty() {
                "".to_string()
            } else {
                format!("; sample: {}", join_bounded_paths(&report.extra_workspace_files_sample))
            }
        )
    };

    if report.has_required_drift() {
        let mut parts = Vec::new();
        if !report.missing_required_files.is_empty() {
            parts.push(format!(
                "missing: {}",
                join_bounded_paths(&report.missing_required_files)
            ));
        }
        if !report.changed_required_files.is_empty() {
            parts.push(format!(
                "changed: {}",
                join_bounded_paths(&report.changed_required_files)
            ));
        }
        return check_result(
            "workspace-template",
            "Workspace template drift",
            "warning",
            "warning",
            "The selected workspace differs from Pivan's app-maintained scaffold for template-owned harness files. This is a non-blocking warning; review the listed files before relying on old workspace helpers.",
            None,
            Some(format!(
                "checked {} template-owned harness file(s); {}; {}",
                report.checked_required_file_count,
                parts.join("; "),
                extra_summary
            )),
            Some("Update the workspace harness files from the current Pivan scaffold or app release notes if the warning is unexpected"),
            Some(INSTALL_DOCS_URL),
            true,
        );
    }

    check_result(
        "workspace-template",
        "Workspace template drift",
        "warning",
        "passed",
        "Template-owned harness files in the selected workspace match Pivan's app-maintained scaffold baseline. Workspace-side extra files are ignored as informational.",
        None,
        Some(format!(
            "checked {} template-owned harness file(s); {}",
            report.checked_required_file_count, extra_summary
        )),
        None,
        Some(INSTALL_DOCS_URL),
        true,
    )
}

fn check_harness_validation(workspace_path: Option<&Path>) -> PrerequisiteCheckResult {
    let Some(workspace_path) = workspace_path else {
        return check_result(
            "harness-validation",
            "Harness validation",
            "required",
            "pending",
            "Connect or validate a Pivan workspace before running harness validation.",
            None,
            None,
            Some("Select an existing pivan-workspace folder or confirm the workspace clone flow"),
            Some(INSTALL_DOCS_URL),
            true,
        );
    };

    let Some(harness_path) =
        crate::app_operations::executable(workspace_path).map(|path| path.display().to_string())
    else {
        return check_result(
            "harness-validation",
            "Harness validation",
            "required",
            "failed",
            "The installed Pivan harness CLI was not found. Reinstall a compatible Install Pivan.pkg before using workspace lifecycle operations.",
            Some("pivan-harness --version".to_string()),
            Some("pivan-harness not found on PATH or in known install locations".to_string()),
            Some("Reinstall the current Pivan unified installer PKG"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        );
    };

    let outcome =
        crate::app_operations::call(workspace_path, crate::app_operations::Operation::Validate)
            .and_then(|value| {
                crate::app_operations::require_validation_success(&value).map(|()| value)
            });
    let run = CommandRun {
        command: format!("{harness_path} app: workspace.validate"),
        exit_code: Some(if outcome.is_ok() { 0 } else { 1 }),
        stdout: outcome
            .as_ref()
            .ok()
            .map(|value| value.to_string())
            .unwrap_or_default(),
        stderr: outcome.err().unwrap_or_default(),
        timed_out: false,
        spawn_error: None,
    };
    if run.success() {
        check_result(
            "harness-validation",
            "Harness validation",
            "required",
            "passed",
            "The selected Pivan workspace passed the Pivan harness validation script.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(INSTALL_DOCS_URL),
            true,
        )
    } else {
        check_result(
            "harness-validation",
            "Harness validation",
            "required",
            "failed",
            "Pivan harness validation failed. Fix the reported workspace issue, then retry.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("pivan-harness validate-harness-core"),
            Some(INSTALL_DOCS_URL),
            true,
        )
    }
}

fn run_pi_command(
    pi_command: &pi_runtime::PiCommandSpec,
    args: &[&str],
    cwd: Option<&Path>,
    timeout: Duration,
) -> CommandRun {
    let command_text = pi_command.command_display(args);
    let mut full_args = pi_command.args_prefix.clone();
    full_args.extend(args.iter().map(|arg| (*arg).to_string()));
    run_resolved_command(&pi_command.program, &full_args, command_text, cwd, timeout)
}

fn run_command(program: &str, args: &[&str], cwd: Option<&Path>, timeout: Duration) -> CommandRun {
    // Display the command as the operator would type it, but spawn the resolved
    // absolute path so a macOS app launched from Finder with a limited PATH can
    // still find Homebrew/npm/nvm tools (`gh`, `pi`, …). Inject the prompt-safe
    // startup PATH so automatic readiness checks never evaluate login-shell
    // profile code merely to connect a workspace.
    let command_text = display_command(program, args);
    if matches!(program, "git" | "gh") {
        match crate::managed_git_tools::select(program) {
            Ok(selected) => {
                let args = args
                    .iter()
                    .map(|arg| (*arg).to_string())
                    .collect::<Vec<_>>();
                let mut run =
                    run_resolved_command(&selected.path, &args, command_text, cwd, timeout);
                if args == ["--version"] {
                    run.stdout.push_str(&format!("\n{}", selected.diagnostic()));
                }
                return run;
            }
            Err(error) => {
                return CommandRun {
                    command: command_text,
                    exit_code: None,
                    stdout: String::new(),
                    stderr: error,
                    timed_out: false,
                    spawn_error: None,
                }
            }
        }
    }
    let resolved = crate::exec_env::resolved_path(program).unwrap_or_else(|| program.to_string());
    let args = args
        .iter()
        .map(|arg| (*arg).to_string())
        .collect::<Vec<_>>();
    run_resolved_command(&resolved, &args, command_text, cwd, timeout)
}

fn run_resolved_command(
    program: &str,
    args: &[String],
    command_text: String,
    cwd: Option<&Path>,
    timeout: Duration,
) -> CommandRun {
    let mut command = Command::new(program);
    let base_path = crate::exec_env::startup_safe_augmented_path();
    let path_result = if matches!(
        Path::new(program)
            .file_name()
            .and_then(|name| name.to_str()),
        Some("git" | "gh")
    ) {
        crate::managed_git_tools::child_path(&base_path)
    } else {
        Ok(base_path)
    };
    let child_path = match path_result {
        Ok(path) => path,
        Err(error) => {
            return CommandRun {
                command: command_text,
                exit_code: None,
                stdout: String::new(),
                stderr: error,
                timed_out: false,
                spawn_error: None,
            }
        }
    };
    command
        .args(args)
        .env("PATH", child_path)
        // Keep every setup check strictly non-interactive so it can never block
        // on (or raise) a credential prompt. The keychain ACL dialog itself is
        // an OS-level event, but these guards stop Git/GCM from initiating an
        // interactive credential flow during read-only checks.
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GCM_INTERACTIVE", "never")
        .stdin(Stdio::null())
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

    let stdout_reader = child.stdout.take().map(read_child_pipe);
    let stderr_reader = child.stderr.take().map(read_child_pipe);
    let start = Instant::now();

    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                return CommandRun {
                    command: command_text,
                    exit_code: status.code(),
                    stdout: join_child_pipe(stdout_reader),
                    stderr: join_child_pipe(stderr_reader),
                    timed_out: false,
                    spawn_error: None,
                };
            }
            Ok(None) if start.elapsed() < timeout => thread::sleep(Duration::from_millis(50)),
            Ok(None) => {
                let _ = child.kill();
                let output_status = child.wait().ok();
                return CommandRun {
                    command: command_text,
                    exit_code: output_status.as_ref().and_then(|status| status.code()),
                    stdout: join_child_pipe(stdout_reader),
                    stderr: join_child_pipe(stderr_reader),
                    timed_out: true,
                    spawn_error: None,
                };
            }
            Err(err) => {
                let _ = child.kill();
                return CommandRun {
                    command: command_text,
                    exit_code: None,
                    stdout: join_child_pipe(stdout_reader),
                    stderr: join_child_pipe(stderr_reader),
                    timed_out: false,
                    spawn_error: Some(err.to_string()),
                };
            }
        }
    }
}

fn read_child_pipe<T>(mut pipe: T) -> thread::JoinHandle<String>
where
    T: Read + Send + 'static,
{
    thread::spawn(move || {
        let mut bytes = Vec::new();
        let _ = pipe.read_to_end(&mut bytes);
        String::from_utf8_lossy(&bytes).to_string()
    })
}

fn join_child_pipe(handle: Option<thread::JoinHandle<String>>) -> String {
    handle
        .and_then(|handle| handle.join().ok())
        .unwrap_or_default()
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

fn run_rpc_models_check(
    pi_command: &pi_runtime::PiCommandSpec,
    selected_model: Option<&str>,
) -> RpcModelsRun {
    let args = [
        "--mode",
        "rpc",
        "--offline",
        "--no-context-files",
        "--no-extensions",
        "--no-skills",
        "--no-prompt-templates",
        "--no-themes",
        "--no-session",
    ];
    let command = pi_command.command_display(&args);
    let mut full_args = pi_command.args_prefix.clone();
    full_args.extend(args.iter().map(|arg| (*arg).to_string()));
    let mut child = match Command::new(&pi_command.program)
        .args(&full_args)
        .env("PI_OFFLINE", "1")
        .env("PATH", crate::exec_env::startup_safe_augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
    {
        Ok(child) => child,
        Err(err) => {
            return RpcModelsRun {
                command,
                success: false,
                output_summary: format!("failed to start command: {err}"),
                model_count: 0,
                selected_model_found: false,
            }
        }
    };

    if let Some(stdin) = child.stdin.as_mut() {
        if let Err(err) = stdin.write_all(b"{\"type\":\"get_available_models\"}\n") {
            let _ = child.kill();
            return RpcModelsRun {
                command,
                success: false,
                output_summary: format!("failed to write RPC readiness request: {err}"),
                model_count: 0,
                selected_model_found: false,
            };
        }
    }

    let Some(stdout) = child.stdout.take() else {
        let _ = child.kill();
        return RpcModelsRun {
            command,
            success: false,
            output_summary: "failed to capture Pi RPC stdout".to_string(),
            model_count: 0,
            selected_model_found: false,
        };
    };

    let (tx, rx) = mpsc::channel();
    thread::spawn(move || {
        let mut reader = BufReader::new(stdout);
        let mut line = String::new();
        let result = reader
            .read_line(&mut line)
            .map(|_| line)
            .map_err(|err| err.to_string());
        let _ = tx.send(result);
    });

    let line = match rx.recv_timeout(Duration::from_secs(7)) {
        Ok(Ok(line)) => line,
        Ok(Err(err)) => {
            let _ = child.kill();
            return RpcModelsRun {
                command,
                success: false,
                output_summary: format!("failed to read Pi RPC response: {err}"),
                model_count: 0,
                selected_model_found: false,
            };
        }
        Err(_) => {
            let _ = child.kill();
            return RpcModelsRun {
                command,
                success: false,
                output_summary: "Pi RPC readiness request timed out".to_string(),
                model_count: 0,
                selected_model_found: false,
            };
        }
    };

    let _ = child.kill();
    let _ = child.wait();

    match parse_rpc_models_response(&line, selected_model) {
        Ok((model_count, selected_model_found)) => RpcModelsRun {
            command,
            success: true,
            output_summary: format!("Pi RPC returned {model_count} available model(s)"),
            model_count,
            selected_model_found,
        },
        Err(err) => RpcModelsRun {
            command,
            success: false,
            output_summary: err,
            model_count: 0,
            selected_model_found: false,
        },
    }
}

fn parse_rpc_models_response(
    raw: &str,
    selected_model: Option<&str>,
) -> Result<(usize, bool), String> {
    let value: JsonValue = serde_json::from_str(raw.trim())
        .map_err(|err| format!("failed to parse Pi RPC response: {err}"))?;
    if value.get("success").and_then(|v| v.as_bool()) == Some(false) {
        return Err(value
            .get("error")
            .and_then(|v| v.as_str())
            .unwrap_or("Pi RPC returned success=false")
            .to_string());
    }
    let models = value
        .get("data")
        .and_then(|data| data.get("models"))
        .and_then(|models| models.as_array())
        .ok_or_else(|| "Pi RPC response did not include data.models".to_string())?;
    let selected_model_found = selected_model.is_some_and(|selected| {
        models.iter().any(|model| {
            let provider = model.get("provider").and_then(|value| value.as_str());
            let id = model.get("id").and_then(|value| value.as_str());
            matches!((provider, id), (Some(provider), Some(id)) if format!("{provider}/{id}") == selected)
        })
    });
    Ok((models.len(), selected_model_found))
}

fn pi_agent_dir_path() -> PathBuf {
    env::var("PI_CODING_AGENT_DIR")
        .map(PathBuf::from)
        .unwrap_or_else(|_| {
            env::var("HOME")
                .map(|home| Path::new(&home).join(".pi/agent"))
                .unwrap_or_else(|_| PathBuf::from(".pi/agent"))
        })
}

fn read_selected_model(settings_path: &Path) -> Option<String> {
    let content = std::fs::read_to_string(settings_path).ok()?;
    let settings: JsonValue = serde_json::from_str(&content).ok()?;
    let provider = settings.get("defaultProvider")?.as_str()?.trim();
    let model = settings.get("defaultModel")?.as_str()?.trim();
    if provider.is_empty() || model.is_empty() {
        None
    } else {
        Some(format!("{provider}/{model}"))
    }
}

/// Locate the `pi` binary using the shared resolver so setup checks and the
/// runtime Pi RPC launch agree on where Pi lives.
fn locate_pi_binary() -> crate::exec_env::ExecResolution {
    crate::exec_env::resolve_executable("pi")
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

struct NativePiReadiness {
    resource_dir: Option<PathBuf>,
}
impl pivan_application::readiness::PiReadinessProbes for NativePiReadiness {
    type Runtime = pi_runtime::PiCommandSpec;
    fn diagnostics(&self) -> pivan_domain::readiness::PiRuntimeDiagnostics {
        pi_runtime::diagnostics(self.resource_dir.as_deref())
    }
    fn agent_settings(&self) -> (String, Option<String>) {
        let agent_dir = pi_agent_dir_path();
        let selected = read_selected_model(&agent_dir.join("settings.json"));
        (agent_dir.display().to_string(), selected)
    }
    fn resolve(
        &self,
    ) -> Result<(Self::Runtime, pivan_domain::readiness::PiRuntimeIdentity), String> {
        let command = pi_runtime::resolve_pi_command(self.resource_dir.as_deref())?;
        let identity = pivan_domain::readiness::PiRuntimeIdentity {
            source: command.source.clone(),
            pi_path: command.pi_path.clone(),
        };
        Ok((command, identity))
    }
    fn version(&self, runtime: &Self::Runtime) -> CommandRun {
        run_pi_command(runtime, &["--version"], None, PI_VERSION_TIMEOUT)
    }
    fn models(&self, runtime: &Self::Runtime, selected: Option<&str>) -> RpcModelsRun {
        run_rpc_models_check(runtime, selected)
    }
    fn auth(&self, runtime: &Self::Runtime, target: PiAuthTarget) -> PrerequisiteCheckResult {
        pi_auth_check_status(runtime, target)
    }
}

struct NativePrerequisites<'a> {
    resource_dir: Option<&'a Path>,
    workspace_path: Option<&'a Path>,
}
impl pivan_application::readiness::PrerequisiteProbes for NativePrerequisites<'_> {
    fn github_ssh(&self) -> PrerequisiteCheckResult {
        check_github_ssh()
    }
    fn gh_auth(&self) -> PrerequisiteCheckResult {
        check_gh_auth()
    }
    fn git(&self) -> PrerequisiteCheckResult {
        check_git()
    }
    fn github_keychain(&self) -> PrerequisiteCheckResult {
        check_github_keychain()
    }
    fn gui_pi_runtime(&self) -> PrerequisiteCheckResult {
        check_gui_pi_runtime(self.resource_dir)
    }
    fn system_pi_cli(&self) -> PrerequisiteCheckResult {
        check_system_pi_cli()
    }
    fn python3(&self) -> PrerequisiteCheckResult {
        check_python3()
    }
    fn node(&self) -> PrerequisiteCheckResult {
        check_node()
    }
    fn npm(&self) -> PrerequisiteCheckResult {
        check_npm()
    }
    fn workspace_template_drift(&self) -> PrerequisiteCheckResult {
        check_workspace_template_drift(self.workspace_path)
    }
    fn harness_validation(&self) -> PrerequisiteCheckResult {
        check_harness_validation(self.workspace_path)
    }
}

#[cfg(test)]
mod readiness_tests;

#[cfg(test)]
mod tests {
    use super::*;
    use crate::test_support::{env_guard, HomeGuard};
    use std::ffi::OsString;
    use std::fs;

    struct PathGuard(Option<OsString>);
    impl PathGuard {
        fn set(value: &str) -> Self {
            let previous = env::var_os("PATH");
            env::set_var("PATH", value);
            Self(previous)
        }
    }
    impl Drop for PathGuard {
        fn drop(&mut self) {
            match &self.0 {
                Some(previous) => env::set_var("PATH", previous),
                None => env::remove_var("PATH"),
            }
        }
    }

    fn write_executable(path: &Path, body: &str) {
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
    fn test_github_ssh_authenticated_detects_github_success_message() {
        assert!(github_ssh_authenticated(
            "Hi user! You've successfully authenticated, but GitHub does not provide shell access."
        ));
        assert!(!github_ssh_authenticated(
            "git@github.com: Permission denied (publickey)."
        ));
    }

    fn ssh_run(output: &str, timed_out: bool) -> CommandRun {
        CommandRun {
            command: "ssh -T git@github.com".to_string(),
            exit_code: Some(255),
            stdout: String::new(),
            stderr: output.to_string(),
            timed_out,
            spawn_error: None,
        }
    }

    #[test]
    fn test_classify_github_ssh_authenticated() {
        let run = ssh_run(
            "Hi user! You've successfully authenticated, but GitHub does not provide shell access.",
            false,
        );
        assert_eq!(classify_github_ssh(&run), GithubSshState::Authenticated);
    }

    #[test]
    fn test_classify_github_ssh_not_authorized() {
        let run = ssh_run(
            "Warning: Permanently added 'github.com' (ED25519) to the list of known hosts.\ngit@github.com: Permission denied (publickey).",
            false,
        );
        assert_eq!(classify_github_ssh(&run), GithubSshState::NotAuthorized);
    }

    #[test]
    fn test_classify_github_ssh_network_states() {
        assert_eq!(
            classify_github_ssh(&ssh_run("", true)),
            GithubSshState::NetworkOrTimeout
        );
        assert_eq!(
            classify_github_ssh(&ssh_run(
                "ssh: Could not resolve hostname github.com",
                false
            )),
            GithubSshState::NetworkOrTimeout
        );
        assert_eq!(
            classify_github_ssh(&ssh_run(
                "ssh: connect to host github.com port 22: Operation timed out",
                false
            )),
            GithubSshState::NetworkOrTimeout
        );
    }

    #[test]
    fn test_classify_github_ssh_unknown_for_unrecognized_output() {
        assert_eq!(
            classify_github_ssh(&ssh_run("some unexpected ssh diagnostic", false)),
            GithubSshState::Unknown
        );
    }

    #[test]
    fn test_credential_helper_uses_keychain_detects_osxkeychain() {
        assert!(credential_helper_uses_keychain("osxkeychain"));
        assert!(credential_helper_uses_keychain(
            "osxkeychain\n!/opt/homebrew/bin/gh auth git-credential"
        ));
        assert!(!credential_helper_uses_keychain(""));
        assert!(!credential_helper_uses_keychain("store"));
    }

    #[test]
    fn test_summarize_credential_helper_reports_empty_and_configured() {
        assert_eq!(
            summarize_credential_helper("  \n "),
            "no credential.helper configured"
        );
        assert_eq!(
            summarize_credential_helper("osxkeychain\n"),
            "credential.helper: osxkeychain"
        );
    }

    fn prerequisite_for_transport(id: &str, title: &str, status: &str) -> PrerequisiteCheckResult {
        check_result(
            id,
            title,
            "warning",
            status,
            "transport fixture",
            None,
            None,
            None,
            None,
            true,
        )
    }

    #[test]
    fn test_check_github_access_accepts_either_transport() {
        let ssh_ready = prerequisite_for_transport("github-ssh", "GitHub SSH", "passed");
        let ssh_failed = prerequisite_for_transport("github-ssh", "GitHub SSH", "failed");
        let gh_ready = prerequisite_for_transport("gh-auth", "GitHub CLI", "passed");
        let gh_failed = prerequisite_for_transport("gh-auth", "GitHub CLI", "warning");

        let ssh_only = check_github_access(&ssh_ready, &gh_failed);
        assert_eq!(ssh_only.status, "passed");
        assert!(ssh_only
            .explanation
            .contains("SSH is ready; HTTPS/GitHub CLI auth is optional"));

        let https_only = check_github_access(&ssh_failed, &gh_ready);
        assert_eq!(https_only.status, "passed");
        assert!(https_only
            .explanation
            .contains("HTTPS/GitHub CLI auth is ready"));
    }

    #[test]
    fn test_run_github_auth_setup_git_requires_confirmation() {
        let err = match run_github_auth_setup_git(false) {
            Ok(_) => panic!("setup-git unexpectedly ran without confirmation"),
            Err(err) => err,
        };
        assert!(err.contains("explicit confirmation"));
    }

    #[test]
    fn test_check_github_access_fails_when_no_transport_is_ready() {
        let ssh_failed = prerequisite_for_transport("github-ssh", "GitHub SSH", "failed");
        let gh_failed = prerequisite_for_transport("gh-auth", "GitHub CLI", "warning");

        let access = check_github_access(&ssh_failed, &gh_failed);

        assert_eq!(access.id, "github-access");
        assert_eq!(access.severity, "required");
        assert_eq!(access.status, "failed");
        assert!(access.explanation.contains("at least one GitHub transport"));
    }

    #[cfg(unix)]
    #[test]
    fn managed_python_probe_is_read_only_exact_path_and_recovers() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let dir = tempfile::tempdir().unwrap();
        let program = dir.path().join("managed python");
        let path = program.to_str().unwrap();
        // Allow cold macOS fixture startup (measured at ~3.12s). Keep the
        // deliberately hanging case's short timeout and elapsed bound below;
        // production Python policy is unchanged.
        let probe = || check_managed_python(path, Duration::from_secs(5));
        let missing = probe();
        assert_eq!(missing.id, "python3");
        assert_eq!(missing.status, "failed");
        assert_eq!(missing.severity, "required");
        assert!(missing.retryable);
        assert!(missing.remediation_command.is_none());
        assert!(missing.explanation.contains("Install Pivan.pkg"));
        assert!(missing.explanation.contains("Retry checks"));
        assert!(missing.command.unwrap().contains(path));
        assert!(!program.exists());
        symlink(dir.path().join("absent"), &program).unwrap();
        assert_eq!(probe().status, "failed");
        std::fs::remove_file(&program).unwrap();
        std::fs::write(&program, "#!/bin/sh\nprintf 'Python 3.12.14\\n'\n").unwrap();
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o644)).unwrap();
        assert_eq!(probe().status, "failed");
        assert_eq!(
            std::fs::metadata(&program).unwrap().permissions().mode() & 0o777,
            0o644
        );
        std::fs::set_permissions(&program, std::fs::Permissions::from_mode(0o755)).unwrap();
        let healthy = probe();
        assert_eq!(healthy.status, "passed", "{:?}", healthy.output_summary);
        for body in [
            "printf 'Python 3.8.2\\n'",
            "printf 'Python 3.14.0\\n'",
            "printf 'Python 3.12.bad\\n'",
            "printf 'Python 3.12.14\\n'; exit 7",
        ] {
            let source = format!("#!/bin/sh\n{body}\n");
            std::fs::write(&program, &source).unwrap();
            assert_eq!(probe().status, "failed", "{body}");
            assert_eq!(std::fs::read_to_string(&program).unwrap(), source);
        }
        std::fs::write(&program, "#!/bin/sh\nexec /bin/sleep 10\n").unwrap();
        let start = Instant::now();
        let timed_out = check_managed_python(path, Duration::from_millis(500));
        assert_eq!(timed_out.status, "failed");
        assert!(timed_out.output_summary.unwrap().contains("timed out"));
        assert!(start.elapsed() < Duration::from_secs(2));
        std::fs::write(&program, "#!/bin/sh\nprintf 'Python 3.12.14\\n'\n").unwrap();
        assert_eq!(probe().status, "passed");
    }

    #[test]
    fn test_python_version_policy_requires_managed_3_12() {
        assert!(python_version_is_supported("Python 3.12.14\n"));
        for output in [
            "Python 3.8.2",
            "Python 3.9.0",
            "Python 3.14.0",
            "Python 4.12.0",
            "not a version",
            "Python 3.12",
            "Python 3.12.bad",
            "Python 3.12.1rc1",
            "Python 3.12.1.extra",
            "noise 3.12.1",
        ] {
            assert!(!python_version_is_supported(output), "{output}");
        }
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
    fn test_run_command_closes_stdin_for_non_interactive_checks() {
        let run = run_command(
            "python3",
            &[
                "-c",
                "import sys; data = sys.stdin.read(); print('stdin-eof' if data == '' else 'stdin-data')",
            ],
            None,
            Duration::from_secs(3),
        );

        assert!(run.success(), "{}", summarize_run(&run));
        assert_eq!(run.stdout.trim(), "stdin-eof");
    }

    #[test]
    fn test_shell_quote_preserves_simple_commands_and_quotes_spaces() {
        assert_eq!(shell_quote("git"), "git");
        assert_eq!(shell_quote("Pivan App.app"), "'Pivan App.app'");
    }

    #[test]
    fn test_parse_rpc_models_response_counts_models_and_matches_default() {
        let raw = r#"{
          "type":"response",
          "command":"get_available_models",
          "success":true,
          "data":{"models":[
            {"provider":"anthropic","id":"claude-sonnet-4"},
            {"provider":"openai","id":"gpt-5"}
          ]}
        }"#;

        assert_eq!(
            parse_rpc_models_response(raw, Some("openai/gpt-5")).unwrap(),
            (2, true)
        );
        assert_eq!(
            parse_rpc_models_response(raw, Some("google/gemini")).unwrap(),
            (2, false)
        );
    }

    #[test]
    fn test_parse_rpc_models_response_rejects_missing_models() {
        let err = parse_rpc_models_response(r#"{"success":true,"data":{}}"#, None).unwrap_err();
        assert!(err.contains("data.models"));
    }

    #[test]
    fn test_parse_pi_auth_check_result_accepts_expected_nonzero_statuses() {
        let not_ready = parse_pi_auth_check_result(
            r#"{"status":"not_ready","provider":"qwen-token-plan-individual","reason":"credentials_not_configured","authType":"api_key"}"#,
            Some(1),
        )
        .unwrap();
        assert_eq!(not_ready.status, PiAuthCheckStatus::NotReady);
        assert_eq!(not_ready.provider, "qwen-token-plan-individual");
        assert_eq!(
            not_ready.reason,
            Some(PiAuthReason::CredentialsNotConfigured)
        );
        assert_eq!(not_ready.auth_type, Some(PiAuthType::ApiKey));

        let invalid = parse_pi_auth_check_result(
            r#"{"status":"invalid","provider":"baseten","reason":"invalid_state"}"#,
            Some(2),
        )
        .unwrap();
        assert_eq!(invalid.status, PiAuthCheckStatus::Invalid);
        assert_eq!(invalid.provider, "baseten");
    }

    #[test]
    fn test_parse_pi_auth_check_result_rejects_secret_and_malformed_output() {
        let secret = parse_pi_auth_check_result(
            r#"{"status":"ready","provider":"openai","credentials":{"apiKey":"sk-test"}}"#,
            Some(0),
        )
        .unwrap_err();
        assert!(secret.contains("credential-bearing"));

        let unknown = parse_pi_auth_check_result(
            r#"{"status":"ready","provider":"openai","reason":"new_reason"}"#,
            Some(0),
        )
        .unwrap_err();
        assert!(unknown.contains("unsupported"));
    }

    #[test]
    fn test_pi_auth_check_mapping_uses_safe_json_no_refresh_command() {
        let ready = CommandRun {
            command: "pi auth check --model openai/gpt-5 --json --no-refresh".to_string(),
            exit_code: Some(0),
            stdout: r#"{"status":"ready","provider":"openai","authType":"api_key"}"#.to_string(),
            stderr: String::new(),
            timed_out: false,
            spawn_error: None,
        };
        let check = map_pi_auth_check_run(&ready);
        assert_eq!(check.id, "pi-auth");
        assert_eq!(check.status, "passed");
        assert!(check
            .command
            .as_deref()
            .unwrap()
            .contains("--json --no-refresh"));
        assert!(!check.command.as_deref().unwrap().contains("--credentials"));
        assert_eq!(
            check.output_summary.as_deref(),
            Some("status: ready; provider: openai; auth type: api_key")
        );

        let mismatch = CommandRun {
            exit_code: Some(2),
            ..ready
        };
        let check = map_pi_auth_check_run(&mismatch);
        assert_eq!(check.status, "warning");
        assert!(check
            .output_summary
            .as_deref()
            .unwrap_or_default()
            .contains("expected Some(0)"));
    }

    #[test]
    fn test_resolve_pi_auth_target_never_selects_first_catalog_item() {
        assert_eq!(
            resolve_pi_auth_target(&Some("openai/gpt-5".to_string()), true),
            Some(PiAuthTarget::Model("openai/gpt-5".to_string()))
        );
        assert_eq!(
            resolve_pi_auth_target(&Some("openai/missing".to_string()), false),
            None
        );
        assert_eq!(resolve_pi_auth_target(&None, false), None);
    }

    #[test]
    fn test_pi_readiness_outcome_requires_auth_ready_for_ready_status() {
        let auth_pending = check_result(
            "pi-auth",
            "Provider authentication",
            "warning",
            "pending",
            "not checked",
            None,
            None,
            None,
            None,
            true,
        );
        let auth_ready = PrerequisiteCheckResult {
            status: "passed".to_string(),
            ..auth_pending.clone()
        };

        assert_eq!(
            pi_readiness_outcome(2, &Some("openai/gpt-5".to_string()), true, &auth_pending).0,
            "degraded"
        );
        assert_eq!(
            pi_readiness_outcome(2, &Some("openai/gpt-5".to_string()), true, &auth_ready).0,
            "ready"
        );
    }

    #[test]
    fn test_read_selected_model_from_settings() {
        let temp = tempfile::tempdir().unwrap();
        let settings_path = temp.path().join("settings.json");
        std::fs::write(
            &settings_path,
            r#"{"defaultProvider":"anthropic","defaultModel":"claude-sonnet-4"}"#,
        )
        .unwrap();

        assert_eq!(
            read_selected_model(&settings_path),
            Some("anthropic/claude-sonnet-4".to_string())
        );
    }

    #[test]
    fn test_pi_model_remediations_copy_terminal_safe_commands() {
        let missing_models = pi_models_check(0);
        assert_eq!(missing_models.title, "Model catalog");
        assert_eq!(missing_models.remediation_command.as_deref(), Some("pi"));
        assert!(missing_models
            .explanation
            .contains("use Pi's `/login` flow"));
        assert!(missing_models
            .output_summary
            .as_deref()
            .unwrap_or_default()
            .contains("manual alternative"));

        let missing_default = default_model_check_status(&None, false);
        assert_eq!(missing_default.remediation_command.as_deref(), Some("pi"));
        assert!(missing_default
            .explanation
            .contains("use Pi's `/model` picker"));
        assert!(missing_default
            .output_summary
            .as_deref()
            .unwrap_or_default()
            .contains("manual alternative"));

        let mismatched_default =
            default_model_check_status(&Some("openai/missing".to_string()), false);
        assert_eq!(
            mismatched_default.remediation_command.as_deref(),
            Some("pi")
        );
        assert!(mismatched_default
            .explanation
            .contains("use Pi's `/model` picker"));
    }

    #[test]
    fn test_check_gh_auth_reports_known_location_with_limited_path() {
        if env::var("GITHUB_ACTIONS").is_ok() {
            return;
        }
        let _env = env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(home.path());
        let _path = PathGuard::set("/bin");
        write_executable(
            &home.path().join(".local/bin/gh"),
            r#"#!/bin/sh
case "$*" in
  "--version") echo "gh version 2.98.0" ;;
  "auth status --hostname github.com") echo "Logged in to github.com" ;;
  *) echo "unexpected gh args: $*" >&2; exit 2 ;;
esac
"#,
        );

        let result = check_gh_auth();

        assert_eq!(result.status, "passed");
        assert!(result.explanation.contains("outside the app's launch PATH"));
        assert!(result.output_summary.unwrap().contains(GH_OFF_PATH_NOTE));
    }
}
