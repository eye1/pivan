mod app_operations;
mod ci_monitor_ops;
mod dev_bridge;
mod dev_process_ops;
mod diagnostic_probe;
mod exec_env;
mod file_watcher;
mod git_image;
mod git_ops;
mod harness_runtime;
mod kanban_start;
mod local_ci_history;
mod managed_git_tools;
mod managed_python;
mod memory_ops;
mod memory_reclaim_ops;
mod pi_auth_ops;
mod pi_rpc_diff;
mod pi_rpc_ops;
mod pi_runtime;
mod prerequisite_ops;
mod prompt_template_ops;
mod remote_ci_ops;
mod runtime_cli_tools;
mod screenshot_ops;
mod session_id_ops;
pub mod single_instance;
mod source_browser_ops;
mod state_log;
mod task_created;
mod task_identity;
mod task_metadata;
mod task_resource_fence;
mod task_retention_ops;
mod task_start;
mod task_start_ops;
mod task_successor;
mod tool_boundary_guard;
mod webview_origin;
mod workspace_ops;
mod workspace_selection_diagnostics;

use local_ci_history::{init_local_ci_history, LocalCiHistory, LocalCiHistoryErrorRequest};
use pi_rpc_ops::RpcGlobalState;
use serde::{Deserialize, Serialize};
use session_id_ops::SessionIdState;
use state_log::{append_state_log_line, init_state_log};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};
use tauri_plugin_window_state::{Builder as WindowStateBuilder, StateFlags};
use workspace_ops::current_workspace_root;

pub(crate) type CiMonitorSchedulerState = ci_monitor_ops::CiMonitorSchedulerState;
pub(crate) type RemoteCiMonitorSchedulerState = remote_ci_ops::RemoteCiMonitorSchedulerState;
pub(crate) type LocalCiHistoryState = Arc<LocalCiHistory>;

fn main_window_state_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

#[cfg(test)]
pub(crate) mod test_support {
    use std::ffi::OsString;
    use std::path::Path;
    use std::sync::{Mutex, MutexGuard, OnceLock};

    pub(crate) struct TestEnvironmentGuard {
        _lock: MutexGuard<'static, ()>,
        routing: Vec<(OsString, OsString)>,
    }

    fn is_session_routing(key: &str) -> bool {
        key.starts_with("PIVAN_SOURCE_")
            || matches!(
                key,
                "BASH_ENV"
                    | "PIVAN_MANAGED_GIT_TOOLS_ROOT"
                    | "PIVAN_WORKSPACE_ROOT"
                    | "PIVAN_WORKTREE_ROOT"
                    | "PIVAN_REPOSITORIES_ROOT"
                    | "PIVAN_TASK_PATH"
                    | "PIVAN_TASK_SCRATCH"
                    | "PIVAN_EPIC_PATH"
                    | "PIVAN_EPIC_ID"
                    | "PIVAN_REPO_NAME"
                    | "PIVAN_REPO_PATH"
                    | "PIVAN_GUI_PATH"
                    | "PIVAN_TASK_CREATED_CHANNEL"
                    | "PIVAN_HARNESS_PYTHON"
                    | "PIVAN_HARNESS_RUNTIME_ROOT"
                    | "PIVAN_HARNESS_PACKAGE_ROOT"
            )
    }

    fn take_session_routing() -> Vec<(OsString, OsString)> {
        let routing: Vec<_> = std::env::vars_os()
            .filter(|(key, _)| is_session_routing(&key.to_string_lossy()))
            .collect();
        for (key, _) in &routing {
            std::env::remove_var(key);
        }
        routing
    }

    impl Drop for TestEnvironmentGuard {
        fn drop(&mut self) {
            take_session_routing();
            for (key, value) in &self.routing {
                std::env::set_var(key, value);
            }
        }
    }

    pub(crate) fn env_guard() -> TestEnvironmentGuard {
        static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
        let lock = LOCK
            .get_or_init(|| Mutex::new(()))
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        // Defense in depth: even direct cargo test from Pi must not let a
        // fixture's HOME fallback resolve to the operator's live roots.
        TestEnvironmentGuard {
            _lock: lock,
            routing: take_session_routing(),
        }
    }

    pub(crate) struct EnvVarGuard {
        key: &'static str,
        previous: Option<OsString>,
    }

    impl EnvVarGuard {
        pub(crate) fn set(key: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(previous) => std::env::set_var(self.key, previous),
                None => std::env::remove_var(self.key),
            }
        }
    }

    pub(crate) struct HomeGuard(Option<OsString>);

    impl HomeGuard {
        pub(crate) fn set(path: &Path) -> Self {
            let previous = std::env::var_os("HOME");
            std::env::set_var("HOME", path);
            Self(previous)
        }
    }

    impl Drop for HomeGuard {
        fn drop(&mut self) {
            match &self.0 {
                Some(previous) => std::env::set_var("HOME", previous),
                None => std::env::remove_var("HOME"),
            }
        }
    }

    pub(crate) struct IsolatedWorkspaceRootGuard {
        _home: HomeGuard,
        _workspace_root: EnvVarGuard,
        _runtime_root: crate::workspace_ops::RuntimeWorkspaceRootGuard,
    }

    impl IsolatedWorkspaceRootGuard {
        pub(crate) fn set(workspace_root: &Path, home: &Path) -> Self {
            Self {
                _home: HomeGuard::set(home),
                _workspace_root: EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", workspace_root),
                _runtime_root: crate::workspace_ops::RuntimeWorkspaceRootGuard::clear(),
            }
        }
    }
}

const MAX_FILE_SIZE: u64 = 50 * 1024 * 1024; // 50 MB — guard against oversized editor writes
const MAX_PREVIEW_FILE_SIZE: u64 = 2 * 1024 * 1024; // 2 MiB — guard internal preview reads over IPC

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
    repositories_root: String,
    epics: Vec<EpicSummary>,
    repos: Vec<RepoSummary>,
    current_user: WorkspaceCurrentUser,
    historical_task_paths: std::collections::BTreeMap<String, String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct WorkspaceCurrentUser {
    name: Option<String>,
    error: Option<String>,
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
    has_tech_spec: bool,
    status_text: Option<String>,
    progress_text: Option<String>,
    progress_percent: Option<u8>,
    task_creation_state: String,
    created_by: Option<String>,
    created_date: Option<String>,
    completed_at: Option<String>,
    goal_text: Option<String>,
    whats_left_text: Option<String>,
    notes_text: Option<String>,
    plan_goal_text: Option<String>,
    plan_summary_text: Option<String>,
    lock: Option<LockInfo>,
    kanban: Option<task_metadata::KanbanMetadata>,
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
    display_name: String,
    root_kind: String,
    root_kind_label: String,
    repo_name: Option<String>,
    worktree_name: Option<String>,
    branch: Option<String>,
    upstream: Option<String>,
    ahead_by: Option<u32>,
    behind_by: Option<u32>,
    files: Vec<GitChangedFile>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AboutInfo {
    app_name: String,
    package_name: String,
    version: String,
    build_mode: String,
    commit_sha: Option<String>,
    workspace_root: Option<String>,
    dev_instance_id: Option<String>,
    dev_port: Option<String>,
    dev_bridge_port: Option<String>,
    os: String,
    arch: String,
    pid: u32,
    pi_runtime: pi_runtime::PiRuntimeDiagnostics,
    workspace_selection_diagnostics: workspace_selection_diagnostics::WorkspaceSelectionDiagnostics,
}

#[tauri::command]
fn complete_dev_bridge_command(
    request_id: String,
    result: serde_json::Value,
) -> Result<(), String> {
    dev_bridge::complete_command(request_id, result)
}

#[tauri::command]
async fn get_memory_snapshot() -> Result<memory_ops::MemorySnapshot, String> {
    tauri::async_runtime::spawn_blocking(memory_ops::get_memory_snapshot)
        .await
        .map_err(|err| format!("memory snapshot task failed: {err}"))?
}

#[tauri::command]
async fn cleanup_stale_pi_rpc_children(
    expected_pids: Vec<u32>,
) -> Result<memory_ops::StalePiChildCleanupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        memory_ops::cleanup_stale_pi_rpc_children(expected_pids)
    })
    .await
    .map_err(|err| format!("stale Pi child cleanup task failed: {err}"))?
}

#[tauri::command]
fn write_self_screenshot(
    output_path: String,
    png_data_url: String,
) -> Result<screenshot_ops::ScreenshotCaptureResult, String> {
    screenshot_ops::write_self_screenshot(&output_path, &png_data_url)
}

#[tauri::command]
async fn get_runtime_cli_tools<R: Runtime>(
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
async fn get_about_info<R: Runtime>(app: AppHandle<R>) -> Result<AboutInfo, String> {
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
async fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    tauri::async_runtime::spawn_blocking(workspace_ops::scan_current_workspace)
        .await
        .map_err(|error| format!("Workspace scan task failed: {error}"))?
}

#[tauri::command]
fn get_workspace_setup_state() -> workspace_ops::WorkspaceSetupState {
    workspace_ops::get_workspace_setup_state()
}

#[tauri::command]
fn get_pivan_worktree_root_info() -> workspace_ops::PivanWorktreeRootInfo {
    workspace_ops::pivan_worktree_root_info()
}

#[tauri::command]
fn validate_workspace_root(path: String) -> workspace_ops::WorkspaceValidationResult {
    workspace_ops::validate_workspace_root(path)
}

#[tauri::command]
fn select_workspace_root(app: AppHandle, path: String) -> Result<WorkspaceSummary, String> {
    let summary = workspace_ops::select_workspace_root(path)?;
    task_retention_ops::cancel_current(&app.state::<task_retention_ops::SchedulerState>())?;
    start_workspace_runtime(&app, std::path::Path::new(&summary.root))?;
    Ok(summary)
}

#[tauri::command]
fn clear_workspace_selection(app: AppHandle) -> Result<(), String> {
    app.state::<file_watcher::FileWatcherState>().stop()?;
    task_retention_ops::cancel_current(&app.state::<task_retention_ops::SchedulerState>())?;
    workspace_ops::clear_workspace_selection()
}

#[tauri::command]
fn reset_workspace_and_restart(app: AppHandle) -> Result<(), String> {
    app.state::<file_watcher::FileWatcherState>().stop()?;
    task_retention_ops::cancel_current(&app.state::<task_retention_ops::SchedulerState>())?;
    workspace_ops::clear_workspace_selection()?;
    app.restart();
}

#[tauri::command]
fn restart_app_for_memory_reclaim(app: AppHandle) -> Result<(), String> {
    memory_reclaim_ops::restart(&app)
}

#[tauri::command]
fn prepare_workspace_clone(
    target_path: Option<String>,
    remote: Option<String>,
) -> workspace_ops::WorkspaceClonePlan {
    workspace_ops::prepare_workspace_clone(target_path, remote)
}

#[tauri::command]
fn prepare_workspace_scaffold(target_path: Option<String>) -> workspace_ops::WorkspaceScaffoldPlan {
    workspace_ops::prepare_workspace_scaffold(target_path)
}

#[tauri::command]
async fn create_workspace_scaffold(
    app: AppHandle,
    target_path: String,
    confirmed: bool,
) -> Result<WorkspaceSummary, String> {
    let summary = tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::create_workspace_scaffold(target_path, confirmed)
    })
    .await
    .map_err(|err| format!("Workspace scaffold job failed to join: {err}"))??;
    start_workspace_runtime(&app, std::path::Path::new(&summary.root))?;
    Ok(summary)
}

#[tauri::command]
async fn clone_workspace(
    app: AppHandle,
    target_path: String,
    remote: Option<String>,
    confirmed: bool,
) -> Result<workspace_ops::WorkspaceCloneResult, String> {
    let result = tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::clone_workspace(target_path, remote, confirmed)
    })
    .await
    .map_err(|err| format!("Workspace clone job failed to join: {err}"))??;
    if let Some(root) = result.selected_workspace_root() {
        start_workspace_runtime(&app, std::path::Path::new(root))?;
    }
    Ok(result)
}

#[tauri::command]
async fn run_prerequisite_checks<R: Runtime>(
    app: AppHandle<R>,
    workspace_path: Option<String>,
) -> Result<prerequisite_ops::PrerequisiteCheckReport, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_prerequisite_checks(resource_dir, workspace_path)
    })
    .await
    .map_err(|err| format!("Prerequisite check job failed to join: {err}"))
}

#[tauri::command]
async fn run_github_auth_setup_git(
    confirmed: bool,
) -> Result<prerequisite_ops::PrerequisiteCheckResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_github_auth_setup_git(confirmed)
    })
    .await
    .map_err(|err| format!("GitHub setup-git job failed to join: {err}"))?
}

#[tauri::command]
async fn run_pi_readiness_check<R: Runtime>(
    app: AppHandle<R>,
) -> Result<prerequisite_ops::PiReadinessReport, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    tauri::async_runtime::spawn_blocking(move || {
        prerequisite_ops::run_pi_readiness_check(resource_dir)
    })
    .await
    .map_err(|err| format!("Pi readiness check job failed to join: {err}"))
}

#[tauri::command]
async fn source_browser(
    request: source_browser_ops::SourceRequest,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || source_browser_ops::execute(request))
        .await
        .map_err(|e| format!("Source browser job failed: {e}"))?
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
fn read_workspace_prompt_template(
    id: String,
) -> Result<prompt_template_ops::WorkspacePromptTemplate, String> {
    prompt_template_ops::read_workspace_prompt_template(id)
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
async fn search_workspace_files(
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
fn write_workspace_file(
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    workspace_ops::write_workspace_file(path, content, expected_content)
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

fn start_workspace_runtime(
    app: &AppHandle,
    workspace_root: &std::path::Path,
) -> Result<(), String> {
    init_state_log(workspace_root.to_string_lossy().as_ref())?;
    init_local_ci_history(workspace_root.to_string_lossy().as_ref());
    app.state::<file_watcher::FileWatcherState>()
        .start_or_replace(workspace_root.to_path_buf(), app.clone())
}

async fn run_git_job<T, F>(label: &'static str, job: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(job)
        .await
        .map_err(|err| format!("Git backend job {label} failed to join: {err}"))?
}

#[tauri::command]
async fn list_all_git_changes(include_clean: Option<bool>) -> Result<Vec<GitRepoStatus>, String> {
    run_git_job("list_all_git_changes", move || {
        git_ops::list_all_git_changes(include_clean.unwrap_or(false))
    })
    .await
}

#[tauri::command]
async fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    run_git_job("read_git_head_file", move || {
        git_ops::read_git_head_file(path)
    })
    .await
}

#[tauri::command]
async fn read_git_image(path: String) -> Result<git_image::GitImagePreview, String> {
    run_git_job("read_git_image", move || git_image::read_git_image(path)).await
}

#[tauri::command]
async fn read_git_working_tree_file(path: String) -> Result<String, String> {
    run_git_job("read_git_working_tree_file", move || {
        git_ops::read_git_working_tree_file(path)
    })
    .await
}

#[tauri::command]
async fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
    run_git_job("resolve_git_hub_url", move || {
        git_ops::resolve_git_hub_url(path)
    })
    .await
}

#[tauri::command]
async fn commit_and_push_all(path: String, message: Option<String>) -> Result<String, String> {
    run_git_job("commit_and_push_all", move || {
        git_ops::commit_and_push_all(path, message)
    })
    .await
}

#[tauri::command]
async fn commit_and_push_selected(
    path: String,
    selected_paths: Vec<String>,
    message: Option<String>,
) -> Result<String, String> {
    run_git_job("commit_and_push_selected", move || {
        git_ops::commit_and_push_selected(path, selected_paths, message)
    })
    .await
}

#[tauri::command]
async fn sync_workspace_on_pi_start() -> Result<String, String> {
    run_git_job(
        "sync_workspace_on_pi_start",
        git_ops::sync_workspace_on_pi_start,
    )
    .await
}

#[tauri::command]
async fn sync_workspace_on_pi_turn_done(pending_paths: Vec<String>) -> Result<String, String> {
    run_git_job("sync_workspace_on_pi_turn_done", move || {
        git_ops::sync_workspace_on_pi_turn_done(pending_paths)
    })
    .await
}

#[tauri::command]
async fn sync_workspace_harness_changes() -> Result<String, String> {
    run_git_job(
        "sync_workspace_harness_changes",
        git_ops::sync_workspace_harness_changes,
    )
    .await
}

#[tauri::command]
async fn cleanup_stale_dev_processes(
    workspace_root: String,
) -> Result<dev_process_ops::DevProcessCleanupResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        dev_process_ops::cleanup_stale_dev_processes(workspace_root)
    })
    .await
    .map_err(|err| format!("Dev-process cleanup job failed to join: {err}"))?
}

#[tauri::command]
async fn query_pr_ci_status(
    pr_ref: String,
    repo_path: Option<String>,
) -> Result<ci_monitor_ops::PrCiStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::query_pr_ci_status(pr_ref, repo_path)
    })
    .await
    .map_err(|err| format!("CI monitor job failed to join: {err}"))?
}

#[tauri::command]
async fn query_ci_monitor_snapshot(
    app: AppHandle,
    request: ci_monitor_ops::CiMonitorStartRequest,
) -> Result<ci_monitor_ops::CiMonitorSnapshot, String> {
    let workspace_root = request.workspace_root.clone();
    let snapshot = tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::query_ci_monitor_snapshot(request)
    })
    .await
    .map_err(|err| format!("CI monitor snapshot job failed to join: {err}"))?;
    if let Some(observation) =
        ci_monitor_ops::local_history_observation(&workspace_root, &snapshot.workspace_health)
    {
        let history = app.state::<LocalCiHistoryState>();
        let _ = history.record_observation(&observation);
    }
    Ok(snapshot)
}

#[tauri::command]
async fn record_local_ci_history_error(
    state: State<'_, LocalCiHistoryState>,
    request: LocalCiHistoryErrorRequest,
) -> Result<(), String> {
    let history = state.inner().clone();
    let _ = tauri::async_runtime::spawn_blocking(move || {
        history.record_orchestration_error(request);
    })
    .await;
    Ok(())
}

#[tauri::command]
fn start_ci_monitor_scheduler(
    app: AppHandle,
    state: State<CiMonitorSchedulerState>,
    request: ci_monitor_ops::CiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = ci_monitor_ops::scheduler_channel();
    let interval = ci_monitor_ops::scheduler_interval(&request);
    let cancelled = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        scheduler.cancellation()
    };

    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::run_ci_monitor_scheduler(command_rx, interval, || {
            let snapshot = ci_monitor_ops::query_ci_monitor_snapshot_cancellable(
                request.clone(),
                Some(&cancelled),
            );
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            let history = app.state::<LocalCiHistoryState>();
            if let Some(observation) = ci_monitor_ops::local_history_observation(
                &request.workspace_root,
                &snapshot.workspace_health,
            ) {
                let _ = history.record_observation(&observation);
            }
            if let Err(error) = app.emit("ci-monitor:snapshot", snapshot) {
                history.record_orchestration_error(LocalCiHistoryErrorRequest {
                    workspace_root: request.workspace_root.clone(),
                    monitor_stage: "snapshot-emit".to_string(),
                    summary: "Local harness check snapshot could not be emitted".to_string(),
                    error: error.to_string(),
                });
            }
        });
    });
    Ok(())
}

#[tauri::command]
fn request_ci_monitor_run(state: State<CiMonitorSchedulerState>) -> Result<(), String> {
    ci_monitor_ops::request_scheduler_run(&state)
}

#[tauri::command]
fn stop_ci_monitor_scheduler(state: State<CiMonitorSchedulerState>) -> Result<(), String> {
    ci_monitor_ops::stop_scheduler(&state)
}

#[tauri::command]
async fn query_remote_ci_monitor_snapshot(
    request: remote_ci_ops::RemoteCiMonitorStartRequest,
) -> Result<remote_ci_ops::RemoteCiMonitorSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        remote_ci_ops::query_remote_ci_monitor_snapshot(request)
    })
    .await
    .map_err(|err| format!("Remote CI monitor snapshot job failed to join: {err}"))
}

#[tauri::command]
fn start_remote_ci_monitor_scheduler(
    app: AppHandle,
    state: State<RemoteCiMonitorSchedulerState>,
    request: remote_ci_ops::RemoteCiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = remote_ci_ops::scheduler_channel();
    let interval = remote_ci_ops::scheduler_interval(&request);
    let cancelled = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        scheduler.cancellation()
    };

    tauri::async_runtime::spawn_blocking(move || {
        remote_ci_ops::run_remote_ci_monitor_scheduler(command_rx, interval, || {
            let observation = remote_ci_ops::query_remote_ci_monitor_observation_cancellable(
                request.clone(),
                Some(&cancelled),
            );
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            match observation {
                remote_ci_ops::RemoteCiMonitorObservation::Snapshot(snapshot) => {
                    let _ = app.emit("remote-ci-monitor:snapshot", snapshot);
                }
                remote_ci_ops::RemoteCiMonitorObservation::SuppressedTransient {
                    error, ..
                } => {
                    eprintln!(
                        "Remote CI observation skipped after transient kanban.json contention: {error}"
                    );
                }
            }
        });
    });
    Ok(())
}

#[tauri::command]
fn request_remote_ci_monitor_run(
    state: State<RemoteCiMonitorSchedulerState>,
) -> Result<(), String> {
    remote_ci_ops::request_scheduler_run(&state)
}

#[tauri::command]
fn stop_remote_ci_monitor_scheduler(
    state: State<RemoteCiMonitorSchedulerState>,
) -> Result<(), String> {
    remote_ci_ops::stop_scheduler(&state)
}

#[tauri::command]
fn start_task_retention_scheduler(
    state: State<task_retention_ops::SchedulerState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    task_retention_ops::start(&state, workspace_root, run_id)
}

#[tauri::command]
fn stop_task_retention_scheduler(
    state: State<task_retention_ops::SchedulerState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    task_retention_ops::stop(&state, workspace_root, run_id)
}

// ── Pi RPC commands ──

#[tauri::command]
fn set_tool_boundary_guard_enabled(
    enabled: bool,
    app: AppHandle,
    state: State<tool_boundary_guard::ToolBoundaryGuardState>,
) -> Result<(), String> {
    let cache = app.path().app_cache_dir().map_err(|e| e.to_string())?;
    state.publish(&cache, enabled)
}

fn pi_rpc_start_session_inner<R: Runtime>(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    authority: task_start_ops::StartAuthority,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<u32, String> {
    // Register in SessionIdState to get a numeric cockpit session ID.
    let session_id_state: State<SessionIdState> = app.state();
    let numeric_id = session_id_state.register_rpc_session(&session_id);

    pi_rpc_ops::spawn_rpc_session(
        &session_id,
        session_prompt.as_deref(),
        pi_rpc_ops::PiRpcStartup {
            session_file_path: session_path.as_deref(),
            successor_request_id: authority.successor_request_id.as_deref(),
            task_start_claim: authority.task_start_claim.as_ref(),
        },
        session_context,
        app,
        state.0.clone(),
        numeric_id,
    )?;
    Ok(numeric_id)
}

#[tauri::command]
fn pi_rpc_start_session(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    start_authority: Option<task_start_ops::StartAuthority>,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<u32, String> {
    pi_rpc_start_session_inner(
        session_id,
        session_prompt,
        session_path,
        session_context,
        start_authority.unwrap_or_default(),
        app,
        state,
    )
}

#[tauri::command]
async fn pi_rpc_task_created_snapshot(
    session_id: String,
    acknowledged_origin: Option<String>,
    acknowledged_event_id: Option<String>,
    state: State<'_, RpcGlobalState>,
) -> Result<task_created::Snapshot, String> {
    let sessions = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = workspace_ops::current_workspace_root()?;
        let channel = {
            let sessions = sessions.lock().map_err(|e| e.to_string())?;
            sessions
                .get(&session_id)
                .ok_or("session-unavailable")?
                .task_created_channel
                .clone()
        };
        Ok(match channel {
            Some(channel) => channel.lock().map_err(|e| e.to_string())?.reconcile(
                &workspace,
                acknowledged_origin.as_deref(),
                acknowledged_event_id.as_deref(),
            )?,
            None => task_created::unsupported(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn pi_rpc_task_ready(
    session_id: String,
    operation: String,
    event_id: Option<String>,
    enabled: Option<bool>,
    outcome: Option<String>,
    state: State<'_, RpcGlobalState>,
) -> Result<serde_json::Value, String> {
    let sessions = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = workspace_ops::current_workspace_root()?;
        let channel = sessions
            .lock()
            .map_err(|e| e.to_string())?
            .get(&session_id)
            .ok_or("session-unavailable")?
            .task_created_channel
            .clone()
            .ok_or("task-ready capability unavailable")?;
        let result = channel.lock().map_err(|e| e.to_string())?.ready_operation(
            &workspace,
            &operation,
            event_id.as_deref(),
            enabled,
            outcome.as_deref(),
        );
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn task_successor_operation(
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
async fn task_successor_configure(
    predecessor: String,
    successor: Option<String>,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        task_successor::configure(
            &workspace_ops::current_workspace_root()?,
            &predecessor,
            successor.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn kanban_start_claim(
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
fn pi_rpc_update_session_shell_context(
    session_id: String,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_ops::update_pi_rpc_shell_context(&session_id, session_context, &state.0)
}

#[tauri::command]
fn pi_rpc_build_kanban_session_path(
    task_path: String,
    run_id: String,
    attempt: u32,
) -> Result<String, String> {
    pi_rpc_ops::build_kanban_session_path(&task_path, &run_id, attempt)
}

#[tauri::command]
fn pi_rpc_get_available_models_snapshot<R: Runtime>(
    app: AppHandle<R>,
) -> Result<serde_json::Value, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    pi_rpc_ops::get_available_models_snapshot(resource_dir.as_deref())
}

#[tauri::command]
fn pi_rpc_get_settings_snapshot() -> Result<serde_json::Value, String> {
    let content = pi_rpc_ops::read_settings_json()?;
    Ok(pi_rpc_ops::parse_settings_response(&content))
}

#[tauri::command]
fn pi_rpc_list_sessions_snapshot() -> Result<serde_json::Value, String> {
    let content = pi_rpc_ops::list_sessions_json()?;
    serde_json::from_str(&content).map_err(|e| format!("Failed to parse sessions: {e}"))
}

#[tauri::command]
fn pi_rpc_create_temp_image_attachment(
    name: Option<String>,
    mime_type: String,
    data_base64: String,
) -> Result<pi_rpc_ops::PiRpcTempImageAttachment, String> {
    pi_rpc_ops::create_temp_image_attachment(name, mime_type, data_base64)
}

#[tauri::command]
fn pi_rpc_delete_temp_image_attachment(temp_path: String) -> Result<bool, String> {
    pi_rpc_ops::delete_temp_image_attachment(&temp_path)
}

#[tauri::command]
fn pi_rpc_send_input(
    session_id: String,
    message: String,
    images: Option<Vec<pi_rpc_ops::PiRpcPromptImageInput>>,
    operator_input: Option<bool>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    let images = images.unwrap_or_default();
    if operator_input == Some(true) {
        if let Some(channel) = &handle.start_channel {
            channel
                .lock()
                .map_err(|e| e.to_string())?
                .operator_input(&message)?;
        }
    }
    handle.send_prompt(&message, &images)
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
    if let Some(channel) = &handle.start_channel {
        channel
            .lock()
            .map_err(|e| e.to_string())?
            .operator_input(&format!("Question {question_id}: {value}"))?;
    }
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

fn pi_rpc_send_raw_inner<R: Runtime>(
    session_id: String,
    json: String,
    app: AppHandle<R>,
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
                // Emit Pivan command docs from .agents/commands/ before forwarding to pi.
                // Pi's response (extensions) arrives separately via the event loop.
                if let Ok(ws_root) = crate::workspace_ops::current_workspace_root() {
                    let ws_path = std::path::Path::new(&ws_root);
                    let agent_cmds = crate::pi_rpc_ops::scan_agent_commands(ws_path);
                    let _ = app.emit(
                        "pi-rpc:workspace-commands",
                        serde_json::json!({
                            "sessionId": session_id,
                            "commands": agent_cmds,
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
fn pi_rpc_find_session_path_by_name(name: String) -> Result<Option<String>, String> {
    pi_rpc_ops::find_session_path_by_name(&name)
}

#[tauri::command]
fn pi_rpc_resolve_session_path(session_path: Option<String>) -> Result<Option<String>, String> {
    pi_rpc_ops::resolve_session_path(session_path.as_deref())
}

#[tauri::command]
fn pi_rpc_send_raw(
    session_id: String,
    json: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_send_raw_inner(session_id, json, app, state)
}

const PI_RPC_SESSION_ACTIVITY_LOAD_LIMIT: usize = 400;

#[tauri::command]
fn pi_rpc_load_session_activity(
    session_path: String,
    stop_message_id: Option<String>,
) -> Result<serde_json::Value, String> {
    pi_rpc_ops::load_session_activity(
        std::path::Path::new(&session_path),
        PI_RPC_SESSION_ACTIVITY_LOAD_LIMIT,
        stop_message_id.as_deref(),
    )
}

#[tauri::command]
async fn pi_rpc_hydrate_activity_entry(
    hydrate_ref: pi_rpc_ops::PiRpcActivityHydrateRef,
    original_type: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::hydrate_session_activity_entry(&hydrate_ref, &original_type)
    })
    .await
    .map_err(|e| format!("Failed to join activity hydration task: {e}"))?
}

fn pi_rpc_close_session_inner<R: Runtime>(
    session_id: String,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let removed_handle = {
        let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
        sessions.remove(&session_id)
    };
    if let Some(handle) = removed_handle.as_ref() {
        handle.terminate_child();
    }

    // Unregister from SessionIdState so stale cockpit session IDs are rejected.
    if let Some(session_id_state) = app.try_state::<SessionIdState>() {
        session_id_state.remove_rpc_session(&session_id);
    }

    Ok(())
}

#[tauri::command]
fn pi_rpc_close_session(
    session_id: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_close_session_inner(session_id, app, state)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    if let Err(err) = tauri::Builder::default()
        .register_uri_scheme_protocol(
            webview_origin::PIVAN_SCHEME,
            webview_origin::handle_pivan_asset,
        )
        .menu(build_app_menu)
        .on_menu_event(|app, event| {
            if event.id() == "show-about" {
                let _ = app.emit("show-about", ());
            }
        })
        .manage(SessionIdState::default())
        .manage(CiMonitorSchedulerState::default())
        .manage(RemoteCiMonitorSchedulerState::default())
        .manage(task_retention_ops::SchedulerState::default())
        .manage(Arc::new(LocalCiHistory::default()))
        .manage(RpcGlobalState::new())
        .manage(pi_auth_ops::PiAuthOperationRegistry::default())
        .manage(tool_boundary_guard::ToolBoundaryGuardState::default())
        .setup(|app| setup_app_runtime(app))
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .plugin(
            WindowStateBuilder::default()
                .with_state_flags(main_window_state_flags())
                .build(),
        )
        .invoke_handler(tauri::generate_handler![
            complete_dev_bridge_command,
            get_memory_snapshot,
            cleanup_stale_pi_rpc_children,
            write_self_screenshot,
            get_about_info,
            get_runtime_cli_tools,
            scan_current_workspace,
            get_workspace_setup_state,
            get_pivan_worktree_root_info,
            validate_workspace_root,
            select_workspace_root,
            clear_workspace_selection,
            reset_workspace_and_restart,
            restart_app_for_memory_reclaim,
            prepare_workspace_clone,
            prepare_workspace_scaffold,
            create_workspace_scaffold,
            clone_workspace,
            run_prerequisite_checks,
            run_github_auth_setup_git,
            run_pi_readiness_check,
            pi_auth_ops::pi_auth_list_providers,
            pi_auth_ops::pi_auth_login,
            pi_auth_ops::pi_auth_start_login,
            pi_auth_ops::pi_auth_respond_prompt,
            pi_auth_ops::pi_auth_cancel_operation,
            pi_auth_ops::pi_auth_logout,
            read_workspace_directory,
            source_browser,
            read_workspace_file,
            read_workspace_prompt_template,
            read_workspace_asset_data_url,
            open_workspace_path_in_default_app,
            write_workspace_file,
            search_workspace_files,
            create_workspace_directory,
            create_workspace_file,
            delete_workspace_entry,
            list_all_git_changes,
            read_git_head_file,
            read_git_working_tree_file,
            read_git_image,
            resolve_git_hub_url,
            commit_and_push_all,
            commit_and_push_selected,
            sync_workspace_on_pi_start,
            sync_workspace_on_pi_turn_done,
            sync_workspace_harness_changes,
            cleanup_stale_dev_processes,
            query_pr_ci_status,
            query_ci_monitor_snapshot,
            record_local_ci_history_error,
            start_ci_monitor_scheduler,
            request_ci_monitor_run,
            stop_ci_monitor_scheduler,
            query_remote_ci_monitor_snapshot,
            start_remote_ci_monitor_scheduler,
            request_remote_ci_monitor_run,
            stop_remote_ci_monitor_scheduler,
            start_task_retention_scheduler,
            stop_task_retention_scheduler,
            pi_rpc_start_session,
            set_tool_boundary_guard_enabled,
            pi_rpc_update_session_shell_context,
            pi_rpc_task_created_snapshot,
            pi_rpc_task_ready,
            kanban_start_claim,
            task_successor_operation,
            task_successor_configure,
            task_start_ops::task_start_pending,
            task_start_ops::task_start_operation,
            task_start_ops::task_chain_snapshot,
            task_start_ops::task_chain_approve,
            task_start_ops::task_chain_configure,
            pi_rpc_build_kanban_session_path,
            pi_rpc_get_available_models_snapshot,
            pi_rpc_get_settings_snapshot,
            pi_rpc_list_sessions_snapshot,
            pi_rpc_create_temp_image_attachment,
            pi_rpc_delete_temp_image_attachment,
            pi_rpc_send_input,
            pi_rpc_send_answer,
            pi_rpc_send_abort,
            pi_rpc_find_session_path_by_name,
            pi_rpc_resolve_session_path,
            pi_rpc_send_raw,
            pi_rpc_load_session_activity,
            pi_rpc_hydrate_activity_entry,
            pi_rpc_close_session,
            append_state_log_line,
            log_metric
        ])
        .run(tauri::generate_context!())
    {
        eprintln!("error while running tauri application: {err}");
    }
}

/// Build the macOS application menu (app submenu with About/Services/Hide/Quit
/// and an Edit submenu with cut/copy/paste/undo/redo).
/// On non-macOS targets this returns an empty menu, matching the prior inline
/// behaviour.
fn build_app_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    let menu = tauri::menu::Menu::new(app)?;
    #[cfg(target_os = "macos")]
    {
        let about_item =
            tauri::menu::MenuItemBuilder::with_id("show-about", "About Pivan").build(app)?;
        let app_submenu = tauri::menu::SubmenuBuilder::new(app, &app.package_info().name)
            .item(&about_item)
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
}

/// App setup: dock badge/icon, workspace runtime + file watcher (or setup-wizard
/// fallback), and dev bridge. Order is preserved exactly from the prior inline
/// setup closure.
fn setup_app_runtime(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(not(debug_assertions))]
    if let Some(main_webview) = app.get_webview_window("main") {
        main_webview.navigate(tauri::Url::parse(webview_origin::PIVAN_ORIGIN)?)?;
    }

    #[cfg(all(target_os = "macos", debug_assertions))]
    set_dock_badge();
    set_app_dock_icon();

    app.manage(file_watcher::FileWatcherState::default());

    if let Ok(workspace_root) = current_workspace_root() {
        // Prune old state log files and start the filesystem watcher (replaces the
        // 3s polling interval in the frontend). The watcher runs on its own internal
        // thread and emits `file-changed` / `directory-changed` Tauri events.
        start_workspace_runtime(&app.handle().clone(), &workspace_root)?;
    } else {
        eprintln!(
            "Pivan starting without a resolved Pivan workspace; setup wizard will guide connection."
        );
    }

    dev_bridge::start(app.handle().clone());
    Ok(())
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

#[cfg(test)]
mod tests {
    use super::*;
    use crate::pi_rpc_ops::{PiRpcPromptImageInput, PiRpcSessionHandle};
    use crate::test_support::{env_guard, HomeGuard};
    use base64::Engine;
    use std::ffi::OsString;
    use std::path::PathBuf;
    use std::process::{Child, Stdio};
    use std::sync::{Arc, Mutex};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::Listener;

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<OsString>,
    }

    struct CwdGuard(PathBuf);

    impl CwdGuard {
        fn set(path: &std::path::Path) -> Self {
            let previous = std::env::current_dir().unwrap();
            std::env::set_current_dir(path).unwrap();
            Self(previous)
        }
    }

    impl Drop for CwdGuard {
        fn drop(&mut self) {
            std::env::set_current_dir(&self.0).unwrap();
        }
    }

    impl EnvVarGuard {
        fn set(key: &'static str, value: impl AsRef<std::ffi::OsStr>) -> Self {
            let previous = std::env::var_os(key);
            std::env::set_var(key, value);
            Self { key, previous }
        }
    }

    impl Drop for EnvVarGuard {
        fn drop(&mut self) {
            match &self.previous {
                Some(previous) => std::env::set_var(self.key, previous),
                None => std::env::remove_var(self.key),
            }
        }
    }

    struct CaptureSession {
        _dir: tempfile::TempDir,
        session_id: String,
        output_path: PathBuf,
        child: Child,
    }

    fn test_app() -> tauri::App<MockRuntime> {
        let guard = tool_boundary_guard::ToolBoundaryGuardState::default();
        guard.publish(&std::env::temp_dir(), true).unwrap();
        mock_builder()
            .manage(guard)
            .manage(SessionIdState::default())
            .manage(RpcGlobalState::new())
            .build(mock_context(noop_assets()))
            .unwrap()
    }

    #[test]
    fn main_window_state_flags_track_native_placement_only() {
        let flags = main_window_state_flags();
        assert!(flags.contains(StateFlags::SIZE));
        assert!(flags.contains(StateFlags::POSITION));
        assert!(flags.contains(StateFlags::MAXIMIZED));
        assert!(!flags.contains(StateFlags::VISIBLE));
        assert!(!flags.contains(StateFlags::FULLSCREEN));
        assert!(!flags.contains(StateFlags::DECORATIONS));
    }

    fn insert_capture_session(app: &tauri::App<MockRuntime>, session_id: &str) -> CaptureSession {
        let dir = tempfile::tempdir().unwrap();
        let output_path = dir.path().join("stdin.jsonl");
        let mut child = std::process::Command::new("python3")
            .args([
                "-c",
                "import pathlib, sys; pathlib.Path(sys.argv[1]).write_bytes(sys.stdin.buffer.read())",
                output_path.to_str().unwrap(),
            ])
            .stdin(Stdio::piped())
            .spawn()
            .unwrap();

        let stdin = child.stdin.take().unwrap();
        app.state::<RpcGlobalState>().0.lock().unwrap().insert(
            session_id.to_string(),
            PiRpcSessionHandle {
                stdin,
                child_pid: child.id(),
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                task_path: None,
            },
        );

        CaptureSession {
            _dir: dir,
            session_id: session_id.to_string(),
            output_path,
            child,
        }
    }

    fn finish_capture(app: &tauri::App<MockRuntime>, capture: CaptureSession) -> String {
        app.state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .remove(&capture.session_id);
        let status = capture.child.wait_with_output().unwrap();
        assert!(status.status.success());
        std::fs::read_to_string(capture.output_path).unwrap()
    }

    fn collect_event_payloads(
        app: &tauri::App<MockRuntime>,
        event_name: &'static str,
    ) -> (Arc<Mutex<Vec<String>>>, tauri::EventId) {
        let payloads = Arc::new(Mutex::new(Vec::new()));
        let copy = payloads.clone();
        let id = app.listen_any(event_name, move |event| {
            copy.lock().unwrap().push(event.payload().to_string());
        });
        (payloads, id)
    }

    #[test]
    fn pi_rpc_send_input_answer_and_abort_forward_payloads() {
        let app = test_app();
        let capture = insert_capture_session(&app, "s1");

        pi_rpc_send_input(
            "s1".to_string(),
            "hello".to_string(),
            None,
            None,
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        let attachment = pi_rpc_ops::create_temp_image_attachment(
            Some("clip.png".to_string()),
            "image/png".to_string(),
            base64::engine::general_purpose::STANDARD.encode(b"image-bytes"),
        )
        .unwrap();
        pi_rpc_send_input(
            "s1".to_string(),
            "".to_string(),
            Some(vec![PiRpcPromptImageInput {
                temp_path: attachment.temp_path.clone(),
                mime_type: attachment.mime_type.clone(),
            }]),
            None,
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        pi_rpc_send_answer(
            "s1".to_string(),
            "q1".to_string(),
            "yes".to_string(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        pi_rpc_send_abort("s1".to_string(), app.state::<RpcGlobalState>()).unwrap();

        assert!(app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .contains_key("s1"));

        let output = finish_capture(&app, capture);
        let lines: Vec<serde_json::Value> = output
            .lines()
            .map(|line| serde_json::from_str(line).unwrap())
            .collect();
        assert_eq!(
            lines[0],
            serde_json::json!({"type":"prompt","message":"hello"})
        );
        assert_eq!(lines[1]["type"], "prompt");
        assert_eq!(lines[1]["message"], "");
        assert_eq!(lines[1]["images"][0]["type"], "image");
        assert_eq!(lines[1]["images"][0]["mimeType"], "image/png");
        assert_eq!(lines[1]["images"][0]["data"], "aW1hZ2UtYnl0ZXM=");
        assert_eq!(
            lines[2],
            serde_json::json!({"type":"extension_ui_response","id":"q1","value":"yes"})
        );
        assert_eq!(lines[3], serde_json::json!({"type":"abort"}));
        assert!(pi_rpc_ops::delete_temp_image_attachment(&attachment.temp_path).unwrap());
    }

    #[test]
    fn pi_rpc_send_input_answer_and_abort_error_when_session_missing() {
        let app = test_app();

        let err = pi_rpc_send_input(
            "missing".to_string(),
            "hello".to_string(),
            None,
            None,
            app.state::<RpcGlobalState>(),
        )
        .unwrap_err();
        assert!(err.contains("Session missing not found"));

        let err = pi_rpc_send_answer(
            "missing".to_string(),
            "q1".to_string(),
            "yes".to_string(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap_err();
        assert!(err.contains("Session missing not found"));

        let err =
            pi_rpc_send_abort("missing".to_string(), app.state::<RpcGlobalState>()).unwrap_err();
        assert!(err.contains("Session missing not found"));
    }

    #[test]
    fn pi_rpc_send_raw_get_settings_emits_response() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let agent_dir = dir.path().join(".pi/agent");
        std::fs::create_dir_all(&agent_dir).unwrap();
        std::fs::write(
            agent_dir.join("settings.json"),
            "{\"defaultThinkingLevel\":\"high\",\"retryEnabled\":false}",
        )
        .unwrap();
        let app = test_app();
        let (payloads, id) = collect_event_payloads(&app, "pi-rpc:response");

        pi_rpc_send_raw_inner(
            "s1".to_string(),
            serde_json::json!({"type":"get_settings"}).to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        app.unlisten(id);

        let payloads = payloads.lock().unwrap();
        assert_eq!(payloads.len(), 1);
        let event: serde_json::Value = serde_json::from_str(&payloads[0]).unwrap();
        assert_eq!(event["sessionId"], "s1");
        assert_eq!(event["command"], "get_settings");
        assert_eq!(event["data"]["settings"]["thinkingLevel"], "high");
        assert_eq!(event["data"]["settings"]["retryEnabled"], false);
    }

    #[test]
    fn pi_rpc_send_raw_set_setting_writes_file_and_emits_response() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let agent_dir = dir.path().join(".pi/agent");
        std::fs::create_dir_all(&agent_dir).unwrap();
        let app = test_app();
        let (payloads, id) = collect_event_payloads(&app, "pi-rpc:response");

        pi_rpc_send_raw_inner(
            "s2".to_string(),
            serde_json::json!({"type":"set_setting","key":"hideThinking","value":true}).to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        app.unlisten(id);

        let written = std::fs::read_to_string(agent_dir.join("settings.json")).unwrap();
        let json: serde_json::Value = serde_json::from_str(&written).unwrap();
        assert_eq!(json["hideThinkingBlock"], true);

        let payloads = payloads.lock().unwrap();
        assert_eq!(payloads.len(), 1);
        let event: serde_json::Value = serde_json::from_str(&payloads[0]).unwrap();
        assert_eq!(event["sessionId"], "s2");
        assert_eq!(event["command"], "set_setting");
        assert_eq!(event["success"], true);
        assert_eq!(event["data"]["key"], "hideThinking");
        assert_eq!(event["data"]["value"], true);
    }

    #[test]
    fn pi_rpc_send_raw_list_sessions_emits_sorted_response() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
        std::fs::create_dir_all(&sessions_dir).unwrap();
        std::fs::write(
            sessions_dir.join("old.jsonl"),
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n",
        )
        .unwrap();
        std::fs::write(
            sessions_dir.join("new.jsonl"),
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:05:00Z\"}\n",
        )
        .unwrap();
        let app = test_app();
        let (payloads, id) = collect_event_payloads(&app, "pi-rpc:response");

        pi_rpc_send_raw_inner(
            "s3".to_string(),
            serde_json::json!({"type":"list_sessions"}).to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        app.unlisten(id);

        let payloads = payloads.lock().unwrap();
        let event: serde_json::Value = serde_json::from_str(&payloads[0]).unwrap();
        let sessions = event["data"]["sessions"].as_array().unwrap();
        assert_eq!(sessions[0]["id"], "new");
        assert_eq!(sessions[1]["id"], "old");
    }

    #[test]
    fn pi_rpc_list_sessions_snapshot_returns_existing_session_source() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let sessions_dir = dir.path().join(".pi/agent/sessions/archive");
        std::fs::create_dir_all(&sessions_dir).unwrap();
        std::fs::write(
            sessions_dir.join("snapshot.jsonl"),
            "{\"type\":\"session\",\"timestamp\":\"2026-05-23T06:00:00Z\"}\n",
        )
        .unwrap();

        let snapshot = pi_rpc_list_sessions_snapshot().unwrap();
        let sessions = snapshot["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["id"], "snapshot");
        assert_eq!(
            sessions[0]["path"].as_str().unwrap(),
            sessions_dir.join("snapshot.jsonl").to_string_lossy()
        );
    }

    #[test]
    fn pi_rpc_send_raw_get_commands_emits_agent_commands_and_forwards_raw() {
        let _env = env_guard();
        let workspace = tempfile::tempdir().unwrap();
        std::fs::create_dir_all(workspace.path().join("epics")).unwrap();
        std::fs::create_dir_all(workspace.path().join(".agents/skills")).unwrap();
        std::fs::create_dir_all(workspace.path().join(".agents/commands")).unwrap();
        std::fs::write(workspace.path().join("AGENTS.md"), "# test\n").unwrap();
        std::fs::write(workspace.path().join("README.md"), "# test\n").unwrap();
        std::fs::write(
            workspace.path().join(".agents/commands/rh-sample.md"),
            "# Sample command\n\nbody",
        )
        .unwrap();
        let _root = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", workspace.path());
        let _cwd = CwdGuard::set(workspace.path());
        let app = test_app();
        let capture = insert_capture_session(&app, "s4");
        let (payloads, id) = collect_event_payloads(&app, "pi-rpc:workspace-commands");
        let raw = serde_json::json!({"type":"get_commands"}).to_string();

        pi_rpc_send_raw_inner(
            "s4".to_string(),
            raw.clone(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        app.unlisten(id);

        let output = finish_capture(&app, capture);
        assert_eq!(output.trim(), raw);

        let payloads = payloads.lock().unwrap();
        assert_eq!(payloads.len(), 1);
        let event: serde_json::Value = serde_json::from_str(&payloads[0]).unwrap();
        assert_eq!(event["sessionId"], "s4");
        let commands = event["commands"].as_array().unwrap();
        assert!(!commands.is_empty());
        assert!(commands
            .iter()
            .any(|command| command["source"] == "agent-command"));
    }

    #[test]
    fn pi_rpc_send_raw_errors_when_session_missing_for_forwarded_command() {
        let app = test_app();

        let err = pi_rpc_send_raw_inner(
            "missing".to_string(),
            serde_json::json!({"type":"prompt","message":"hi"}).to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap_err();

        assert!(err.contains("Session missing not found"));
    }

    #[test]
    fn pi_rpc_start_session_registers_rpc_session_and_sends_initial_prompt() {
        let _env = env_guard();
        let _runtime = EnvVarGuard::set(
            "PIVAN_HARNESS_RUNTIME_ROOT",
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime"),
        );
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let bin_dir = dir.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let fake_pi = bin_dir.join("pi");
        let capture_path = dir.path().join("prompt.jsonl");
        let env_capture_path = dir.path().join("shell-context.txt");
        std::fs::write(
            &fake_pi,
            "#!/bin/sh\nset -eu\nprompt_capture=${PIVAN_TEST_PROMPT_CAPTURE:?}\nenv_capture=${PIVAN_TEST_ENV_CAPTURE:?}\nbash_env=${BASH_ENV:-}\n{\n  printf '%s\\n' \"${PIVAN_TOOL_BOUNDARY_GUARD_CONFIG:?}\"\n  cat \"$PIVAN_TOOL_BOUNDARY_GUARD_CONFIG\"\n  printf '%s\\n---\\n' \"$bash_env\"\n  if [ -n \"$bash_env\" ] && [ -f \"$bash_env\" ]; then\n    cat \"$bash_env\"\n  fi\n} > \"$env_capture\"\ncat > \"$prompt_capture\"\n",
        )
        .unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&fake_pi).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&fake_pi, perms).unwrap();
        }
        let workspace = dir.path().join("workspace");
        std::fs::create_dir_all(workspace.join("epics")).unwrap();
        std::fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        std::fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
        std::fs::write(workspace.join("README.md"), "# test\n").unwrap();
        let _root = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &workspace);
        let _source = EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "system");
        let _prompt_capture = EnvVarGuard::set("PIVAN_TEST_PROMPT_CAPTURE", &capture_path);
        let _env_capture = EnvVarGuard::set("PIVAN_TEST_ENV_CAPTURE", &env_capture_path);
        let _path = EnvVarGuard::set("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
        let app = test_app();
        app.state::<tool_boundary_guard::ToolBoundaryGuardState>()
            .publish(dir.path(), false)
            .unwrap();

        let numeric_id = pi_rpc_start_session_inner(
            "s-start".to_string(),
            Some("hello from start".to_string()),
            None,
            None,
            task_start_ops::StartAuthority::default(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();

        assert_eq!(numeric_id, 1);
        assert!(app.state::<SessionIdState>().has_rpc_session(numeric_id));
        assert!(app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .contains_key("s-start"));

        std::thread::sleep(std::time::Duration::from_millis(700));

        pi_rpc_close_session_inner(
            "s-start".to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();

        for _ in 0..20 {
            if capture_path.exists() {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(50));
        }

        let written = std::fs::read_to_string(&capture_path).unwrap_or_else(|err| {
            panic!(
                "fake pi did not capture the start-session prompt at {}: {err}",
                capture_path.display()
            )
        });
        let first_line: serde_json::Value =
            serde_json::from_str(written.lines().next().unwrap()).unwrap();
        assert_eq!(
            first_line,
            serde_json::json!({"type":"prompt","message":"hello from start"})
        );
        let shell_context = std::fs::read_to_string(&env_capture_path).unwrap_or_else(|err| {
            panic!(
                "fake pi did not capture BASH_ENV shell context at {}: {err}",
                env_capture_path.display()
            )
        });
        assert!(shell_context.contains("\"enabled\":false"));
        assert!(shell_context.contains("\"schemaVersion\":1"));
        assert!(shell_context.contains("pi-rpc-shell-contexts"));
        assert!(shell_context.contains("export PIVAN_WORKSPACE_ROOT='"));
        assert!(shell_context.contains("unset PIVAN_TASK_PATH"));
        assert!(!app.state::<SessionIdState>().has_rpc_session(numeric_id));
    }

    #[test]
    fn pi_rpc_start_session_surfaces_initial_prompt_send_failure() {
        let _env = env_guard();
        let _runtime = EnvVarGuard::set(
            "PIVAN_HARNESS_RUNTIME_ROOT",
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../tools/pivan-harness/runtime"),
        );
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let bin_dir = dir.path().join("bin");
        std::fs::create_dir_all(&bin_dir).unwrap();
        let fake_pi = bin_dir.join("pi");
        std::fs::write(&fake_pi, "#!/bin/sh\nexec 0<&-\nsleep 5\n").unwrap();
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let mut perms = std::fs::metadata(&fake_pi).unwrap().permissions();
            perms.set_mode(0o755);
            std::fs::set_permissions(&fake_pi, perms).unwrap();
        }
        let workspace = dir.path().join("workspace");
        std::fs::create_dir_all(workspace.join("epics")).unwrap();
        std::fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        std::fs::write(workspace.join("AGENTS.md"), "# test\n").unwrap();
        std::fs::write(workspace.join("README.md"), "# test\n").unwrap();
        let _root = EnvVarGuard::set("PIVAN_WORKSPACE_ROOT", &workspace);
        let _source = EnvVarGuard::set("PIVAN_PI_RPC_SOURCE", "system");
        let _path = EnvVarGuard::set("PATH", format!("{}:/usr/bin:/bin", bin_dir.display()));
        let app = test_app();
        let (payloads, listener_id) = collect_event_payloads(&app, "pi-rpc:error");

        let numeric_id = pi_rpc_start_session_inner(
            "s-start-fail".to_string(),
            // Exceed pipe capacity so this cannot falsely succeed if a cold
            // fixture starts after the sender's delay but before closing stdin.
            Some("x".repeat(2 * 1024 * 1024)),
            None,
            None,
            task_start_ops::StartAuthority::default(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();

        for _ in 0..30 {
            if payloads.lock().unwrap().iter().any(|payload| {
                payload.contains("Failed to send initial prompt")
                    && payload.contains("Failed to write to pi stdin")
            }) {
                break;
            }
            std::thread::sleep(std::time::Duration::from_millis(100));
        }

        pi_rpc_close_session_inner(
            "s-start-fail".to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        app.unlisten(listener_id);

        assert!(payloads.lock().unwrap().iter().any(|payload| {
            payload.contains("Failed to send initial prompt")
                && payload.contains("Failed to write to pi stdin")
        }));
        assert!(!app.state::<SessionIdState>().has_rpc_session(numeric_id));
    }

    #[test]
    fn pi_rpc_close_session_removes_rpc_session_and_terminal_registration() {
        let app = test_app();
        let mut capture = insert_capture_session(&app, "s5");
        let numeric_id = app.state::<SessionIdState>().register_rpc_session("s5");
        assert!(app.state::<SessionIdState>().has_rpc_session(numeric_id));

        pi_rpc_close_session_inner(
            "s5".to_string(),
            app.handle().clone(),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();

        assert!(!app
            .state::<RpcGlobalState>()
            .0
            .lock()
            .unwrap()
            .contains_key("s5"));
        assert!(!app.state::<SessionIdState>().has_rpc_session(numeric_id));

        let exited = (0..20).any(|_| {
            if capture.child.try_wait().unwrap().is_some() {
                true
            } else {
                std::thread::sleep(std::time::Duration::from_millis(50));
                false
            }
        });
        assert!(
            exited,
            "closed Pi RPC session child did not exit after close"
        );
    }
}
