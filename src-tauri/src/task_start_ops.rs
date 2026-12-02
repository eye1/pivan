//! Thin application transport for the session start and declaration authorities.
use crate::pi_rpc_ops::{model_catalog, RpcGlobalState};
use crate::task_start::Channel;
use serde_json::{json, Value};
use std::{
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        Arc, Mutex,
    },
};
use tauri::{AppHandle, Manager, State};

// Catalog reads can take tens of seconds. Keep them out of the creator poll
// and serialize them across origins without holding a registry or channel lock.
struct CatalogRead;
static CATALOG_BUSY: AtomicBool = AtomicBool::new(false);

impl Drop for CatalogRead {
    fn drop(&mut self) {
        CATALOG_BUSY.store(false, Ordering::Release);
    }
}

fn serve_models(channel: &Arc<Mutex<Channel>>, workspace: &Path, resource: Option<&Path>) {
    if CATALOG_BUSY.swap(true, Ordering::Acquire) {
        return;
    }
    let permit = CatalogRead;
    let Some(id) = channel
        .lock()
        .ok()
        .and_then(|channel| channel.models_pending(workspace))
    else {
        return;
    };
    let channel = Arc::downgrade(channel);
    let resource = resource.map(Path::to_owned);
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let result = model_catalog::snapshot(resource.as_deref())
            .and_then(|snapshot| model_catalog::discovery_output(&snapshot))
            .unwrap_or_else(|_| json!({
                "status":"unavailable",
                "message":"Pivan model choices unavailable. Check the app’s Pi runtime and provider setup."
            }));
        if let Some(channel) = channel.upgrade() {
            let workspace = crate::workspace_ops::current_workspace_root().unwrap_or_default();
            if let Ok(channel) = channel.lock() {
                let _ = channel.models_finish(&workspace, &id, result);
            }
        }
    });
}

#[tauri::command]
pub(crate) async fn task_create_session_pending(
    app: AppHandle,
    state: State<'_, RpcGlobalState>,
) -> Result<Value, String> {
    let channels = state.creator_channels()?;
    let resource = app.path().resource_dir().ok();
    tauri::async_runtime::spawn_blocking(move || {
        let workspace = crate::workspace_ops::current_workspace_root()?;
        let mut pending = Vec::new();
        for (session, channel) in channels {
            serve_models(&channel, &workspace, resource.as_deref());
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
