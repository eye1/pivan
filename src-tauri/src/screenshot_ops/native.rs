use super::ScreenshotCaptureResult;
use serde::Deserialize;

#[cfg(test)]
mod tests;

#[repr(C)]
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct SnapshotRect {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct SnapshotRequest {
    scale: f64,
    rect: Option<SnapshotRect>,
}

fn validate(build_is_dev: bool, label: &str, request: &SnapshotRequest) -> Result<(), String> {
    if !build_is_dev {
        return Err("native-snapshot: only available in development builds".into());
    }
    if label != "main" {
        return Err("native-snapshot: only available to the main WebView".into());
    }
    if !(1.0..=3.0).contains(&request.scale) {
        return Err("native-snapshot: scale must be between 1 and 3".into());
    }
    if let Some(rect) = &request.rect {
        if [rect.x, rect.y, rect.width, rect.height]
            .iter()
            .any(|value| !value.is_finite())
            || rect.x < 0.0
            || rect.y < 0.0
            || rect.width <= 0.0
            || rect.height <= 0.0
        {
            return Err("native-snapshot: invalid capture rect".into());
        }
    }
    Ok(())
}

pub(crate) async fn capture_native<R: tauri::Runtime>(
    caller: tauri::WebviewWindow<R>,
    output_path: String,
    request: SnapshotRequest,
) -> Result<ScreenshotCaptureResult, String> {
    validate(cfg!(debug_assertions), caller.label(), &request)?;
    if output_path.trim().is_empty() {
        return Err("out/outputPath is required".into());
    }
    #[cfg(target_os = "macos")]
    return macos::capture(caller, output_path, request).await;
    #[cfg(not(target_os = "macos"))]
    Err("native-snapshot: macOS is required".into())
}

#[cfg(any(target_os = "macos", test))]
fn wait_for_snapshot<T>(
    receive: std::sync::mpsc::Receiver<Result<T, String>>,
    deadline: std::time::Instant,
) -> Result<T, String> {
    use std::{sync::mpsc::RecvTimeoutError, time::Instant};
    const TIMEOUT: &str = "native-snapshot: timed out waiting for WebKit";
    let now = Instant::now();
    if now >= deadline {
        return Err(TIMEOUT.into());
    }
    match receive.recv_timeout(deadline - now) {
        Ok(result) if Instant::now() < deadline => result,
        Ok(_) | Err(RecvTimeoutError::Timeout) => Err(TIMEOUT.into()),
        Err(RecvTimeoutError::Disconnected) => {
            Err("native-snapshot: WebKit completion lost".into())
        }
    }
}

#[cfg(target_os = "macos")]
mod macos {
    use super::{wait_for_snapshot, ScreenshotCaptureResult, SnapshotRect, SnapshotRequest};
    use crate::screenshot_ops::{prepare_path, publish_png, CaptureKind};
    use std::{
        ffi, ptr,
        sync::mpsc,
        time::{Duration, Instant},
    };

    const TIMEOUT: Duration = Duration::from_secs(20);

    struct Bitmap {
        bytes: Vec<u8>,
        width: usize,
        height: usize,
    }

    type Reply = mpsc::SyncSender<Result<Bitmap, String>>;
    type Completion =
        extern "C" fn(*mut ffi::c_void, *const u8, usize, usize, usize, *const ffi::c_char);
    type Dispose = extern "C" fn(*mut ffi::c_void);

    unsafe extern "C" {
        fn pivan_webkit_snapshot(
            view: *mut ffi::c_void,
            rect: *const SnapshotRect,
            scale: f64,
            timeout_seconds: f64,
            context: *mut ffi::c_void,
            complete: Completion,
            dispose: Dispose,
        );
    }

    extern "C" fn complete(
        context: *mut ffi::c_void,
        bytes: *const u8,
        len: usize,
        width: usize,
        height: usize,
        error: *const ffi::c_char,
    ) {
        // The helper owns the context until dispose; it lends the bytes and error
        // for this call only. No filesystem work happens in a native callback.
        let send = unsafe { &*context.cast::<Reply>() };
        let value = if !error.is_null() {
            Err(unsafe { ffi::CStr::from_ptr(error) }
                .to_string_lossy()
                .into_owned())
        } else if bytes.is_null() || len == 0 || width == 0 || height == 0 {
            Err("native-snapshot: empty native PNG".into())
        } else {
            Ok(Bitmap {
                bytes: unsafe { std::slice::from_raw_parts(bytes, len) }.to_vec(),
                width,
                height,
            })
        };
        let _ = send.try_send(value);
    }

    extern "C" fn dispose(context: *mut ffi::c_void) {
        // The helper releases its one owned context, including if WebKit drops
        // the completion without invoking it.
        drop(unsafe { Box::from_raw(context.cast::<Reply>()) });
    }

    pub(super) async fn capture<R: tauri::Runtime>(
        caller: tauri::WebviewWindow<R>,
        output_path: String,
        request: SnapshotRequest,
    ) -> Result<ScreenshotCaptureResult, String> {
        let deadline = Instant::now() + TIMEOUT;
        let (send, receive) = mpsc::sync_channel::<Result<Bitmap, String>>(1);
        caller
            .with_webview(move |webview| {
                let remaining = deadline.saturating_duration_since(Instant::now());
                if remaining.is_zero() {
                    return;
                }
                // with_webview supplies the main-thread WKWebView. The helper copies
                // rect synchronously and manages the view/context across completion.
                let rect = request.rect.as_ref().map_or(ptr::null(), ptr::from_ref);
                unsafe {
                    pivan_webkit_snapshot(
                        webview.inner(),
                        rect,
                        request.scale,
                        remaining.as_secs_f64(),
                        Box::into_raw(Box::new(send)).cast(),
                        complete,
                        dispose,
                    );
                }
            })
            .map_err(|error| format!("native-snapshot: dispatch failed: {error}"))?;
        tauri::async_runtime::spawn_blocking(move || {
            let bitmap = wait_for_snapshot(receive, deadline)?;
            publish_png(
                prepare_path(&output_path)?,
                &bitmap.bytes,
                CaptureKind::NativeWebKit {
                    width: bitmap.width,
                    height: bitmap.height,
                },
            )
        })
        .await
        .map_err(|error| format!("native-snapshot: worker failed: {error}"))?
    }
}
