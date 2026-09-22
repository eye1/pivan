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

pub fn prompt_relative_path(id: &str) -> Option<&'static str> {
    match id {
        "guided-create-task" => Some(".agents/prompts/guided-create-task.md"),
        "epic-assistant" => Some(".agents/prompts/epic-assistant.md"),
        "harness-sync-repair" => Some(".agents/prompts/harness-sync-repair.md"),
        "local-harness-check-repair" => Some(".agents/prompts/local-harness-check-repair.md"),
        "remote-ci-repair" => Some(".agents/prompts/remote-ci-repair.md"),
        "kanban-dispatcher" => Some(".agents/prompts/kanban-dispatcher.md"),
        "kanban-preflight-resume" => Some(".agents/prompts/kanban-preflight-resume.md"),
        "kanban-running-resume" => Some(".agents/prompts/kanban-running-resume.md"),
        "kanban-clean-session-resume" => Some(".agents/prompts/kanban-clean-session-resume.md"),
        "kanban-interrupted-resume" => Some(".agents/prompts/kanban-interrupted-resume.md"),
        "kanban-transition-resume" => Some(".agents/prompts/kanban-transition-resume.md"),
        _ => None,
    }
}

pub const PROMPT_TEMPLATE_MAX_BYTES: u64 = 256 * 1024;
pub const PROMPT_ROOT: &str = ".agents/prompts";
