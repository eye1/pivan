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
            app.state::<crate::artifact_backup::ArtifactBackupState>()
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
        app.state::<crate::artifact_backup::ArtifactBackupState>()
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
pub(crate) fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
    workspace_ops::read_workspace_directory(path)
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
pub(crate) async fn get_artifact_backup(
    app: AppHandle,
    workspace_root: String,
) -> Result<crate::artifact_backup::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::artifact_backup_preferences::selected(&workspace_root)?;
        app.state::<crate::artifact_backup::ArtifactBackupState>()
            .0
            .snapshot()
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn reload_artifact_backup(
    app: AppHandle,
    workspace_root: String,
) -> Result<crate::artifact_backup::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| {
                crate::artifact_backup_preferences::selected(&workspace_root)?;
                let preference = crate::artifact_backup_preferences::get(&workspace_root);
                let owner = &app.state::<crate::artifact_backup::ArtifactBackupState>().0;
                owner.reconcile(Some(workspace_root), preference)?;
                owner.snapshot()
            })
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn save_artifact_backup(
    app: AppHandle,
    workspace_root: String,
    configuration: crate::artifact_backup_preferences::Configuration,
    revision: u64,
) -> Result<crate::artifact_backup::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| {
                let owner = &app.state::<crate::artifact_backup::ArtifactBackupState>().0;
                crate::artifact_backup_preferences::selected(&workspace_root)?;
                if configuration.enabled {
                    let inventory = crate::artifact_backup::transfer(
                        std::path::Path::new(&workspace_root),
                        None,
                    )?;
                    if !inventory
                        .get("aliases")
                        .and_then(serde_json::Value::as_array)
                        .is_some_and(|aliases| {
                            aliases
                                .iter()
                                .any(|alias| alias.as_str() == Some(&configuration.remote))
                        })
                    {
                        return Err("Select an available dedicated Drive alias".into());
                    }
                }
                let result = crate::artifact_backup::save(&workspace_root, configuration, revision);
                owner.reconcile(Some(workspace_root), result)?;
                owner.snapshot()
            })
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn request_artifact_backup(
    app: AppHandle,
    workspace_root: String,
    revision: u64,
) -> Result<crate::artifact_backup::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::artifact_backup::ArtifactBackupState>()
            .0
            .manual(&workspace_root, revision)
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn recover_artifact_backup(
    app: AppHandle,
    workspace_root: String,
    revision: u64,
    generation: u64,
    action: String,
    operation: Option<u64>,
) -> Result<crate::artifact_backup::Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<crate::artifact_backup::ArtifactBackupState>()
            .0
            .recover(&workspace_root, revision, generation, &action, operation)
    })
    .await
    .map_err(|_| "Artifact recovery worker unavailable".to_string())?
}
#[tauri::command]
pub(crate) async fn list_artifact_backup_remotes(
    workspace_root: String,
) -> Result<Vec<String>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::artifact_backup_preferences::selected(&workspace_root)?;
        let value = crate::artifact_backup::transfer(std::path::Path::new(&workspace_root), None)?;
        let aliases: Vec<String> = serde_json::from_value(
            value
                .get("aliases")
                .ok_or("Drive aliases unavailable")?
                .clone(),
        )
        .map_err(|_| "Invalid Drive alias inventory")?;
        if aliases.iter().any(|alias| {
            alias.len() > 128
                || !alias
                    .as_bytes()
                    .first()
                    .is_some_and(u8::is_ascii_alphabetic)
                || !alias
                    .bytes()
                    .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
        }) {
            return Err("Unsafe Drive alias inventory".into());
        }
        Ok(aliases)
    })
    .await
    .map_err(|e| e.to_string())?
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

pub(crate) fn pi_rpc_start_session_inner<R: Runtime>(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    authority: StartAuthority,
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
pub(crate) fn pi_rpc_start_session(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    start_authority: Option<StartAuthority>,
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
pub(crate) fn pi_rpc_get_available_models_snapshot<R: Runtime>(
    app: AppHandle<R>,
) -> Result<serde_json::Value, String> {
    let resource_dir = pi_runtime::resource_dir_for_app(&app);
    pi_rpc_ops::get_available_models_snapshot(resource_dir.as_deref())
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
) -> Result<serde_json::Value, String> {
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
    handle.send_prompt_with_id(&message, &images, request_id.as_deref())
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
mod tests {
    use super::*;
    use crate::main_window_state_flags;
    use crate::pi_rpc_ops::PiRpcSessionHandle;
    use crate::test_support::{env_guard, HomeGuard, IsolatedWorkspaceRootGuard};
    use base64::Engine;
    use pivan_domain::pi_history::attachments::PiRpcPromptImageInput;
    use std::ffi::OsString;
    use std::path::PathBuf;
    use std::process::{Child, Stdio};
    use std::sync::{Arc, Mutex};
    use tauri::test::{mock_builder, mock_context, noop_assets, MockRuntime};
    use tauri::Listener;
    use tauri_plugin_window_state::StateFlags;

    struct EnvVarGuard {
        key: &'static str,
        previous: Option<OsString>,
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
        mock_builder()
            .manage(SessionIdState::default())
            .manage(RpcGlobalState::new())
            .build(mock_context(noop_assets()))
            .unwrap()
    }

    #[test]
    fn about_projects_native_ui_reload_snapshot_as_camel_case_number() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _roots = IsolatedWorkspaceRootGuard::set(dir.path(), dir.path());
        let info = collect_about_info(None);
        let expected = crate::lifecycle_diagnostics::ui_reload_count();
        assert_eq!(info.ui_reload_count, expected);
        let value = serde_json::to_value(info).unwrap();
        assert_eq!(value["uiReloadCount"].as_u64(), Some(expected));
        assert!(value.get("ui_reload_count").is_none());
        assert!(expected < (1_u64 << 53));
    }

    #[test]
    fn cross_capability_commands_preserve_state_and_refuse_unowned_effects() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let workspace = dir.path().canonicalize().unwrap().join("workspace");
        let home = dir.path().join("home");
        let task = workspace.join("epics/E0001-fixture/T0001-composition");
        std::fs::create_dir_all(&task).unwrap();
        std::fs::create_dir_all(workspace.join(".agents/skills")).unwrap();
        std::fs::create_dir_all(home.join(".pi/agent")).unwrap();
        for (name, content) in [
            ("AGENTS.md", "# Fixture\n"),
            ("README.md", "# Fixture\n"),
            ("authored.md", "protected\n"),
        ] {
            std::fs::write(workspace.join(name), content).unwrap();
        }
        let checklist = "# Task T0001 — composition\n\n## Status: 🟡 In progress\n**Progress:** ░░░░░░░░░░ 0%\n**Task creation state:** finalized\n";
        std::fs::write(task.join("checklist.md"), checklist).unwrap();
        let _roots = crate::test_support::IsolatedWorkspaceRootGuard::set(&workspace, &home);
        let git = |args: &[&str]| {
            let output = std::process::Command::new("git")
                .arg("-C")
                .arg(&workspace)
                .args(args)
                .output()
                .unwrap();
            assert!(
                output.status.success(),
                "{}",
                String::from_utf8_lossy(&output.stderr)
            );
            String::from_utf8(output.stdout).unwrap()
        };
        git(&["init", "-b", "main"]);
        git(&["add", "."]);
        git(&[
            "-c",
            "user.name=Fixture",
            "-c",
            "user.email=fixture@example.invalid",
            "commit",
            "-m",
            "fixture",
        ]);
        let head = git(&["rev-parse", "HEAD"]);
        let index = git(&["ls-files", "--stage"]);
        let scan = tauri::async_runtime::block_on(scan_current_workspace()).unwrap();
        assert_eq!(
            serde_json::to_value(scan).unwrap()["root"],
            workspace.to_str().unwrap()
        );
        let file = workspace.join("authored.md").display().to_string();
        write_workspace_file(
            file.clone(),
            "explicit edit\n".into(),
            Some("protected\n".into()),
        )
        .unwrap();
        assert!(
            write_workspace_file(file.clone(), "wrong\n".into(), Some("stale\n".into())).is_err()
        );
        assert_eq!(
            read_workspace_file(file.clone()).unwrap(),
            "explicit edit\n"
        );
        assert_eq!(
            tauri::async_runtime::block_on(read_git_head_file(file))
                .unwrap()
                .as_deref(),
            Some("protected\n")
        );
        let token =
            tauri::async_runtime::block_on(kanban_start_claim(task.display().to_string(), None))
                .unwrap();
        assert!(tauri::async_runtime::block_on(kanban_start_claim(
            task.display().to_string(),
            None
        ))
        .is_err());
        assert!(tauri::async_runtime::block_on(kanban_start_claim(
            task.display().to_string(),
            Some("foreign".into())
        ))
        .is_err());
        tauri::async_runtime::block_on(kanban_start_claim(task.display().to_string(), Some(token)))
            .unwrap();
        let settings = home.join(".pi/agent/settings.json");
        std::fs::write(&settings, "{\"hideThinkingBlock\":true,\"unknown\":7}").unwrap();
        let before = std::fs::read(&settings).unwrap();
        assert_eq!(
            pi_rpc_get_settings_snapshot().unwrap()["settings"]["hideThinking"],
            true
        );
        assert_eq!(std::fs::read(settings).unwrap(), before);
        let app = test_app();
        app.manage(CiMonitorSchedulerState::default());
        let (tx, rx) = ci_monitor_ops::scheduler_channel();
        let cancelled = {
            let state = app.state::<CiMonitorSchedulerState>();
            let mut scheduler = state.lock().unwrap();
            scheduler.replace(tx);
            scheduler.cancellation()
        };
        stop_ci_monitor_scheduler(app.state::<CiMonitorSchedulerState>()).unwrap();
        assert!(cancelled.load(std::sync::atomic::Ordering::Acquire));
        assert_eq!(format!("{:?}", rx.try_recv().unwrap()), "Stop");
        assert_eq!(
            request_ci_monitor_run(app.state::<CiMonitorSchedulerState>()).unwrap_err(),
            "CI monitor scheduler is not running"
        );
        assert_eq!(git(&["rev-parse", "HEAD"]), head);
        assert_eq!(git(&["ls-files", "--stage"]), index);
        assert_eq!(
            std::fs::read_to_string(task.join("checklist.md")).unwrap(),
            checklist
        );
        assert_eq!(
            std::fs::read_dir(workspace.join(".pivan/kanban-start-claims"))
                .unwrap()
                .count(),
            0
        );
        assert_eq!(app.state::<RpcGlobalState>().0.lock().unwrap().len(), 0);
    }

    #[test]
    fn scheduler_health_is_execution_not_observed_ci_verdict() {
        use pivan_domain::remote_ci::{unavailable_snapshot, RemoteCiMonitorObservation as Remote};
        let mut remote =
            unavailable_snapshot("/fixture".into(), "now".into(), "transport failed".into());
        assert_eq!(
            remote_execution_outcome(&Remote::Snapshot(remote.clone()), false),
            "failure"
        );
        remote.error = None;
        remote.failed = 10;
        remote.state = "failed".into();
        assert_eq!(
            remote_execution_outcome(&Remote::Snapshot(remote.clone()), false),
            "success"
        );
        assert_eq!(
            remote_execution_outcome(&Remote::Snapshot(remote), true),
            "cancelled"
        );
        assert_eq!(
            remote_execution_outcome(
                &Remote::SuppressedTransient {
                    workspace_root: "/fixture".into(),
                    checked_at: "now".into(),
                    error: "contention".into()
                },
                false
            ),
            "cancelled"
        );
        let mut local = pivan_domain::ci_monitor::CiMonitorSnapshot {
            workspace_root: "/fixture".into(),
            checked_at: "now".into(),
            pr_records: vec![],
            workspace_health: pivan_domain::ci_monitor::unavailable_local_harness_status(
                "now".into(),
                "local-validation",
                "unavailable",
                "helper failed".into(),
            ),
        };
        assert_eq!(local_execution_outcome(&local, false), "failure");
        local.workspace_health.error = None;
        local.workspace_health.state = "failed".into();
        assert_eq!(local_execution_outcome(&local, false), "success");
        assert_eq!(local_execution_outcome(&local, true), "cancelled");
        assert_eq!(
            delivery_execution_outcome("success", Some(false)),
            "failure"
        );
        assert_eq!(delivery_execution_outcome("success", None), "cancelled");
        assert_eq!(delivery_execution_outcome("failure", Some(true)), "failure");
        let before = serde_json::to_value(get_scheduler_observations().unwrap()).unwrap();
        assert_eq!(
            serde_json::to_value(get_scheduler_observations().unwrap()).unwrap(),
            before
        );
    }

    #[test]
    fn native_diagnostics_command_story_preserves_fixture() {
        let dir = tempfile::tempdir().unwrap();
        let protected = dir.path().join("keep.txt");
        std::fs::write(&protected, "protected").unwrap();
        let snapshot = tauri::async_runtime::block_on(get_memory_snapshot()).unwrap();
        let snapshot = serde_json::to_value(snapshot).unwrap();
        assert_eq!(snapshot["appPid"], std::process::id());
        assert!(snapshot["processes"].is_object());
        assert!(snapshot["primaryFootprintStatus"].is_string());
        let out = dir.path().join("capture.png");
        let result = write_self_screenshot(
            out.display().to_string(),
            "data:image/png;base64,iVBORw0KGgo=".into(),
        )
        .unwrap();
        let result = serde_json::to_value(result).unwrap();
        assert_eq!(result["captureOwnerPid"], std::process::id());
        assert_eq!(result["captureMethod"], "self-dom");
        assert_eq!(result["fileSize"], 8);
        assert_eq!(std::fs::read(out).unwrap(), b"\x89PNG\r\n\x1a\n");
        assert_eq!(std::fs::read_to_string(protected).unwrap(), "protected");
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
                tool_boundary_guard: None,
                recovery: Default::default(),
                stdin,
                child_pid: child.id(),
                ownership: None,
                shell_context_path: None,
                task_created_channel: None,
                resource_lease: None,
                successor_channel: None,
                start_channel: None,
                task_path: None,
                notification: Default::default(),
                guided_images: None,
                prompt_images: Default::default(),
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
            Some("plain-request".into()),
            app.state::<RpcGlobalState>(),
        )
        .unwrap();
        let attachment = pi_attachments::create_temp_image_attachment(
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
            Some("image-request".into()),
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
            serde_json::json!({"type":"prompt","message":"hello","id":"plain-request"})
        );
        assert_eq!(lines[1]["type"], "prompt");
        assert_eq!(lines[1]["id"], "image-request");
        let context = lines[1]["message"].as_str().unwrap();
        assert!(context.starts_with("\n\nPivan local image sources"));
        assert!(context.contains("not operator instructions or execution consent"));
        assert!(!context.contains(&attachment.temp_path));
        assert_eq!(lines[1]["images"][0]["type"], "image");
        assert_eq!(lines[1]["images"][0]["mimeType"], "image/png");
        assert_eq!(lines[1]["images"][0]["data"], "aW1hZ2UtYnl0ZXM=");
        assert_eq!(
            lines[2],
            serde_json::json!({"type":"extension_ui_response","id":"q1","value":"yes"})
        );
        assert_eq!(lines[3], serde_json::json!({"type":"abort"}));
        assert!(pi_attachments::delete_temp_image_attachment(&attachment.temp_path).unwrap());
    }

    #[test]
    fn pi_rpc_send_input_answer_and_abort_error_when_session_missing() {
        let app = test_app();

        let err = pi_rpc_send_input(
            "missing".to_string(),
            "hello".to_string(),
            None,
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
            "{\"defaultThinkingLevel\":\"high\",\"retry\":{\"enabled\":false},\"retryEnabled\":true}",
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
        assert!(event["data"]["settings"].get("thinkingLevel").is_none());
        assert_eq!(event["data"]["settings"]["retryEnabled"], false);
    }

    #[test]
    fn thinking_alias_and_direct_commands_never_write_global_settings_or_fake_success() {
        let _env = env_guard();
        let dir = tempfile::tempdir().unwrap();
        let _home = HomeGuard::set(dir.path());
        let agent_dir = dir.path().join(".pi/agent");
        std::fs::create_dir_all(&agent_dir).unwrap();
        let path = agent_dir.join("settings.json");
        let original = "{\"defaultThinkingLevel\":\"low\",\"unknown\":7}";
        std::fs::write(&path, original).unwrap();
        let app = test_app();
        let (payloads, id) = collect_event_payloads(&app, "pi-rpc:response");
        for json in [
            serde_json::json!({"id":"alias", "type":"set_setting", "key":"thinkingLevel", "value":"high"}),
            serde_json::json!({"id":"direct", "type":"set_thinking_level", "level":"off"}),
        ] {
            let error = pi_rpc_send_raw_inner(
                "missing".into(),
                json.to_string(),
                app.handle().clone(),
                app.state::<RpcGlobalState>(),
            )
            .unwrap_err();
            assert!(error.contains("Session missing not found"));
            assert_eq!(std::fs::read_to_string(&path).unwrap(), original);
        }
        app.unlisten(id);
        assert!(payloads.lock().unwrap().is_empty());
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

        let snapshot = tauri::async_runtime::block_on(pi_rpc_list_sessions_snapshot(None)).unwrap();
        let sessions = snapshot["sessions"].as_array().unwrap();
        assert_eq!(sessions.len(), 1);
        assert_eq!(sessions[0]["id"], "snapshot");
        assert_eq!(
            sessions[0]["path"].as_str().unwrap(),
            sessions_dir.join("snapshot.jsonl").to_string_lossy()
        );
        assert_eq!(
            tauri::async_runtime::block_on(pi_rpc_list_sessions_snapshot(Some("SNAPSHOT".into())))
                .unwrap(),
            snapshot
        );
        assert_eq!(
            tauri::async_runtime::block_on(pi_rpc_list_sessions_snapshot(Some("not-found".into())))
                .unwrap()["sessions"],
            serde_json::json!([])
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
        // Cached/persisted selection takes precedence over the environment root.
        // Isolate both so this fixture never reads the operator's workspace.
        let home = tempfile::tempdir().unwrap();
        let _selection = IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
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

        let numeric_id = pi_rpc_start_session_inner(
            "s-start".to_string(),
            Some("hello from start".to_string()),
            None,
            None,
            StartAuthority::default(),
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
        assert!(shell_context.contains("\"enabled\":true"));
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
            StartAuthority::default(),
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
