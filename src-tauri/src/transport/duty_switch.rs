use crate::duty;
use crate::pi_rpc_ops::{task_watch, RpcGlobalState};
use crate::workspace_ops::current_workspace_root;
use serde::Serialize;
use serde_json::Value;
use tauri::{AppHandle, Emitter, State};

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Launch {
    epic_id: String,
    select: bool,
}

fn selected(workspace_root: &str) -> Result<(), String> {
    if current_workspace_root()?.as_os_str() != workspace_root {
        return Err("The workspace changed; try again".into());
    }
    Ok(())
}

fn epics(workspace_root: &str) -> Vec<String> {
    duty::enabled_epics(workspace_root).into_keys().collect()
}

#[tauri::command(async)]
pub(crate) fn duty_view(workspace_root: String) -> Result<Vec<String>, String> {
    selected(&workspace_root)?;
    Ok(epics(&workspace_root))
}

#[tauri::command(async)]
pub(crate) fn duty_set_switch(
    app: AppHandle,
    workspace_root: String,
    epic_id: String,
    enabled: bool,
) -> Result<Vec<String>, String> {
    selected(&workspace_root)?;
    duty::set_switch(&workspace_root, &epic_id, enabled)?;
    if let Err(error) = app.emit("pivan:duty-changed", ()) {
        eprintln!("[duty] Could not notify the UI: {error}");
    }
    Ok(epics(&workspace_root))
}

#[tauri::command(async)]
pub(crate) fn duty_start_now(
    app: AppHandle,
    workspace_root: String,
    epic_id: String,
    state: State<RpcGlobalState>,
) -> Result<Value, String> {
    selected(&workspace_root)?;
    task_watch::duty::reconsider(&app, &state.0, &workspace_root, &epic_id, true)
}

#[tauri::command(async)]
pub(crate) fn duty_take_launches(workspace_root: String) -> Result<Vec<Launch>, String> {
    selected(&workspace_root)?;
    Ok(duty::slots()
        .requested(&workspace_root)
        .into_iter()
        .map(|(epic_id, select)| Launch { epic_id, select })
        .collect())
}

#[tauri::command(async)]
pub(crate) fn remote_ci_run_decisions(
    workspace_root: String,
) -> Result<Vec<duty::runs::Decision>, String> {
    selected(&workspace_root)?;
    duty::runs::decisions(&workspace_root)
}

#[tauri::command(async)]
pub(crate) fn duty_launch_failed(workspace_root: String, epic_id: String) {
    duty::slots().withdraw(&workspace_root, &epic_id);
}
