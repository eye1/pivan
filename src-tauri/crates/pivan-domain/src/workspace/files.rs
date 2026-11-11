//! Bounded workspace editor/search values and lexical policy.
use std::path::{Path, PathBuf};

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTreeEntry {
    pub name: String,
    pub path: String,
    pub is_directory: bool,
    pub is_file: bool,
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResult {
    pub name: String,
    pub path: String,
    pub relative_path: String,
}

#[derive(Clone, Debug, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskScreenshot {
    pub name: String,
    pub version: String,
    pub modified_ms: u64,
    pub size: u64,
}

/// Enrolled compiled text identity, not a filesystem capability.
#[derive(Clone, Debug, serde::Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BuiltInAsset {
    pub key: String,
    pub category: &'static str,
    pub relative_path: String,
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BuiltInContent {
    pub asset: BuiltInAsset,
    pub content: String,
}

pub const MAX_SCREENSHOT_BYTES: u64 = 16 * 1024 * 1024;
pub const MAX_SCREENSHOT_ENTRIES: usize = 512;

/// Exact canonical task identity, never a task-ID-only search or source alias.
pub fn screenshot_task_parts(root: &Path, task: &Path) -> Result<(String, String), String> {
    let relative = task
        .strip_prefix(root)
        .map_err(|_| "Task is outside selected workspace")?;
    let parts: Vec<_> = relative.components().collect();
    if parts.len() != 3
        || parts
            .iter()
            .any(|part| !matches!(part, std::path::Component::Normal(_)))
    {
        return Err("Expected canonical epics/Edddd-slug/Tdddd-slug task".into());
    }
    let names: Vec<_> = parts
        .iter()
        .map(|part| part.as_os_str().to_string_lossy())
        .collect();
    fn identity(name: &str, prefix: char) -> bool {
        let bytes = name.as_bytes();
        bytes.len() > 6
            && bytes[0] == prefix as u8
            && bytes[1..5].iter().all(u8::is_ascii_digit)
            && bytes[5] == b'-'
            && (prefix != 'T' || &name[1..5] != "0000")
    }
    if names[0] != "epics" || !identity(&names[1], 'E') || !identity(&names[2], 'T') {
        return Err("Expected canonical epics/Edddd-slug/Tdddd-slug task".into());
    }
    Ok((names[1].to_string(), names[2].to_string()))
}

pub fn screenshot_mime(name: &str) -> Option<&'static str> {
    if name.starts_with('.') || name.contains(['/', '\\']) || name == ".." {
        return None;
    }
    match Path::new(name)
        .extension()?
        .to_str()?
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => Some("image/png"),
        "jpg" | "jpeg" => Some("image/jpeg"),
        "webp" => Some("image/webp"),
        "gif" => Some("image/gif"),
        _ => None,
    }
}

pub const MAX_FILE_SIZE: u64 = 50 * 1024 * 1024; // 50 MB — guard against oversized editor writes

pub const MAX_PREVIEW_FILE_SIZE: u64 = 2 * 1024 * 1024; // 2 MiB — guard internal preview reads over IPC

pub fn validate_new_entry_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Name cannot be empty".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Invalid name".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Name cannot contain path separators".to_string());
    }

    Ok(trimmed)
}

pub fn infer_asset_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        Some("tif") | Some("tiff") => "image/tiff",
        _ => "application/octet-stream",
    }
}

pub fn normalize_workspace_candidate(workspace_root: &Path, requested_path: &str) -> PathBuf {
    let candidate = PathBuf::from(requested_path);
    if candidate.is_absolute() {
        candidate
    } else {
        workspace_root.join(candidate)
    }
}

pub fn should_skip_search_directory(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "repos" | "target" | "dist" | ".next" | ".turbo" | "coverage"
    )
}

pub fn workspace_relative_display_path(workspace_root: &Path, entry_path: &Path) -> String {
    entry_path
        .strip_prefix(workspace_root)
        .map(|path| path.display().to_string())
        .unwrap_or_else(|_| entry_path.display().to_string())
}

pub fn preview_size_error(size: u64) -> String {
    format!(
        "File too large to preview in Pivan ({} bytes; limit 2 MiB)",
        size
    )
}

#[derive(Clone, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspacePromptTemplate {
    pub id: String,
    pub relative_path: String,
    pub path: String,
    pub content: String,
}

/// Fixed app asset identities, not selected-workspace paths.
pub fn prompt_relative_path(id: &str) -> Option<&'static str> {
    match id {
        "guided-create-task" => Some("harness-prompts/guided-create-task.md"),
        "epic-assistant" => Some("harness-prompts/epic-assistant.md"),
        "harness-sync-repair" => Some("harness-prompts/harness-sync-repair.md"),
        "local-harness-check-repair" => Some("harness-prompts/local-harness-check-repair.md"),
        "remote-ci-repair" => Some("harness-prompts/remote-ci-repair.md"),
        "kanban-dispatcher" => Some("harness-prompts/kanban-dispatcher.md"),
        "kanban-preflight-resume" => Some("harness-prompts/kanban-preflight-resume.md"),
        "kanban-running-resume" => Some("harness-prompts/kanban-running-resume.md"),
        "kanban-clean-session-resume" => Some("harness-prompts/kanban-clean-session-resume.md"),
        "kanban-interrupted-resume" => Some("harness-prompts/kanban-interrupted-resume.md"),
        "kanban-transition-resume" => Some("harness-prompts/kanban-transition-resume.md"),
        _ => None,
    }
}
