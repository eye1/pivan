use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tiny_http::{Header, Method, Response, Server, StatusCode};

use crate::terminal_ops::{is_allowed_harness_event, TerminalState};

#[derive(Clone, Deserialize, Serialize)]
pub(crate) struct BridgeDiffPayload {
    before: String,
    after: String,
}

#[derive(Clone, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessGuiEvent {
    version: u8,
    event_type: String,
    task_path: Option<String>,
    file_paths: Vec<String>,
    primary_path: Option<String>,
    note: Option<String>,
    harness_session_id: Option<String>,
    harness_session_label: Option<String>,
    gui_terminal_session_id: Option<String>,
    diff_payload: Option<BridgeDiffPayload>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessBridgeStatus {
    pub(crate) port: u16,
    pub(crate) url: String,
    pub(crate) version: u8,
}

/// Managed state for the harness bridge — exposed so the Tauri app can
/// trigger graceful shutdown on window close.
pub(crate) struct HarnessBridgeState {
    pub(crate) status: Mutex<Option<HarnessBridgeStatus>>,
    /// Set to false to signal the bridge server thread to exit.
    pub(crate) running: Arc<AtomicBool>,
    /// JoinHandle for the bridge server thread — joined during shutdown.
    thread_handle: Mutex<Option<JoinHandle<()>>>,
}

impl HarnessBridgeState {
    pub(crate) fn new(running: Arc<AtomicBool>) -> Self {
        Self {
            status: Mutex::new(None),
            running,
            thread_handle: Mutex::new(None),
        }
    }

    /// Signal the bridge thread to stop and join it. Called from the window
    /// destroy handler. Safe to call multiple times — subsequent calls no-op.
    pub(crate) fn shutdown(&self) {
        // Signal the thread to stop
        self.running.store(false, Ordering::Relaxed);

        // Join the thread
        if let Ok(mut guard) = self.thread_handle.lock() {
            if let Some(handle) = guard.take() {
                let _ = handle.join();
            }
        }
    }
}

pub(crate) fn start_harness_bridge(
    app: AppHandle,
    workspace_root: PathBuf,
    running: Arc<AtomicBool>,
) -> Result<HarnessBridgeStatus, String> {
    let listener = TcpListener::bind("127.0.0.1:0")
        .map_err(|err| format!("Failed to bind harness bridge: {}", err))?;
    let port = listener
        .local_addr()
        .map_err(|err| format!("Failed to read harness bridge port: {}", err))?
        .port();

    let server = Server::from_listener(listener, None)
        .map_err(|err| format!("Failed to start harness bridge server: {}", err))?;
    let status = HarnessBridgeStatus {
        port,
        url: format!("http://127.0.0.1:{}", port),
        version: 1,
    };

    write_harness_bridge_file_atomic(&workspace_root, &status)?;

    let status_for_thread = status.clone();
    let app_handle = app.clone();
    let running_clone = running.clone();

    let handle = thread::spawn(move || {
        // Poll with try_recv() so we can check the shutdown flag between
        // requests. Sleep briefly when idle to avoid busy-waiting.
        while running_clone.load(Ordering::Relaxed) {
            match server.try_recv() {
                Ok(Some(mut request)) => {
                    let response = handle_request(&mut request, &status_for_thread, &app_handle);
                    let _ = request.respond(response);
                }
                Ok(None) => {
                    // No pending request — brief sleep to avoid spinning
                    thread::sleep(Duration::from_millis(50));
                }
                Err(_) => {
                    // Server error — exit the loop
                    break;
                }
            }
        }
    });

    // Store the join handle so we can join during shutdown
    if let Ok(mut guard) = app.state::<HarnessBridgeState>().thread_handle.lock() {
        *guard = Some(handle);
    }

    Ok(status)
}

fn handle_request(
    request: &mut tiny_http::Request,
    status: &HarnessBridgeStatus,
    app_handle: &AppHandle,
) -> Response<std::io::Cursor<Vec<u8>>> {
    match (request.method(), request.url()) {
        (&Method::Get, "/health") => json_response(status),
        (&Method::Post, "/api/harness/event") => {
            let mut body = String::new();
            if request.as_reader().read_to_string(&mut body).is_err() {
                plain_response(StatusCode(400), "Failed to read request body")
            } else {
                match serde_json::from_str::<HarnessGuiEvent>(&body) {
                    Ok(event) => {
                        let terminal_state = app_handle.state::<TerminalState>();
                        if !is_allowed_harness_event(
                            &terminal_state,
                            event.gui_terminal_session_id.as_deref(),
                        ) {
                            plain_response(StatusCode(202), "ignored")
                        } else {
                            let _ = app_handle.emit("harness-activity", event);
                            plain_response(StatusCode(202), "accepted")
                        }
                    }
                    Err(err) => plain_response(
                        StatusCode(400),
                        &format!("Invalid harness event payload: {}", err),
                    ),
                }
            }
        }
        _ => plain_response(StatusCode(404), "not found"),
    }
}

fn write_harness_bridge_file_atomic(
    workspace_root: &Path,
    status: &HarnessBridgeStatus,
) -> Result<(), String> {
    let bridge_name = if cfg!(debug_assertions) {
        ".repohub-gui-bridge-dev.json"
    } else {
        ".repohub-gui-bridge.json"
    };
    let bridge_path = workspace_root.join(bridge_name);
    let content = serde_json::to_string_pretty(status)
        .map_err(|err| format!("Failed to serialize bridge status: {}", err))?;

    let mut last_err: Option<String> = None;
    for attempt in 0..3 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        let tmp_path = bridge_path.with_extension("json.tmp");
        match (|| -> Result<(), String> {
            let mut f = fs::File::create(&tmp_path)
                .map_err(|err| format!("Failed to create temp bridge file: {}", err))?;
            f.write_all(content.as_bytes())
                .map_err(|err| format!("Failed to write temp bridge file: {}", err))?;
            f.sync_all()
                .map_err(|err| format!("Failed to sync temp bridge file: {}", err))?;
            fs::rename(&tmp_path, &bridge_path)
                .map_err(|err| format!("Failed to rename bridge file: {}", err))?;
            Ok(())
        })() {
            Ok(()) => return Ok(()),
            Err(err) => {
                last_err = Some(err);
                let _ = fs::remove_file(&tmp_path);
            }
        }
    }

    Err(last_err.unwrap_or_else(|| "Failed to write bridge file after 3 attempts".to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    // -----------------------------------------------------------------------
    // json_response / plain_response
    // -----------------------------------------------------------------------

    #[test]
    fn test_json_response_body() {
        #[derive(Serialize)]
        struct Status {
            port: u16,
            url: String,
        }
        let status = Status {
            port: 8765,
            url: "http://127.0.0.1:8765".to_string(),
        };
        let response = json_response(&status);
        // tiny_http::Response<R> wraps a reader; decode from the cursor
        let mut reader = response.into_reader();
        let mut buf = Vec::new();
        reader.read_to_end(&mut buf).unwrap();
        let body: serde_json::Value = serde_json::from_slice(&buf).unwrap();
        assert_eq!(body["port"], 8765);
        assert_eq!(body["url"], "http://127.0.0.1:8765");
    }

    #[test]
    fn test_json_response_content_type_header() {
        let value = json!({"ok": true});
        let response = json_response(&value);
        let content_type = response
            .headers()
            .iter()
            .find(|h| h.field.equiv("Content-Type"));
        assert!(content_type.is_some());
        assert_eq!(content_type.unwrap().value.as_str(), "application/json");
    }

    #[test]
    fn test_plain_response() {
        let response = plain_response(StatusCode(202), "accepted");
        assert_eq!(response.status_code(), StatusCode(202));
        let mut reader = response.into_reader();
        let mut body = String::new();
        reader.read_to_string(&mut body).unwrap();
        assert_eq!(body, "accepted");
    }

    #[test]
    fn test_plain_response_not_found() {
        let response = plain_response(StatusCode(404), "not found");
        assert_eq!(response.status_code(), StatusCode(404));
    }

    // -----------------------------------------------------------------------
    // HarnessBridgeStatus serialization
    // -----------------------------------------------------------------------

    #[test]
    fn test_bridge_status_json_roundtrip() {
        let status = HarnessBridgeStatus {
            port: 12345,
            url: "http://127.0.0.1:12345".to_string(),
            version: 1,
        };
        let json = serde_json::to_string(&status).unwrap();
        let parsed: HarnessBridgeStatus = serde_json::from_str(&json).unwrap();
        assert_eq!(parsed.port, 12345);
        assert_eq!(parsed.url, "http://127.0.0.1:12345");
        assert_eq!(parsed.version, 1);
    }

    // -----------------------------------------------------------------------
    // HarnessGuiEvent deserialization
    // -----------------------------------------------------------------------

    #[test]
    fn test_harness_gui_event_minimal() {
        let json = r#"{"version":1,"eventType":"task-activated","taskPath":null,"filePaths":[],"primaryPath":null,"note":null,"harnessSessionId":null,"harnessSessionLabel":null,"guiTerminalSessionId":null,"diffPayload":null}"#;
        let event: HarnessGuiEvent = serde_json::from_str(json).unwrap();
        assert_eq!(event.version, 1);
        assert_eq!(event.event_type, "task-activated");
        assert!(event.task_path.is_none());
        assert!(event.file_paths.is_empty());
    }

    #[test]
    fn test_harness_gui_event_with_diff() {
        let json = r#"{"version":1,"eventType":"diff","taskPath":null,"filePaths":[],"primaryPath":"/file.ts","note":null,"harnessSessionId":null,"harnessSessionLabel":null,"guiTerminalSessionId":null,"diffPayload":{"before":"old","after":"new"}}"#;
        let event: HarnessGuiEvent = serde_json::from_str(json).unwrap();
        assert_eq!(event.event_type, "diff");
        let diff = event.diff_payload.unwrap();
        assert_eq!(diff.before, "old");
        assert_eq!(diff.after, "new");
    }

    // -----------------------------------------------------------------------
    // read_pid_from_lock
    // -----------------------------------------------------------------------

    #[test]
    fn test_read_pid_from_lock_valid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("test.lock");
        std::fs::write(&lock_path, "12345\n").unwrap();
        assert_eq!(read_pid_from_lock(&lock_path), Some(12345));
    }

    #[test]
    fn test_read_pid_from_lock_missing() {
        assert_eq!(read_pid_from_lock(Path::new("/nonexistent/pid.lock")), None);
    }

    #[test]
    fn test_read_pid_from_lock_invalid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("test.lock");
        std::fs::write(&lock_path, "not-a-pid").unwrap();
        assert_eq!(read_pid_from_lock(&lock_path), None);
    }

    #[test]
    fn test_write_harness_bridge_file_atomic_writes_expected_dev_file() {
        let dir = tempfile::tempdir().unwrap();
        let status = HarnessBridgeStatus {
            port: 4567,
            url: "http://127.0.0.1:4567".to_string(),
            version: 1,
        };

        write_harness_bridge_file_atomic(dir.path(), &status).unwrap();

        let bridge_name = if cfg!(debug_assertions) {
            ".repohub-gui-bridge-dev.json"
        } else {
            ".repohub-gui-bridge.json"
        };
        let written = std::fs::read_to_string(dir.path().join(bridge_name)).unwrap();
        let parsed: HarnessBridgeStatus = serde_json::from_str(&written).unwrap();
        assert_eq!(parsed.port, 4567);
        assert_eq!(parsed.url, "http://127.0.0.1:4567");
    }

    #[test]
    fn test_single_instance_guard_drop_removes_lock_file() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join("repohub-gui.lock");
        std::fs::write(&lock_path, "123\n").unwrap();

        {
            let _guard = SingleInstanceGuard {
                path: lock_path.clone(),
            };
            assert!(lock_path.exists());
        }

        assert!(!lock_path.exists());
    }

    #[cfg(unix)]
    #[test]
    fn test_is_process_alive_for_current_pid() {
        assert!(is_process_alive(std::process::id()));
    }
}

fn json_response<T: Serialize>(value: &T) -> Response<std::io::Cursor<Vec<u8>>> {
    let body = serde_json::to_vec(value).unwrap_or_else(|_| b"{}".to_vec());
    let mut response = Response::from_data(body);
    if let Ok(header) = Header::from_bytes(&b"Content-Type"[..], &b"application/json"[..]) {
        response = response.with_header(header);
    }
    response
}

fn plain_response(status: StatusCode, message: &str) -> Response<std::io::Cursor<Vec<u8>>> {
    Response::from_string(message.to_string()).with_status_code(status)
}

// ---------------------------------------------------------------------------
// Single-instance lock
// ---------------------------------------------------------------------------

pub fn acquire_single_instance_lock() -> SingleInstanceGuard {
    let lock_path = single_instance_lock_path();

    loop {
        match fs::OpenOptions::new()
            .create_new(true)
            .write(true)
            .open(&lock_path)
        {
            Ok(mut file) => {
                let pid = std::process::id();
                let _ = writeln!(file, "{}", pid);
                return SingleInstanceGuard { path: lock_path };
            }
            Err(_) => match read_pid_from_lock(&lock_path) {
                Some(pid) if is_process_alive(pid) => {
                    eprintln!(
                        "repohub-gui is already running (PID {}). Only one instance allowed.",
                        pid
                    );
                    std::process::exit(1);
                }
                _ => {
                    let _ = fs::remove_file(&lock_path);
                }
            },
        }
    }
}

pub struct SingleInstanceGuard {
    path: PathBuf,
}

impl Drop for SingleInstanceGuard {
    fn drop(&mut self) {
        let _ = fs::remove_file(&self.path);
    }
}

fn single_instance_lock_path() -> PathBuf {
    #[cfg(unix)]
    {
        let uid = unsafe { libc::getuid() };
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::path::PathBuf::from(format!("/tmp/repohub-gui{}-{}.lock", suffix, uid))
    }
    #[cfg(not(unix))]
    {
        let suffix = if cfg!(debug_assertions) { "-dev" } else { "" };
        std::env::temp_dir().join(format!("repohub-gui{}.lock", suffix))
    }
}

fn read_pid_from_lock(path: &Path) -> Option<u32> {
    let mut content = String::new();
    fs::File::open(path)
        .ok()?
        .read_to_string(&mut content)
        .ok()?;
    content.trim().parse().ok()
}

#[cfg(unix)]
fn is_process_alive(pid: u32) -> bool {
    unsafe { libc::kill(pid as i32, 0) == 0 }
}

#[cfg(not(unix))]
fn is_process_alive(_pid: u32) -> bool {
    false
}
