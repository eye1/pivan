//! Scoped Select All; native history rows hide with their key equivalents retained.
use serde::Deserialize;
use tauri::{Emitter, Listener, Manager, Runtime};

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Availability {
    select_all: bool,
    browser_history_shortcuts: bool,
}

extern "C" {
    fn pivan_hide_native_history_entries() -> bool;
    fn pivan_set_native_history_shortcuts_enabled(enabled: bool) -> bool;
}

// Tauri setup runs on the main thread after installing the application menu.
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
    tauri::menu::MenuItemBuilder::with_id("edit-select-all", "Select All")
        .accelerator("CmdOrCtrl+A")
        .enabled(false)
        .build(app)
}

pub(super) fn handle_action<R: Runtime>(app: &tauri::AppHandle<R>, id: &str) {
    if id != "edit-select-all" {
        return;
    }
    if let Some(window) = app.get_webview_window("main") {
        if window.is_focused().unwrap_or(false) {
            if let Err(error) = window.emit("native-edit-menu-action", "selectAll") {
                eprintln!("Native Select All unavailable: {error}");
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
        if let Err(error) = handle.run_on_main_thread(move || {
            if !unsafe {
                pivan_set_native_history_shortcuts_enabled(state.browser_history_shortcuts)
            } {
                eprintln!("Native Edit shortcut ownership unavailable");
            }
        }) {
            eprintln!("Native Edit shortcut ownership unavailable: {error}");
        }
        let Some(menu) = handle.menu() else {
            return;
        };
        let Some(tauri::menu::MenuItemKind::Submenu(edit)) = menu.get("native-edit") else {
            return;
        };
        if let Some(tauri::menu::MenuItemKind::MenuItem(item)) = edit.get("edit-select-all") {
            if let Err(error) = item.set_enabled(state.select_all) {
                eprintln!("Native Select All availability unavailable: {error}");
            }
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn availability_accepts_only_selection_and_shortcut_owner_flags() {
        let state: Availability =
            serde_json::from_str(r#"{"selectAll":true,"browserHistoryShortcuts":true}"#).unwrap();
        assert!(state.select_all && state.browser_history_shortcuts);
        for invalid in [
            r#"{}"#,
            r#"{"selectAll":"true"}"#,
            r#"{"selectAll":true}"#,
            r#"{"selectAll":true,"browserHistoryShortcuts":true,"undo":true}"#,
            r#"{"selectAll":true,"browserHistoryShortcuts":true,"clipboard":"text"}"#,
        ] {
            assert!(serde_json::from_str::<Availability>(invalid).is_err());
        }
    }
}
