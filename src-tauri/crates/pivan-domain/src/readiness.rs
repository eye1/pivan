use serde::{Deserialize, Serialize};

pub mod validation;

pub const INSTALL_DOCS_URL: &str =
    "https://github.com/OWNER/pivan-workspace/blob/main/docs/install-new-machine.md";
const GITHUB_SSH_DOCS_URL: &str =
    "https://docs.github.com/en/authentication/connecting-to-github-with-ssh";
const GITHUB_KEYCHAIN_DOCS_URL: &str =
    "https://docs.github.com/en/get-started/git-basics/caching-your-github-credentials-in-git";
pub const GH_DOCS_URL: &str = "https://cli.github.com/manual/gh_auth_login";
pub const PI_CLI_DOCS_URL: &str = "https://pi.dev/docs/latest#quick-start";
pub const PI_PROVIDERS_DOCS_URL: &str = "https://pi.dev/docs/latest/providers";
const PI_SETTINGS_DOCS_URL: &str = "https://pi.dev/docs/latest/settings";
pub const UNIFIED_INSTALLER_DOCS_URL: &str =
    "https://github.com/eye1/pivan/blob/main/SETUP.md#install";

pub const PI_INSTALL_COMMAND: &str = "curl -fsSL https://pi.dev/install.sh | sh";
pub const PI_NOT_FOUND_SUMMARY: &str =
    "pi not found on the app PATH or as a normal Terminal command for the console user";
pub const PI_FOUND_OFF_PATH_EXPLANATION: &str =
    "Pi CLI is installed and versioned. Pivan found it outside the app's launch PATH and will use that location, but Terminal should also be able to run `pi`.";
pub const PI_OFF_PATH_NOTE: &str = "\n(resolved via a known install location; Pivan will still use it, but verify `pi` in a new Terminal if this was not installed by Install Pivan.pkg)";
pub const GH_NOT_FOUND_SUMMARY: &str =
    "gh not found on the app PATH or in known Homebrew/npm/nvm install locations";
pub const GH_FOUND_OFF_PATH_EXPLANATION: &str =
    "GitHub CLI is installed. Pivan found it outside the app's launch PATH and will use that location for PR/CI monitoring.";
pub const GH_OFF_PATH_NOTE: &str = "\n(resolved via a known install location; not on the app launch PATH — Pivan will still use it for PR/CI monitoring)";

const MIN_BUNDLED_PI_NODE_VERSION: (u64, u64, u64) = (22, 19, 0);
const REQUIRED_PYTHON_VERSION: (u64, u64) = (3, 12);

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrerequisiteCheckReport {
    pub checks: Vec<PrerequisiteCheckResult>,
    pub setup_log: Vec<String>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PrerequisiteCheckResult {
    pub id: String,
    pub title: String,
    pub severity: String,
    pub status: String,
    pub explanation: String,
    pub command: Option<String>,
    pub output_summary: Option<String>,
    pub remediation_command: Option<String>,
    pub docs_url: Option<String>,
    pub retryable: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PiReadinessReport {
    pub status: String,
    pub summary: String,
    pub pi_path: Option<String>,
    pub version: Option<String>,
    pub selected_model: Option<String>,
    pub model_count: usize,
    pub agent_dir: String,
    pub smoke_command: Option<String>,
    pub active_pi_source: String,
    pub bundled_pi_path: Option<String>,
    pub bundled_pi_version: Option<String>,
    pub system_pi_path: Option<String>,
    pub system_pi_version: Option<String>,
    pub node_path: Option<String>,
    pub node_version: Option<String>,
    pub npm_runtime_role: String,
    pub checks: Vec<PrerequisiteCheckResult>,
    pub setup_log: Vec<String>,
}

pub struct CommandRun {
    pub command: String,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub timed_out: bool,
    pub spawn_error: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum PiAuthTarget {
    Model(String),
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PiAuthCheckStatus {
    Ready,
    NotReady,
    Invalid,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PiAuthReason {
    ProviderNotFound,
    CredentialsNotConfigured,
    CredentialNotAvailable,
    InvalidState,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "snake_case")]
pub enum PiAuthType {
    ApiKey,
    Oauth,
}

#[derive(Debug, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthCheckResult {
    pub status: PiAuthCheckStatus,
    pub provider: String,
    pub reason: Option<PiAuthReason>,
    pub auth_type: Option<PiAuthType>,
}

impl CommandRun {
    pub fn success(&self) -> bool {
        self.exit_code == Some(0) && !self.timed_out && self.spawn_error.is_none()
    }

    pub fn combined_output(&self) -> String {
        [self.stdout.trim(), self.stderr.trim()]
            .into_iter()
            .filter(|part| !part.is_empty())
            .collect::<Vec<_>>()
            .join("\n")
    }
}

pub fn summarize_found_command(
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

pub struct PiReadinessFacts<'a> {
    pub pi_path: Option<String>,
    pub version: Option<String>,
    pub selected_model: Option<String>,
    pub model_count: usize,
    pub agent_dir: &'a str,
    pub runtime_diagnostics: &'a PiRuntimeDiagnostics,
    pub checks: Vec<PrerequisiteCheckResult>,
}

pub fn build_pi_readiness_report(
    outcome: (String, String, Option<String>),
    facts: PiReadinessFacts<'_>,
) -> PiReadinessReport {
    let PiReadinessFacts {
        pi_path,
        version,
        selected_model,
        model_count,
        agent_dir,
        runtime_diagnostics,
        checks,
    } = facts;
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

pub fn pi_runtime_unavailable_check(
    runtime: &PiRuntimeDiagnostics,
    error: &str,
) -> PrerequisiteCheckResult {
    check_result(CheckResultFields {
        id: "pi-runtime",
        title: "Pi runtime",
        severity: "required",
        status: "failed",
        explanation: "Pivan starts GUI AI sessions with bundled Pi by default and executes it with external Node; set PIVAN_PI_RPC_SOURCE=system only for deliberate development/testing.",
        command: Some("resolve bundled Pi + external node".to_string()),
        output_summary: Some(format!(
            "active source: {}; bundled: {}; node: {}; system: {}; error: {error}",
            runtime.active_source,
            runtime.bundled.status,
            runtime.node.status,
            runtime.system.status,
        )),
        remediation_command: Some("Install Node.js or reinstall/rebuild Pivan so the bundled Pi resource is present"),
        docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
        retryable: true,
    })
}

pub fn pi_runtime_version_check(
    version_run: &CommandRun,
    pi_command: &PiRuntimeIdentity,
    runtime: &PiRuntimeDiagnostics,
) -> PrerequisiteCheckResult {
    if version_run.success() {
        check_result(CheckResultFields {
            id: "pi-runtime",
            title: "Pi runtime",
            severity: "required",
            status: "passed",
            explanation: if pi_command.source == "bundled" {
                "GUI RPC sessions use the bundled pinned Pi CLI by default, executed with external Node. System Pi remains available only through PIVAN_PI_RPC_SOURCE=system."
            } else {
                "System Pi override is active for GUI RPC sessions through PIVAN_PI_RPC_SOURCE=system."
            },
            command: Some(version_run.command.clone()),
            output_summary: Some(format!(
                "{}\nactive source: {}\npi path: {}\nnode: {}\nsystem pi: {}\nnpm role: {}",
                summarize_run(version_run),
                pi_command.source,
                pi_command.pi_path,
                runtime.node.path.as_deref().unwrap_or("not found"),
                runtime.system.path.as_deref().unwrap_or("not found"),
                runtime.npm_role,
            )),
            remediation_command: None,
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "pi-runtime",
            title: "Pi runtime",
            severity: "required",
            status: "failed",
            explanation: "The active Pi runtime was found, but it did not return a version within the bounded check.",
            command: Some(version_run.command.clone()),
            output_summary: Some(summarize_run(version_run)),
            remediation_command: Some("Reinstall/rebuild Pivan or set PIVAN_PI_RPC_SOURCE=system for development testing with a known-good system Pi"),
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn pi_rpc_check(rpc: &RpcModelsRun) -> PrerequisiteCheckResult {
    if rpc.success {
        check_result(CheckResultFields {
            id: "pi-rpc",
            title: "Pi RPC",
            severity: "required",
            status: "passed",
            explanation: "Pi RPC answered a bounded `get_available_models` request without loading project resources.",
            command: Some(rpc.command.clone()),
            output_summary: Some(rpc.output_summary.clone()),
            remediation_command: None,
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "pi-rpc",
            title: "Pi RPC",
            severity: "required",
            status: "failed",
            explanation:
                "Pi was found, but `pi --mode rpc` could not answer the readiness request.",
            command: Some(rpc.command.clone()),
            output_summary: Some(rpc.output_summary.clone()),
            remediation_command: Some("pi --mode rpc"),
            docs_url: Some(PI_CLI_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn pi_models_check(model_count: usize) -> PrerequisiteCheckResult {
    if model_count > 0 {
        check_result(CheckResultFields {
            id: "pi-models",
            title: "Model catalog",
            severity: "required",
            status: "passed",
            explanation: "Pi returned model catalog entries. Catalog availability is separate from provider credential readiness.",
            command: Some("get_available_models".to_string()),
            output_summary: Some(format!("{} available model(s); authentication checked separately", model_count)),
            remediation_command: None,
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "pi-models",
            title: "Model catalog",
            severity: "required",
            status: "failed",
            explanation: "Pi RPC started, but no available models were returned. In Terminal run `pi`, then use Pi's `/login` flow or configure API-key/provider settings before starting Pivan AI work.",
            command: Some("get_available_models".to_string()),
            output_summary: Some("0 available models; manual alternatives: configure API-key env vars or ~/.pi/agent/models.json".to_string()),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn resolve_pi_auth_target(
    selected_model: &Option<String>,
    selected_model_found: bool,
) -> Option<PiAuthTarget> {
    selected_model
        .as_ref()
        .filter(|_| selected_model_found)
        .map(|model| PiAuthTarget::Model(model.clone()))
}

pub fn pi_auth_check_from_parsed(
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
        return check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "warning",
            explanation: "Pi auth readiness returned a structured status with an unexpected exit code. Pivan kept the safe status facts but did not treat credentials as ready.",
            command: Some(run.command.clone()),
            output_summary: Some(format!("{details}; exit code {:?}, expected {:?}", run.exit_code, expected_exit)),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        });
    }

    match parsed.status {
        PiAuthCheckStatus::Ready => check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "passed",
            explanation: "Pi reports local provider credentials are configured and resolvable without refresh. This does not perform a provider network request.",
            command: Some(run.command.clone()),
            output_summary: Some(details),
            remediation_command: None,
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        }),
        PiAuthCheckStatus::NotReady => check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "warning",
            explanation: "Pi reports the selected provider/model is not locally credential-ready. Use Pi-owned setup in Terminal; Pivan did not read, display, or refresh credentials.",
            command: Some(run.command.clone()),
            output_summary: Some(details),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        }),
        PiAuthCheckStatus::Invalid => check_result(CheckResultFields {
            id: "pi-auth",
            title: "Provider authentication",
            severity: "warning",
            status: "warning",
            explanation: "Pi reports the selected provider/model auth state is invalid. Use Pi-owned setup in Terminal; Pivan did not read, display, or refresh credentials.",
            command: Some(run.command.clone()),
            output_summary: Some(details),
            remediation_command: Some("pi"),
            docs_url: Some(PI_PROVIDERS_DOCS_URL),
            retryable: true,
        }),
    }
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

pub fn display_exit_code(exit_code: Option<i32>) -> String {
    exit_code
        .map(|code| code.to_string())
        .unwrap_or_else(|| "unknown".to_string())
}

pub fn pi_readiness_outcome(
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

pub fn check_github_access(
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
        return check_result(CheckResultFields {
            id: "github-access",
            title: "GitHub access",
            severity: "required",
            status: "passed",
            explanation: transport,
            command: Some(
                "ssh -T git@github.com or gh auth status --hostname github.com".to_string(),
            ),
            output_summary: Some(output_summary),
            remediation_command: None,
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        });
    }

    check_result(CheckResultFields {
        id: "github-access",
        title: "GitHub access",
        severity: "required",
        status: "failed",
        explanation: "Pivan needs at least one GitHub transport before startup: SSH authorization for the default clone path, or GitHub CLI authentication for HTTPS-backed Git operations. Pivan never stores GitHub credentials.",
        command: Some("ssh -T git@github.com or gh auth status --hostname github.com".to_string()),
        output_summary: Some(output_summary),
        remediation_command: Some("gh auth login && gh auth setup-git"),
        docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
        retryable: true,
    })
}

pub fn python_version_is_supported(output: &str) -> bool {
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

pub fn node_version_satisfies_minimum(version: &str) -> bool {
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

pub fn summarize_run(run: &CommandRun) -> String {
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

pub fn build_setup_log(checks: &[PrerequisiteCheckResult]) -> Vec<String> {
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

pub fn default_model_check_status(
    selected_model: &Option<String>,
    selected_model_found: bool,
) -> PrerequisiteCheckResult {
    match selected_model {
        Some(model) if selected_model_found => check_result(CheckResultFields {
            id: "pi-default-model",
            title: "Default model",
            severity: "warning",
            status: "passed",
            explanation: "The configured default provider/model is present in Pi's available model list.",
            command: None,
            output_summary: Some(model.clone()),
            remediation_command: None,
            docs_url: Some(PI_SETTINGS_DOCS_URL),
            retryable: true,
        }),
        Some(model) => check_result(CheckResultFields {
            id: "pi-default-model",
            title: "Default model",
            severity: "warning",
            status: "warning",
            explanation: "A default provider/model is configured, but it was not returned by Pi's available model check. In Terminal run `pi`, then use Pi's `/model` picker to select a model that appears in the list.",
            command: None,
            output_summary: Some(model.clone()),
            remediation_command: Some("pi"),
            docs_url: Some(PI_SETTINGS_DOCS_URL),
            retryable: true,
        }),
        None => check_result(CheckResultFields {
            id: "pi-default-model",
            title: "Default model",
            severity: "warning",
            status: "pending",
            explanation: "No explicit default provider/model was found in global Pi settings. Pi can still use CLI defaults or prompt for model selection; to configure one, run `pi` in Terminal and use Pi's `/model` picker.",
            command: None,
            output_summary: Some("missing ~/.pi/agent/settings.json defaultProvider/defaultModel; manual alternative: edit ~/.pi/agent/settings.json with defaultProvider/defaultModel".to_string()),
            remediation_command: Some("pi"),
            docs_url: Some(PI_SETTINGS_DOCS_URL),
            retryable: true,
        }),
    }
}

fn non_mutating_smoke_command() -> String {
    "pi --tools read,grep,find,ls --no-session -p 'Reply with READY and do not modify files.'"
        .to_string()
}

pub fn github_ssh_authenticated(output: &str) -> bool {
    output.contains("successfully authenticated")
        || output.contains("You've successfully authenticated")
}

pub fn classify_github_ssh(run: &CommandRun) -> GithubSshState {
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

pub fn credential_helper_uses_keychain(helper_text: &str) -> bool {
    helper_text.to_lowercase().contains("osxkeychain")
}

pub fn summarize_credential_helper(helper_text: &str) -> String {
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

pub struct RpcModelsRun {
    pub command: String,
    pub success: bool,
    pub output_summary: String,
    pub model_count: usize,
    pub selected_model_found: bool,
}

#[derive(Debug, PartialEq, Eq)]
pub enum GithubSshState {
    Authenticated,
    NotAuthorized,
    NetworkOrTimeout,
    Unknown,
}

pub fn evaluate_git(run: &CommandRun) -> PrerequisiteCheckResult {
    if run.success() {
        check_result(CheckResultFields {
            id: "git",
            title: "Git",
            severity: "required",
            status: "passed",
            explanation: "Git is available for cloning and syncing the Pivan workspace.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "git",
            title: "Git",
            severity: "required",
            status: "failed",
            explanation: "Compatible Git is required to clone and sync the workspace. Repair Install Pivan.pkg to restore the managed Homebrew-backed entrypoint.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("/Library/Pivan/prerequisites/pivan_prereq_setup.sh --install"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn evaluate_github_ssh(run: &CommandRun) -> PrerequisiteCheckResult {
    match classify_github_ssh(run) {
        GithubSshState::Authenticated => check_result(CheckResultFields {
            id: "github-ssh",
            title: "GitHub SSH",
            severity: "warning",
            status: "passed",
            explanation: "GitHub SSH authentication is ready for SSH git clone/push operations. SSH remains Pivan's default clone transport.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(GITHUB_SSH_DOCS_URL),
            retryable: true,
        }),
        GithubSshState::NotAuthorized => check_result(CheckResultFields {
            id: "github-ssh",
            title: "GitHub SSH",
            severity: "warning",
            status: "failed",
            explanation: "GitHub answered over SSH, but your SSH key is not authorized yet (\"Permission denied (publickey)\"). Add your SSH public key to use the default SSH clone path, or use the HTTPS/GitHub CLI path if it is ready. Pivan never changes your SSH keys for you.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("pbcopy < ~/.ssh/id_ed25519.pub  # then add it at https://github.com/settings/ssh/new"),
            docs_url: Some(GITHUB_SSH_DOCS_URL),
            retryable: true,
        }),
        GithubSshState::NetworkOrTimeout => check_result(CheckResultFields {
            id: "github-ssh",
            title: "GitHub SSH",
            severity: "warning",
            status: "failed",
            explanation: "Couldn't reach github.com over SSH (timed out or network error). SSH clone/push may not work until the network allows port 22, but HTTPS/GitHub CLI access can still satisfy Pivan startup readiness when available. The check is non-interactive and never prompts.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("ssh -T git@github.com"),
            docs_url: Some(GITHUB_SSH_DOCS_URL),
            retryable: true,
        }),
        GithubSshState::Unknown => check_result(CheckResultFields {
            id: "github-ssh",
            title: "GitHub SSH",
            severity: "warning",
            status: "failed",
            explanation: "GitHub SSH access could not be verified. SSH remains the default clone path, but HTTPS/GitHub CLI access can also satisfy Pivan startup readiness when available. The check is non-interactive and fails instead of prompting. Review the command output, then retry.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("ssh -T git@github.com"),
            docs_url: Some(GITHUB_SSH_DOCS_URL),
            retryable: true,
        }),
    }
}

pub fn evaluate_keychain(helper_text: &str) -> PrerequisiteCheckResult {
    if credential_helper_uses_keychain(helper_text) {
        check_result(CheckResultFields {
            id: "github-keychain",
            title: "GitHub keychain access",
            severity: "warning",
            status: "passed",
            explanation: "Your Git stores github.com credentials in the macOS keychain. The first time Git accesses github.com over HTTPS, macOS may ask: \"git-credential-osxkeychain wants to use your confidential information stored in github.com\". This is expected and safe — choose \"Always Allow\" to stop repeated prompts. Pivan never reads or stores your password.",
            command: Some("git config --get credential.helper".to_string()),
            output_summary: Some(summarize_credential_helper(helper_text)),
            remediation_command: None,
            docs_url: Some(GITHUB_KEYCHAIN_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "github-keychain",
            title: "GitHub keychain access",
            severity: "warning",
            status: "passed",
            explanation: "No macOS keychain credential helper is configured for Git, so Pivan setup won't trigger github.com keychain prompts. If you later see a keychain prompt, choosing \"Always Allow\" is safe.",
            command: Some("git config --get credential.helper".to_string()),
            output_summary: Some(summarize_credential_helper(helper_text)),
            remediation_command: None,
            docs_url: Some(GITHUB_KEYCHAIN_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn evaluate_managed_python(program: &str, run: &CommandRun) -> PrerequisiteCheckResult {
    if run.success() && python_version_is_supported(&run.combined_output()) {
        check_result(CheckResultFields {
            id: "python3",
            title: "Pivan-managed Python",
            severity: "required",
            status: "passed",
            explanation: "Pivan-managed Python 3.12 is available for harness helpers and Pi RPC source-repository/worktree context. Subsequent task Bash calls recheck task-local source metadata automatically.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    } else {
        let reason = if run.success() {
            "The managed runtime returned an unsupported or malformed version."
        } else {
            "The managed runtime could not complete its version check."
        };
        check_result(CheckResultFields {
            id: "python3",
            title: "Pivan-managed Python",
            severity: "required",
            status: "failed",
            explanation: &format!("{reason} Python 3.12 is required at {program} for harness helpers and Pi RPC source-repository/worktree context. System/PATH Python is not a substitute. Repair or reinstall using Install Pivan.pkg, then choose Retry checks. An app-only rebuild or relaunch does not install this package-owned runtime. Checks never install or repair software."),
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn evaluate_node(run: &CommandRun) -> PrerequisiteCheckResult {
    if run.success() && node_version_satisfies_minimum(run.stdout.trim()) {
        check_result(CheckResultFields {
            id: "node",
            title: "Node.js",
            severity: "required",
            status: "passed",
            explanation: "Node.js is available as the external runtime for bundled Pi CLI GUI RPC sessions and for Pivan development workflows.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    } else if run.success() {
        check_result(CheckResultFields {
            id: "node",
            title: "Node.js",
            severity: "required",
            status: "failed",
            explanation: "Bundled Pi 0.87.1 requires external Node.js 22.19.0 or newer before GUI AI sessions can start.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("brew install node  # or install Node.js >=22.19.0 with nvm"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "node",
            title: "Node.js",
            severity: "required",
            status: "failed",
            explanation: "Node.js was not available to the app. Pivan bundles Pi CLI but intentionally does not bundle Node; install Node.js 22.19.0 or newer or make node visible to Pivan before starting GUI AI sessions.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("brew install node  # or install Node.js with nvm"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    }
}

pub fn evaluate_npm(run: &CommandRun) -> PrerequisiteCheckResult {
    if run.success() {
        check_result(CheckResultFields {
            id: "npm",
            title: "npm",
            severity: "warning",
            status: "passed",
            explanation: "npm is available for Pivan development/build workflows and optional terminal/system Pi installation guidance; GUI RPC runtime does not require npm.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: None,
            docs_url: Some(INSTALL_DOCS_URL),
            retryable: true,
        })
    } else {
        check_result(CheckResultFields {
            id: "npm",
            title: "npm",
            severity: "warning",
            status: "warning",
            explanation: "npm was not available to the app. GUI RPC can still use bundled Pi with external Node; npm is only needed for development/build workflows or optional terminal/system Pi installation.",
            command: Some(run.command.clone()),
            output_summary: Some(summarize_run(run)),
            remediation_command: Some("brew install node  # npm ships with Node.js"),
            docs_url: Some(UNIFIED_INSTALLER_DOCS_URL),
            retryable: true,
        })
    }
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRuntimeComponentDiagnostic {
    pub status: String,
    pub path: Option<String>,
    pub version: Option<String>,
    pub reason: Option<String>,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRuntimeDiagnostics {
    pub active_source: String,
    pub override_source: Option<String>,
    pub bundled_package: String,
    pub bundled_expected_version: String,
    pub bundled: PiRuntimeComponentDiagnostic,
    pub system: PiRuntimeComponentDiagnostic,
    pub node: PiRuntimeComponentDiagnostic,
    pub npm_role: String,
}

pub struct PiRuntimeIdentity {
    pub source: String,
    pub pi_path: String,
}

pub struct CheckResultFields<'a> {
    pub id: &'a str,
    pub title: &'a str,
    pub severity: &'a str,
    pub status: &'a str,
    pub explanation: &'a str,
    pub command: Option<String>,
    pub output_summary: Option<String>,
    pub remediation_command: Option<&'a str>,
    pub docs_url: Option<&'a str>,
    pub retryable: bool,
}

pub fn check_result(fields: CheckResultFields<'_>) -> PrerequisiteCheckResult {
    let CheckResultFields {
        id,
        title,
        severity,
        status,
        explanation,
        command,
        output_summary,
        remediation_command,
        docs_url,
        retryable,
    } = fields;
    PrerequisiteCheckResult {
        id: id.to_string(),
        title: title.to_string(),
        severity: severity.to_string(),
        status: status.to_string(),
        explanation: explanation.to_string(),
        command,
        output_summary,
        remediation_command: remediation_command.map(str::to_string),
        docs_url: docs_url.map(str::to_string),
        retryable,
    }
}

pub fn auth_target_missing() -> PrerequisiteCheckResult {
    check_result(CheckResultFields {
        id: "pi-auth",
        title: "Provider authentication",
        severity: "warning",
        status: "pending",
        explanation: "Provider authentication was not checked because no configured provider/model target was unambiguously present in the model catalog. Pivan will not infer credentials from catalog size.",
        command: None,
        output_summary: Some("no auth-check target selected; configure a default Pi model/provider to enable local credential readiness diagnostics".to_string()),
        remediation_command: Some("pi"),
        docs_url: Some(PI_SETTINGS_DOCS_URL),
        retryable: true,
    })
}
