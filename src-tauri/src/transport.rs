//! Tauri transport and static cross-capability wiring; no inner policy lives here.
use crate::ci_monitor_ops::CiMonitorSchedulerState;
use crate::local_ci_history::LocalCiHistoryState;
use crate::pi_rpc_ops::RpcGlobalState;
use crate::remote_ci_ops::RemoteCiMonitorSchedulerState;
use crate::session_id_ops::SessionIdState;
use crate::workspace_ops::current_workspace_root;
use crate::{
    ci_monitor_ops, dev_bridge, dev_process_ops, epic_task_template_ops, file_watcher, git_image,
    git_ops, kanban_start, memory_ops, pi_attachments, pi_history, pi_rpc_ops, pi_runtime,
    prerequisite_ops, prompt_template_ops, remote_ci_ops, runtime_cli_tools, screenshot_ops,
    source_browser_ops, start_workspace_runtime, task_created, task_retention_ops, task_successor,
    workspace_ops, workspace_selection_diagnostics,
};
use pivan_domain::local_ci_history::LocalCiHistoryErrorRequest;
use pivan_domain::workspace::files::{FileSearchResult, FileTreeEntry};
use serde::Serialize;
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use pivan_domain::workspace::WorkspaceSummary;

use pivan_domain::git_inspection::GitRepoStatus;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AboutInfo {
    app_name: String,
    package_name: String,
    version: String,
    build_mode: String,
    commit_sha: Option<String>,
    ui_reload_count: u64,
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

#[tauri::command]
pub(crate) async fn get_web_inspector_status(
    window: tauri::WebviewWindow,
) -> Result<crate::web_inspector_ops::WebInspectorStatus, String> {
    crate::web_inspector_ops::inspect(window, None).await
}

#[tauri::command]
pub(crate) async fn set_web_inspector_enabled(
    window: tauri::WebviewWindow,
    enabled: bool,
) -> Result<crate::web_inspector_ops::WebInspectorStatus, String> {
    crate::web_inspector_ops::inspect(window, Some(enabled)).await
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
pub(crate) async fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    tauri::async_runtime::spawn_blocking(workspace_ops::scan_current_workspace)
        .await
        .map_err(|error| format!("Workspace scan task failed: {error}"))?
}

#[tauri::command]
pub(crate) fn get_workspace_setup_state() -> workspace_ops::WorkspaceSetupState {
    workspace_ops::get_workspace_setup_state()
}

#[tauri::command]
pub(crate) fn get_pivan_worktree_root_info() -> workspace_ops::PivanWorktreeRootInfo {
    workspace_ops::pivan_worktree_root_info()
}

#[tauri::command]
pub(crate) fn validate_workspace_root(
    path: String,
) -> pivan_domain::workspace::lifecycle::WorkspaceValidationResult {
    workspace_ops::validate_workspace_root(path)
}

#[tauri::command]
pub(crate) async fn select_workspace_root(
    app: AppHandle,
    path: String,
) -> Result<WorkspaceSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| {
                source_browser_ops::cancel_lifecycle()?;
                let summary = workspace_ops::select_workspace_root(path)?;
                task_retention_ops::cancel_current(
                    &app.state::<task_retention_ops::SchedulerState>(),
                )?;
                start_workspace_runtime(&app, std::path::Path::new(&summary.root))?;
                Ok(summary)
            })
    })
    .await
    .map_err(|error| format!("Workspace selection task failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn set_file_watcher_interests(
    app: AppHandle,
    workspace_root: String,
    interests: file_watcher::WatchInterests,
) -> Result<file_watcher::WatchScopeOutcome, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let watcher = app.state::<file_watcher::FileWatcherState>();
        watcher.with_lifecycle(|| {
            watcher.set_interests(
                std::path::Path::new(&workspace_root),
                interests,
                app.clone(),
            )
        })
    })
    .await
    .map_err(|error| format!("Watcher scope update failed: {error}"))?
}

#[tauri::command]
pub(crate) fn get_storage_usage(
    app: AppHandle,
) -> Result<Option<crate::storage_usage::Snapshot>, String> {
    app.state::<crate::storage_usage::StorageUsageState>()
        .snapshot()
}

#[tauri::command]
pub(crate) async fn clear_workspace_selection(app: AppHandle) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let watcher = app.state::<file_watcher::FileWatcherState>();
        watcher.with_lifecycle(|| {
            source_browser_ops::cancel_lifecycle()?;
            app.state::<crate::storage_usage::StorageUsageState>()
                .clear();
            watcher.stop()?;
            task_retention_ops::cancel_current(&app.state::<task_retention_ops::SchedulerState>())?;
            app.state::<crate::git_background::GitBackgroundState>()
                .0
                .clear();
            workspace_ops::clear_workspace_selection()
        })
    })
    .await
    .map_err(|error| format!("Workspace clear task failed: {error}"))?
}

#[tauri::command]
pub(crate) fn reset_workspace_and_restart(app: AppHandle) -> Result<(), String> {
    let watcher = app.state::<file_watcher::FileWatcherState>();
    watcher.with_lifecycle(|| {
        source_browser_ops::cancel_lifecycle()?;
        app.state::<crate::storage_usage::StorageUsageState>()
            .clear();
        watcher.stop()?;
        task_retention_ops::cancel_current(&app.state::<task_retention_ops::SchedulerState>())?;
        app.state::<crate::git_background::GitBackgroundState>()
            .0
            .clear();
        workspace_ops::clear_workspace_selection()
    })?;
    // LaunchServices drops the captured environment and the genuine-parent
    // relationship required by production admission. Spawn the same binary
    // directly, detached from stdio/group, then let the normal exit path settle.
    let environment = app.env();
    let binary = tauri::process::current_binary(&environment)
        .map_err(|error| format!("Cannot resolve current app for restart: {error}"))?;
    crate::single_instance::replacement_command(&binary, environment.args_os.into_iter().skip(1))
        .spawn()
        .map_err(|error| format!("Workspace reset completed but app restart failed: {error}"))?;
    app.exit(0);
    Ok(())
}

#[tauri::command]
pub(crate) fn prepare_workspace_clone(
    target_path: Option<String>,
    remote: Option<String>,
) -> pivan_domain::workspace::lifecycle::WorkspaceClonePlan {
    workspace_ops::prepare_workspace_clone(target_path, remote)
}

#[tauri::command]
pub(crate) fn prepare_workspace_scaffold(
    target_path: Option<String>,
) -> pivan_domain::workspace::lifecycle::WorkspaceScaffoldPlan {
    workspace_ops::prepare_workspace_scaffold(target_path)
}

#[tauri::command]
pub(crate) async fn create_workspace_scaffold(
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
pub(crate) async fn clone_workspace(
    app: AppHandle,
    target_path: String,
    remote: Option<String>,
    confirmed: bool,
) -> Result<pivan_domain::workspace::lifecycle::WorkspaceCloneResult, String> {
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
pub(crate) async fn check_workspace_template_drift(
    workspace_path: String,
) -> Result<workspace_ops::WorkspaceOwnedTemplateDriftReport, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::run_workspace_template_check(&workspace_path)
    })
    .await
    .map_err(|err| format!("Workspace template check job failed to join: {err}"))?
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
pub(crate) fn read_workspace_prompt_template(
    id: String,
) -> Result<pivan_domain::workspace::files::WorkspacePromptTemplate, String> {
    prompt_template_ops::read_workspace_prompt_template(id)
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
    tauri::async_runtime::spawn_blocking(move || {
        epic_task_template_ops::list_epic_task_templates(expected_workspace_root, epic_id)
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

#[tauri::command]
pub(crate) fn create_workspace_directory(
    parent_path: String,
    name: String,
) -> Result<String, String> {
    workspace_ops::create_workspace_directory(parent_path, name)
}

#[tauri::command]
pub(crate) fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    workspace_ops::create_workspace_file(parent_path, name, content)
}

#[tauri::command]
pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    workspace_ops::delete_workspace_entry(path)
}

async fn run_git_job<T, F>(label: &'static str, job: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(move || {
        crate::managed_git_tools::with_operation_references(job)
    })
    .await
    .map_err(|err| format!("Git backend job {label} failed to join: {err}"))?
}

#[tauri::command]
pub(crate) async fn list_all_git_changes(
    include_clean: Option<bool>,
) -> Result<Vec<GitRepoStatus>, String> {
    run_git_job("list_all_git_changes", move || {
        git_ops::list_all_git_changes(include_clean.unwrap_or(false))
    })
    .await
}

#[tauri::command]
pub(crate) async fn observe_git_comparison(
    root: String,
    base: String,
    refresh_target: bool,
    part: Option<String>,
) -> Result<pivan_domain::git_comparison::GitComparison, String> {
    run_git_job("observe_git_comparison", move || {
        git_ops::observe_git_comparison(root, base, refresh_target, part)
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_git_comparison_file(
    comparison: pivan_domain::git_comparison::GitComparison,
    entry: pivan_domain::git_comparison::ComparisonEntry,
) -> Result<pivan_domain::git_comparison::ComparisonContent, String> {
    run_git_job("read_git_comparison_file", move || {
        git_ops::read_git_comparison_file(comparison, entry)
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    run_git_job("read_git_head_file", move || {
        git_ops::read_git_head_file(path)
    })
    .await
}

#[tauri::command]
pub(crate) async fn read_git_image(
    path: String,
) -> Result<pivan_domain::git_inspection::GitImagePreview, String> {
    run_git_job("read_git_image", move || git_image::read_git_image(path)).await
}

#[tauri::command]
pub(crate) async fn read_git_working_tree_file(path: String) -> Result<String, String> {
    run_git_job("read_git_working_tree_file", move || {
        git_ops::read_git_working_tree_file(path)
    })
    .await
}

#[tauri::command]
pub(crate) async fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
    run_git_job("resolve_git_hub_url", move || {
        git_ops::resolve_git_hub_url(path)
    })
    .await
}

#[tauri::command]
pub(crate) async fn commit_and_push_all(
    path: String,
    message: Option<String>,
) -> Result<String, String> {
    run_git_job("commit_and_push_all", move || {
        git_ops::commit_and_push_all(path, message)
    })
    .await
}

#[tauri::command]
pub(crate) async fn commit_and_push_selected(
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
pub(crate) async fn get_workspace_git_background(
    app: AppHandle,
) -> Result<crate::git_background::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::git_background::GitBackgroundState>()
            .0
            .observed_snapshot()
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) async fn get_workspace_auto_sync(
    app: AppHandle,
    workspace_root: String,
) -> Result<crate::workspace_auto_sync::Preference, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| {
                let result = crate::workspace_auto_sync::get(workspace_root.clone());
                // Reload reconciles fail-closed storage without a renderer timer.
                if crate::workspace_ops::current_workspace_root()?.to_string_lossy()
                    == workspace_root
                {
                    app.state::<crate::git_background::GitBackgroundState>()
                        .0
                        .reconcile(Some(workspace_root), result.clone());
                }
                result
            })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn set_workspace_auto_sync(
    app: AppHandle,
    workspace_root: String,
    enabled: bool,
) -> Result<crate::workspace_auto_sync::Preference, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| {
                let result = crate::workspace_auto_sync::set(workspace_root.clone(), enabled);
                if crate::workspace_ops::current_workspace_root()?.to_string_lossy()
                    == workspace_root
                {
                    app.state::<crate::git_background::GitBackgroundState>()
                        .0
                        .reconcile(Some(workspace_root), result.clone());
                }
                result
            })
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn sync_workspace_on_pi_start(
    request: crate::workspace_auto_sync::Preference,
) -> Result<String, String> {
    run_git_job("sync_workspace_on_pi_start", move || {
        git_ops::sync_workspace_on_pi_start(request)
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_workspace_on_pi_turn_done(
    app: AppHandle,
    request: crate::workspace_auto_sync::Preference,
    pending_paths: Vec<String>,
) -> Result<String, String> {
    let _attempt = app
        .state::<crate::git_background::GitBackgroundState>()
        .0
        .external_started(&request);
    run_git_job("sync_workspace_on_pi_turn_done", move || {
        git_ops::sync_workspace_on_pi_turn_done(request, pending_paths)
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_workspace_harness_changes(
    app: AppHandle,
    request: crate::workspace_auto_sync::Preference,
) -> Result<String, String> {
    let _attempt = app
        .state::<crate::git_background::GitBackgroundState>()
        .0
        .external_started(&request);
    run_git_job("sync_workspace_harness_changes", move || {
        git_ops::sync_workspace_harness_changes(request)
    })
    .await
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
pub(crate) async fn query_pr_ci_status(
    pr_ref: String,
    repo_path: Option<String>,
) -> Result<pivan_domain::ci_monitor::PrCiStatus, String> {
    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::query_pr_ci_status(pr_ref, repo_path)
    })
    .await
    .map_err(|err| format!("CI monitor job failed to join: {err}"))?
}

#[tauri::command]
pub(crate) async fn query_ci_monitor_snapshot(
    app: AppHandle,
    request: pivan_domain::ci_monitor::CiMonitorStartRequest,
) -> Result<pivan_domain::ci_monitor::CiMonitorSnapshot, String> {
    let workspace_root = request.workspace_root.clone();
    let snapshot = tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::query_ci_monitor_snapshot(request)
    })
    .await
    .map_err(|err| format!("CI monitor snapshot job failed to join: {err}"))?;
    if let Some(observation) = pivan_domain::ci_monitor::local_history_observation(
        &workspace_root,
        &snapshot.workspace_health,
    ) {
        let history = app.state::<LocalCiHistoryState>();
        let _ = history.record_observation(&observation);
    }
    Ok(snapshot)
}

#[tauri::command]
pub(crate) async fn record_local_ci_history_error(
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

fn delivery_execution_outcome(outcome: &'static str, delivered: Option<bool>) -> &'static str {
    match delivered {
        Some(true) => outcome,
        Some(false) => "failure",
        None => "cancelled",
    }
}

fn local_execution_outcome(
    snapshot: &pivan_domain::ci_monitor::CiMonitorSnapshot,
    cancelled: bool,
) -> &'static str {
    if cancelled {
        "cancelled"
    } else if snapshot.workspace_health.error.is_some()
        || snapshot.workspace_health.state == "unavailable"
        || snapshot
            .pr_records
            .iter()
            .any(|record| record.error.is_some())
    {
        "failure"
    } else {
        "success"
    }
}
fn remote_execution_outcome(
    observation: &pivan_domain::remote_ci::RemoteCiMonitorObservation,
    cancelled: bool,
) -> &'static str {
    if cancelled {
        return "cancelled";
    }
    match observation {
        pivan_domain::remote_ci::RemoteCiMonitorObservation::Snapshot(snapshot)
            if snapshot.error.is_some() =>
        {
            "failure"
        }
        pivan_domain::remote_ci::RemoteCiMonitorObservation::Snapshot(_) => "success",
        pivan_domain::remote_ci::RemoteCiMonitorObservation::SuppressedTransient { .. } => {
            "cancelled"
        }
    }
}

#[tauri::command]
pub(crate) fn get_scheduler_observations(
) -> Result<Vec<crate::scheduler_observations::Observation>, String> {
    crate::scheduler_observations::snapshot()
}

#[tauri::command]
pub(crate) fn start_ci_monitor_scheduler(
    app: AppHandle,
    state: State<CiMonitorSchedulerState>,
    request: pivan_domain::ci_monitor::CiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = ci_monitor_ops::scheduler_channel();
    let interval = ci_monitor_ops::scheduler_interval(&request);
    let (cancelled, observer) = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        let observer = crate::scheduler_observations::observe(
            "local-check",
            Some(&request.workspace_root),
            true,
            format!("Immediate; {}s minimum between starts", interval.as_secs()),
        );
        (scheduler.cancellation(), observer)
    };

    tauri::async_runtime::spawn_blocking(move || {
        ci_monitor_ops::run_ci_monitor_scheduler(command_rx, interval, || {
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            let attempt = observer.start();
            let snapshot = ci_monitor_ops::query_ci_monitor_snapshot_cancellable(
                request.clone(),
                Some(&cancelled),
            );
            let outcome = local_execution_outcome(
                &snapshot,
                cancelled.load(std::sync::atomic::Ordering::Acquire),
            );
            let delivered = ci_monitor_ops::deliver_snapshot(
                &app,
                &cancelled,
                &request.workspace_root,
                snapshot,
            );
            observer.finish(attempt, delivery_execution_outcome(outcome, delivered));
        });
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn request_ci_monitor_run(state: State<CiMonitorSchedulerState>) -> Result<(), String> {
    ci_monitor_ops::request_scheduler_run(&state)
}

#[tauri::command]
pub(crate) fn stop_ci_monitor_scheduler(
    state: State<CiMonitorSchedulerState>,
) -> Result<(), String> {
    ci_monitor_ops::stop_scheduler(&state)
}

/// Explicit UI action, distinct from observer facts or foreground session policy.
/// Only this explicit UI gesture produces deterministic repair formation intent.
/// No observer, guided receipt, ordinary Pi launch or restart replay enters here.
#[tauri::command]
pub(crate) async fn remote_ci_repair_task(
    task_path: Option<String>,
    request_id: Option<String>,
    run_locator: Option<String>,
    epic_path: Option<String>,
    action: String,
    selection: Option<String>,
) -> Result<serde_json::Value, String> {
    if task_path.is_some() || request_id.is_some() {
        return Err(
            "Task-bound/feature repair is retired; select a failed protected run in Remote CI"
                .into(),
        );
    }
    if !matches!(
        action.as_str(),
        "inspect" | "create-only" | "create-and-start"
    ) {
        return Err("Unsupported repair intent; no fallback or worker started".into());
    }
    if action != "inspect" && selection.as_ref().is_none_or(|value| value.is_empty()) {
        return Err("inspect the complete failed run first".into());
    }
    let workspace = workspace_ops::current_workspace_root()?;
    tauri::async_runtime::spawn_blocking(move || {
        match action.as_str() {
            "inspect" if selection.is_none() && epic_path.is_none() => {
                let payload = serde_json::json!({"runLocator": run_locator.ok_or("Select an exact protected run")?});
                remote_ci_ops::inspect_repair(&workspace, &payload)
            }
            "create-only" | "create-and-start" if run_locator.is_none() => {
                let mut payload = serde_json::json!({"epicPath": epic_path.ok_or("Choose an active owning epic")?});
                payload["action"] = serde_json::json!(action);
                payload["selection"] =
                    serde_json::json!(selection.ok_or("inspect the complete failed run first")?);
                let result = git_ops::create_remote_ci_repair(&workspace, &payload)?;
                if action == "create-and-start" && result["start"]["state"] == "authorized" {
                    if workspace_ops::current_workspace_root()? != workspace {
                        return Err(
                            "Repair task retained; workspace changed before native intent capture"
                                .into(),
                        );
                    }
                    crate::task_start::capture_repair(&workspace, &result)?;
                }
                Ok(result)
            }
            _ => Err("Unsupported repair intent; no fallback or worker started".into()),
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn remote_ci_merge_control(
    task_path: String,
    request_id: String,
    action: String,
    expected_head: String,
    base_branch: String,
    generation: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::workspace_ops::current_workspace_root()?;
        let payload = serde_json::json!({"taskPath": task_path, "requestId": request_id,
            "action": action, "expectedHead": expected_head, "baseBranch": base_branch,
            "generation": generation, "origin": "ui", "messageId": "none"});
        remote_ci_ops::control_merge(&workspace, &payload)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn query_remote_ci_monitor_snapshot(
    request: pivan_domain::remote_ci::RemoteCiMonitorStartRequest,
) -> Result<pivan_domain::remote_ci::RemoteCiMonitorSnapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        remote_ci_ops::query_remote_ci_monitor_snapshot(request)
    })
    .await
    .map_err(|err| format!("Remote CI monitor snapshot job failed to join: {err}"))
}

#[tauri::command]
pub(crate) fn start_remote_ci_monitor_scheduler(
    app: AppHandle,
    state: State<RemoteCiMonitorSchedulerState>,
    request: pivan_domain::remote_ci::RemoteCiMonitorStartRequest,
) -> Result<(), String> {
    let (command_tx, command_rx) = remote_ci_ops::scheduler_channel();
    let interval = remote_ci_ops::scheduler_interval(&request);
    let (cancelled, observer) = {
        let mut scheduler = state
            .lock()
            .map_err(|err| format!("Failed to lock remote CI monitor scheduler: {err}"))?;
        scheduler.replace(command_tx);
        let observer = crate::scheduler_observations::observe(
            "remote-ci",
            Some(&request.workspace_root),
            true,
            format!("Immediate; {}s minimum between starts", interval.as_secs()),
        );
        (scheduler.cancellation(), observer)
    };

    tauri::async_runtime::spawn_blocking(move || {
        remote_ci_ops::run_remote_ci_monitor_scheduler(command_rx, interval, |refresh_metadata| {
            if cancelled.load(std::sync::atomic::Ordering::Acquire) {
                return;
            }
            let attempt = observer.start();
            let observation = remote_ci_ops::query_remote_ci_monitor_observation_cancellable(
                request.clone(),
                Some(&cancelled),
                refresh_metadata,
            );
            let outcome = remote_execution_outcome(
                &observation,
                cancelled.load(std::sync::atomic::Ordering::Acquire),
            );
            let delivered = remote_ci_ops::deliver_observation(&app, &cancelled, observation);
            observer.finish(attempt, delivery_execution_outcome(outcome, delivered));
        });
    });
    Ok(())
}

#[tauri::command]
pub(crate) fn request_remote_ci_monitor_run(
    state: State<RemoteCiMonitorSchedulerState>,
) -> Result<(), String> {
    remote_ci_ops::request_scheduler_run(&state)
}

#[tauri::command]
pub(crate) fn stop_remote_ci_monitor_scheduler(
    state: State<RemoteCiMonitorSchedulerState>,
) -> Result<(), String> {
    remote_ci_ops::stop_scheduler(&state)
}

#[tauri::command]
pub(crate) async fn get_claude_code_subscription(
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(crate::claude_code_subscription::get)
        .await
        .map_err(|_| "Claude Code settings read interrupted")?
}

#[tauri::command]
pub(crate) async fn save_claude_code_subscription(
    enabled: bool,
    expected_revision: u64,
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::claude_code_subscription::save(enabled, expected_revision)
    })
    .await
    .map_err(|_| "Claude Code settings save interrupted")?
}

#[tauri::command]
pub(crate) async fn recheck_claude_code_subscription(
) -> Result<crate::claude_code_subscription::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(crate::claude_code_subscription::recheck)
        .await
        .map_err(|_| "Claude Code presence check interrupted")?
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
    state: State<task_retention_ops::SchedulerState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    task_retention_ops::start(&state, workspace_root, run_id)
}

#[tauri::command]
pub(crate) fn stop_task_retention_scheduler(
    state: State<task_retention_ops::SchedulerState>,
    workspace_root: String,
    run_id: String,
) -> Result<(), String> {
    task_retention_ops::stop(&state, workspace_root, run_id)
}

// ── Pi RPC commands ──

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
        .map_err(|_| "Timing storage unavailable")?
        .join("session-timing/v1");
    tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::timing_storage::read(owner, &root, &session_path)
    })
    .await
    .map_err(|_| "Timing read interrupted")?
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
        .map_err(|_| "Timing storage unavailable")?
        .join("session-timing/v1");
    tauri::async_runtime::spawn_blocking(move || {
        pi_rpc_ops::timing_storage::write(owner, &root, &session_path, snapshot)
    })
    .await
    .map_err(|_| "Timing write interrupted")?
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

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartAuthority {
    pub(crate) repair_start_key: Option<String>,
    pub(crate) successor_request_id: Option<String>,
    pub(crate) task_start_claim: Option<crate::task_start::StartClaim>,
    pub(crate) creator_claim: Option<crate::task_start::StartClaim>,
}

#[expect(
    clippy::too_many_arguments,
    reason = "Mirror the compatible IPC fields; display metadata must stay separate from shell context and Start authority"
)]
pub(crate) fn pi_rpc_start_session_inner<R: Runtime>(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    authority: StartAuthority,
    display_type: Option<pivan_domain::pi_history::PiSessionDisplayType>,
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
            display_type,
            session_file_path: session_path.as_deref(),
            successor_request_id: authority.successor_request_id.as_deref(),
            task_start_claim: authority.task_start_claim.as_ref(),
            repair_start_key: authority.repair_start_key.as_deref(),
            creator_claim: authority.creator_claim.as_ref(),
            notification_only: false,
        },
        session_context,
        app.clone(),
        state.0.clone(),
        numeric_id,
    )
    .inspect_err(|_| {
        session_id_state.remove_rpc_registration(numeric_id, &session_id);
    })?;
    Ok(numeric_id)
}

#[tauri::command]
#[expect(
    clippy::too_many_arguments,
    reason = "Preserve existing named IPC arguments while adding a separate optional display-only field"
)]
pub(crate) fn pi_rpc_start_session(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    start_authority: Option<StartAuthority>,
    display_type: Option<pivan_domain::pi_history::PiSessionDisplayType>,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<u32, String> {
    pi_rpc_start_session_inner(
        session_id,
        session_prompt,
        session_path,
        session_context,
        start_authority.unwrap_or_default(),
        display_type,
        app,
        state,
    )
}

#[tauri::command]
pub(crate) async fn pi_rpc_task_created_snapshot(
    session_id: String,
    acknowledged_origin: Option<String>,
    acknowledged_event_id: Option<String>,
    inspect_only: Option<bool>,
    app: AppHandle,
    state: State<'_, RpcGlobalState>,
    background: State<'_, crate::git_background::GitBackgroundState>,
) -> Result<task_created::Snapshot, String> {
    let sessions = state.0.clone();
    let background = background.0.clone();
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
            Some(channel) => {
                let mut channel = channel.lock().map_err(|e| e.to_string())?;
                if inspect_only == Some(true) {
                    return Ok(channel.snapshot(&workspace));
                }
                use tauri::Emitter;
                let notification = channel.attach_notifications(move |available| {
                    let _ = app.emit("pi-rpc:publication-available", serde_json::json!({
                        "sessionId": session_id, "available": available,
                    }));
                });
                if notification.is_err() {
                    let mut snapshot = channel.snapshot(&workspace);
                    snapshot.diagnostics.push("publication-notification-unavailable: inspect the originating session; explicit reconnect may retry".into());
                    return Ok(snapshot);
                }
                channel.reconcile_pending(&workspace, &|request, origin| {
                    background.reconcile_publication(&workspace, request, origin)
                })?;
                channel.reconcile(
                    &workspace,
                    acknowledged_origin.as_deref(),
                    acknowledged_event_id.as_deref(),
                )?
            }
            None => task_created::unsupported(),
        })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn pi_rpc_task_created_acknowledge(
    session_id: String,
    origin: String,
    event_id: String,
    state: State<'_, RpcGlobalState>,
) -> Result<(), String> {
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
            .ok_or("publication channel unavailable")?;
        let result = channel
            .lock()
            .map_err(|e| e.to_string())?
            .acknowledge_current(&workspace, &origin, &event_id);
        result
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn pi_rpc_task_ready(
    session_id: String,
    operation: String,
    event_id: Option<String>,
    enabled: Option<bool>,
    outcome: Option<String>,
    implementation_overrides: Option<serde_json::Value>,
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
        let mut channel = channel.lock().map_err(|e| e.to_string())?;
        channel.ensure_current_directory()?;
        let result = if operation == "configure" {
            channel.configure_ready(&workspace, enabled, implementation_overrides)
        } else {
            channel.ready_operation(
                &workspace,
                &operation,
                event_id.as_deref(),
                enabled,
                outcome.as_deref(),
            )
        };
        result
    })
    .await
    .map_err(|e| e.to_string())?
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
pub(crate) fn pi_rpc_update_session_shell_context(
    session_id: String,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_ops::update_pi_rpc_shell_context(&session_id, session_context, &state.0)
}

#[tauri::command]
pub(crate) fn pi_rpc_build_kanban_session_path(
    task_path: String,
    run_id: String,
    attempt: u32,
) -> Result<String, String> {
    pi_rpc_ops::build_kanban_session_path(&task_path, &run_id, attempt)
}

#[tauri::command]
pub(crate) async fn pi_rpc_get_available_models_snapshot<R: Runtime>(
    app: AppHandle<R>,
    preparation: Option<pi_rpc_ops::model_catalog::Request>,
) -> Result<serde_json::Value, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    let registered = preparation
        .as_ref()
        .map(pi_rpc_ops::model_catalog::register)
        .transpose()?;
    tauri::async_runtime::spawn_blocking(move || match (preparation, registered) {
        (Some(request), Some(flag)) => {
            pi_rpc_ops::model_catalog::run(resource_dir.as_deref(), request, flag)
        }
        _ => pi_rpc_ops::get_available_models_snapshot(resource_dir.as_deref()),
    })
    .await
    .map_err(|_| "Model-choice worker failed".to_string())?
}

#[tauri::command]
pub(crate) fn pi_rpc_get_settings_snapshot() -> Result<serde_json::Value, String> {
    pi_history::control_settings_snapshot()
}

#[tauri::command]
pub(crate) fn pi_rpc_set_config_control(
    key: String,
    value: serde_json::Value,
) -> Result<serde_json::Value, String> {
    pi_history::write_control_setting(&key, &value)
}

#[tauri::command]
pub(crate) async fn pi_rpc_list_sessions_snapshot(
    query: Option<String>,
    picker: Option<pi_history::picker::PickerRequest>,
) -> Result<serde_json::Value, String> {
    if let Some(picker) = picker {
        return pi_history::picker::snapshot(query.unwrap_or_default(), picker).await;
    }
    // Catalog reads must not block the UI/native command thread while typing.
    tauri::async_runtime::spawn_blocking(move || {
        pi_history::sessions_snapshot(query.as_deref().unwrap_or(""))
    })
    .await
    .map_err(|error| format!("Failed to load sessions: {error}"))?
}

#[tauri::command]
pub(crate) fn pi_rpc_create_temp_image_attachment(
    name: Option<String>,
    mime_type: String,
    data_base64: String,
) -> Result<pivan_domain::pi_history::attachments::PiRpcTempImageAttachment, String> {
    pi_attachments::create_temp_image_attachment(name, mime_type, data_base64)
}

#[tauri::command]
pub(crate) fn pi_rpc_delete_temp_image_attachment(temp_path: String) -> Result<bool, String> {
    pi_attachments::delete_temp_image_attachment(&temp_path)
}

#[tauri::command]
pub(crate) async fn pi_rpc_prepare_guided_images(
    session_id: String,
    images: Vec<pivan_domain::pi_history::attachments::PiRpcPromptImageInput>,
    state: State<'_, RpcGlobalState>,
) -> Result<Vec<pivan_domain::pi_history::attachments::PiRpcTempImageAttachment>, String> {
    // IO runs off the UI thread, without holding the live registry lock.
    let owned = tauri::async_runtime::spawn_blocking(move || {
        pi_attachments::GuidedImages::prepare(&images)
    })
    .await
    .map_err(|_| "Image preparation interrupted")??;
    let mut sessions = state.0.lock().map_err(|_| "Session registry unavailable")?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or("Creator session is no longer available")?;
    if handle.guided_images.is_some() {
        return Err("Creator images already prepared; do not repeat launch".into());
    }
    let manifest = owned.manifest().to_vec();
    handle.guided_images = Some(owned);
    Ok(manifest)
}

#[tauri::command]
pub(crate) fn pi_rpc_send_input(
    session_id: String,
    message: String,
    images: Option<Vec<pivan_domain::pi_history::attachments::PiRpcPromptImageInput>>,
    operator_input: Option<bool>,
    request_id: Option<String>,
    streaming_behavior: Option<String>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    if let Some(behavior) = streaming_behavior.as_deref() {
        if !matches!(behavior, "steer" | "followUp") {
            return Err(format!("Unsupported streamingBehavior: {behavior}"));
        }
    }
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
    handle.send_prompt_with_id(
        &message,
        &images,
        request_id.as_deref(),
        streaming_behavior.as_deref(),
    )
}

#[tauri::command]
pub(crate) fn pi_rpc_send_answer(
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
pub(crate) fn pi_rpc_send_abort(
    session_id: String,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_abort()?;
    // Don't remove the session — abort only cancels the current turn.
    // The session stays alive for the next turn.
    Ok(())
}

pub(crate) fn pi_rpc_send_raw_inner<R: Runtime>(
    session_id: String,
    json: String,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    // Parse the command type to handle file-based gap commands at the Tauri level
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json) {
        let cmd = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match cmd {
            "ci_notifications_ready" => {
                return Err(
                    "Task-history CI notifications retired; inspect protected-branch CI details"
                        .into(),
                )
            }
            "get_settings" => {
                let settings = pi_history::control_settings_snapshot()?;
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
            "set_setting" if val.get("key").and_then(|v| v.as_str()) != Some("thinkingLevel") => {
                let key = val.get("key").and_then(|v| v.as_str()).unwrap_or("");
                let value = val.get("value").cloned().unwrap_or(serde_json::Value::Null);
                pi_history::write_control_setting(key, &value)?;
                let _ = app.emit(
                    "pi-rpc:response",
                    serde_json::json!({
                        "sessionId": session_id,
                        "command": "set_setting",
                        "id": val.get("id"),
                        "success": true,
                        "data": { "key": key, "value": value },
                    }),
                );
                return Ok(());
            }
            "list_sessions" => {
                let content = pi_history::list_sessions_json()?;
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
                    let agent_cmds = crate::pi_history::scan_agent_commands(ws_path);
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
pub(crate) fn pi_rpc_find_session_path_by_name(name: String) -> Result<Option<String>, String> {
    pi_history::find_session_path_by_name(&name)
}

#[tauri::command]
pub(crate) fn pi_rpc_resolve_session_path(
    session_path: Option<String>,
) -> Result<Option<String>, String> {
    pi_history::resolve_session_path(session_path.as_deref())
}

#[tauri::command]
pub(crate) fn pi_rpc_send_raw(
    session_id: String,
    json: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_send_raw_inner(session_id, json, app, state)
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

const PI_RPC_SESSION_ACTIVITY_LOAD_LIMIT: usize = 400;

#[tauri::command]
pub(crate) fn pi_rpc_load_session_activity(
    session_path: String,
    stop_message_id: Option<String>,
) -> Result<serde_json::Value, String> {
    let path = std::path::Path::new(&session_path);
    let mut history = pi_history::load_session_activity(
        path,
        PI_RPC_SESSION_ACTIVITY_LOAD_LIMIT,
        stop_message_id.as_deref(),
    )?;
    // Optional exact-file display metadata cannot prevent otherwise valid Resume.
    if let Ok(workspace) = current_workspace_root() {
        match crate::pi_session_grouping::read(path, &workspace) {
            Ok(Some(grouping)) => history["savedEpicGrouping"] = grouping,
            Ok(None) => {}
            Err(error) => eprintln!("[session grouping] {error}"),
        }
    }
    Ok(history)
}

#[tauri::command]
pub(crate) async fn pi_rpc_hydrate_activity_entry(
    hydrate_ref: pivan_domain::pi_history::PiRpcActivityHydrateRef,
    original_type: String,
) -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        pi_history::hydrate_session_activity_entry(&hydrate_ref, &original_type)
    })
    .await
    .map_err(|e| format!("Failed to join activity hydration task: {e}"))?
}

pub(crate) fn pi_rpc_close_session_inner<R: Runtime>(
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
pub(crate) fn pi_rpc_close_session(
    session_id: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_close_session_inner(session_id, app, state)
}

#[tauri::command]
pub(crate) fn log_metric(msg: String) {
    eprintln!("[metric] {msg}");
}

#[cfg(test)]
mod tests;
