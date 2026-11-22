//! Public WebKit inspection gate. Native readback, not persisted frontend state,
//! owns inspectability. Access lasts until explicitly disabled or process exit.
use serde::Serialize;

#[derive(Debug, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WebInspectorStatus {
    available: bool,
    enabled: bool,
    reason: Option<String>,
}

fn decode_status(value: i32) -> Result<WebInspectorStatus, String> {
    match value {
        0 | 1 => Ok(WebInspectorStatus {
            available: true,
            enabled: value == 1,
            reason: None,
        }),
        -1 => Ok(WebInspectorStatus {
            available: false,
            enabled: false,
            reason: Some("Web Inspector requires macOS 13.3 or newer and Safari.".into()),
        }),
        _ => Err("Web Inspector could not access the main native WebView.".into()),
    }
}

pub(crate) async fn inspect<R: tauri::Runtime>(
    caller: tauri::WebviewWindow<R>,
    enabled: Option<bool>,
) -> Result<WebInspectorStatus, String> {
    if caller.label() != "main" {
        return Err("Web Inspector is only available to the main window.".into());
    }
    #[cfg(target_os = "macos")]
    {
        let (send, receive) = std::sync::mpsc::sync_channel(1);
        caller
            .with_webview(move |webview| {
                unsafe extern "C" {
                    fn pivan_web_inspector(view: *mut std::ffi::c_void, requested: i32) -> i32;
                }
                // The callback runs on the UI thread. Runtime-wry 2.12.3 keeps
                // the native handles alive; the ARC helper only borrows the view.
                let result = unsafe {
                    pivan_web_inspector(webview.inner(), enabled.map(i32::from).unwrap_or(-1))
                };
                let _ = send.send(decode_status(result));
            })
            .map_err(|error| format!("Web Inspector dispatch failed: {error}"))?;
        tauri::async_runtime::spawn_blocking(move || {
            receive
                .recv_timeout(std::time::Duration::from_secs(5))
                .map_err(|_| {
                    "Web Inspector acknowledgement unavailable; reopen About to read actual state. An admitted request may still complete.".to_string()
                })?
        })
        .await
        .map_err(|error| format!("Web Inspector acknowledgement failed: {error}"))?
    }
    #[cfg(not(target_os = "macos"))]
    {
        let _ = enabled;
        decode_status(-1)
    }
}

#[cfg(test)]
mod tests;
