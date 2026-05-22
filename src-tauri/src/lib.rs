mod dictation;
mod file_watcher;
mod git_ops;
pub mod harness_bridge;
mod pi_rpc_ops;
mod state_log;
mod task_metadata;
mod terminal_ops;
mod workspace_ops;

use serde::{Deserialize, Serialize};
use std::fs;
use std::sync::atomic::AtomicBool;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};

use harness_bridge::{start_harness_bridge, HarnessBridgeState};
use pi_rpc_ops::RpcGlobalState;
use state_log::{append_state_log_line, init_state_log};
use terminal_ops::{TerminalSessionInfo, TerminalState};
use workspace_ops::current_workspace_root;

pub type DictationState = std::sync::Mutex<dictation::DictationManager>;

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
fn search_workspace_files(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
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
fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    workspace_ops::create_workspace_file(parent_path, name, content)
}

#[tauri::command]
fn delete_workspace_entry(path: String) -> Result<(), String> {
    workspace_ops::delete_workspace_entry(path)
}

#[tauri::command]
fn list_all_git_changes() -> Result<Vec<GitRepoStatus>, String> {
    git_ops::list_all_git_changes()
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

// ── Pi RPC commands ──

#[tauri::command]
fn pi_rpc_start_session(
    session_id: String,
    session_prompt: Option<String>,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<u32, String> {
    // Register in TerminalState to get a numeric pseudo-terminal ID for bridge events.
    let terminal_state: State<TerminalState> = app.state();
    let numeric_id = terminal_state.register_rpc_session(&session_id);

    pi_rpc_ops::spawn_rpc_session(
        &session_id,
        session_prompt.as_deref(),
        app,
        state.0.clone(),
        numeric_id,
    )?;
    Ok(numeric_id)
}

#[tauri::command]
fn pi_rpc_send_input(
    session_id: String,
    message: String,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_prompt(&message)
}

#[tauri::command]
fn pi_rpc_send_answer(
    session_id: String,
    question_id: String,
    value: String,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_answer(&question_id, &value)
}

#[tauri::command]
fn pi_rpc_send_abort(session_id: String, state: State<RpcGlobalState>) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_abort()?;
    // Don't remove the session — abort only cancels the current turn.
    // The session stays alive for the next turn.
    Ok(())
}

#[tauri::command]
fn pi_rpc_send_raw(
    session_id: String,
    json: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    // Parse the command type to handle file-based gap commands at the Tauri level
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json) {
        let cmd = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match cmd {
            "get_settings" => {
                let content = pi_rpc_ops::read_settings_json()?;
                let settings = pi_rpc_ops::parse_settings_response(&content);
                let _ = app.emit(
                    "pi-rpc:response",
                    serde_json::json!({
                        "sessionId": session_id,
                        "command": "get_settings",
                        "data": settings,
                    }),
                );
                return Ok(());
            }
            "set_setting" => {
                // Only file-only settings fall through to here
                // (thinkingLevel/compactionEnabled/retryEnabled handled in send_raw via RPC commands)
                let key = val.get("key").and_then(|v| v.as_str()).unwrap_or("");
                let value = val.get("value").cloned().unwrap_or(serde_json::Value::Null);
                pi_rpc_ops::write_settings_key(key, &value)?;
                let _ = app.emit(
                    "pi-rpc:response",
                    serde_json::json!({
                        "sessionId": session_id,
                        "command": "set_setting",
                        "success": true,
                        "data": { "key": key, "value": value },
                    }),
                );
                return Ok(());
            }
            "list_sessions" => {
                let content = pi_rpc_ops::list_sessions_json()?;
                let sessions_data: serde_json::Value = serde_json::from_str(&content)
                    .map_err(|e| format!("Failed to parse sessions: {e}"))?;
                let _ = app.emit(
                    "pi-rpc:response",
                    serde_json::json!({
                        "sessionId": session_id,
                        "command": "list_sessions",
                        "data": sessions_data,
                    }),
                );
                return Ok(());
            }
            "get_commands" => {
                // Emit claude commands from .claude/commands/ before forwarding to pi.
                // Pi's response (extensions) arrives separately via the event loop.
                if let Ok(ws_root) = crate::workspace_ops::current_workspace_root() {
                    let ws_path = std::path::Path::new(&ws_root);
                    let claude_cmds = crate::pi_rpc_ops::scan_claude_commands(ws_path);
                    let _ = app.emit(
                        "pi-rpc:claude-commands",
                        serde_json::json!({
                            "sessionId": session_id,
                            "commands": claude_cmds,
                        }),
                    );
                }
                // Fall through to handle.send_raw so pi also returns extension commands
            }
            _ => {} // fall through to handle.send_raw
        }
    }

    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_raw(&json)
}

#[tauri::command]
fn pi_rpc_close_session(
    session_id: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    sessions.remove(&session_id);

    // Unregister from TerminalState so stale bridge events are rejected.
    if let Some(terminal_state) = app.try_state::<TerminalState>() {
        terminal_state.remove_rpc_session(&session_id);
    }

    Ok(())
}

#[tauri::command]
fn start_dictation(app: AppHandle, state: State<DictationState>) -> Result<(), String> {
    eprintln!("[dictation] Tauri command: start_dictation called");
    let mut manager = match state.lock() {
        Ok(guard) => {
            eprintln!("[dictation] Tauri command: state locked successfully");
            guard
        }
        Err(_) => {
            eprintln!("[dictation] Tauri command: FAILED to lock state");
            return Err("Failed to lock dictation state".into());
        }
    };
    dictation::start_dictation(&mut manager, app)
}

#[tauri::command]
fn stop_dictation(state: State<DictationState>) -> Result<(), String> {
    let mut manager = state.lock().map_err(|_| "Failed to lock dictation state")?;
    dictation::stop_dictation(&mut manager);
    Ok(())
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

                let dictation_item =
                    tauri::menu::MenuItemBuilder::with_id("toggle-dictation", "Start Dictation")
                        .accelerator("CmdOrCtrl+Shift+D")
                        .build(app)?;

                let edit_submenu = tauri::menu::SubmenuBuilder::new(app, "Edit")
                    .cut()
                    .copy()
                    .paste()
                    .separator()
                    .select_all()
                    .separator()
                    .undo()
                    .redo()
                    .separator()
                    .item(&dictation_item)
                    .build()?;
                menu.append(&edit_submenu)?;
            }
            Ok(menu)
        })
        .on_menu_event(|app, event| {
            if event.id() == "toggle-dictation" {
                let _ = app.emit("toggle-dictation", ());
            }
        })
        .manage(TerminalState::default())
        .manage(HarnessBridgeState::new(Arc::new(AtomicBool::new(true))))
        .manage(DictationState::default())
        .manage(RpcGlobalState::new())
        .setup(|app| {
            #[cfg(debug_assertions)]
            set_dock_badge();
            set_app_dock_icon();

            let workspace_root = current_workspace_root()?;

            // Prune old state log files at startup (once, not per-append).
            init_state_log(workspace_root.to_string_lossy().as_ref())?;

            // Start the filesystem watcher (replaces the 3s polling interval in the frontend).
            // The watcher runs on its own internal thread and emits `file-changed` / `directory-changed`
            // Tauri events on filesystem activity. Managed state lifetime = app lifetime.
            let fw =
                file_watcher::FileWatcher::start(workspace_root.clone(), app.handle().clone())?;
            app.manage(fw);

            let bridge_state = app.state::<HarnessBridgeState>();
            let running = bridge_state.running.clone();
            let status = start_harness_bridge(app.handle().clone(), workspace_root, running)?;
            let bridge_state = app.state::<HarnessBridgeState>();
            let mut current = bridge_state
                .status
                .lock()
                .map_err(|_| "Failed to lock harness bridge state".to_string())?;
            *current = Some(status);

            // Pre-load whisper model on a background thread (don't block setup)
            let handle = app.handle().clone();
            std::thread::spawn(move || {
                // Load model WITHOUT holding the mutex (this takes a few seconds)
                if let Some(ctx) = dictation::preload_model() {
                    let state = handle.state::<DictationState>();
                    let mut dm = match state.lock() {
                        Ok(guard) => guard,
                        Err(_) => return,
                    };
                    dm.set_ctx(ctx);
                }
            });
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
                    let bridge_name = if cfg!(debug_assertions) {
                        ".repohub-gui-bridge-dev.json"
                    } else {
                        ".repohub-gui-bridge.json"
                    };
                    let _ = fs::remove_file(root.join(bridge_name));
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
            list_all_git_changes,
            read_git_head_file,
            resolve_git_hub_url,
            commit_and_push_all,
            create_terminal_session,
            terminal_write,
            resize_terminal_session,
            close_terminal_session,
            pi_rpc_start_session,
            pi_rpc_send_input,
            pi_rpc_send_answer,
            pi_rpc_send_abort,
            pi_rpc_send_raw,
            pi_rpc_close_session,
            start_dictation,
            stop_dictation,
            append_state_log_line,
            log_metric
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

// ── macOS dock icon ──
// In debug mode, sets a "DEV" badge on the dock tile.
// In all macOS builds, sets the app icon from embedded PNG data so the
// raw release binary (outside .app) shows the correct dock icon.

#[cfg(all(target_os = "macos", debug_assertions))]
fn set_dock_badge() {
    extern "C" {
        fn set_dev_dock_badge();
    }
    unsafe { set_dev_dock_badge() };
}

#[cfg(target_os = "macos")]
fn set_app_dock_icon() {
    extern "C" {
        fn set_app_dock_icon_from_png(data: *const u8, len: usize);
    }
    let icon_data = include_bytes!("../icons/64x64.png");
    unsafe { set_app_dock_icon_from_png(icon_data.as_ptr(), icon_data.len()) };
}

#[cfg(not(target_os = "macos"))]
fn set_app_dock_icon() {}

#[tauri::command]
fn log_metric(msg: String) {
    eprintln!("[metric] {msg}");
}
