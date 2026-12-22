use crate::{
    file_watcher, source_browser_ops, start_workspace_runtime, task_retention_ops, workspace_ops,
};
use pivan_domain::workspace::WorkspaceSummary;
use tauri::{AppHandle, Manager};

#[tauri::command]
pub(crate) async fn scan_current_workspace(
    fresh_task_paths: Option<Vec<String>>,
) -> Result<WorkspaceSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::scan_workspace_for_tasks(&fresh_task_paths.unwrap_or_default())
    })
    .await
    .map_err(|error| format!("Workspace scan task failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn read_recent_task_models(
) -> Result<Option<workspace_ops::RecentTaskModelChoices>, String> {
    tauri::async_runtime::spawn_blocking(workspace_ops::read_recent_task_models)
        .await
        .map_err(|error| format!("Recent task models read failed: {error}"))
}

#[tauri::command]
pub(crate) async fn refresh_workspace_summary_paths(
    workspace_root: String,
    paths: Vec<String>,
) -> Result<Option<pivan_domain::workspace::WorkspaceSummaryPatch>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::refresh_workspace_summary_paths(&workspace_root, &paths)
    })
    .await
    .map_err(|error| format!("Targeted workspace scan task failed: {error}"))?
}

#[tauri::command]
pub(crate) fn get_workspace_setup_state() -> workspace_ops::setup::WorkspaceSetupState {
    workspace_ops::setup::get_workspace_setup_state()
}

#[tauri::command]
pub(crate) fn get_pivan_worktree_root_info() -> workspace_ops::PivanWorktreeRootInfo {
    workspace_ops::pivan_worktree_root_info()
}

#[tauri::command]
pub(crate) fn validate_workspace_root(
    path: String,
) -> pivan_domain::workspace::lifecycle::WorkspaceValidationResult {
    workspace_ops::setup::validate_workspace_root(path)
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
    workspace_ops::setup::prepare_workspace_clone(target_path, remote)
}

#[tauri::command]
pub(crate) fn prepare_workspace_scaffold(
    target_path: Option<String>,
) -> pivan_domain::workspace::lifecycle::WorkspaceScaffoldPlan {
    workspace_ops::setup::prepare_workspace_scaffold(target_path)
}

#[tauri::command]
pub(crate) async fn create_workspace_scaffold(
    app: AppHandle,
    target_path: String,
    confirmed: bool,
) -> Result<WorkspaceSummary, String> {
    let summary = tauri::async_runtime::spawn_blocking(move || {
        workspace_ops::setup::create_workspace_scaffold(target_path, confirmed)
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
        workspace_ops::setup::clone_workspace(target_path, remote, confirmed)
    })
    .await
    .map_err(|err| format!("Workspace clone job failed to join: {err}"))??;
    if let Some(root) = result.selected_workspace_root() {
        start_workspace_runtime(&app, std::path::Path::new(root))?;
    }
    Ok(result)
}
