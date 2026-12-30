mod app_bool_setting;
mod app_operations;
mod app_paths;
mod atomic_file;
mod bundled_skills;
mod child_process;
mod ci_monitor_ops;
mod claude_code_subscription;
#[cfg(test)]
mod coverage_metadata_tests;
mod dev_bridge;
mod dev_process_ops;
mod diagnostic_probe;
mod duty;
mod epic_task_template_ops;
mod exec_env;
mod file_watcher;
mod frontend_recovery;
mod git_background;
mod git_image;
mod git_ops;
mod harness_runtime;
mod kanban_start;
mod keep_awake;
pub use keep_awake::run_lid_helper_if_requested;
mod lifecycle_diagnostics;
mod local_ci_history;
mod managed_git_tools;
mod managed_python;
mod memory_history;
mod memory_ops;
#[cfg(target_os = "macos")]
mod native_edit_menu;
mod needs_you;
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
mod quit_confirmation;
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
mod workspace_ops;
mod workspace_scan;
mod workspace_selection_diagnostics;
mod workspace_source_available;
mod writer_lock;

use local_ci_history::{init_local_ci_history, LocalCiHistory};
use pi_rpc_ops::RpcGlobalState;
use session_id_ops::SessionIdState;
use state_log::{append_state_log_line, init_state_log};
use std::sync::Arc;
use tauri::{AppHandle, Builder, Emitter, Manager, Runtime, Wry};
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
    init_state_log(workspace_root.to_string_lossy().as_ref());
    init_local_ci_history(workspace_root.to_string_lossy().as_ref());
    let git = &app.state::<git_background::GitBackgroundState>().0;
    git.initialize(app.clone());
    git.reconcile(Some(workspace_root.to_string_lossy().into_owned()));
    app.state::<storage_usage::StorageUsageState>()
        .select(workspace_root.to_path_buf())?;
    duty::opened(workspace_root);
    app.state::<file_watcher::FileWatcherState>()
        .start_or_replace(workspace_root.to_path_buf(), app.clone())?;
    duty::trigger(duty::Trigger::AllEpics);
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
#[rustfmt::skip]
fn register_invoke_handlers(builder: Builder<Wry>) -> Builder<Wry> {
    use transport::{
        ci_monitor, duty_switch, git, pi_rpc, session_cost, workspace, workspace_entries, workspace_files,
    };

    builder.invoke_handler(tauri::generate_handler![
        transport::complete_dev_bridge_command, transport::resolve_quit_confirmation, transport::dev_request_quit,
        transport::close_window_without_confirmation, transport::get_memory_snapshot, transport::write_self_screenshot,
        transport::capture_native_snapshot, transport::get_about_info,
        transport::web_inspector::get_web_inspector_status, transport::web_inspector::set_web_inspector_enabled,
        transport::get_runtime_cli_tools, workspace::scan_current_workspace, workspace::refresh_workspace_summary_paths,
        workspace::read_recent_task_models,
        workspace::get_workspace_setup_state, workspace::get_pivan_worktree_root_info,
        workspace::validate_workspace_root, workspace::select_workspace_root, workspace::set_file_watcher_interests,
        workspace::reset_workspace_and_restart, workspace::prepare_workspace_clone,
        workspace::prepare_workspace_scaffold, workspace::create_workspace_scaffold, workspace::clone_workspace,
        transport::run_prerequisite_checks, transport::workspace_template::check_workspace_template_drift,
        transport::workspace_template::get_workspace_template_repair_facts,
        transport::run_github_auth_setup_git,
        transport::run_pi_readiness_check, pi_auth_ops::pi_auth_list_providers, pi_auth_ops::pi_auth_login,
        pi_auth_ops::pi_auth_start_login, pi_auth_ops::pi_auth_respond_prompt, pi_auth_ops::pi_auth_cancel_operation,
        pi_auth_ops::pi_auth_logout, workspace_files::list_task_screenshots, workspace_files::read_task_screenshot,
        workspace_files::read_workspace_directory, workspace_files::workspace_directory_missing,
        workspace_files::source_browser, workspace_files::source_worktree, workspace_files::read_workspace_file,
        workspace_files::read_log_tail, workspace_files::open_outside_preview_in_default_app,
        workspace_files::read_bundled_prompt_template, workspace_files::list_built_in_assets,
        workspace_files::read_built_in_asset, workspace_files::list_epic_task_templates,
        workspace_files::list_epic_assistant_templates,
        workspace_files::read_workspace_asset_data_url, workspace_files::open_workspace_path_in_default_app,
        workspace_files::write_workspace_file, workspace_files::search_workspace_files,
        workspace_entries::create_workspace_directory, workspace_entries::create_workspace_file,
        workspace_entries::delete_workspace_entry, workspace_entries::import_dropped_entries,
        git::list_all_git_changes, git::observe_git_comparison, git::read_git_comparison_file, git::read_git_head_file,
        git::read_git_working_tree_file, git::read_git_image, git::resolve_git_hub_url, git::commit_and_push_all,
        git::commit_and_push_selected, git::get_workspace_git_background, git::get_workspace_source_available,
        git::set_workspace_source_available, git::sync_workspace_on_pi_start, git::sync_workspace_on_pi_turn_done,
        git::sync_workspace_harness_changes, transport::cleanup_stale_dev_processes,
        ci_monitor::get_scheduler_observations, workspace::get_storage_usage, ci_monitor::record_local_ci_history_error,
        ci_monitor::query_pull_request_state, ci_monitor::start_ci_monitor_scheduler,
        ci_monitor::request_ci_monitor_run, ci_monitor::stop_ci_monitor_scheduler,
        ci_monitor::start_remote_ci_monitor_scheduler, ci_monitor::stop_remote_ci_monitor_scheduler,
        transport::get_claude_code_subscription, transport::save_claude_code_subscription,
        transport::recheck_claude_code_subscription, transport::get_task_cleanup_preferences,
        transport::save_task_cleanup_preferences, transport::get_needs_you_notifications,
        transport::set_needs_you_notifications, transport::get_speak_notifications, transport::set_speak_notifications,
        transport::get_keep_awake_status, transport::set_keep_awake_enabled, transport::start_task_retention_scheduler,
        transport::stop_task_retention_scheduler, pi_rpc::pi_rpc_start_session,
        transport::set_tool_boundary_guard_enabled, transport::get_tool_boundary_guard_enabled,
        transport::read_session_timing, transport::write_session_timing,
        session_cost::read_daily_session_cost,
        pi_rpc::pi_rpc_update_session_shell_context, pi_rpc::pi_rpc_task_created_snapshot,
        pi_rpc::pi_rpc_task_created_acknowledge, pi_rpc::creator_options,
        transport::kanban_start_claim, transport::task_successor_operation, ci_monitor::remote_ci_repair_task,
        task_start_ops::task_start_pending, task_start_ops::task_create_session_pending,
        task_start_ops::task_create_session_operation, task_start_ops::task_start_operation,
        task_start_ops::task_chain_snapshot, task_start_ops::task_chain_approve, task_start_ops::task_chain_revoke,
        pi_rpc::pi_rpc_build_kanban_session_path, pi_rpc::read_task_sessions, pi_rpc::pi_rpc_get_available_models_snapshot,
        pi_rpc::pi_rpc_get_settings_snapshot, pi_rpc::pi_rpc_set_config_control,
        pi_rpc::pi_rpc_list_sessions_snapshot, pi_rpc::pi_rpc_session_relations,
        pi_rpc::pi_rpc_create_temp_image_attachment,
        pi_rpc::pi_rpc_delete_temp_image_attachment, pi_rpc::pi_rpc_prepare_guided_images,
        pi_rpc::pi_rpc_send_input, pi_rpc::pi_rpc_send_attached_input,
        pi_rpc::pi_rpc_chat_drop_target, pi_rpc::pi_rpc_claim_chat_drop,
        pi_rpc::pi_rpc_release_chat_drop, pi_rpc::pi_rpc_send_answer,
        pi_rpc::pi_rpc_send_abort, pi_rpc::pi_rpc_duty_session, pi_rpc::pi_rpc_composer_input, pi_rpc::pi_rpc_release_launch_model_hold,
        pi_rpc::pi_rpc_resolve_session_path, pi_rpc::pi_rpc_send_raw,
        transport::frontend_recovery_begin, transport::frontend_recovery_save, transport::frontend_recovery_inventory,
        duty_switch::get_duty, duty_switch::set_duty,
        duty_switch::duty_take_launches, duty_switch::duty_launch_failed,
        duty_switch::remote_ci_run_decisions,
        transport::frontend_recovery_attach, pi_rpc::pi_rpc_load_session_activity,
        pi_rpc::pi_rpc_hydrate_activity_entry, pi_rpc::pi_rpc_close_session,
        append_state_log_line,
    ])
}

pub fn run() {
    let builder =
        lifecycle_diagnostics::configure(Builder::default(), app_paths::pivan_app_support_dir());
    let app = register_invoke_handlers(
        builder
            .register_uri_scheme_protocol(
                webview_origin::PIVAN_SCHEME,
                webview_origin::handle_pivan_asset,
            )
            .menu(build_app_menu)
            .on_menu_event(|app, event| {
                #[cfg(target_os = "macos")]
                native_edit_menu::handle_action(app, event.id().as_ref());
                if event.id() == "confirm-quit" {
                    quit_confirmation::request(app, quit_confirmation::Source::Menu);
                }
                if event.id() == "show-about" && app.emit("show-about", ()).is_err() {
                    eprintln!("[app] Could not emit Show About event");
                }
            })
            .manage(quit_confirmation::QuitConfirmation::default())
            .manage(SessionIdState::default())
            .manage(git_background::GitBackgroundState::default())
            .manage(CiMonitorSchedulerState::default())
            .manage(RemoteCiMonitorSchedulerState::default())
            .manage(task_retention_ops::SchedulerState::default())
            .manage(storage_usage::StorageUsageState::default())
            .manage(pi_rpc_ops::task_sessions::daily_cost::DailyCost::default())
            .manage(Arc::new(LocalCiHistory::default()))
            .manage(RpcGlobalState::new())
            .manage(pi_rpc_ops::chat_drop::DropIngress::default())
            .on_window_event(pi_rpc_ops::chat_drop::on_window_event)
            .manage(pi_auth_ops::PiAuthOperationRegistry::default())
            .setup(setup_app_runtime)
            .plugin(quit_confirmation::plugin())
            .plugin(tauri_plugin_opener::init())
            .plugin(tauri_plugin_dialog::init())
            .plugin(
                WindowStateBuilder::default()
                    .with_state_flags(main_window_state_flags())
                    .build(),
            ),
    )
    .build(tauri::generate_context!());
    match app {
        Ok(app) => app.run(|app, event| {
            use tauri::RunEvent::{Exit, ExitRequested};
            if matches!(event, Exit) {
                app.state::<keep_awake::Service>().shutdown();
                app.state::<pi_rpc_ops::task_sessions::daily_cost::DailyCost>()
                    .shutdown();
                needs_you::stop_speech();
            }
            if matches!(event, ExitRequested { .. } | Exit) {
                app.state::<storage_usage::StorageUsageState>().shutdown();
                app.state::<git_background::GitBackgroundState>().0.clear();
            }
        }),
        Err(err) => eprintln!("error while running tauri application: {err}"),
    }
}

fn build_app_menu<R: Runtime>(app: &tauri::AppHandle<R>) -> tauri::Result<tauri::menu::Menu<R>> {
    let menu = tauri::menu::Menu::new(app)?;
    #[cfg(target_os = "macos")]
    {
        let about_item =
            tauri::menu::MenuItemBuilder::with_id("show-about", "About Pivan").build(app)?;
        let quit_item = tauri::menu::MenuItemBuilder::with_id("confirm-quit", "Quit Pivan")
            .accelerator("CmdOrCtrl+Q")
            .build(app)?;
        let app_submenu = tauri::menu::SubmenuBuilder::new(app, &app.package_info().name)
            .item(&about_item)
            .separator()
            .services()
            .separator()
            .hide()
            .hide_others()
            .show_all()
            .separator()
            .item(&quit_item)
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

fn setup_app_runtime(app: &mut tauri::App) -> Result<(), Box<dyn std::error::Error>> {
    #[cfg(target_os = "macos")]
    needs_you::install(app.handle());
    keep_awake::Service::install(app.handle());
    quit_confirmation::install(app.handle())?;
    lifecycle_diagnostics::start();
    pi_rpc_ops::connection_recovery::start(app.handle().clone());
    pi_rpc_ops::task_watch::relations::install(app.handle().clone());
    pi_rpc_ops::task_watch::duty::install(app.handle().clone());
    claude_code_subscription::initialize();
    #[cfg(not(debug_assertions))]
    if let Some(main_webview) = app.get_webview_window("main") {
        main_webview.navigate(tauri::Url::parse(webview_origin::PIVAN_ORIGIN)?)?;
    }

    #[cfg(all(target_os = "macos", debug_assertions))]
    set_dock_badge();
    set_app_dock_icon();

    app.manage(file_watcher::FileWatcherState::default());

    if let Ok(workspace_root) = current_workspace_root() {
        start_workspace_runtime(&app.handle().clone(), &workspace_root)?;
    } else {
        eprintln!(
            "Pivan starting without a resolved Pivan workspace; setup wizard will guide connection."
        );
    }

    #[cfg(target_os = "macos")]
    native_edit_menu::listen_for_availability(app.handle());
    dev_bridge::start(
        app.handle().clone(),
        #[cfg(debug_assertions)]
        Some(pi_rpc_ops::chat_drop_fixture::exercise),
        #[cfg(not(debug_assertions))]
        None,
    );
    Ok(())
}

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
