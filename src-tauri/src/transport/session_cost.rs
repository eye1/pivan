use crate::pi_rpc_ops::task_sessions::daily_cost::{DailyCost, Snapshot, Target};
use crate::workspace_ops::current_workspace_root;
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager};

const CHANGED: &str = "session-cost:changed";

fn update(app: &AppHandle, workspace: &Path) -> Result<Snapshot, String> {
    let store = app
        .path()
        .app_data_dir()
        .map_err(|_error| "Cost storage unavailable")?
        .join("session-cost");
    let publish = {
        let app = app.clone();
        Box::new(move |snapshot: &Snapshot| {
            if let Err(error) = app.emit(CHANGED, snapshot) {
                eprintln!("Session cost: could not notify the UI: {error}");
            }
        })
    };
    let selected = {
        let workspace = workspace.to_owned();
        Box::new(move || current_workspace_root().is_ok_and(|current| current == workspace))
    };
    app.state::<DailyCost>()
        .request(Target::new(workspace, store)?, publish, selected)
}

pub(crate) fn update_after_cleanup(app: &AppHandle, workspace: &Path) {
    if let Err(error) = update(app, workspace) {
        eprintln!("Session cost: {error}");
    }
}

#[tauri::command]
pub(crate) async fn read_daily_session_cost(app: AppHandle) -> Result<Snapshot, String> {
    tauri::async_runtime::spawn_blocking(move || update(&app, &current_workspace_root()?))
        .await
        .map_err(|_error| "Cost read interrupted")?
}
