use serde::Deserialize;
use serde_json::{json, Value};
use std::path::PathBuf;
use tauri::{AppHandle, DragDropEvent, Emitter, Manager, PhysicalPosition, Runtime, WindowEvent};

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FixtureDrop {
    expected_workspace: PathBuf,
    expected_instance: String,
    action: String,
    position: PhysicalPosition<f64>,
    #[serde(default)]
    sources: Vec<String>,
}

pub(crate) fn exercise<R: Runtime>(app: &AppHandle<R>, payload: &Value) -> Result<Value, String> {
    let input: FixtureDrop = serde_json::from_value(payload.clone())
        .map_err(|error| format!("Invalid chat drop fixture input: {:?}", error.classify()))?;
    if std::env::var("VITE_PIVAN_DISPOSABLE_DEV_START")
        .unwrap_or_default()
        .is_empty()
        || std::env::var("PIVAN_PI_RPC_SOURCE").as_deref() != Ok("system")
        || input.expected_instance.is_empty()
        || std::env::var("PIVAN_DEV_INSTANCE_ID").ok().as_deref() != Some(&input.expected_instance)
        || std::env::var_os("PIVAN_WORKSPACE_ROOT")
            .map(PathBuf::from)
            .as_ref()
            != Some(&input.expected_workspace)
        || super::current_workspace_root().ok().as_ref() != Some(&input.expected_workspace)
    {
        return Err("Chat drop smoke requires the selected disposable RPC fixture".into());
    }
    if input.sources.len() > 8
        || input.sources.iter().any(|name| {
            !matches!(
                name.as_str(),
                "notes.txt" | "remove.txt" | "pixel.png" | "missing.txt" | "tree.txt"
            )
        })
    {
        return Err("Unknown chat drop fixture file".into());
    }
    let window = app
        .get_webview_window("main")
        .ok_or("Missing fixture WebView")?;
    let webview = window.as_ref();
    let target = tauri::EventTarget::webview(webview.label());
    let paths: Vec<_> = input
        .sources
        .iter()
        .map(|name| {
            input
                .expected_workspace
                .join("artifacts/.drop-smoke")
                .join(name)
        })
        .collect();
    match input.action.as_str() {
        "leave" => webview.emit_to(target, "tauri://drag-leave", ()),
        "enter" | "over" | "drop" => {
            if input.action == "drop" {
                super::chat_drop::on_window_event(
                    &webview.window(),
                    &WindowEvent::DragDrop(DragDropEvent::Drop {
                        paths: paths.clone(),
                        position: input.position,
                    }),
                );
            }
            webview.emit_to(
                target,
                &format!("tauri://drag-{}", input.action),
                json!({"paths": paths, "position": input.position}),
            )
        }
        _ => return Err("Unknown chat drop fixture action".into()),
    }
    .map_err(|error| format!("Could not deliver fixture drop: {error}"))?;
    Ok(json!({"ok": true, "synthetic": true, "nativeDropAdmission": input.action == "drop"}))
}
