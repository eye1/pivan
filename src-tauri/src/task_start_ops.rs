//! Thin application transport for the session start and declaration authorities.
use crate::{pi_rpc_ops::RpcGlobalState, task_start::Channel};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::{Arc, Mutex};
use tauri::State;

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartClaim {
    pub(crate) session_id: String,
    pub(crate) request_id: String,
}
#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct StartAuthority {
    pub(crate) successor_request_id: Option<String>,
    pub(crate) task_start_claim: Option<StartClaim>,
}

pub(crate) fn channel(
    state: &RpcGlobalState,
    session: &str,
) -> Result<Arc<Mutex<Channel>>, String> {
    state.0.lock().map_err(|e| e.to_string())?.get(session).and_then(|handle| handle.start_channel.clone()).ok_or_else(|| "Task-start channel unavailable; upgrade app/runtime together or inspect preserved session".into())
}

#[tauri::command]
pub(crate) async fn task_start_pending(state: State<'_, RpcGlobalState>) -> Result<Value, String> {
    let channels: Vec<_> = state
        .0
        .lock()
        .map_err(|e| e.to_string())?
        .iter()
        .filter_map(|(id, handle)| {
            handle
                .start_channel
                .as_ref()
                .map(|channel| (id.clone(), channel.clone()))
        })
        .collect();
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
    let channel = channel(&state, &session_id)?;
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
) -> Result<Vec<crate::task_successor::ChainNode>, String> {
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
pub(crate) async fn task_chain_configure(
    predecessor: String,
    successor: Option<String>,
) -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::workspace_ops::current_workspace_root()?;
        match successor {
            Some(successor)
                if std::path::Path::new(&predecessor)
                    .join("kanban.json")
                    .exists() =>
            {
                crate::task_start::require_runtime()?;
                crate::task_successor::configure_declared(&workspace, &predecessor, &successor)
            }
            successor => {
                crate::task_successor::configure(&workspace, &predecessor, successor.as_deref())
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_chain_approve(
    snapshot: Vec<crate::task_successor::ChainNode>,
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
