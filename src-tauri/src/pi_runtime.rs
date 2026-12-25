use std::env;
use std::os::unix::fs::PermissionsExt;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::time::Duration;
use tauri::{AppHandle, Manager, Runtime};

use crate::exec_env::{self, ExecResolution};

const BUNDLED_PI_PACKAGE: &str = "@earendil-works/pi-coding-agent";
const BUNDLED_PI_VERSION: &str = "1.11.0";
const BUNDLED_PI_RESOURCE_DIR: &str = "bundled-pi-cli";
const BUNDLED_PI_CLI_RELATIVE_PATH: &[&str] = &[
    "node_modules",
    "@earendil-works",
    "pi-coding-agent",
    "dist",
    "bundle",
    "cli.js",
];
const PI_RPC_SOURCE_ENV: &str = "PIVAN_PI_RPC_SOURCE";
const BUNDLED_PI_DIR_ENV: &str = "PIVAN_BUNDLED_PI_CLI_DIR";
const BUNDLED_NODE_RESOURCE_DIR: &str = "bundled-node";
const BUNDLED_NODE_DIR_ENV: &str = "PIVAN_BUNDLED_NODE_DIR";
const BUNDLED_NODE_RELATIVE_PATH: &[&str] = &["bin", "node"];
const NODE_REPAIR_HINT: &str =
    "Reinstall Pivan, or rebuild it so scripts/prepare-bundled-node.sh runs";
const VERSION_TIMEOUT: Duration = Duration::from_secs(3);
const MIN_NODE_VERSION_TEXT: &str = "22.19.0";

use pivan_domain::readiness::{PiRuntimeComponentDiagnostic, PiRuntimeDiagnostics};

#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct PiCommandSpec {
    pub(crate) source: String,
    pub(crate) program: String,
    pub(crate) args_prefix: Vec<String>,
    pub(crate) pi_path: String,
}

impl PiCommandSpec {
    pub(crate) fn command_display(&self, args: &[&str]) -> String {
        std::iter::once(self.program.as_str())
            .chain(self.args_prefix.iter().map(String::as_str))
            .chain(args.iter().copied())
            .map(shell_quote)
            .collect::<Vec<_>>()
            .join(" ")
    }
}

pub(crate) fn resource_dir_for_app<R: Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
    app.path().resource_dir().ok()
}

pub(crate) fn resolve_pi_command(resource_dir: Option<&Path>) -> Result<PiCommandSpec, String> {
    let override_source = pi_rpc_source_override();
    resolve_pi_command_with(
        resource_dir,
        override_source.as_deref(),
        exec_env::resolve_executable("pi"),
    )
}

fn resolve_pi_command_with(
    resource_dir: Option<&Path>,
    override_source: Option<&str>,
    system_resolution: ExecResolution,
) -> Result<PiCommandSpec, String> {
    if matches_system_override(override_source) {
        let Some(system_pi) = system_resolution.path().map(str::to_string) else {
            return Err(format!(
                "System Pi override requested with {PI_RPC_SOURCE_ENV}=system, but pi was not found in PATH or known locations. Unset {PI_RPC_SOURCE_ENV} to use bundled Pi or install system Pi for development/testing."
            ));
        };
        return Ok(PiCommandSpec {
            source: "system".to_string(),
            program: system_pi.clone(),
            args_prefix: Vec::new(),
            pi_path: system_pi,
        });
    }

    let cli_path = bundled_pi_cli_path(resource_dir)?;
    if !cli_path.is_file() {
        return Err(format!(
            "Bundled Pi CLI artifact missing at {}. Rebuild or reinstall Pivan to restore bundled Pi {BUNDLED_PI_VERSION}.",
            cli_path.display()
        ));
    }
    let node_path = bundled_node(resource_dir)?;

    Ok(PiCommandSpec {
        source: "bundled".to_string(),
        program: node_path,
        args_prefix: vec![cli_path.to_string_lossy().to_string()],
        pi_path: cli_path.to_string_lossy().to_string(),
    })
}

pub(crate) fn diagnostics(resource_dir: Option<&Path>) -> PiRuntimeDiagnostics {
    let override_source = pi_rpc_source_override();
    let system_resolution = exec_env::resolve_executable("pi");
    diagnostics_with(resource_dir, override_source.as_deref(), system_resolution)
}

fn diagnostics_with(
    resource_dir: Option<&Path>,
    override_source: Option<&str>,
    system_resolution: ExecResolution,
) -> PiRuntimeDiagnostics {
    let bundled = bundled_diagnostic(resource_dir);
    let system = system_diagnostic(&system_resolution);
    let node = node_diagnostic(resource_dir);
    let active_source = if matches_system_override(override_source) {
        "system"
    } else {
        "bundled"
    };

    PiRuntimeDiagnostics {
        active_source: active_source.to_string(),
        override_source: override_source.map(str::to_string),
        bundled_package: BUNDLED_PI_PACKAGE.to_string(),
        bundled_expected_version: BUNDLED_PI_VERSION.to_string(),
        bundled,
        system,
        node,
    }
}

fn bundled_diagnostic(resource_dir: Option<&Path>) -> PiRuntimeComponentDiagnostic {
    let cli_path = match bundled_pi_cli_path(resource_dir) {
        Ok(path) => path,
        Err(reason) => {
            return PiRuntimeComponentDiagnostic {
                status: "missing".to_string(),
                path: None,
                version: None,
                reason: Some(reason),
            }
        }
    };
    if !cli_path.is_file() {
        return PiRuntimeComponentDiagnostic {
            status: "missing".to_string(),
            path: Some(cli_path.to_string_lossy().to_string()),
            version: None,
            reason: Some("bundled Pi CLI entrypoint is missing".to_string()),
        };
    }
    let node_path = match bundled_node_executable(resource_dir) {
        Ok(path) => path,
        Err(reason) => {
            return PiRuntimeComponentDiagnostic {
                status: "node-missing".to_string(),
                path: Some(cli_path.to_string_lossy().to_string()),
                version: None,
                reason: Some(reason),
            }
        }
    };
    let version = command_first_line(
        &node_path.to_string_lossy(),
        &[cli_path.to_string_lossy().as_ref(), "--version"],
    );
    PiRuntimeComponentDiagnostic {
        status: if version.is_some() {
            "available"
        } else {
            "version-unknown"
        }
        .to_string(),
        path: Some(cli_path.to_string_lossy().to_string()),
        version,
        reason: None,
    }
}

fn system_diagnostic(resolution: &ExecResolution) -> PiRuntimeComponentDiagnostic {
    let Some(path) = resolution.path() else {
        return PiRuntimeComponentDiagnostic {
            status: "missing".to_string(),
            path: None,
            version: None,
            reason: Some("system pi not found in PATH or known locations".to_string()),
        };
    };
    let version = command_first_line(path, &["--version"]);
    PiRuntimeComponentDiagnostic {
        status: if version.is_some() {
            "available"
        } else {
            "version-unknown"
        }
        .to_string(),
        path: Some(path.to_string()),
        version,
        reason: None,
    }
}

pub(crate) fn node_diagnostic(resource_dir: Option<&Path>) -> PiRuntimeComponentDiagnostic {
    let path = match bundled_node_executable(resource_dir) {
        Ok(path) => path,
        Err(reason) => {
            return PiRuntimeComponentDiagnostic {
                status: "missing".to_string(),
                path: bundled_node_path(resource_dir)
                    .ok()
                    .map(|path| path.to_string_lossy().to_string()),
                version: None,
                reason: Some(reason),
            }
        }
    };
    let path_text = path.to_string_lossy().to_string();
    let version = command_first_line(&path_text, &["--version"]);
    let supported = version
        .as_deref()
        .is_some_and(pivan_domain::readiness::node_version_satisfies_minimum);
    PiRuntimeComponentDiagnostic {
        status: if version.is_none() {
            "version-unknown"
        } else if supported {
            "available"
        } else {
            "unsupported"
        }
        .to_string(),
        path: Some(path_text),
        version,
        reason: if supported {
            None
        } else {
            Some(format!(
                "Bundled Node.js {MIN_NODE_VERSION_TEXT} or newer is required for bundled Pi {BUNDLED_PI_VERSION}. {NODE_REPAIR_HINT}."
            ))
        },
    }
}

pub(crate) fn bundled_node(resource_dir: Option<&Path>) -> Result<String, String> {
    let path = bundled_node_executable(resource_dir)?;
    let path_text = path.to_string_lossy().to_string();
    let version = command_first_line(&path_text, &["--version"]);
    if !version
        .as_deref()
        .is_some_and(pivan_domain::readiness::node_version_satisfies_minimum)
    {
        return Err(format!(
            "Bundled Node.js {MIN_NODE_VERSION_TEXT} or newer is required for bundled Pi {BUNDLED_PI_VERSION}; {} reported {}. {NODE_REPAIR_HINT}.",
            path.display(),
            version.unwrap_or_else(|| "no version".to_string())
        ));
    }
    Ok(path_text)
}

pub(crate) fn bundled_node_executable(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    let path = bundled_node_path(resource_dir)?;
    let executable = std::fs::metadata(&path)
        .map(|meta| meta.is_file() && meta.permissions().mode() & 0o111 != 0)
        .unwrap_or(false);
    if !executable {
        return Err(format!(
            "Bundled Node.js runtime missing or not executable at {}. {NODE_REPAIR_HINT}.",
            path.display()
        ));
    }
    Ok(path)
}

fn bundled_node_path(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    Ok(bundled_node_root(resource_dir)?.join_many(BUNDLED_NODE_RELATIVE_PATH))
}

fn bundled_node_root(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    if let Ok(path) = env::var(BUNDLED_NODE_DIR_ENV) {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    if let Some(resource_dir) = resource_dir {
        return Ok(resource_dir.join(BUNDLED_NODE_RESOURCE_DIR));
    }
    if cfg!(debug_assertions) {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join(BUNDLED_NODE_RESOURCE_DIR))
    } else {
        Err(format!(
            "Pivan could not resolve the bundled Node.js resource directory. {NODE_REPAIR_HINT}."
        ))
    }
}

pub(crate) fn claude_code_extension(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    claude_code_entry(resource_dir, "pivan-claude-code.ts")
}

pub(crate) fn web_search_extension(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    claude_code_entry(resource_dir, "pivan-web-search.ts")
}

fn claude_code_entry(resource_dir: Option<&Path>, file_name: &str) -> Result<PathBuf, String> {
    let bundle = bundled_pi_root(resource_dir)?;
    let root = bundle.join("node_modules/@earendil-works/pi-claude-code");
    let entry = bundle.join(file_name);
    if !entry.is_file() || !root.join("src/index.ts").is_file() || !root.join("LICENSE").is_file() {
        return Err("Bundled Claude Code extension missing; rebuild or reinstall Pivan. Runtime package installation is not supported.".into());
    }
    Ok(entry)
}

fn bundled_pi_cli_path(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    Ok(bundled_pi_root(resource_dir)?.join_many(BUNDLED_PI_CLI_RELATIVE_PATH))
}

fn bundled_pi_root(resource_dir: Option<&Path>) -> Result<PathBuf, String> {
    if let Ok(path) = env::var(BUNDLED_PI_DIR_ENV) {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }
    if let Some(resource_dir) = resource_dir {
        return Ok(resource_dir.join(BUNDLED_PI_RESOURCE_DIR));
    }
    if cfg!(debug_assertions) {
        Ok(Path::new(env!("CARGO_MANIFEST_DIR")).join(BUNDLED_PI_RESOURCE_DIR))
    } else {
        Err(format!(
            "Pivan could not resolve the bundled Pi resource directory; rebuild or reinstall Pivan, or set {BUNDLED_PI_DIR_ENV} for a diagnostic override."
        ))
    }
}

fn pi_rpc_source_override() -> Option<String> {
    env::var(PI_RPC_SOURCE_ENV)
        .ok()
        .map(|value| value.trim().to_ascii_lowercase())
        .filter(|value| !value.is_empty() && value != "bundled")
}

fn matches_system_override(value: Option<&str>) -> bool {
    value.is_some_and(|value| matches!(value, "system" | "system-pi"))
}

fn command_first_line(program: &str, args: &[&str]) -> Option<String> {
    crate::diagnostic_probe::output(
        Command::new(program)
            .args(args)
            .env("PATH", exec_env::startup_safe_augmented_path()),
        VERSION_TIMEOUT,
    )
    .ok()?
    .lines()
    .next()
    .map(str::to_string)
}

pub(crate) fn selected_diagnostic(
    resource_dir: Option<&Path>,
) -> (String, PiRuntimeComponentDiagnostic) {
    let source = pi_rpc_source_override();
    selected_diagnostic_with(
        resource_dir,
        source.as_deref(),
        &exec_env::resolve_executable("pi"),
    )
}

fn selected_diagnostic_with(
    resource_dir: Option<&Path>,
    source: Option<&str>,
    system: &ExecResolution,
) -> (String, PiRuntimeComponentDiagnostic) {
    if matches_system_override(source) {
        return ("system".into(), system_diagnostic(system));
    }
    let mut bundled = bundled_diagnostic(resource_dir);
    let node = node_diagnostic(resource_dir);
    if node.status != "available" && bundled.status == "available" {
        bundled.status = "unavailable".into();
        bundled.reason = node.reason;
    }
    ("bundled".into(), bundled)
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

trait JoinMany {
    fn join_many(self, segments: &[&str]) -> PathBuf;
}

impl JoinMany for PathBuf {
    fn join_many(mut self, segments: &[&str]) -> PathBuf {
        for segment in segments {
            self = self.join(segment);
        }
        self
    }
}

#[cfg(test)]
mod tests;
