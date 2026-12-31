use crate::pi_rpc_ops::RpcGlobalState;
use crate::workspace_ops::current_workspace_root;
use crate::{
    dev_bridge, dev_process_ops, kanban_start, memory_ops, pi_rpc_ops, pi_runtime,
    prerequisite_ops, runtime_cli_tools, screenshot_ops, task_retention_ops, task_successor,
    workspace_ops, workspace_selection_diagnostics,
};
use serde::Serialize;
use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AboutInfo {
    app_name: String,
    package_name: String,
    version: String,
    build_mode: String,
    commit_sha: Option<String>,
    ui_reload_count: u64,
    process_uptime_ms: Option<u64>,
    workspace_root: Option<String>,
    dev_instance_id: Option<String>,
    dev_port: Option<String>,
    dev_bridge_port: Option<String>,
    os: String,
    arch: String,
    pid: u32,
    pi_runtime: pivan_domain::readiness::PiRuntimeDiagnostics,
    workspace_selection_diagnostics: workspace_selection_diagnostics::WorkspaceSelectionDiagnostics,
}

#[tauri::command]
pub(crate) fn complete_dev_bridge_command(
    request_id: String,
    result: serde_json::Value,
) -> Result<(), String> {
    dev_bridge::complete_command(request_id, result)
}

#[tauri::command]
pub(crate) fn resolve_quit_confirmation(
    app: AppHandle,
    request_id: u64,
    action: String,
) -> Result<(), String> {
    crate::quit_confirmation::resolve(&app, request_id, &action)
}

#[tauri::command]
pub(crate) fn close_window_without_confirmation(app: AppHandle) {
    app.exit(0);
}

#[tauri::command]
pub(crate) fn dev_request_quit(app: AppHandle, source: String) -> Result<(), String> {
    crate::quit_confirmation::dev_request(&app, &source)
}

#[tauri::command]
pub(crate) async fn get_memory_snapshot() -> Result<memory_ops::MemorySnapshot, String> {
    tauri::async_runtime::spawn_blocking(memory_ops::get_memory_snapshot)
        .await
        .map_err(|err| format!("memory snapshot task failed: {err}"))?
}

#[tauri::command]
pub(crate) fn write_self_screenshot(
    output_path: String,
    png_data_url: String,
) -> Result<screenshot_ops::ScreenshotCaptureResult, String> {
    screenshot_ops::write_self_screenshot(&output_path, &png_data_url)
}

#[tauri::command]
pub(crate) async fn capture_native_snapshot<R: Runtime>(
    caller: tauri::WebviewWindow<R>,
    output_path: String,
    request: screenshot_ops::SnapshotRequest,
) -> Result<screenshot_ops::ScreenshotCaptureResult, String> {
    screenshot_ops::capture_native(caller, output_path, request).await
}

#[tauri::command]
pub(crate) async fn get_runtime_cli_tools<R: Runtime>(
    app: AppHandle<R>,
) -> Result<Vec<runtime_cli_tools::RuntimeToolDiagnostic>, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        runtime_cli_tools::collect(resource_dir.as_deref())
    })
    .await
    .map_err(|error| format!("runtime inventory task failed: {error}"))
}

#[tauri::command]
pub(crate) async fn get_about_info<R: Runtime>(app: AppHandle<R>) -> Result<AboutInfo, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || collect_about_info(resource_dir))
        .await
        .map_err(|error| format!("About task failed: {error}"))
}

fn collect_about_info(resource_dir: Option<std::path::PathBuf>) -> AboutInfo {
    let workspace_root = current_workspace_root()
        .ok()
        .map(|path| path.to_string_lossy().to_string());
    let build_mode = if cfg!(debug_assertions) {
        "development"
    } else {
        "production"
    };
    let dev_instance_id = std::env::var("PIVAN_DEV_INSTANCE_ID").ok().or_else(|| {
        if cfg!(debug_assertions) {
            Some("primary".to_string())
        } else {
            None
        }
    });
    let dev_port = std::env::var("PIVAN_DEV_PORT").ok().or_else(|| {
        if cfg!(debug_assertions) {
            Some("1420".to_string())
        } else {
            None
        }
    });
    let dev_bridge_port = std::env::var("PIVAN_DEV_BRIDGE_PORT").ok().or_else(|| {
        if cfg!(debug_assertions) {
            Some("17654".to_string())
        } else {
            None
        }
    });
    AboutInfo {
        app_name: "Pivan".to_string(),
        package_name: env!("CARGO_PKG_NAME").to_string(),
        version: option_env!("PIVAN_APP_VERSION")
            .unwrap_or(env!("CARGO_PKG_VERSION"))
            .to_string(),
        build_mode: build_mode.to_string(),
        commit_sha: option_env!("PIVAN_GIT_SHA")
            .or(option_env!("GIT_COMMIT_SHA"))
            .or(option_env!("VERGEN_GIT_SHA"))
            .map(str::to_string),
        ui_reload_count: crate::lifecycle_diagnostics::ui_reload_count(),
        process_uptime_ms: crate::lifecycle_diagnostics::process_uptime_ms(),
        workspace_root,
        dev_instance_id,
        dev_port,
        dev_bridge_port,
        os: std::env::consts::OS.to_string(),
        arch: std::env::consts::ARCH.to_string(),
        pid: std::process::id(),
        pi_runtime: pi_runtime::diagnostics(resource_dir.as_deref()),
        workspace_selection_diagnostics: workspace_selection_diagnostics::snapshot(),
    }
}

#[tauri::command]
pub(crate) async fn run_prerequisite_checks<R: Runtime>(
    app: AppHandle<R>,
    workspace_path: Option<String>,
) -> Result<pivan_domain::readiness::PrerequisiteCheckReport, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_prerequisite_checks(resource_dir, workspace_path)
    })
    .await
    .map_err(|err| format!("Prerequisite check job failed to join: {err}"))
}

#[tauri::command]
pub(crate) async fn run_github_auth_setup_git(
    confirmed: bool,
) -> Result<pivan_domain::readiness::PrerequisiteCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_github_auth_setup_git(confirmed)
    })
    .await
    .map_err(|err| format!("GitHub setup-git job failed to join: {err}"))?
}

#[tauri::command]
pub(crate) async fn run_pi_readiness_check<R: Runtime>(
    app: AppHandle<R>,
) -> Result<pivan_domain::readiness::PiReadinessReport, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_pi_readiness_check(resource_dir)
    })
    .await
    .map_err(|err| format!("Pi readiness check job failed to join: {err}"))
}

#[tauri::command]
pub(crate) async fn cleanup_stale_dev_processes(
    workspace_root: String,
) -> Result<dev_process_ops::DevProcessCleanupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        dev_process_ops::cleanup_stale_dev_processes(workspace_root)
    })
    .await
    .map_err(|err| format!("Dev-process cleanup job failed to join: {err}"))?
}

#[tauri::command]
pub(crate) async fn get_claude_code_subscription(
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(crate::claude_code_subscription::get)
        .await
        .map_err(|_e| "Claude Code settings read interrupted")?
}

#[tauri::command]
pub(crate) async fn save_claude_code_subscription(
    enabled: bool,
    web_search: bool,
    expected_revision: u64,
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::claude_code_subscription::save(enabled, web_search, expected_revision)
    })
    .await
    .map_err(|_e| "Claude Code settings save interrupted")?
}

#[tauri::command]
pub(crate) async fn recheck_claude_code_subscription(
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(crate::claude_code_subscription::recheck)
        .await
        .map_err(|_e| "Claude Code presence check interrupted")?
}

#[tauri::command]
pub(crate) async fn get_needs_you_notifications() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crate::needs_you::enabled)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn set_needs_you_notifications(enabled: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || crate::needs_you::set_enabled(enabled))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn get_speak_notifications() -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(crate::needs_you::speech_enabled)
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn set_speak_notifications(enabled: bool) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || crate::needs_you::set_speech_enabled(enabled))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn get_keep_awake_status<R: Runtime>(
    app: AppHandle<R>,
) -> Result<crate::keep_awake::Status, String> {
    let service = app.state::<crate::keep_awake::Service>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.status())
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn set_keep_awake_enabled<R: Runtime>(
    app: AppHandle<R>,
    enabled: bool,
) -> Result<(), String> {
    let service = app.state::<crate::keep_awake::Service>().inner().clone();
    tauri::async_runtime::spawn_blocking(move || service.set_enabled(enabled))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn get_task_cleanup_preferences(
) -> Result<crate::task_cleanup_preferences::Preference, String> {
    tauri::async_runtime::spawn_blocking(crate::task_cleanup_preferences::get)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn save_task_cleanup_preferences(
    policy: crate::task_cleanup_preferences::Policy,
    expected_revision: u64,
) -> Result<crate::task_cleanup_preferences::Preference, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::task_cleanup_preferences::save(policy, expected_revision)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn start_task_retention_scheduler(
    app: AppHandle,
    state: State<task_retention_ops::SchedulerState>,
    sessions: State<RpcGlobalState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    let sessions = sessions.0.clone();
    let mut save_copies = pi_rpc_ops::task_sessions::save::after_cleanup(move || {
        pi_rpc_ops::task_watch::busy_work(&sessions)
    });
    let after_sweep = Box::new(move |workspace: &std::path::Path, cancelled: &_| {
        save_copies(workspace, cancelled);
        session_cost::update_after_cleanup(&app, workspace);
    });
    task_retention_ops::start(&state, workspace_root, run_id, after_sweep)
}

#[tauri::command]
pub(crate) fn stop_task_retention_scheduler(
    state: State<task_retention_ops::SchedulerState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    task_retention_ops::stop(&state, workspace_root, run_id)
}

#[tauri::command]
pub(crate) async fn read_session_timing(
    session_id: String,
    session_path: String,
    state: State<'_, RpcGlobalState>,
    app: AppHandle,
) -> Result<pi_rpc_ops::timing_storage::TimingRead, String> {
    let owner = state.timing_owner(&session_id)?;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_e| "Timing storage unavailable")?
        .join("session-timing/v1");
    tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::timing_storage::read(owner, &root, &session_path)
    })
    .await
    .map_err(|_e| "Timing read interrupted")?
}

#[tauri::command]
pub(crate) async fn write_session_timing(
    session_id: String,
    session_path: String,
    snapshot: pi_rpc_ops::timing_storage::TimingWrite,
    state: State<'_, RpcGlobalState>,
    app: AppHandle,
) -> Result<u64, String> {
    let owner = state.timing_owner(&session_id)?;
    let root = app
        .path()
        .app_data_dir()
        .map_err(|_e| "Timing storage unavailable")?
        .join("session-timing/v1");
    tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::timing_storage::write(owner, &root, &session_path, snapshot)
    })
    .await
    .map_err(|_e| "Timing write interrupted")?
}

#[tauri::command]
pub(crate) fn set_tool_boundary_guard_enabled(
    session_id: String,
    enabled: bool,
    mode: Option<String>,
    state: State<RpcGlobalState>,
) -> Result<bool, String> {
    state.tool_boundary_guard_with_mode(&session_id, Some(enabled), mode.as_deref())
}

#[tauri::command]
pub(crate) fn get_tool_boundary_guard_enabled(
    session_id: String,
    state: State<RpcGlobalState>,
) -> Result<bool, String> {
    state.tool_boundary_guard(&session_id, None)
}

#[tauri::command]
pub(crate) async fn task_successor_operation(
    operation: String,
    id: Option<String>,
    outcome: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        task_successor::operation(
            &workspace_ops::current_workspace_root()?,
            &operation,
            id.as_deref(),
            outcome.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn kanban_start_claim(
    task_path: String,
    release_token: Option<String>,
) -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(move || {
        kanban_start::claim(
            &workspace_ops::current_workspace_root()?,
            &task_path,
            release_token.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) fn frontend_recovery_begin() -> Result<crate::frontend_recovery::Bootstrap, String> {
    crate::frontend_recovery::begin(
        workspace_ops::current_workspace_root()?
            .to_string_lossy()
            .into_owned(),
    )
}

#[tauri::command]
pub(crate) fn frontend_recovery_save(
    lease: pivan_domain::frontend_recovery::Lease,
    revision: u64,
    checkpoint: pivan_domain::frontend_recovery::Checkpoint,
) -> Result<(), String> {
    crate::frontend_recovery::save(lease, revision, checkpoint)
}

#[tauri::command]
pub(crate) fn frontend_recovery_inventory(
    lease: pivan_domain::frontend_recovery::Lease,
    state: tauri::State<'_, pi_rpc_ops::RpcGlobalState>,
) -> Result<Vec<pi_rpc_ops::recovery::InventoryItem>, String> {
    crate::frontend_recovery::verify(&lease)?;
    let root = workspace_ops::current_workspace_root()?
        .to_string_lossy()
        .into_owned();
    let result = pi_rpc_ops::recovery::inventory(&state, &root)?;
    crate::frontend_recovery::verify(&lease)?;
    Ok(result)
}

#[tauri::command]
pub(crate) async fn frontend_recovery_attach(
    lease: pivan_domain::frontend_recovery::Lease,
    session_id: String,
    state: tauri::State<'_, pi_rpc_ops::RpcGlobalState>,
) -> Result<pi_rpc_ops::recovery::Attachment, String> {
    crate::frontend_recovery::verify(&lease)?;
    let root = workspace_ops::current_workspace_root()?
        .to_string_lossy()
        .into_owned();
    let state = pi_rpc_ops::RpcGlobalState(state.0.clone());
    let current_lease = lease.clone();
    let attachment = tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::recovery::attach(&state, &session_id, &root, || {
            crate::frontend_recovery::verify(&current_lease)
        })
    })
    .await
    .map_err(|e| e.to_string())??;
    crate::frontend_recovery::verify(&lease)?;
    Ok(attachment)
}

pub(crate) mod ci_monitor;
pub(crate) mod duty_requests;
pub(crate) mod git;
pub(crate) mod pi_rpc;
pub(crate) mod session_cost;
pub(crate) mod web_inspector;
pub(crate) mod workspace;
pub(crate) mod workspace_entries;
pub(crate) mod workspace_files;
pub(crate) mod workspace_template;

#[cfg(test)]
mod tests;
