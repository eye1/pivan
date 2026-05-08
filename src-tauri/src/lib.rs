mod git_ops;
pub mod harness_bridge;
mod task_metadata;
mod terminal_ops;
mod workspace_ops;

use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Manager, State};

use harness_bridge::{start_harness_bridge, HarnessBridgeState};
use terminal_ops::{TerminalSessionInfo, TerminalState};
use workspace_ops::current_workspace_root;

const MAX_FILE_SIZE: u64 = 50 * 1024 * 1024; // 50 MB — guard against reading huge binaries over IPC

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileTreeEntry {
    name: String,
    path: String,
    is_directory: bool,
    is_file: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct FileSearchResult {
    name: String,
    path: String,
    relative_path: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceSummary {
    root: String,
    epics: Vec<EpicSummary>,
    repos: Vec<RepoSummary>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct EpicSummary {
    id: String,
    slug: String,
    path: String,
    status_text: Option<String>,
    tasks: Vec<TaskSummary>,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
struct LockInfo {
    owner: String,
    started: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct TaskSummary {
    id: String,
    slug: String,
    path: String,
    has_checklist: bool,
    latest_version: Option<String>,
    status_text: Option<String>,
    progress_text: Option<String>,
    progress_percent: Option<u8>,
    lock: Option<LockInfo>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct RepoSummary {
    name: String,
    path: String,
    is_git_repo: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitChangedFile {
    path: String,
    repo_relative_path: String,
    status: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct GitRepoStatus {
    repo_root: String,
    branch: Option<String>,
    files: Vec<GitChangedFile>,
}


#[tauri::command]
fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    workspace_ops::scan_current_workspace()
}

#[tauri::command]
fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
    workspace_ops::read_workspace_directory(path)
}

#[tauri::command]
fn read_workspace_file(path: String) -> Result<String, String> {
    workspace_ops::read_workspace_file(path)
}

#[tauri::command]
fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    workspace_ops::read_workspace_asset_data_url(path)
}

#[tauri::command]
fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
    workspace_ops::open_workspace_path_in_default_app(path)
}

#[tauri::command]
fn search_workspace_files(query: String, limit: Option<usize>) -> Result<Vec<FileSearchResult>, String> {
    workspace_ops::search_workspace_files(query, limit)
}

#[tauri::command]
fn write_workspace_file(path: String, content: String) -> Result<(), String> {
    workspace_ops::write_workspace_file(path, content)
}

#[tauri::command]
fn create_workspace_directory(parent_path: String, name: String) -> Result<String, String> {
    workspace_ops::create_workspace_directory(parent_path, name)
}

#[tauri::command]
fn create_workspace_file(parent_path: String, name: String, content: Option<String>) -> Result<String, String> {
    workspace_ops::create_workspace_file(parent_path, name, content)
}

#[tauri::command]
fn delete_workspace_entry(path: String) -> Result<(), String> {
    workspace_ops::delete_workspace_entry(path)
}

#[tauri::command]
fn list_git_changes(path: Option<String>) -> Result<Option<GitRepoStatus>, String> {
    git_ops::list_git_changes(path)
}

#[tauri::command]
fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    git_ops::read_git_head_file(path)
}

#[tauri::command]
fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
    git_ops::resolve_git_hub_url(path)
}

#[tauri::command]
fn commit_and_push_all(path: String, message: Option<String>) -> Result<String, String> {
    git_ops::commit_and_push_all(path, message)
}

#[tauri::command]
fn create_terminal_session(
    cwd: Option<String>,
    app: AppHandle,
    state: State<TerminalState>,
) -> Result<TerminalSessionInfo, String> {
    terminal_ops::create_terminal_session(cwd, app, state)
}

#[tauri::command]
fn terminal_write(
    session_id: u32,
    data: String,
    state: State<TerminalState>,
) -> Result<(), String> {
    terminal_ops::terminal_write(session_id, data, state)
}

#[tauri::command]
fn resize_terminal_session(
    session_id: u32,
    cols: u16,
    rows: u16,
    state: State<TerminalState>,
) -> Result<(), String> {
    terminal_ops::resize_terminal_session(session_id, cols, rows, state)
}

#[tauri::command]
fn close_terminal_session(session_id: u32, state: State<TerminalState>) -> Result<(), String> {
    terminal_ops::close_terminal_session(session_id, state)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .menu(|app| {
            let menu = tauri::menu::Menu::new(app)?;
            #[cfg(target_os = "macos")]
            {
                let app_submenu = tauri::menu::SubmenuBuilder::new(app, &app.package_info().name)
                    .about(None)
                    .separator()
                    .services()
                    .separator()
                    .hide()
                    .hide_others()
                    .show_all()
                    .separator()
                    .quit()
                    .build()?;
                menu.append(&app_submenu)?;

                let edit_submenu = tauri::menu::SubmenuBuilder::new(app, "Edit")
                    .cut()
                    .copy()
                    .paste()
                    .separator()
                    .select_all()
                    .separator()
                    .undo()
                    .redo()
                    .build()?;
                menu.append(&edit_submenu)?;
            }
            Ok(menu)
        })
        .manage(TerminalState::default())
        .manage(HarnessBridgeState::new(Arc::new(AtomicBool::new(true))))
        .setup(|app| {
            let workspace_root = current_workspace_root()?;
            let bridge_state = app.state::<HarnessBridgeState>();
            let running = bridge_state.running.clone();
            let status = start_harness_bridge(app.handle().clone(), workspace_root, running)?;
            let bridge_state = app.state::<HarnessBridgeState>();
            let mut current = bridge_state
                .status
                .lock()
                .map_err(|_| "Failed to lock harness bridge state".to_string())?;
            *current = Some(status);
            Ok(())
        })
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                // Graceful shutdown: signal the bridge thread to stop and join it.
                let app_handle = _window.app_handle();
                if let Some(bridge_state) = app_handle.try_state::<HarnessBridgeState>() {
                    bridge_state.shutdown();
                }
                if let Ok(root) = current_workspace_root() {
                    let _ = fs::remove_file(root.join(".repohub-gui-bridge.json"));
                }
            }
        })
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_window_state::Builder::default().build())
        .invoke_handler(tauri::generate_handler![
            scan_current_workspace,
            read_workspace_directory,
            read_workspace_file,
            read_workspace_asset_data_url,
            open_workspace_path_in_default_app,
            write_workspace_file,
            search_workspace_files,
            create_workspace_directory,
            create_workspace_file,
            delete_workspace_entry,
            list_git_changes,
            read_git_head_file,
            resolve_git_hub_url,
            commit_and_push_all,
            create_terminal_session,
            terminal_write,
            resize_terminal_session,
            close_terminal_session
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
