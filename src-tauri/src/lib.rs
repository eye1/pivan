//! Native composition: modules, managed state, plugins, registration and startup.
mod app_operations;
mod artifact_backup;
mod artifact_backup_preferences;
mod bundled_skills;
mod ci_monitor_ops;
#[cfg(test)]
mod coverage_metadata_tests;
mod dev_bridge;
mod dev_process_ops;
mod diagnostic_probe;
mod epic_task_template_ops;
mod exec_env;
mod file_watcher;
mod frontend_recovery;
mod git_background;
mod git_image;
mod git_ops;
mod harness_runtime;
mod kanban_start;
mod lifecycle_diagnostics;
mod local_ci_history;
mod managed_git_tools;
mod managed_python;
mod memory_history;
mod memory_ops;
#[cfg(target_os = "macos")]
mod native_edit_menu;
mod pi_attachments;
mod pi_auth_ops;
mod pi_history;
mod pi_protocol;
mod pi_rpc_diff;
mod pi_rpc_ops;
mod pi_runtime;
mod pi_session_grouping;
mod prerequisite_ops;
mod prompt_template_ops;
mod remote_ci_ops;
mod runtime_cli_tools;
mod scheduler_observations;
mod screenshot_ops;
mod session_id_ops;
pub mod single_instance;
mod source_browser_ops;
mod state_log;
mod storage_usage;
mod task_cleanup_preferences;
mod task_created;
mod task_identity;
#[cfg(test)]
mod task_metadata;
mod task_resource_fence;
mod task_retention_ops;
mod task_start;
mod task_start_ops;
mod task_successor;
mod tool_boundary_context;
mod tool_boundary_guard;
mod web_inspector_ops;
mod webview_origin;
mod workspace_auto_sync;
mod workspace_ops;
mod workspace_scan;
mod workspace_selection_diagnostics;

use local_ci_history::{init_local_ci_history, LocalCiHistory};
use pi_rpc_ops::RpcGlobalState;
use session_id_ops::SessionIdState;
use state_log::{append_state_log_line, init_state_log};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, Runtime};
use tauri_plugin_window_state::{Builder as WindowStateBuilder, StateFlags};
use workspace_ops::current_workspace_root;

use ci_monitor_ops::CiMonitorSchedulerState;
use remote_ci_ops::RemoteCiMonitorSchedulerState;

fn main_window_state_flags() -> StateFlags {
    StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED
}

#[cfg(test)]
pub(crate) mod test_support;
mod transport;

fn start_workspace_runtime(
    app: &AppHandle,
    workspace_root: &std::path::Path,
) -> Result<(), String> {
    init_state_log(workspace_root.to_string_lossy().as_ref())?;
    init_local_ci_history(workspace_root.to_string_lossy().as_ref());
    let git = &app.state::<git_background::GitBackgroundState>().0;
    git.initialize(app.clone());
    let root = workspace_root.to_string_lossy().into_owned();
    git.reconcile(Some(root.clone()), workspace_auto_sync::get(root.clone()));
    let backup = &app.state::<artifact_backup::ArtifactBackupState>().0;
    backup.initialize(app.clone());
    backup.reconcile(Some(root.clone()), artifact_backup_preferences::get(&root))?;
    app.state::<storage_usage::StorageUsageState>()
        .select(workspace_root.to_path_buf())?;
    app.state::<file_watcher::FileWatcherState>()
        .start_or_replace(workspace_root.to_path_buf(), app.clone())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = lifecycle_diagnostics::configure(
        tauri::Builder::default(),
        pi_rpc_ops::pivan_app_support_root(),
    );
    let app = builder
        .register_uri_scheme_protocol(
            webview_origin::PIVAN_SCHEME,
            webview_origin::handle_pivan_asset,
        )
        .menu(build_app_menu)
        .on_menu_event(|app, event| {
            #[cfg(target_os = "macos")]
            native_edit_menu::handle_action(app, event.id().as_ref());
            if event.id() == "show-about" {
                let _ = app.emit("show-about", ());
            }
        })
        .manage(SessionIdState::default())
        .manage(git_background::GitBackgroundState::default())
        .manage(artifact_backup::ArtifactBackupState::default())
        .manage(CiMonitorSchedulerState::default())
        .manage(RemoteCiMonitorSchedulerState::default())
        .manage(task_retention_ops::SchedulerState::default())
        .manage(storage_usage::StorageUsageState::default())
        .manage(Arc::new(LocalCiHistory::default()))
        .manage(RpcGlobalState::new())
        .manage(pi_auth_ops::PiAuthOperationRegistry::default())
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
            transport::complete_dev_bridge_command,
            transport::get_memory_snapshot,
            transport::write_self_screenshot,
            transport::get_about_info,
            transport::get_web_inspector_status,
            transport::set_web_inspector_enabled,
            transport::get_runtime_cli_tools,
            transport::scan_current_workspace,
            transport::get_workspace_setup_state,
            transport::get_pivan_worktree_root_info,
            transport::validate_workspace_root,
            transport::select_workspace_root,
            transport::set_file_watcher_interests,
            transport::clear_workspace_selection,
            transport::reset_workspace_and_restart,
            transport::prepare_workspace_clone,
            transport::prepare_workspace_scaffold,
            transport::create_workspace_scaffold,
            transport::clone_workspace,
            transport::run_prerequisite_checks,
            transport::check_workspace_template_drift,
            transport::run_github_auth_setup_git,
            transport::run_pi_readiness_check,
            pi_auth_ops::pi_auth_list_providers,
            pi_auth_ops::pi_auth_login,
            pi_auth_ops::pi_auth_start_login,
            pi_auth_ops::pi_auth_respond_prompt,
            pi_auth_ops::pi_auth_cancel_operation,
            pi_auth_ops::pi_auth_logout,
            transport::list_task_screenshots,
            transport::read_task_screenshot,
            transport::read_workspace_directory,
            transport::workspace_directory_missing,
            transport::source_browser,
            transport::source_worktree,
            transport::read_workspace_file,
            transport::read_log_tail,
            transport::open_outside_preview_in_default_app,
            transport::read_workspace_prompt_template,
            transport::list_epic_task_templates,
            transport::read_workspace_asset_data_url,
            transport::open_workspace_path_in_default_app,
            transport::write_workspace_file,
            transport::search_workspace_files,
            transport::create_workspace_directory,
            transport::create_workspace_file,
            transport::delete_workspace_entry,
            transport::list_all_git_changes,
            transport::observe_git_comparison,
            transport::read_git_comparison_file,
            transport::read_git_head_file,
            transport::read_git_working_tree_file,
            transport::read_git_image,
            transport::resolve_git_hub_url,
            transport::commit_and_push_all,
            transport::commit_and_push_selected,
            transport::get_artifact_backup,
            transport::reload_artifact_backup,
            transport::save_artifact_backup,
            transport::request_artifact_backup,
            transport::recover_artifact_backup,
            transport::list_artifact_backup_remotes,
            transport::get_workspace_git_background,
            transport::get_workspace_auto_sync,
            transport::set_workspace_auto_sync,
            transport::sync_workspace_on_pi_start,
            transport::sync_workspace_on_pi_turn_done,
            transport::sync_workspace_harness_changes,
            transport::cleanup_stale_dev_processes,
            transport::query_pr_ci_status,
            transport::get_scheduler_observations,
            transport::get_storage_usage,
            transport::query_ci_monitor_snapshot,
            transport::record_local_ci_history_error,
            transport::start_ci_monitor_scheduler,
            transport::request_ci_monitor_run,
            transport::stop_ci_monitor_scheduler,
            transport::query_remote_ci_monitor_snapshot,
            transport::start_remote_ci_monitor_scheduler,
            transport::request_remote_ci_monitor_run,
            transport::stop_remote_ci_monitor_scheduler,
            transport::get_task_cleanup_preferences,
            transport::save_task_cleanup_preferences,
            transport::start_task_retention_scheduler,
            transport::stop_task_retention_scheduler,
            transport::pi_rpc_start_session,
            transport::set_tool_boundary_guard_enabled,
            transport::get_tool_boundary_guard_enabled,
            transport::read_session_timing,
            transport::write_session_timing,
            transport::pi_rpc_update_session_shell_context,
            transport::pi_rpc_task_created_snapshot,
            transport::pi_rpc_task_created_acknowledge,
            transport::pi_rpc_task_ready,
            transport::kanban_start_claim,
            transport::task_successor_operation,
            transport::remote_ci_merge_control,
            transport::remote_ci_repair_task,
            task_start_ops::task_start_pending,
            task_start_ops::task_create_session_pending,
            task_start_ops::task_create_session_operation,
            task_start_ops::task_start_operation,
            task_start_ops::task_chain_snapshot,
            task_start_ops::task_chain_approve,
            task_start_ops::task_chain_revoke,
            transport::pi_rpc_build_kanban_session_path,
            transport::pi_rpc_get_available_models_snapshot,
            transport::pi_rpc_get_settings_snapshot,
            transport::pi_rpc_set_config_control,
            transport::pi_rpc_list_sessions_snapshot,
            transport::pi_rpc_create_temp_image_attachment,
            transport::pi_rpc_delete_temp_image_attachment,
            transport::pi_rpc_prepare_guided_images,
            transport::pi_rpc_send_input,
            transport::pi_rpc_send_answer,
            transport::pi_rpc_send_abort,
            transport::pi_rpc_find_session_path_by_name,
            transport::pi_rpc_resolve_session_path,
            transport::pi_rpc_send_raw,
            transport::frontend_recovery_begin,
            transport::frontend_recovery_save,
            transport::frontend_recovery_inventory,
            transport::frontend_recovery_attach,
            transport::pi_rpc_load_session_activity,
            transport::pi_rpc_hydrate_activity_entry,
            transport::pi_rpc_close_session,
            append_state_log_line,
            transport::log_metric
        ])
        .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            if matches!(
                event,
                tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
            ) {
                app.state::<storage_usage::StorageUsageState>().shutdown();
                app.state::<git_background::GitBackgroundState>().0.clear();
                app.state::<artifact_backup::ArtifactBackupState>()
                    .0
                    .clear();
            }
        }),
        Err(err) => eprintln!("error while running tauri application: {err}"),
    }
}

/// Build the macOS application menu (app submenu with About/Services/Hide/Quit
/// and an Edit submenu with scoped Select All and unchanged native history).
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

        let edit_submenu = tauri::menu::SubmenuBuilder::with_id(app, "native-edit", "Edit")
            .cut()
            .copy()
            .paste()
            .separator()
            .item(&native_edit_menu::select_all(app)?)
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
    lifecycle_diagnostics::start();
    #[cfg(not(debug_assertions))]
    if let Some(main_webview) = app.get_webview_window("main") {
        main_webview.navigate(tauri::Url::parse(webview_origin::PIVAN_ORIGIN)?)?;
    }

    #[cfg(all(target_os = "macos", debug_assertions))]
    set_dock_badge();
    set_app_dock_icon();

    // Classify upgrades before workspace resolution/onboarding can persist selection.
    if let Err(error) = workspace_auto_sync::initialize() {
        eprintln!("Automatic workspace Git sync unavailable: {error}");
    }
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

    #[cfg(target_os = "macos")]
    native_edit_menu::listen_for_availability(app.handle());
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
