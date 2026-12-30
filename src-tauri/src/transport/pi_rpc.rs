use crate::pi_rpc_ops::RpcGlobalState;
use crate::session_id_ops::SessionIdState;
use crate::workspace_ops::current_workspace_root;
use crate::{pi_attachments, pi_history, pi_rpc_ops, pi_runtime, task_created, workspace_ops};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

#[derive(Default, serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartAuthority {
    pub(crate) repair_start_key: Option<String>,
    pub(crate) successor_request_id: Option<String>,
    pub(crate) task_start_claim: Option<crate::task_start::StartClaim>,
    pub(crate) creator_claim: Option<crate::task_start::StartClaim>,
    pub(crate) duty_epic_id: Option<String>,
    pub(crate) hold_for_model: Option<bool>,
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
    creator_epic_id: Option<String>,
    fresh_conversation: bool,
    task_guidance_role: Option<String>,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<u32, String> {
    let session_id_state: State<SessionIdState> = app.state();
    let numeric_id = session_id_state.register_rpc_session(&session_id);

    pi_rpc_ops::session_launch::spawn_rpc_session(
        &session_id,
        session_prompt.as_deref(),
        pi_rpc_ops::session_launch::PiRpcStartRequest {
            display_type,
            creator_epic_id,
            session_file_path: session_path.as_deref(),
            fresh_conversation,
            task_guidance_role: task_guidance_role.as_deref(),
            duty_epic_id: authority.duty_epic_id.as_deref(),
            hold_for_model: authority.hold_for_model == Some(true),
            authority: pi_rpc_ops::LaunchOriginInput {
                successor_request_id: authority.successor_request_id.as_deref(),
                task_start_claim: authority.task_start_claim.as_ref(),
                repair_start_key: authority.repair_start_key.as_deref(),
                creator_claim: authority.creator_claim.as_ref(),
            },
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

#[tauri::command(async)]
#[expect(
    clippy::too_many_arguments,
    reason = "Preserve named IPC arguments; context-only launch intent stays separate from Start authority"
)]
pub(crate) fn pi_rpc_start_session(
    session_id: String,
    session_prompt: Option<String>,
    session_path: Option<String>,
    session_context: Option<pi_rpc_ops::PiRpcShellContextInput>,
    start_authority: Option<StartAuthority>,
    display_type: Option<pivan_domain::pi_history::PiSessionDisplayType>,
    creator_epic_id: Option<String>,
    fresh_conversation: Option<bool>,
    task_guidance_role: Option<String>,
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
        creator_epic_id,
        fresh_conversation.unwrap_or(false),
        task_guidance_role,
        app,
        state,
    )
}

#[tauri::command]
pub(crate) fn pi_rpc_release_launch_model_hold(
    session_id: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    pi_rpc_ops::task_watch::release_launch_model_hold(app, &state.0, &session_id)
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
                    if app.emit("pi-rpc:publication-available", serde_json::json!({
                        "sessionId": session_id, "available": available,
                    })).is_err() {
                        eprintln!("[pi-rpc] Could not emit publication availability");
                    }
                });
                if notification.is_err() {
                    let mut snapshot = channel.reconcile(&workspace, None, None, pi_rpc_ops::task_watch::bind_publications)?;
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
                    pi_rpc_ops::task_watch::bind_publications,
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
pub(crate) async fn creator_options(
    session_id: String,
    assistant_id: Option<String>,
    autostart: bool,
    state: State<'_, RpcGlobalState>,
) -> Result<Option<&'static str>, String> {
    let sessions = state.0.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = workspace_ops::current_workspace_root()?;
        let handles = sessions.lock().map_err(|error| error.to_string())?;
        pi_rpc_ops::task_watch::creator::configure(
            &handles,
            &workspace,
            &session_id,
            assistant_id.as_deref(),
            autostart,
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
pub(crate) async fn read_task_sessions(
    task_path: String,
) -> Result<pivan_domain::task::session_details::TaskSessionDetails, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = current_workspace_root()?;
        pi_rpc_ops::task_sessions::read(&workspace, std::path::Path::new(&task_path))
    })
    .await
    .map_err(|error| format!("Task sessions reader failed: {error}"))?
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
    .map_err(|e| format!("Model-choice worker failed: {e}"))?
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
    tauri::async_runtime::spawn_blocking(move || {
        pi_history::sessions_snapshot(query.as_deref().unwrap_or(""))
    })
    .await
    .map_err(|error| format!("Failed to load sessions: {error}"))
}

#[tauri::command]
pub(crate) async fn pi_rpc_session_relations(
) -> Result<pivan_domain::pi_live::task_watch::relations::SessionRelations, String> {
    tauri::async_runtime::spawn_blocking(|| {
        pi_rpc_ops::task_watch::relations::read(&current_workspace_root()?)
    })
    .await
    .map_err(|error| format!("Failed to load session relations: {error}"))?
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
    let owned = tauri::async_runtime::spawn_blocking(move || {
        pi_attachments::GuidedImages::prepare(&images)
    })
    .await
    .map_err(|e| format!("Image preparation interrupted: {e}"))??;
    let mut sessions = state
        .0
        .lock()
        .map_err(|_e| "Session registry unavailable")?;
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
pub(crate) fn pi_rpc_chat_drop_target(
    target: String,
    session_id: Option<String>,
    webview: tauri::Webview,
    ingress: State<pi_rpc_ops::chat_drop::DropIngress>,
    rpc: State<RpcGlobalState>,
) -> Result<(), String> {
    if webview.label() != "main" {
        return Err("Chat drops require the main composer".into());
    }
    ingress.target(&rpc, target, session_id)
}

#[tauri::command]
pub(crate) async fn pi_rpc_claim_chat_drop(
    ticket: String,
    target: String,
    webview: tauri::Webview,
) -> Result<pi_attachments::drop_files::StageResult, String> {
    if webview.label() != "main" {
        return Err("Chat drops require the main composer".into());
    }
    let claim = webview
        .state::<pi_rpc_ops::chat_drop::DropIngress>()
        .claim(&webview.state::<RpcGlobalState>(), &ticket, &target)?;
    tauri::async_runtime::spawn_blocking(move || claim.stage())
        .await
        .map_err(|error| format!("Drop preparation was interrupted: {error}"))?
}

#[tauri::command]
pub(crate) fn pi_rpc_release_chat_drop(
    session_id: String,
    attachment_ids: Vec<String>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    if attachment_ids.len() > pi_attachments::drop_files::MAX_DROP_ITEMS {
        return Err("Invalid dropped attachments".into());
    }
    let sessions = state
        .0
        .lock()
        .map_err(|error| format!("Session registry unavailable: {error}"))?;
    if let Some(handle) = sessions.get(&session_id) {
        handle.chat_files.release(&attachment_ids)?;
    }
    Ok(())
}

#[tauri::command]
#[allow(
    clippy::too_many_arguments,
    reason = "preserve the flat Tauri input contract"
)]
pub(crate) fn pi_rpc_send_input<R: Runtime>(
    session_id: String,
    message: String,
    images: Option<Vec<pivan_domain::pi_history::attachments::PiRpcPromptImageInput>>,
    operator_input: Option<bool>,
    request_id: Option<String>,
    streaming_behavior: Option<String>,
    liked_excerpts: Option<Vec<String>>,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    send_input(
        DropPromptInput {
            session_id,
            message,
            images,
            request_id,
            streaming_behavior,
            liked_excerpts,
            attachment_ids: vec![],
        },
        operator_input == Some(true),
        &app,
        &state,
    )
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DropPromptInput {
    session_id: String,
    message: String,
    images: Option<Vec<pivan_domain::pi_history::attachments::PiRpcPromptImageInput>>,
    request_id: Option<String>,
    streaming_behavior: Option<String>,
    liked_excerpts: Option<Vec<String>>,
    attachment_ids: Vec<String>,
}

#[tauri::command]
pub(crate) fn pi_rpc_send_attached_input(
    input: DropPromptInput,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    if input.attachment_ids.is_empty() {
        return Err("No dropped attachments to send".into());
    }
    send_input(input, true, &app, &state)
}

fn send_input<R: Runtime>(
    input: DropPromptInput,
    operator_input: bool,
    app: &AppHandle<R>,
    state: &RpcGlobalState,
) -> Result<(), String> {
    let DropPromptInput {
        session_id,
        message,
        images,
        request_id,
        streaming_behavior,
        liked_excerpts,
        attachment_ids,
    } = input;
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
    let excerpts = liked_excerpts.as_deref().unwrap_or_default();
    if !operator_input && !excerpts.is_empty() {
        return Err("Message likes require operator input".into());
    }
    if operator_input {
        if let Some(channel) = &handle.start_channel {
            channel
                .lock()
                .map_err(|e| e.to_string())?
                .operator_input(&message)?;
        }
    }
    handle.send_prompt_with_attachments(
        &message,
        &images,
        &attachment_ids,
        request_id.as_deref(),
        streaming_behavior.as_deref(),
        excerpts,
    )?;
    if operator_input {
        let told = crate::pi_rpc_ops::task_watch::operator::sent(&mut sessions, &session_id);
        drop(sessions);
        crate::pi_rpc_ops::task_watch::operator::announce(&app, &session_id, None);
        crate::pi_rpc_ops::task_watch::operator::wake(&state.0, app, told);
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn pi_rpc_composer_input(
    session_id: String,
    unsent: bool,
    take_waiting: bool,
    app: AppHandle,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    use crate::pi_rpc_ops::task_watch::operator;
    operator::composer(&state.0, &app, &session_id, unsent, take_waiting)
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

#[tauri::command(async)]
pub(crate) fn pi_rpc_duty_session(
    session_id: String,
    state: State<RpcGlobalState>,
) -> Result<Option<crate::pi_rpc_ops::task_watch::duty::SessionState>, String> {
    crate::pi_rpc_ops::task_watch::duty::session_state(&session_id, &state)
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
    Ok(())
}

pub(crate) fn pi_rpc_send_raw_inner<R: Runtime>(
    session_id: String,
    json: String,
    app: AppHandle<R>,
    state: State<RpcGlobalState>,
) -> Result<(), String> {
    if let Ok(val) = serde_json::from_str::<serde_json::Value>(&json) {
        let cmd = val.get("type").and_then(|v| v.as_str()).unwrap_or("");
        match cmd {
            "get_settings" => {
                let settings = pi_history::control_settings_snapshot()?;
                if app
                    .emit(
                        "pi-rpc:response",
                        serde_json::json!({
                            "sessionId": session_id,
                            "command": "get_settings",
                            "data": settings,
                        }),
                    )
                    .is_err()
                {
                    eprintln!("[pi-rpc] Could not emit get_settings response");
                }
                return Ok(());
            }
            "set_setting" if val.get("key").and_then(|v| v.as_str()) != Some("thinkingLevel") => {
                let key = val.get("key").and_then(|v| v.as_str()).unwrap_or("");
                let value = val.get("value").cloned().unwrap_or(serde_json::Value::Null);
                pi_history::write_control_setting(key, &value)?;
                if app
                    .emit(
                        "pi-rpc:response",
                        serde_json::json!({
                            "sessionId": session_id,
                            "command": "set_setting",
                            "id": val.get("id"),
                            "success": true,
                            "data": { "key": key, "value": value },
                        }),
                    )
                    .is_err()
                {
                    eprintln!("[pi-rpc] Could not emit set_setting response");
                }
                return Ok(());
            }
            "list_sessions" => {
                let content = pi_history::list_sessions_json();
                let sessions_data: serde_json::Value = serde_json::from_str(&content)
                    .map_err(|e| format!("Failed to parse sessions: {e}"))?;
                if app
                    .emit(
                        "pi-rpc:response",
                        serde_json::json!({
                            "sessionId": session_id,
                            "command": "list_sessions",
                            "data": sessions_data,
                        }),
                    )
                    .is_err()
                {
                    eprintln!("[pi-rpc] Could not emit list_sessions response");
                }
                return Ok(());
            }
            "get_commands" => {
                if let Ok(ws_root) = crate::workspace_ops::current_workspace_root() {
                    let ws_path = std::path::Path::new(&ws_root);
                    let agent_cmds = crate::pi_history::scan_agent_commands(ws_path);
                    if app
                        .emit(
                            "pi-rpc:workspace-commands",
                            serde_json::json!({
                                "sessionId": session_id,
                                "commands": agent_cmds,
                            }),
                        )
                        .is_err()
                    {
                        eprintln!("[pi-rpc] Could not emit workspace commands");
                    }
                }
            }
            _ => {}
        }
    }

    let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
    let handle = sessions
        .get_mut(&session_id)
        .ok_or_else(|| format!("Session {session_id} not found"))?;
    handle.send_raw(&json)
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
    if let Ok(workspace) = current_workspace_root() {
        match crate::pi_session_grouping::read(path, &workspace) {
            Ok(Some(grouping)) => {
                history
                    .as_object_mut()
                    .ok_or("Invalid session activity history")?
                    .insert("savedEpicGrouping".into(), grouping);
            }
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
    close_rpc_session(&session_id, &app, &state, None).map(|_| ())
}

fn close_rpc_session<R: Runtime>(
    session_id: &str,
    app: &AppHandle<R>,
    state: &RpcGlobalState,
    reply: Option<&crate::pi_rpc_ops::task_watch::close::Reply>,
) -> Result<bool, String> {
    use crate::pi_rpc_ops::task_watch::close;
    let (removed_handle, waiting) = {
        let mut sessions = state.0.lock().map_err(|e| format!("Lock error: {e}"))?;
        if reply.is_some_and(|reply| !close::permits(&mut sessions, session_id, reply)) {
            return Ok(false);
        }
        let waiting = crate::pi_rpc_ops::task_watch::operator::closing(&mut sessions, session_id);
        (sessions.remove(session_id), waiting)
    };
    crate::pi_rpc_ops::task_watch::operator::wake(&state.0, app, waiting);
    if let Some(handle) = removed_handle.as_ref() {
        handle.terminate_child();
    }

    if let Some(session_id_state) = app.try_state::<SessionIdState>() {
        session_id_state.remove_rpc_session(session_id);
    }

    if let Some(handle) = removed_handle {
        close::confirm_removed(handle, session_id);
    }
    Ok(true)
}

#[tauri::command]
pub(crate) fn pi_rpc_close_session(
    session_id: String,
    app: AppHandle,
    state: State<RpcGlobalState>,
    reply: Option<crate::pi_rpc_ops::task_watch::close::Reply>,
) -> Result<bool, String> {
    if let Some(reply) = reply.as_ref() {
        close_rpc_session(&session_id, &app, &state, Some(reply))
    } else {
        pi_rpc_close_session_inner(session_id, app, state).map(|()| true)
    }
}
