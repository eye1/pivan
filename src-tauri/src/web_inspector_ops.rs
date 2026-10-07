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
                    fn pivan_web_inspector(
                        view: *mut std::ffi::c_void,
                        controller: *mut std::ffi::c_void,
                        window: *mut std::ffi::c_void,
                        requested: i32,
                    ) -> i32;
                }
                // The callback runs on the UI thread. The ARC helper consumes
                // the runtime's three transferred +1 references, even on error.
                let result = unsafe {
                    pivan_web_inspector(
                        webview.inner(),
                        webview.controller(),
                        webview.ns_window(),
                        enabled.map(i32::from).unwrap_or(-1),
                    )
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
mod tests {
    use super::*;

    #[test]
    fn readback_distinguishes_disabled_enabled_unavailable_and_failure() {
        for value in [0, 1, 1, 0, 0] {
            let status = decode_status(value).unwrap();
            assert!(status.available);
            assert_eq!(status.enabled, value == 1);
            assert!(status.reason.is_none());
        }
        let unavailable = decode_status(-1).unwrap();
        assert!(!unavailable.available);
        assert!(!unavailable.enabled);
        assert!(unavailable.reason.is_some());
        assert!(decode_status(-2).is_err());
        assert!(decode_status(2).is_err());
    }

    #[test]
    fn transferred_handle_ownership_is_audited_for_the_locked_runtime() {
        let lock = include_str!("../Cargo.lock");
        let runtime = lock
            .split("[[package]]")
            .find(|package| package.contains("name = \"tauri-runtime-wry\""))
            .expect("locked runtime package");
        assert!(
            runtime.contains("version = \"2.11.1\""),
            "Re-audit WithWebview retained-handle ownership before changing the runtime version"
        );
    }

    #[test]
    fn every_new_webview_starts_with_framework_devtools_disabled() {
        let config: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        for window in config["app"]["windows"].as_array().unwrap() {
            assert_eq!(window["devtools"], false);
        }
        // The development launcher replaces (rather than merges) this array.
        assert!(include_str!("../../launch-dev.sh").contains("\"devtools\": false"));
    }
}
