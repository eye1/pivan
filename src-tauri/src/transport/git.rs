use crate::{file_watcher, git_image, git_ops};
use pivan_domain::git_inspection::GitRepoStatus;
use tauri::{AppHandle, Manager};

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
pub(crate) async fn get_workspace_source_available(
    app: AppHandle,
    workspace_root: String,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| crate::workspace_source_available::get(&workspace_root))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn set_workspace_source_available(
    app: AppHandle,
    workspace_root: String,
    enabled: bool,
) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        app.state::<file_watcher::FileWatcherState>()
            .with_lifecycle(|| crate::workspace_source_available::set(&workspace_root, enabled))
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub(crate) async fn sync_workspace_on_pi_start(
    app: AppHandle,
    request: crate::git_background::SyncTarget,
) -> Result<String, String> {
    let git = app
        .state::<crate::git_background::GitBackgroundState>()
        .0
        .clone();
    run_git_job("sync_workspace_on_pi_start", move || {
        git_ops::sync_workspace_on_pi_start(request.root(), || git.current(&request))
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_workspace_on_pi_turn_done(
    app: AppHandle,
    request: crate::git_background::SyncTarget,
    pending_paths: Vec<String>,
) -> Result<String, String> {
    let git = app
        .state::<crate::git_background::GitBackgroundState>()
        .0
        .clone();
    let _attempt = git.external_started(&request);
    run_git_job("sync_workspace_on_pi_turn_done", move || {
        git_ops::sync_workspace_on_pi_turn_done(request.root(), pending_paths, || {
            git.current(&request)
        })
    })
    .await
}

#[tauri::command]
pub(crate) async fn sync_workspace_harness_changes(
    app: AppHandle,
    request: crate::git_background::SyncTarget,
) -> Result<String, String> {
    let git = app
        .state::<crate::git_background::GitBackgroundState>()
        .0
        .clone();
    let _attempt = git.external_started(&request);
    run_git_job("sync_workspace_harness_changes", move || {
        git_ops::sync_workspace_harness_changes(request.root(), || git.current(&request))
    })
    .await
}
