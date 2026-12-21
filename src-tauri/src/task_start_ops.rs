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

struct CatalogRead;
static CATALOG_BUSY: AtomicBool = AtomicBool::new(false);

impl Drop for CatalogRead {
    fn drop(&mut self) {
        CATALOG_BUSY.store(false, Ordering::Release);
    }
}

fn model_choices(resource: Option<&Path>, workspace: &Path, only_task_models: bool) -> Value {
    let recent = if only_task_models {
        let Some(models) = crate::workspace_scan::recent_task_models(workspace) else {
            return json!({"status":"unavailable","message":"Recent task model choices are unavailable until Pivan loads the workspace tasks."});
        };
        Some(models)
    } else {
        None
    };
    let mut result = if recent.as_ref().is_some_and(|(refs, _)| refs.is_empty()) {
        json!({"status":"ok","models":[],"warnings":[]})
    } else {
        model_catalog::snapshot(resource)
            .and_then(|snapshot| model_catalog::discovery_output(&snapshot))
            .unwrap_or_else(|_| json!({
                "status":"unavailable",
                "message":"Pivan model choices unavailable. Check the app’s Pi runtime and provider setup."
            }))
    };
    if let Some((refs, complete)) = recent {
        if let Some(models) = result.get_mut("models").and_then(Value::as_array_mut) {
            models.retain(|model| {
                model
                    .get("provider")
                    .and_then(Value::as_str)
                    .is_some_and(|provider| !provider.contains('/'))
                    && model
                        .get("ref")
                        .and_then(Value::as_str)
                        .is_some_and(|reference| refs.contains(reference))
            });
        }
        if !complete {
            if let Some(warnings) = result.get_mut("warnings").and_then(Value::as_array_mut) {
                warnings.push(json!(
                    "Some task records are refreshing; only confirmed recent choices are shown."
                ));
            }
        }
    }
    result
}

fn serve_models(channel: &Arc<Mutex<Channel>>, workspace: &Path, resource: Option<&Path>) {
    if CATALOG_BUSY.swap(true, Ordering::Acquire) {
        return;
    }
    let permit = CatalogRead;
    let Some(request) = channel
        .lock()
        .ok()
        .and_then(|channel| channel.models_pending(workspace))
    else {
        return;
    };
    let channel = Arc::downgrade(channel);
    let resource = resource.map(Path::to_owned);
    let workspace = workspace.to_owned();
    tauri::async_runtime::spawn_blocking(move || {
        let _permit = permit;
        let result = model_choices(resource.as_deref(), &workspace, request.1);
        if let Some(channel) = channel.upgrade() {
            let workspace = crate::workspace_ops::current_workspace_root().unwrap_or_default();
            if let Ok(channel) = channel.lock() {
                channel.models_finish(&workspace, &request, result).ok();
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
                request
                    .as_object_mut()
                    .ok_or("Invalid pending task-start request")?
                    .insert("rpcSessionId".into(), json!(session));
                pending.push(request);
            }
        }
        Ok(json!(pending))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub(crate) async fn task_start_operation<R: tauri::Runtime>(
    session_id: String,
    request_id: String,
    operation: String,
    outcome: Option<String>,
    app: AppHandle<R>,
    state: State<'_, RpcGlobalState>,
) -> Result<Value, String> {
    let channel = state.start_channel(&session_id)?;
    let live_sessions = RpcGlobalState(state.0.clone());
    let watch = crate::pi_rpc_ops::task_watch::coordinator::StartWatch::for_channel(
        &state,
        &session_id,
        &channel,
    );
    tauri::async_runtime::spawn_blocking(move || {
        let result = channel
            .lock()
            .map_err(|e| e.to_string())?
            .operation_with_watch(
                &crate::workspace_ops::current_workspace_root()?,
                &operation,
                Some(&request_id),
                outcome.as_deref(),
                watch
                    .as_ref()
                    .map(|watch| watch as &dyn crate::task_start::CoordinatorAuthority),
                |refs| {
                    watch
                        .as_ref()
                        .ok_or("The starting conversation changed before task subscription")?
                        .subscribe(refs)
                },
            )?;
        if operation == "finish"
            && result["status"] == "started"
            && result.get("coordinator").is_some()
            && result.get("selection").is_some()
        {
            if let Some((sid, transcript)) = result
                .pointer("/launchIdentity/0")
                .and_then(Value::as_str)
                .zip(result.pointer("/launchIdentity/1").and_then(Value::as_str))
            {
                crate::pi_rpc_ops::task_watch::release_coordinator_selection(
                    app.clone(),
                    &live_sessions,
                    sid,
                    transcript,
                );
            }
        }
        if let Some(message) = result.get("subscriptionWarning").and_then(Value::as_str) {
            crate::pi_rpc_ops::task_watch::subscription_warning(app, session_id, message);
        }
        Ok(result)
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
