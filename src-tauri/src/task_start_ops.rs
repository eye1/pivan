//! Thin application transport for the session start and declaration authorities.
use crate::pi_rpc_ops::RpcGlobalState;
use serde_json::{json, Value};
use tauri::State;

#[tauri::command]
pub(crate) async fn task_create_session_pending(
    state: State<'_, RpcGlobalState>,
) -> Result<Value, String> {
    let channels = state.creator_channels()?;
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::workspace_ops::current_workspace_root()?;
        let mut pending = Vec::new();
        for (session, channel) in channels {
            // One unreadable origin must not hide every other caller's pending work.
            let result = channel
                .lock()
                .map_err(|e| e.to_string())
                .and_then(|mut channel| channel.creator_pending(&workspace));
            match result {
                Ok(value) => pending.extend(value.as_array().cloned().unwrap_or_default()),
                Err(error) => {
                    eprintln!("[creator delegation] {session}: pending unavailable: {error}")
                }
            }
        }
        Ok(json!(pending))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_create_session_operation(
    session_id: String,
    request_id: String,
    operation: String,
    state: State<'_, RpcGlobalState>,
) -> Result<Value, String> {
    let channel = state.creator_channel(&session_id, &request_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        channel
            .lock()
            .map_err(|e| e.to_string())?
            .creator_operation(
                &crate::workspace_ops::current_workspace_root()?,
                &request_id,
                &operation,
            )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_start_pending(state: State<'_, RpcGlobalState>) -> Result<Value, String> {
    let channels = state.start_channels()?;
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::workspace_ops::current_workspace_root()?;
        let mut pending = Vec::new();
        for (session, channel) in channels {
            let value = channel
                .lock()
                .map_err(|e| e.to_string())?
                .operation(&workspace, "pending", None, None)?;
            for mut request in value.as_array().cloned().unwrap_or_default() {
                request["rpcSessionId"] = json!(session);
                pending.push(request);
            }
        }
        Ok(json!(pending))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_start_operation(
    session_id: String,
    request_id: String,
    operation: String,
    outcome: Option<String>,
    state: State<'_, RpcGlobalState>,
) -> Result<Value, String> {
    let channel = state.start_channel(&session_id)?;
    tauri::async_runtime::spawn_blocking(move || {
        channel.lock().map_err(|e| e.to_string())?.operation(
            &crate::workspace_ops::current_workspace_root()?,
            &operation,
            Some(&request_id),
            outcome.as_deref(),
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_chain_snapshot(
    task_path: String,
) -> Result<Vec<pivan_domain::task_authority::ChainNode>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::task_successor::chain_snapshot(
            &crate::workspace_ops::current_workspace_root()?,
            &task_path,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
#[tauri::command]
pub(crate) async fn task_chain_revoke(predecessor: String) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::task_successor::revoke(
            &crate::workspace_ops::current_workspace_root()?,
            &predecessor,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_chain_approve(
    snapshot: Vec<pivan_domain::task_authority::ChainNode>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        crate::task_start::require_runtime()?;
        crate::task_successor::approve_chain(
            &crate::workspace_ops::current_workspace_root()?,
            &snapshot,
        )
    })
    .await
    .map_err(|e| e.to_string())?
}
