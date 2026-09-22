//! Workspace lifecycle values and pure planning rules. No effect authority.
use super::WorkspaceSummary;
use std::path::Path;

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceMarkerStatus {
    pub label: String,
    pub path: String,
    pub kind: String,
    pub exists: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceValidationResult {
    pub path: String,
    pub valid: bool,
    pub markers: Vec<WorkspaceMarkerStatus>,
    pub errors: Vec<String>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCloneRemoteOption {
    pub id: String,
    pub label: String,
    pub remote: String,
    pub is_default: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceClonePlan {
    pub remote: String,
    pub target_path: String,
    pub parent_path: String,
    pub command: Vec<String>,
    pub can_clone: bool,
    pub target_exists: bool,
    pub errors: Vec<String>,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceCloneResult {
    pub target_path: String,
    pub selected: bool,
    pub validation: WorkspaceValidationResult,
    pub workspace: Option<WorkspaceSummary>,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceScaffoldPreviewEntry {
    pub path: String,
    pub kind: String,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceScaffoldPlan {
    pub target_path: String,
    pub parent_path: String,
    pub can_create: bool,
    pub target_exists: bool,
    pub target_empty: bool,
    pub file_count: usize,
    pub directory_count: usize,
    pub entries: Vec<WorkspaceScaffoldPreviewEntry>,
    pub errors: Vec<String>,
}

impl WorkspaceCloneResult {
    pub fn selected_workspace_root(&self) -> Option<&str> {
        self.workspace
            .as_ref()
            .map(|workspace| workspace.root.as_str())
    }
}

pub fn clone_command(remote: &str, target: &Path) -> Vec<String> {
    vec![
        "git".to_string(),
        "clone".to_string(),
        remote.to_string(),
        target.display().to_string(),
    ]
}

pub fn repository_name_from_remote(remote: &str) -> Result<String, String> {
    let remote = remote.trim();
    if remote.is_empty() {
        return Err("Clone remote is required".to_string());
    }
    if remote.chars().any(char::is_whitespace) {
        return Err("Clone remote must not contain whitespace".to_string());
    }
    if remote.contains('?') || remote.contains('#') {
        return Err("Clone remote must not contain a query string or fragment".to_string());
    }

    let repository_path = if let Some(rest) = remote.strip_prefix("https://") {
        let (authority, path) = rest.split_once('/').ok_or_else(|| {
            "HTTPS clone remote must include a host and repository path".to_string()
        })?;
        if authority.is_empty() || authority.contains('@') {
            return Err(
                "HTTPS clone remote must use a host without embedded credentials".to_string(),
            );
        }
        path
    } else if let Some(rest) = remote.strip_prefix("ssh://") {
        let (authority, path) = rest.split_once('/').ok_or_else(|| {
            "SSH clone remote must include a host and repository path".to_string()
        })?;
        let host = authority.rsplit('@').next().unwrap_or_default();
        if host.is_empty() {
            return Err("SSH clone remote must include a host".to_string());
        }
        path
    } else if let Some((authority, path)) = remote.split_once(':') {
        let (user, host) = authority.split_once('@').ok_or_else(|| {
            "Clone remote must use HTTPS, ssh://, or user@host:path SSH syntax".to_string()
        })?;
        if user.is_empty() || host.is_empty() {
            return Err("SSH clone remote must include a user and host".to_string());
        }
        path
    } else {
        return Err(
            "Clone remote must use HTTPS, ssh://, or user@host:path SSH syntax".to_string(),
        );
    };

    let repository_segment = repository_path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default();
    let raw_name = repository_segment
        .strip_suffix(".git")
        .unwrap_or(repository_segment);
    let mut name = String::new();
    for character in raw_name.chars() {
        if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.') {
            name.push(character);
        } else if !name.ends_with('-') {
            name.push('-');
        }
    }
    let name = name.trim_matches(['.', '-']).to_string();
    if name.is_empty() || name == ".." {
        return Err("Clone remote does not contain a usable repository name".to_string());
    }
    Ok(name)
}

pub fn bounded_clone_output(output: &str) -> String {
    const LIMIT: usize = 800;
    let trimmed = output.trim();
    if trimmed.chars().count() <= LIMIT {
        return trimmed.to_string();
    }
    let bounded = trimmed.chars().take(LIMIT).collect::<String>();
    format!("{bounded}…")
}

pub fn classify_clone_remote_protocol(remote: &str) -> &'static str {
    if remote.starts_with("https://") {
        "https"
    } else if remote.starts_with("ssh://") || remote.contains('@') && remote.contains(':') {
        "ssh"
    } else {
        "unknown"
    }
}

pub const DEFAULT_WORKSPACE_REMOTE: &str = "git@github.com:OWNER/pivan-workspace.git";

pub const HTTPS_WORKSPACE_REMOTE: &str = "https://github.com/OWNER/pivan-workspace.git";

pub const DEFAULT_WORKSPACE_RELATIVE_PATH: &str = "IdeaProjects/pivan-workspace";
