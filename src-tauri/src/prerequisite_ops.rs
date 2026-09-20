use crate::{exec_env::ExecResolution, pi_runtime, workspace_ops};
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::env;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::thread;
use std::time::{Duration, Instant};

const INSTALL_DOCS_URL: &str =
    "https://github.com/OWNER/pivan-workspace/blob/main/docs/install-new-machine.md";
const GITHUB_SSH_DOCS_URL: &str =
    "https://docs.github.com/en/authentication/connecting-to-github-with-ssh";
const GITHUB_KEYCHAIN_DOCS_URL: &str =
    "https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git";
const GH_DOCS_URL: &str = "https://cli.github.com/manual/gh_auth_login";
const PI_CLI_DOCS_URL: &str = "https://pi.dev/docs/latest#quick-start";
const PI_PROVIDERS_DOCS_URL: &str = "https://pi.dev/docs/latest/providers";
const PI_SETTINGS_DOCS_URL: &str = "https://pi.dev/docs/latest/settings";
const UNIFIED_INSTALLER_DOCS_URL: &str =
    "https://github.com/eye1/pivan#new-machine-install-with-pivan-workspace";

/// Canonical manual Pi install command for Terminal remediation.
const PI_INSTALL_COMMAND: &str = "curl -fsSL https://pi.dev/install.sh | sh";
const PI_NOT_FOUND_SUMMARY: &str =
    "pi not found on the app PATH or as a normal Terminal command for the console user";
const PI_FOUND_OFF_PATH_EXPLANATION: &str =
    "Pi CLI is installed and versioned. Pivan found it outside the app's launch PATH and will use that location, but Terminal should also be able to run `pi`.";
const PI_OFF_PATH_NOTE: &str = "\n(resolved via a known install location; Pivan will still use it, but verify `pi` in a new Terminal if this was not installed by Install Pivan.pkg)";
const GH_NOT_FOUND_SUMMARY: &str =
    "gh not found on the app PATH or in known Homebrew/npm/nvm install locations";
const GH_FOUND_OFF_PATH_EXPLANATION: &str =
    "GitHub CLI is installed. Pivan found it outside the app's launch PATH and will use that location for PR/CI monitoring.";
const GH_OFF_PATH_NOTE: &str = "\n(resolved via a known install location; not on the app launch PATH — Pivan will still use it for PR/CI monitoring)";
const PI_VERSION_TIMEOUT: Duration = Duration::from_secs(15);
const PI_AUTH_CHECK_TIMEOUT: Duration = Duration::from_secs(7);
const PI_AUTH_OUTPUT_LIMIT_BYTES: usize = 16 * 1024;
const MIN_BUNDLED_PI_NODE_VERSION: (u64, u64, u64) = (22, 19, 0);
use crate::harness_runtime::{INSTALLED_HARNESS_PYTHON, REQUIRED_PYTHON_VERSION};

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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiReadinessReport {
    status: String,
    summary: String,
    pi_path: Option<String>,
    version: Option<String>,
    selected_model: Option<String>,
    model_count: usize,
    agent_dir: String,
    smoke_command: Option<String>,
    active_pi_source: String,
    bundled_pi_path: Option<String>,
    bundled_pi_version: Option<String>,
    system_pi_path: Option<String>,
    system_pi_version: Option<String>,
    node_path: Option<String>,
    node_version: Option<String>,
    npm_runtime_role: String,
    checks: Vec<PrerequisiteCheckResult>,
    setup_log: Vec<String>,
}

struct CommandRun {
    command: String,
    exit_code: Option<i32>,
    stdout: String,
    stderr: String,
    timed_out: bool,
    spawn_error: Option<String>,
}

#[allow(dead_code)]
#[derive(Debug, Clone, PartialEq, Eq)]
enum PiAuthTarget {
    Model(String),
    Provider(String),
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PiAuthCheckStatus {
    Ready,
    NotReady,
    Invalid,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PiAuthReason {
    ProviderNotFound,
    CredentialsNotConfigured,
    CredentialNotAvailable,
    InvalidState,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
enum PiAuthType {
    ApiKey,
    Oauth,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct PiAuthCheckResult {
    status: PiAuthCheckStatus,
    provider: String,
    reason: Option<PiAuthReason>,
    auth_type: Option<PiAuthType>,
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

fn summarize_found_command(
    run: &CommandRun,
    resolved_path: &str,
    path_only_known: bool,
    off_path_note: &str,
) -> String {
    format!(
        "{}\nfound at {}{}",
        summarize_run(run),
        resolved_path,
        if path_only_known { off_path_note } else { "" }
    )
}

pub(crate) fn run_prerequisite_checks(
    resource_dir: Option<PathBuf>,
    workspace_path: Option<String>,
) -> PrerequisiteCheckReport {
    let workspace_path = workspace_path
        .filter(|path| !path.trim().is_empty())
        .map(|path| expand_home_path(&path));

    let github_ssh = check_github_ssh();
    let gh_auth = check_gh_auth();
    let github_access = check_github_access(&github_ssh, &gh_auth);

    let checks = vec![
        check_git(),
        github_access,
        github_ssh,
        check_github_keychain(),
        gh_auth,
        check_gui_pi_runtime(resource_dir.as_deref()),
        check_system_pi_cli(),
        check_python3(),
        check_node(),
        check_npm(),
        check_workspace_template_drift(workspace_path.as_deref()),
        check_harness_validation(workspace_path.as_deref()),
    ];

    let setup_log = build_setup_log(&checks);

    PrerequisiteCheckReport { checks, setup_log }
}

pub(crate) fn run_github_auth_setup_git(
    confirmed: bool,
) -> Result<PrerequisiteCheckResult, String> {
    if !confirmed {
        return Err("GitHub setup-git requires explicit confirmation before changing Git credential configuration".to_string());
    }
    let run = run_command("gh", &["auth", "setup-git"], None, Duration::from_secs(10));
    if run.success() {
        Ok(result!(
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
        Ok(result!(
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
    let runtime_diagnostics = pi_runtime::diagnostics(resource_dir.as_deref());
    let agent_dir = pi_agent_dir_path();
    let agent_dir_text = agent_dir.display().to_string();
    let settings_path = agent_dir.join("settings.json");
    let selected_model = read_selected_model(&settings_path);
    let mut checks = Vec::new();

    let pi_command = match pi_runtime::resolve_pi_command(resource_dir.as_deref()) {
        Ok(command) => command,
        Err(error) => {
            checks.push(pi_runtime_unavailable_check(&runtime_diagnostics, &error));
            return build_pi_readiness_report(
                ("missing".to_string(), error, None),
                None,
                None,
                selected_model,
                0,
                &agent_dir_text,
                &runtime_diagnostics,
                checks,
            );
        }
    };

    let version_args = ["--version"];
    let version_run = run_pi_command(&pi_command, &version_args, None, PI_VERSION_TIMEOUT);
    let version = version_run
        .success()
        .then(|| version_run.stdout.trim().to_string())
        .filter(|value| !value.is_empty());
    checks.push(pi_runtime_version_check(
        &version_run,
        &pi_command,
        &runtime_diagnostics,
    ));

    if !version_run.success() {
        return build_pi_readiness_report(
            (
                "unknown".to_string(),
                "Pi was found, but the CLI version check failed.".to_string(),
                None,
            ),
            Some(pi_command.pi_path.clone()),
            version,
            selected_model,
            0,
            &agent_dir_text,
            &runtime_diagnostics,
            checks,
        );
    }

    let rpc = run_rpc_models_check(&pi_command, selected_model.as_deref());
    checks.push(pi_rpc_check(&rpc));

    if !rpc.success {
        return build_pi_readiness_report(
            (
                "rpc-failed".to_string(),
                "Pi is installed, but RPC startup/readiness failed.".to_string(),
                None,
            ),
            Some(pi_command.pi_path.clone()),
            version,
            selected_model,
            0,
            &agent_dir_text,
            &runtime_diagnostics,
            checks,
        );
    }

    checks.push(pi_models_check(rpc.model_count));
    checks.push(default_model_check_status(
        &selected_model,
        rpc.selected_model_found,
    ));
    let auth_target = resolve_pi_auth_target(&selected_model, rpc.selected_model_found);
    let auth_check = pi_auth_check_status(&pi_command, auth_target);
    checks.push(auth_check.clone());

    let outcome = pi_readiness_outcome(
        rpc.model_count,
        &selected_model,
        rpc.selected_model_found,
        &auth_check,
    );
    build_pi_readiness_report(
        outcome,
        Some(pi_command.pi_path.clone()),
        version,
        selected_model,
        rpc.model_count,
        &agent_dir_text,
        &runtime_diagnostics,
        checks,
    )
}

/// Assemble a `PiReadinessReport` from the collected checks, deriving the
/// `setup_log` so every return path (early failure or final ready state) uses
/// one constructor. `outcome` carries the `(status, summary, smoke_command)`
/// triple decided by the caller.
#[allow(clippy::too_many_arguments)]
fn build_pi_readiness_report(
    outcome: (String, String, Option<String>),
    pi_path: Option<String>,
    version: Option<String>,
    selected_model: Option<String>,
    model_count: usize,
    agent_dir: &str,
    runtime_diagnostics: &pi_runtime::PiRuntimeDiagnostics,
    checks: Vec<PrerequisiteCheckResult>,
) -> PiReadinessReport {
    let (status, summary, smoke_command) = outcome;
    let setup_log = build_setup_log(&checks);
    PiReadinessReport {
        status,
        summary,
        pi_path,
        version,
        selected_model,
        model_count,
        agent_dir: agent_dir.to_string(),
        smoke_command,
        active_pi_source: runtime_diagnostics.active_source.clone(),
        bundled_pi_path: runtime_diagnostics.bundled.path.clone(),
        bundled_pi_version: runtime_diagnostics.bundled.version.clone(),
        system_pi_path: runtime_diagnostics.system.path.clone(),
        system_pi_version: runtime_diagnostics.system.version.clone(),
        node_path: runtime_diagnostics.node.path.clone(),
        node_version: runtime_diagnostics.node.version.clone(),
        npm_runtime_role: runtime_diagnostics.npm_role.clone(),
        checks,
        setup_log,
    }
}

fn pi_runtime_unavailable_check(
    runtime: &pi_runtime::PiRuntimeDiagnostics,
    error: &str,
) -> PrerequisiteCheckResult {
    result!(
        "pi-runtime",
        "Pi runtime",
        "required",
        "failed",
        "Pivan starts GUI AI sessions with bundled Pi by default and executes it with external Node; set PIVAN_PI_RPC_SOURCE=system only for deliberate development/testing.",
        Some("resolve bundled Pi + external node".to_string()),
        Some(format!(
            "active source: {}; bundled: {}; node: {}; system: {}; error: {error}",
            runtime.active_source,
            runtime.bundled.status,
            runtime.node.status,
            runtime.system.status,
        )),
        Some("Install Node.js or reinstall/rebuild Pivan so the bundled Pi resource is present"),
        Some(UNIFIED_INSTALLER_DOCS_URL),
        true,
    )
}

fn pi_runtime_version_check(
    version_run: &CommandRun,
    pi_command: &pi_runtime::PiCommandSpec,
    runtime: &pi_runtime::PiRuntimeDiagnostics,
) -> PrerequisiteCheckResult {
    if version_run.success() {
        result!(
            "pi-runtime",
            "Pi runtime",
            "required",
            "passed",
            if pi_command.source == "bundled" {
                "GUI RPC sessions use the bundled pinned Pi CLI by default, executed with external Node. System Pi remains available only through PIVAN_PI_RPC_SOURCE=system."
            } else {
                "System Pi override is active for GUI RPC sessions through PIVAN_PI_RPC_SOURCE=system."
            },
            Some(version_run.command.clone()),
            Some(format!(
                "{}\nactive source: {}\npi path: {}\nnode: {}\nsystem pi: {}\nnpm role: {}",
                summarize_run(version_run),
                pi_command.source,
                pi_command.pi_path,
                runtime.node.path.as_deref().unwrap_or("not found"),
                runtime.system.path.as_deref().unwrap_or("not found"),
                runtime.npm_role,
            )),
            None,
            Some(PI_CLI_DOCS_URL),
            true,
        )
    } else {
        result!(
            "pi-runtime",
            "Pi runtime",
            "required",
            "failed",
            "The active Pi runtime was found, but it did not return a version within the bounded check.",
            Some(version_run.command.clone()),
            Some(summarize_run(version_run)),
            Some("Reinstall/rebuild Pivan or set PIVAN_PI_RPC_SOURCE=system for development testing with a known-good system Pi"),
            Some(PI_CLI_DOCS_URL),
            true,
        )
    }
}

fn pi_rpc_check(rpc: &RpcModelsRun) -> PrerequisiteCheckResult {
    if rpc.success {
        result!(
            "pi-rpc",
            "Pi RPC",
            "required",
            "passed",
            "Pi RPC answered a bounded `get_available_models` request without loading project resources.",
            Some(rpc.command.clone()),
            Some(rpc.output_summary.clone()),
            None,
            Some(PI_CLI_DOCS_URL),
            true,
        )
    } else {
        result!(
            "pi-rpc",
            "Pi RPC",
            "required",
            "failed",
            "Pi was found, but `pi --mode rpc` could not answer the readiness request.",
            Some(rpc.command.clone()),
            Some(rpc.output_summary.clone()),
            Some("pi --mode rpc"),
            Some(PI_CLI_DOCS_URL),
            true,
        )
    }
}

fn pi_models_check(model_count: usize) -> PrerequisiteCheckResult {
    if model_count > 0 {
        result!(
            "pi-models",
            "Model catalog",
            "required",
            "passed",
            "Pi returned model catalog entries. Catalog availability is separate from provider credential readiness.",
            Some("get_available_models".to_string()),
            Some(format!("{} available model(s); authentication checked separately", model_count)),
            None,
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        )
    } else {
        result!(
            "pi-models",
            "Model catalog",
            "required",
            "failed",
            "Pi RPC started, but no available models were returned. In Terminal run `pi`, then use Pi's `/login` flow or configure API-key/provider settings before starting Pivan AI work.",
            Some("get_available_models".to_string()),
            Some("0 available models; manual alternatives: configure API-key env vars or ~/.pi/agent/models.json".to_string()),
            Some("pi"),
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        )
    }
}

fn resolve_pi_auth_target(
    selected_model: &Option<String>,
    selected_model_found: bool,
) -> Option<PiAuthTarget> {
    selected_model
        .as_ref()
        .filter(|_| selected_model_found)
        .map(|model| PiAuthTarget::Model(model.clone()))
}

fn pi_auth_check_status(
    pi_command: &pi_runtime::PiCommandSpec,
    target: Option<PiAuthTarget>,
) -> PrerequisiteCheckResult {
    let Some(target) = target else {
        return result!(
            "pi-auth",
            "Provider authentication",
            "warning",
            "pending",
            "Provider authentication was not checked because no configured provider/model target was unambiguously present in the model catalog. Pivan will not infer credentials from catalog size.",
            None,
            Some("no auth-check target selected; configure a default Pi model/provider to enable local credential readiness diagnostics".to_string()),
            Some("pi"),
            Some(PI_SETTINGS_DOCS_URL),
            true,
        );
    };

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
        return result!(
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
        Err(err) => result!(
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

fn pi_auth_check_from_parsed(
    run: &CommandRun,
    parsed: &PiAuthCheckResult,
) -> PrerequisiteCheckResult {
    let expected_exit = match parsed.status {
        PiAuthCheckStatus::Ready => Some(0),
        PiAuthCheckStatus::NotReady => Some(1),
        PiAuthCheckStatus::Invalid => Some(2),
    };
    let details = safe_pi_auth_summary(parsed);
    if run.exit_code != expected_exit {
        return result!(
            "pi-auth",
            "Provider authentication",
            "warning",
            "warning",
            "Pi auth readiness returned a structured status with an unexpected exit code. Pivan kept the safe status facts but did not treat credentials as ready.",
            Some(run.command.clone()),
            Some(format!("{details}; exit code {:?}, expected {:?}", run.exit_code, expected_exit)),
            Some("pi"),
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        );
    }

    match parsed.status {
        PiAuthCheckStatus::Ready => result!(
            "pi-auth",
            "Provider authentication",
            "warning",
            "passed",
            "Pi reports local provider credentials are configured and resolvable without refresh. This does not perform a provider network request.",
            Some(run.command.clone()),
            Some(details),
            None,
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        ),
        PiAuthCheckStatus::NotReady => result!(
            "pi-auth",
            "Provider authentication",
            "warning",
            "warning",
            "Pi reports the selected provider/model is not locally credential-ready. Use Pi-owned setup in Terminal; Pivan did not read, display, or refresh credentials.",
            Some(run.command.clone()),
            Some(details),
            Some("pi"),
            Some(PI_PROVIDERS_DOCS_URL),
            true,
        ),
        PiAuthCheckStatus::Invalid => result!(
            "pi-auth",
            "Provider authentication",
            "warning",
            "warning",
            "Pi reports the selected provider/model auth state is invalid. Use Pi-owned setup in Terminal; Pivan did not read, display, or refresh credentials.",
            Some(run.command.clone()),
            Some(details),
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

fn safe_pi_auth_summary(parsed: &PiAuthCheckResult) -> String {
    let status = match parsed.status {
        PiAuthCheckStatus::Ready => "ready",
        PiAuthCheckStatus::NotReady => "not_ready",
        PiAuthCheckStatus::Invalid => "invalid",
    };
    let mut parts = vec![
        format!("status: {status}"),
        format!("provider: {}", parsed.provider),
    ];
    if let Some(reason) = &parsed.reason {
        parts.push(format!("reason: {}", pi_auth_reason_text(reason)));
    }
    if let Some(auth_type) = &parsed.auth_type {
        parts.push(format!("auth type: {}", pi_auth_type_text(auth_type)));
    }
    parts.join("; ")
}

fn pi_auth_reason_text(reason: &PiAuthReason) -> &'static str {
    match reason {
        PiAuthReason::ProviderNotFound => "provider_not_found",
        PiAuthReason::CredentialsNotConfigured => "credentials_not_configured",
        PiAuthReason::CredentialNotAvailable => "credential_not_available",
        PiAuthReason::InvalidState => "invalid_state",
    }
}

fn pi_auth_type_text(auth_type: &PiAuthType) -> &'static str {
    match auth_type {
        PiAuthType::ApiKey => "api_key",
        PiAuthType::Oauth => "oauth",
    }
}

fn display_exit_code(exit_code: Option<i32>) -> String {
    exit_code
        .map(|code| code.to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

/// Map the final rpc/models/selected-model/auth state to the readiness status,
/// summary, and optional smoke command.
fn pi_readiness_outcome(
    model_count: usize,
    selected_model: &Option<String>,
    selected_model_found: bool,
    auth_check: &PrerequisiteCheckResult,
) -> (String, String, Option<String>) {
    if model_count == 0 {
        (
            "no-model".to_string(),
            "Pi RPC works, but no model catalog entries are visible yet.".to_string(),
            None,
        )
    } else if selected_model.is_some() && !selected_model_found {
        (
            "degraded".to_string(),
            "Pi has available models, but the configured default model was not returned; provider authentication was not checked for a guessed target."
                .to_string(),
            Some(non_mutating_smoke_command()),
        )
    } else if auth_check.status == "passed" {
        (
            "ready".to_string(),
            "Pi runtime, RPC, model catalog, and local provider authentication checks are ready for Pivan AI sessions.".to_string(),
            Some(non_mutating_smoke_command()),
        )
    } else {
        (
            "degraded".to_string(),
            "Pi runtime and model catalog are available, but provider authentication is not confirmed. Startup can continue while Pi-owned credential setup remains operator-managed."
                .to_string(),
            Some(non_mutating_smoke_command()),
        )
    }
}

fn check_git() -> PrerequisiteCheckResult {
    let run = run_command("git", &["--version"], None, Duration::from_secs(3));
    if run.success() {
        result!(
            "git",
            "Git",
            "required",
            "passed",
            "Git is available for cloning and syncing the Pivan workspace.",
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
            "Compatible Git is required to clone and sync the workspace. Repair Install Pivan.pkg to restore the managed Homebrew-backed entrypoint.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("/Library/Pivan/prerequisites/pivan_prereq_setup.sh --install"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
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

    match classify_github_ssh(&run) {
        GithubSshState::Authenticated => result!(
            "github-ssh",
            "GitHub SSH",
            "warning",
            "passed",
            "GitHub SSH authentication is ready for SSH git clone/push operations. SSH remains Pivan's default clone transport.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(GITHUB_SSH_DOCS_URL),
            true,
        ),
        GithubSshState::NotAuthorized => result!(
            "github-ssh",
            "GitHub SSH",
            "warning",
            "failed",
            "GitHub answered over SSH, but your SSH key is not authorized yet (\"Permission denied (publickey)\"). Add your SSH public key to use the default SSH clone path, or use the HTTPS/GitHub CLI path if it is ready. Pivan never changes your SSH keys for you.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("pbcopy < ~/.ssh/id_ed25519.pub  # then add it at https://github.com/settings/ssh/new"),
            Some(GITHUB_SSH_DOCS_URL),
            true,
        ),
        GithubSshState::NetworkOrTimeout => result!(
            "github-ssh",
            "GitHub SSH",
            "warning",
            "failed",
            "Couldn't reach github.com over SSH (timed out or network error). SSH clone/push may not work until the network allows port 22, but HTTPS/GitHub CLI access can still satisfy Pivan startup readiness when available. The check is non-interactive and never prompts.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("ssh -T git@github.com"),
            Some(GITHUB_SSH_DOCS_URL),
            true,
        ),
        GithubSshState::Unknown => result!(
            "github-ssh",
            "GitHub SSH",
            "warning",
            "failed",
            "GitHub SSH access could not be verified. SSH remains the default clone path, but HTTPS/GitHub CLI access can also satisfy Pivan startup readiness when available. The check is non-interactive and fails instead of prompting. Review the command output, then retry.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("ssh -T git@github.com"),
            Some(GITHUB_SSH_DOCS_URL),
            true,
        ),
    }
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

    if credential_helper_uses_keychain(&helper_text) {
        result!(
            "github-keychain",
            "GitHub keychain access",
            "warning",
            "passed",
            "Your Git stores github.com credentials in the macOS keychain. The first time Git accesses github.com over HTTPS, macOS may ask: \"git-credential-osxkeychain wants to use your confidential information stored in github.com\". This is expected and safe — choose \"Always Allow\" to stop repeated prompts. Pivan never reads or stores your password.",
            Some("git config --get credential.helper".to_string()),
            Some(summarize_credential_helper(&helper_text)),
            None,
            Some(GITHUB_KEYCHAIN_DOCS_URL),
            true,
        )
    } else {
        result!(
            "github-keychain",
            "GitHub keychain access",
            "warning",
            "passed",
            "No macOS keychain credential helper is configured for Git, so Pivan setup won't trigger github.com keychain prompts. If you later see a keychain prompt, choosing \"Always Allow\" is safe.",
            Some("git config --get credential.helper".to_string()),
            Some(summarize_credential_helper(&helper_text)),
            None,
            Some(GITHUB_KEYCHAIN_DOCS_URL),
            true,
        )
    }
}

fn check_gh_auth() -> PrerequisiteCheckResult {
    let resolution = crate::exec_env::resolve_executable("gh");
    let path_only_known = matches!(resolution, ExecResolution::KnownLocation(_));
    let Some(gh_path) = resolution.path().map(str::to_string) else {
        return result!(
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
        return result!(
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
        result!(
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
        result!(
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

fn check_github_access(
    github_ssh: &PrerequisiteCheckResult,
    gh_auth: &PrerequisiteCheckResult,
) -> PrerequisiteCheckResult {
    let ssh_ready = github_ssh.status == "passed";
    let https_ready = gh_auth.status == "passed";
    let output_summary = format!(
        "GitHub SSH: {}; GitHub CLI HTTPS auth: {}",
        github_ssh.status, gh_auth.status
    );

    if ssh_ready || https_ready {
        let transport = match (ssh_ready, https_ready) {
            (true, true) => "SSH and HTTPS/GitHub CLI are ready.",
            (true, false) => "SSH is ready; HTTPS/GitHub CLI auth is optional for startup.",
            (false, true) => "HTTPS/GitHub CLI auth is ready; SSH diagnostics remain visible for the default clone path.",
            (false, false) => unreachable!("handled by outer readiness branch"),
        };
        return result!(
            "github-access",
            "GitHub access",
            "required",
            "passed",
            transport,
            Some("ssh -T git@github.com or gh auth status --hostname github.com".to_string()),
            Some(output_summary),
            None,
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        );
    }

    result!(
        "github-access",
        "GitHub access",
        "required",
        "failed",
        "Pivan needs at least one GitHub transport before startup: SSH authorization for the default clone path, or GitHub CLI authentication for HTTPS-backed Git operations. Pivan never stores GitHub credentials.",
        Some("ssh -T git@github.com or gh auth status --hostname github.com".to_string()),
        Some(output_summary),
        Some("gh auth login && gh auth setup-git"),
        Some(UNIFIED_INSTALLER_DOCS_URL),
        true,
    )
}

fn check_gui_pi_runtime(resource_dir: Option<&Path>) -> PrerequisiteCheckResult {
    let diagnostics = pi_runtime::diagnostics(resource_dir);
    match pi_runtime::resolve_pi_command(resource_dir) {
        Ok(command) => result!(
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
        return result!(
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
        result!(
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
        result!(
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
    if run.success() && python_version_is_supported(&run.combined_output()) {
        result!(
            "python3",
            "Pivan-managed Python",
            "required",
            "passed",
            "Pivan-managed Python 3.12 is available for harness helpers and Pi RPC source-repository/worktree context. Subsequent task Bash calls recheck task-local source metadata automatically.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    } else {
        let reason = if run.success() {
            "The managed runtime returned an unsupported or malformed version."
        } else {
            "The managed runtime could not complete its version check."
        };
        result!(
            "python3",
            "Pivan-managed Python",
            "required",
            "failed",
            &format!("{reason} Python 3.12 is required at {program} for harness helpers and Pi RPC source-repository/worktree context. System/PATH Python is not a substitute. Repair or reinstall using Install Pivan.pkg, then choose Retry checks. An app-only rebuild or relaunch does not install this package-owned runtime. Checks never install or repair software."),
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    }
}

pub(crate) fn python_version_is_supported(output: &str) -> bool {
    let Some(version) = output.trim().strip_prefix("Python ") else {
        return false;
    };
    let parts: Vec<_> = version.split('.').collect();
    parts.len() == 3
        && parts
            .iter()
            .all(|part| !part.is_empty() && part.bytes().all(|ch| ch.is_ascii_digit()))
        && parts[0].parse::<u64>().ok() == Some(REQUIRED_PYTHON_VERSION.0)
        && parts[1].parse::<u64>().ok() == Some(REQUIRED_PYTHON_VERSION.1)
        && parts[2].parse::<u64>().is_ok()
}

fn check_node() -> PrerequisiteCheckResult {
    let run = run_command("node", &["--version"], None, Duration::from_secs(3));
    if run.success() && node_version_satisfies_minimum(run.stdout.trim()) {
        result!(
            "node",
            "Node.js",
            "required",
            "passed",
            "Node.js is available as the external runtime for bundled Pi CLI GUI RPC sessions and for Pivan development workflows.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    } else if run.success() {
        result!(
            "node",
            "Node.js",
            "required",
            "failed",
            "Bundled Pi 0.85.1 requires external Node.js 22.19.0 or newer before GUI AI sessions can start.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("brew install node  # or install Node.js >=22.19.0 with nvm"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    } else {
        result!(
            "node",
            "Node.js",
            "required",
            "failed",
            "Node.js was not available to the app. Pivan bundles Pi CLI but intentionally does not bundle Node; install Node.js 22.19.0 or newer or make node visible to Pivan before starting GUI AI sessions.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("brew install node  # or install Node.js with nvm"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    }
}

fn node_version_satisfies_minimum(version: &str) -> bool {
    let version = version.trim().trim_start_matches('v');
    let mut parts = version
        .split('.')
        .take(3)
        .map(|part| part.parse::<u64>().ok());
    let Some(Some(major)) = parts.next() else {
        return false;
    };
    let Some(Some(minor)) = parts.next() else {
        return false;
    };
    let Some(Some(patch)) = parts.next() else {
        return false;
    };
    (major, minor, patch) >= MIN_BUNDLED_PI_NODE_VERSION
}

fn check_npm() -> PrerequisiteCheckResult {
    let run = run_command("npm", &["--version"], None, Duration::from_secs(3));
    if run.success() {
        result!(
            "npm",
            "npm",
            "warning",
            "passed",
            "npm is available for Pivan development/build workflows and optional terminal/system Pi installation guidance; GUI RPC runtime does not require npm.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            None,
            Some(INSTALL_DOCS_URL),
            true,
        )
    } else {
        result!(
            "npm",
            "npm",
            "warning",
            "warning",
            "npm was not available to the app. GUI RPC can still use bundled Pi with external Node; npm is only needed for development/build workflows or optional terminal/system Pi installation.",
            Some(run.command.clone()),
            Some(summarize_run(&run)),
            Some("brew install node  # npm ships with Node.js"),
            Some(UNIFIED_INSTALLER_DOCS_URL),
            true,
        )
    }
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
        return result!(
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
        return result!(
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

    result!(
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
        return result!(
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
        return result!(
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
        result!(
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
        result!(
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

fn build_setup_log(checks: &[PrerequisiteCheckResult]) -> Vec<String> {
    checks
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
        .collect()
}

struct RpcModelsRun {
    command: String,
    success: bool,
    output_summary: String,
    model_count: usize,
    selected_model_found: bool,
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

fn default_model_check_status(
    selected_model: &Option<String>,
    selected_model_found: bool,
) -> PrerequisiteCheckResult {
    match selected_model {
        Some(model) if selected_model_found => result!(
            "pi-default-model",
            "Default model",
            "warning",
            "passed",
            "The configured default provider/model is present in Pi's available model list.",
            None,
            Some(model.clone()),
            None,
            Some(PI_SETTINGS_DOCS_URL),
            true,
        ),
        Some(model) => result!(
            "pi-default-model",
            "Default model",
            "warning",
            "warning",
            "A default provider/model is configured, but it was not returned by Pi's available model check. In Terminal run `pi`, then use Pi's `/model` picker to select a model that appears in the list.",
            None,
            Some(model.clone()),
            Some("pi"),
            Some(PI_SETTINGS_DOCS_URL),
            true,
        ),
        None => result!(
            "pi-default-model",
            "Default model",
            "warning",
            "pending",
            "No explicit default provider/model was found in global Pi settings. Pi can still use CLI defaults or prompt for model selection; to configure one, run `pi` in Terminal and use Pi's `/model` picker.",
            None,
            Some("missing ~/.pi/agent/settings.json defaultProvider/defaultModel; manual alternative: edit ~/.pi/agent/settings.json with defaultProvider/defaultModel".to_string()),
            Some("pi"),
            Some(PI_SETTINGS_DOCS_URL),
            true,
        ),
    }
}

fn non_mutating_smoke_command() -> String {
    "pi --tools read,grep,find,ls --no-session -p 'Reply with READY and do not modify files.'"
        .to_string()
}

fn github_ssh_authenticated(output: &str) -> bool {
    output.contains("successfully authenticated")
        || output.contains("You've successfully authenticated")
}

#[derive(Debug, PartialEq, Eq)]
enum GithubSshState {
    Authenticated,
    NotAuthorized,
    NetworkOrTimeout,
    Unknown,
}

/// Classify a bounded `ssh -T git@github.com` result into a precise,
/// operator-friendly state. Pure over the captured `CommandRun` so it can be
/// unit-tested without spawning ssh.
fn classify_github_ssh(run: &CommandRun) -> GithubSshState {
    let output = run.combined_output();
    if github_ssh_authenticated(&output) {
        return GithubSshState::Authenticated;
    }

    let lower = output.to_lowercase();
    if run.timed_out
        || lower.contains("connection timed out")
        || lower.contains("operation timed out")
        || lower.contains("could not resolve hostname")
        || lower.contains("network is unreachable")
        || lower.contains("connection refused")
        || lower.contains("connection closed")
    {
        return GithubSshState::NetworkOrTimeout;
    }

    if lower.contains("permission denied") {
        return GithubSshState::NotAuthorized;
    }

    GithubSshState::Unknown
}

/// True when the configured Git credential helper(s) use the macOS keychain,
/// which is what raises the `git-credential-osxkeychain` ACL prompt.
fn credential_helper_uses_keychain(helper_text: &str) -> bool {
    helper_text.to_lowercase().contains("osxkeychain")
}

fn summarize_credential_helper(helper_text: &str) -> String {
    let trimmed = helper_text
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    if trimmed.is_empty() {
        "no credential.helper configured".to_string()
    } else {
        format!("credential.helper: {trimmed}")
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
        result!(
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
        let auth_pending = result!(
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
