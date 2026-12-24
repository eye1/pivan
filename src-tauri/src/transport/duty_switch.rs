use crate::duty;
use crate::workspace_ops::current_workspace_root;
use tauri::{AppHandle, Emitter};

fn selected(workspace_root: &str) -> Result<(), String> {
    if current_workspace_root()?.as_os_str() != workspace_root {
        return Err("The workspace changed; try again".into());
    }
    Ok(())
}

fn current() -> Option<String> {
    current_workspace_root()
        .ok()
        .and_then(|root| root.to_str().map(str::to_owned))
}

#[tauri::command(async)]
pub(crate) fn get_duty() -> Result<bool, String> {
    current().map_or_else(duty::enabled, |workspace| duty::open_workspace(&workspace))
}

#[tauri::command(async)]
pub(crate) fn set_duty(app: AppHandle, enabled: bool) -> Result<bool, String> {
    duty::set_enabled(current().as_deref(), enabled)?;
    if let Err(error) = app.emit("pivan:duty-changed", ()) {
        eprintln!("[duty] Could not notify the UI: {error}");
    }
    Ok(enabled)
}

#[tauri::command(async)]
pub(crate) fn duty_take_launches(workspace_root: String) -> Result<Vec<String>, String> {
    selected(&workspace_root)?;
    Ok(duty::slots().requested(&workspace_root))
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
