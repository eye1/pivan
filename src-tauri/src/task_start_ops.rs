//! Thin application transport for the session start and declaration authorities.
use crate::pi_rpc_ops::RpcGlobalState;
use serde_json::{json, Value};
use tauri::State;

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
        let workspace = crate::workspace_ops::current_workspace_root()?;
        let mut authority = channel.lock().map_err(|e| e.to_string())?;
        if operation == "claim" && authority.has_check_request(&request_id) {
            let job = match authority.begin_check(&workspace, &request_id) {
                Ok(job) => job,
                Err(message) => return Ok(json!({"status":"rejected","message":message})),
            };
            // Check execution never holds the channel/task writer lock. Stop,
            // reassignment and metadata writers remain effective while it runs.
            drop(authority);
            tauri::async_runtime::spawn_blocking(move || {
                let execution = job.execute();
                let result = channel.lock().map_err(|e| e.to_string())
                    .and_then(|mut authority| authority.finish_check(job, execution));
                if result.is_err() {
                    eprintln!("Native required-check settlement incomplete; inspect retained outcome and task writer fence");
                }
            });
            return Ok(json!({"status":"checking","requestId":request_id}));
        }
        authority.operation(
            &workspace,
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
