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
    evaluate_managed_python, evaluate_node, pi_auth_check_from_parsed,
    pi_runtime_unavailable_check, summarize_found_command, summarize_run, CheckResultFields,
    CommandRun, PiAuthCheckResult, PiAuthTarget, RpcModelsRun, GH_DOCS_URL,
    GH_FOUND_OFF_PATH_EXPLANATION, GH_NOT_FOUND_SUMMARY, GH_OFF_PATH_NOTE, INSTALL_DOCS_URL,
    PI_CLI_DOCS_URL, PI_FOUND_OFF_PATH_EXPLANATION, PI_INSTALL_COMMAND, PI_NOT_FOUND_SUMMARY,
    PI_OFF_PATH_NOTE, PI_PROVIDERS_DOCS_URL, UNIFIED_INSTALLER_DOCS_URL,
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
        Ok(check_result(CheckResultFields {
            id: "gh-setup-git",
            title: "GitHub Git credential setup",
            severity: "warning",
            status: "passed",
            explanation: "GitHub CLI configured Git credential integration for authenticated HTTPS operations.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(&run)),
            remediation_command: None,
            docs_url: Some(GH_DOCS_URL),
            retryable: true,
        }))
    } else {
        Ok(check_result(CheckResultFields {
            id: "gh-setup-git",
            title: "GitHub Git credential setup",
            severity: "warning",
            status: "failed",
            explanation: "GitHub CLI could not configure Git credential integration. Run the terminal fallback after completing `gh auth login`, then retry checks.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(&run)),
            remediation_command: Some("gh auth login && gh auth setup-git"),
            docs_url: Some(GH_DOCS_URL),
            retryable: true,
        }))
    }
}

pub(crate) fn run_pi_readiness_check(resource_dir: Option<PathBuf>) -> PiReadinessReport {
    pivan_application::readiness::run_pi_readiness_check(&NativePiReadiness { resource_dir })
}

fn pi_auth_check_status(
    pi_command: &pi_runtime::PiCommandSpec,
    target: PiAuthTarget,
) -> PrerequisiteCheckResult {
    let PiAuthTarget::Model(model) = target;
    let args = ["auth", "check", "--model", &model, "--json", "--no-refresh"];
    let run = run_pi_command(pi_command, &args, None, PI_AUTH_CHECK_TIMEOUT);
    map_pi_auth_check_run(&run)
}

fn map_pi_auth_check_run(run: &CommandRun) -> PrerequisiteCheckResult {
    let command = Some(run.command.clone());
    if run.timed_out || run.spawn_error.is_some() {
        return check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "warning",
            explanation:
                "Pi auth readiness could not complete within the bounded non-interactive check.",
            command,
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        });
    }

    match parse_pi_auth_check_result(&run.stdout, run.exit_code) {
        Ok(parsed) => pi_auth_check_from_parsed(run, &parsed),
        Err(err) => check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "warning",
            explanation: "Pi auth readiness returned an unsupported or malformed structured response. Pivan discarded raw output and did not treat credentials as ready.",
            command,
            output_summary: Some(err),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        }),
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
        return check_result(CheckResultFields {
            id: "gh-auth",
            title: "GitHub CLI",
            severity: "warning",
            status: "warning",
            explanation: "GitHub CLI is used for PR and CI workflows. Install Pivan.pkg can install `gh` through an existing Homebrew setup, but `gh auth login` remains an interactive operator-owned step.",
            command: Some("which gh".to_string()),
            output_summary: Some(crate::managed_git_tools::select("gh").err().unwrap_or_else(|| GH_NOT_FOUND_SUMMARY.to_string())),
            remediation_command: Some("brew install gh && gh auth login && gh auth setup-git"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        });
    };

    let version = run_command("gh", &["--version"], None, Duration::from_secs(3));
    if !version.success() {
        return check_result(CheckResultFields {
            id: "gh-auth",
            title: "GitHub CLI",
            severity: "warning",
            status: "warning",
            explanation: "GitHub CLI was found, but the bounded version check failed. It is recommended for PR and CI workflows, but not required for the first useful Pivan session.",
            command: Some(version.command.clone()),
            output_summary: Some(summarize_found_command(
                &version,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            remediation_command: Some("brew install gh && gh auth login && gh auth setup-git"),
            docs_url: Some(GH_DOCS_URL),
            retryable: true,
        });
    }

    let mut auth = run_command(
        "gh",
        &["auth", "status", "--hostname", "github.com"],
        None,
        Duration::from_secs(5),
    );
    auth.stderr.push_str(&format!("\n{}", version.stdout));
    if auth.success() {
        check_result(CheckResultFields {
            id: "gh-auth",
            title: "GitHub CLI",
            severity: "warning",
            status: "passed",
            explanation: if path_only_known {
                GH_FOUND_OFF_PATH_EXPLANATION
            } else {
                "GitHub CLI is installed and authenticated for GitHub PR/CI workflows."
            },
            command: Some(auth.command.clone()),
            output_summary: Some(summarize_found_command(
                &auth,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            remediation_command: None,
            docs_url: Some(GH_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "gh-auth",
            title: "GitHub CLI",
            severity: "warning",
            status: "warning",
            explanation: if path_only_known {
                "GitHub CLI is installed outside the app launch PATH, but it is not authenticated. PR/CI actions may need terminal setup later."
            } else {
                "GitHub CLI is installed but not authenticated. PR/CI actions may need terminal setup later."
            },
            command: Some(auth.command.clone()),
            output_summary: Some(summarize_found_command(
                &auth,
                &gh_path,
                path_only_known,
                GH_OFF_PATH_NOTE,
            )),
            remediation_command: Some("gh auth login && gh auth setup-git"),
            docs_url: Some(GH_DOCS_URL),
            retryable: true,
        })
    }
}

fn check_gui_pi_runtime(resource_dir: Option<&Path>) -> PrerequisiteCheckResult {
    let diagnostics = pi_runtime::diagnostics(resource_dir);
    match pi_runtime::resolve_pi_command(resource_dir) {
        Ok(command) => check_result(CheckResultFields {
            id: "pi-runtime",
            title: "GUI Pi runtime",
            severity: "required",
            status: "passed",
            explanation: if command.source == "bundled" {
                "GUI RPC sessions will use the bundled pinned Pi CLI by default and execute it with Pivan's bundled Node."
            } else {
                "GUI RPC sessions are using the explicit system-Pi override for development/testing."
            },
            command: Some(command.command_display(&["--version"])),
            output_summary: Some(format!(
                "active source: {}; bundled: {} at {}; system: {}; node: {}",
                command.source,
                diagnostics.bundled.status,
                diagnostics.bundled.path.as_deref().unwrap_or("not found"),
                diagnostics.system.path.as_deref().unwrap_or("not found"),
                diagnostics.node.path.as_deref().unwrap_or("not found"),
            )),
            remediation_command: None,
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        }),
        Err(error) => pi_runtime_unavailable_check(&diagnostics, &error),
    }
}

fn check_system_pi_cli() -> PrerequisiteCheckResult {
    let resolution = locate_pi_binary();
    let path_only_known = matches!(resolution, ExecResolution::KnownLocation(_));
    let Some(pi_path) = resolution.path().map(str::to_string) else {
        return check_result(CheckResultFields {
            id: "system-pi-cli",
            title: "System Pi CLI",
            severity: "warning",
            status: "warning",
            explanation: "System Pi is optional for GUI RPC because Pivan uses bundled Pi by default. Install or expose system Pi only for Terminal convenience or PIVAN_PI_RPC_SOURCE=system development/testing.",
            command: Some("which pi".to_string()),
            output_summary: Some(PI_NOT_FOUND_SUMMARY.to_string()),
            remediation_command: Some(PI_INSTALL_COMMAND),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        });
    };

    let run = run_command(&pi_path, &["--version"], None, PI_VERSION_TIMEOUT);
    if run.success() {
        check_result(CheckResultFields {
            id: "system-pi-cli",
            title: "System Pi CLI",
            severity: "warning",
            status: "passed",
            explanation: if path_only_known {
                PI_FOUND_OFF_PATH_EXPLANATION
            } else {
                "System Pi CLI is available for Terminal convenience and explicit PIVAN_PI_RPC_SOURCE=system testing."
            },
            command: Some(run.command.clone()),
            output_summary: Some(summarize_found_command(
                &run,
                &pi_path,
                path_only_known,
                PI_OFF_PATH_NOTE,
            )),
            remediation_command: None,
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "system-pi-cli",
            title: "System Pi CLI",
            severity: "warning",
            status: "warning",
            explanation: "System Pi was found but did not return a version within the bounded check; bundled Pi remains the GUI RPC default.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(&run)),
            remediation_command: Some(PI_INSTALL_COMMAND),
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    }
}

fn check_python3() -> PrerequisiteCheckResult {
    check_managed_python(INSTALLED_HARNESS_PYTHON, Some(Duration::from_secs(3)))
}

fn check_managed_python(program: &str, timeout: Option<Duration>) -> PrerequisiteCheckResult {
    let run = run_resolved_command(
        program,
        &["--version".to_string()],
        display_command(program, &["--version"]),
        None,
        timeout,
    );
    evaluate_managed_python(program, &run)
}

fn check_node(resource_dir: Option<&Path>) -> PrerequisiteCheckResult {
    let run = match pi_runtime::bundled_node_executable(resource_dir) {
        Ok(path) => {
            let program = path.to_string_lossy().to_string();
            run_resolved_command(
                &program,
                &["--version".to_string()],
                display_command(&program, &["--version"]),
                None,
                Some(Duration::from_secs(3)),
            )
        }
        Err(error) => CommandRun {
            command: "bundled node --version".to_string(),
            exit_code: None,
            stdout: String::new(),
            stderr: error,
            timed_out: false,
            spawn_error: None,
        },
    };
    evaluate_node(&run)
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

fn check_workspace_template_drift(workspace_path: Option<&Path>) -> PrerequisiteCheckResult {
    let Some(workspace_path) = workspace_path else {
        return check_result(CheckResultFields {
            id: "workspace-template",
            title: "Workspace template drift",
            severity: "warning",
            status: "pending",
            explanation:
                "Pivan has not selected a workspace yet, so template drift cannot be checked.",
            command: None,
            output_summary: None,
            remediation_command: None,
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        });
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
        return check_result(CheckResultFields {
            id: "workspace-template",
            title: "Workspace template drift",
            severity: "warning",
            status: "warning",
            explanation: "The selected workspace differs from Pivan's app-maintained scaffold for template-owned harness files. This is a non-blocking warning; review the listed files before relying on old workspace helpers.",
            command: None,
            output_summary: Some(format!(
                "checked {} template-owned harness file(s); {}; {}",
                report.checked_required_file_count,
                parts.join("; "),
                extra_summary
            )),
            remediation_command: Some("Update the workspace harness files from the current Pivan scaffold or app release notes if the warning is unexpected"),
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        });
    }

    check_result(CheckResultFields {
        id: "workspace-template",
        title: "Workspace template drift",
        severity: "warning",
        status: "passed",
        explanation: "Template-owned harness files in the selected workspace match Pivan's app-maintained scaffold baseline. Workspace-side extra files are ignored as informational.",
        command: None,
        output_summary: Some(format!(
            "checked {} template-owned harness file(s); {}",
            report.checked_required_file_count, extra_summary
        )),
        remediation_command: None,
        docs_url: Some(INSTALL_DOCS_URL),
        retryable: true,
    })
}

fn check_harness_validation(workspace_path: Option<&Path>) -> PrerequisiteCheckResult {
    let Some(workspace_path) = workspace_path else {
        return check_result(CheckResultFields {
            id: "harness-validation",
            title: "Harness validation",
            severity: "required",
            status: "pending",
            explanation: "Connect or validate a Pivan workspace before running harness validation.",
            command: None,
            output_summary: None,
            remediation_command: Some(
                "Select an existing pivan-workspace folder or confirm the workspace clone flow",
            ),
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        });
    };

    let Some(harness_path) =
        crate::app_operations::executable(workspace_path).map(|path| path.display().to_string())
    else {
        return check_result(CheckResultFields {
            id: "harness-validation",
            title: "Harness validation",
            severity: "required",
            status: "failed",
            explanation: "The installed Pivan harness CLI was not found. Reinstall a compatible Install Pivan.pkg before using workspace lifecycle operations.",
            command: Some("pivan-harness --version".to_string()),
            output_summary: Some("pivan-harness not found on PATH or in known install locations".to_string()),
            remediation_command: Some("Reinstall the current Pivan unified installer PKG"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        });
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
        check_result(CheckResultFields {
            id: "harness-validation",
            title: "Harness validation",
            severity: "required",
            status: "passed",
            explanation: "The selected Pivan workspace passed the Pivan harness validation script.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(&run)),
            remediation_command: None,
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "harness-validation",
            title: "Harness validation",
            severity: "required",
            status: "failed",
            explanation:
                "Pivan harness validation failed. Fix the reported workspace issue, then retry.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(&run)),
            remediation_command: Some("pivan-harness validate-harness"),
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        })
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
    run_resolved_command(
        &pi_command.program,
        &full_args,
        command_text,
        cwd,
        Some(timeout),
    )
}

fn run_command(program: &str, args: &[&str], cwd: Option<&Path>, timeout: Duration) -> CommandRun {
    let command_text = display_command(program, args);
    if matches!(program, "git" | "gh") {
        match crate::managed_git_tools::select(program) {
            Ok(selected) => {
                let args = args
                    .iter()
                    .map(|arg| (*arg).to_string())
                    .collect::<Vec<_>>();
                let mut run =
                    run_resolved_command(&selected.path, &args, command_text, cwd, Some(timeout));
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
    run_resolved_command(&resolved, &args, command_text, cwd, Some(timeout))
}

fn run_resolved_command(
    program: &str,
    args: &[String],
    command_text: String,
    cwd: Option<&Path>,
    timeout: Option<Duration>,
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
        let status = if timeout.is_some() {
            child.try_wait()
        } else {
            child.wait().map(Some)
        };
        match status {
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
            Ok(None) if timeout.is_some_and(|timeout| start.elapsed() < timeout) => {
                thread::sleep(Duration::from_millis(50));
            }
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
        check_node(self.resource_dir)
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
mod tests;
