//! Scoped Select All and hidden history key equivalents delegate to live owners.
use serde::Deserialize;
use tauri::{Emitter, Listener, Manager, Runtime};

const ACTIONS: [(&str, &str); 3] = [
    ("edit-select-all", "selectAll"),
    ("edit-undo", "undo"),
    ("edit-redo", "redo"),
];
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Availability {
    select_all: bool,
    undo: bool,
    redo: bool,
}
extern "C" {
    fn pivan_hide_native_history_entries() -> bool;
}
// Tauri setup is on the main thread after installing this app's menu.
pub(super) fn configure_hidden_history() -> std::io::Result<()> {
    if unsafe { pivan_hide_native_history_entries() } {
        Ok(())
    } else {
        Err(std::io::Error::other(
            "Native Edit history shortcut configuration unavailable",
        ))
    }
}
pub(super) fn select_all<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    item(app, "edit-select-all", "Select All", "CmdOrCtrl+A")
}
pub(super) fn undo<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    item(app, "edit-undo", "Undo", "CmdOrCtrl+Z")
}
pub(super) fn redo<R: Runtime>(
    app: &tauri::AppHandle<R>,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    item(app, "edit-redo", "Redo", "CmdOrCtrl+Shift+Z")
}
fn item<R: Runtime>(
    app: &tauri::AppHandle<R>,
    id: &str,
    title: &str,
    accelerator: &str,
) -> tauri::Result<tauri::menu::MenuItem<R>> {
    tauri::menu::MenuItemBuilder::with_id(id, title)
        .accelerator(accelerator)
        .enabled(false)
        .build(app)
}
pub(super) fn handle_action<R: Runtime>(app: &tauri::AppHandle<R>, id: &str) {
    let Some((_, action)) = ACTIONS.iter().find(|(candidate, _)| *candidate == id) else {
        return;
    };
    if let Some(window) = app.get_webview_window("main") {
        if window.is_focused().unwrap_or(false) {
            if let Err(error) = window.emit("native-edit-menu-action", action) {
                eprintln!("Native Edit action unavailable: {error}");
            }
        }
    }
}
pub(super) fn listen_for_availability<R: Runtime>(app: &tauri::AppHandle<R>) {
    let handle = app.clone();
    app.listen("native-edit-menu-state", move |event| {
        let Ok(state) = serde_json::from_str::<Availability>(event.payload()) else {
            return;
        };
        let Some(menu) = handle.menu() else {
            return;
        };
        let Some(tauri::menu::MenuItemKind::Submenu(edit)) = menu.get("native-edit") else {
            return;
        };
        for ((id, _), enabled) in ACTIONS
            .iter()
            .zip([state.select_all, state.undo, state.redo])
        {
            if let Some(tauri::menu::MenuItemKind::MenuItem(item)) = edit.get(*id) {
                if let Err(error) = item.set_enabled(enabled) {
                    eprintln!("Native Edit availability unavailable: {error}");
                }
            }
        }
    });
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn availability_accepts_only_the_three_boolean_flags() {
        let state: Availability =
            serde_json::from_str(r#"{"selectAll":true,"undo":false,"redo":false}"#).unwrap();
        assert!(state.select_all);
        assert!(!state.undo && !state.redo);
        for invalid in [
            r#"{"selectAll":true,"undo":false}"#,
            r#"{"selectAll":true,"undo":"true","redo":false}"#,
            r#"{"selectAll":true,"undo":false,"redo":false,"clipboard":"text"}"#,
        ] {
            assert!(serde_json::from_str::<Availability>(invalid).is_err());
        }
    }
}
