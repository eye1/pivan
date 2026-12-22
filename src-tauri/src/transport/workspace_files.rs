use crate::epic_task_template_ops::{self, EpicTemplateKind};
use crate::{prompt_template_ops, source_browser_ops, workspace_ops};
use pivan_domain::workspace::files::{FileSearchResult, FileTreeEntry};

#[tauri::command]
pub(crate) async fn source_worktree(
    request: source_browser_ops::WorktreeRequest,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || source_browser_ops::worktree(request))
        .await
        .map_err(|e| format!("Worktree lifecycle job failed; reconcile effects: {e}"))?
}

#[tauri::command]
pub(crate) async fn source_browser(
    request: pivan_domain::source_browser::SourceRequest,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || source_browser_ops::execute(request))
        .await
        .map_err(|e| format!("Source browser job failed: {e}"))?
}

#[tauri::command]
pub(crate) async fn list_task_screenshots(
    workspace_root: String,
    task_path: String,
) -> Result<Vec<pivan_domain::workspace::files::TaskScreenshot>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::list_task_screenshots(workspace_root, task_path)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn read_task_screenshot(
    workspace_root: String,
    task_path: String,
    name: String,
    version: String,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::read_task_screenshot(workspace_root, task_path, name, version)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn workspace_directory_missing(
    workspace_root: String,
    path: String,
) -> Result<bool, String> {
    workspace_ops::workspace_directory_missing(workspace_root, path)
}

#[tauri::command]
pub(crate) fn read_workspace_directory(
    path: String,
    physical_only: Option<bool>,
) -> Result<Vec<FileTreeEntry>, String> {
    if physical_only.unwrap_or(false) {
        workspace_ops::read_physical_workspace_directory(path)
    } else {
        workspace_ops::read_workspace_directory(path)
    }
}

#[tauri::command]
pub(crate) async fn read_log_tail(
    request: pivan_domain::workspace::log_tail::LogTailRequest,
) -> Result<pivan_domain::workspace::log_tail::LogTailSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || workspace_ops::log_tail::read(request))
        .await
        .map_err(|error| format!("Log snapshot task failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn open_outside_preview_in_default_app(
    workspace: String,
    path: String,
    log: bool,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::external_fallback::open_if_outside(&workspace, &path, log)
    })
    .await
    .map_err(|error| format!("External open task failed: {error}"))?
}

#[tauri::command]
pub(crate) fn read_workspace_file(path: String) -> Result<String, String> {
    workspace_ops::read_workspace_file(path)
}

#[tauri::command]
pub(crate) fn read_bundled_prompt_template(
    id: String,
) -> Result<pivan_domain::workspace::files::BundledPromptTemplate, String> {
    prompt_template_ops::read_bundled_prompt_template(id)
}

#[tauri::command]
pub(crate) fn list_built_in_assets() -> Vec<pivan_domain::workspace::files::BuiltInAsset> {
    prompt_template_ops::list_built_in_assets()
}

#[tauri::command]
pub(crate) fn read_built_in_asset(
    key: String,
) -> Result<pivan_domain::workspace::files::BuiltInContent, String> {
    prompt_template_ops::read_built_in_asset(key)
}

#[tauri::command]
pub(crate) async fn list_epic_task_templates(
    expected_workspace_root: String,
    epic_id: String,
) -> Result<pivan_domain::workspace::task_templates::EpicTaskTemplateCatalog, String> {
    list_epic_templates(expected_workspace_root, epic_id, EpicTemplateKind::Task).await
}

#[tauri::command]
pub(crate) async fn list_epic_assistant_templates(
    expected_workspace_root: String,
    epic_id: String,
) -> Result<pivan_domain::workspace::task_templates::EpicTaskTemplateCatalog, String> {
    list_epic_templates(
        expected_workspace_root,
        epic_id,
        EpicTemplateKind::Assistant,
    )
    .await
}

async fn list_epic_templates(
    expected_workspace_root: String,
    epic_id: String,
    kind: EpicTemplateKind,
) -> Result<pivan_domain::workspace::task_templates::EpicTaskTemplateCatalog, String> {
    tauri::async_runtime::spawn_blocking(move || {
        epic_task_template_ops::list_epic_templates(expected_workspace_root, epic_id, kind)
    })
    .await
    .map_err(|e| format!("Template discovery failed: {e}"))?
}

#[tauri::command]
pub(crate) fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    workspace_ops::read_workspace_asset_data_url(path)
}

#[tauri::command]
pub(crate) fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
    workspace_ops::open_workspace_path_in_default_app(path)
}

#[tauri::command]
pub(crate) async fn search_workspace_files(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::search_workspace_files(query, limit)
    })
    .await
    .map_err(|err| format!("workspace file search task failed: {err}"))?
}

#[tauri::command]
pub(crate) fn write_workspace_file(
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    workspace_ops::write_workspace_file(path, content, expected_content)
}
