use crate::workspace_ops::entries;
use pivan_domain::workspace::dropped_entries::{DropResult, DroppedEntry};

#[tauri::command]
pub(crate) fn create_workspace_directory(
    parent_path: String,
    name: String,
) -> Result<String, String> {
    entries::create_workspace_directory(parent_path, name)
}

#[tauri::command]
pub(crate) fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    entries::create_workspace_file(parent_path, name, content)
}

#[tauri::command]
pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    entries::delete_workspace_entry(path)
}

#[tauri::command]
pub(crate) async fn import_dropped_entries(
    workspace_root: String,
    target_dir: String,
    sources: Vec<DroppedEntry>,
) -> Result<Vec<DropResult>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        entries::import_dropped_entries(workspace_root, target_dir, sources)
    })
    .await
    .map_err(|error| error.to_string())?
}
