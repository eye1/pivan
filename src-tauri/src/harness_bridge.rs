use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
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

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct HarnessBridgeStatus {
    pub(crate) port: u16,
    pub(crate) url: String,
    pub(crate) version: u8,
}

pub(crate) struct HarnessBridgeState {
    pub(crate) status: Mutex<Option<HarnessBridgeStatus>>,
}

pub(crate) fn start_harness_bridge(
    app: AppHandle,
    workspace_root: PathBuf,
) -> Result<HarnessBridgeStatus, String> {
    // Bind to port 0 — the OS assigns an available port, no conflicts.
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

    // Atomic write: temp file first, then rename — avoids partial reads.
    // Retry up to 3 times with 50ms backoff.
    write_harness_bridge_file_atomic(&workspace_root, &status)?;

    let status_for_thread = status.clone();
    let app_handle = app.clone();

    std::thread::spawn(move || {
        for mut request in server.incoming_requests() {
            let response = match (request.method(), request.url()) {
                (&Method::Get, "/health") => json_response(&status_for_thread),
                (&Method::Post, "/api/harness/event") => {
                    let mut body = String::new();
                    if request.as_reader().read_to_string(&mut body).is_err() {
                        plain_response(StatusCode(400), "Failed to read request body")
                    } else {
                        match serde_json::from_str::<HarnessGuiEvent>(&body) {
                            Ok(event) => {
                                let terminal_state = app_handle.state::<TerminalState>();
                                if !is_allowed_harness_event(&terminal_state, event.gui_terminal_session_id.as_deref()) {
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
            };

            let _ = request.respond(response);
        }
    });

    Ok(status)
}

fn write_harness_bridge_file_atomic(
    workspace_root: &Path,
    status: &HarnessBridgeStatus,
) -> Result<(), String> {
    let bridge_path = workspace_root.join(".repohub-gui-bridge.json");
    let content = serde_json::to_string_pretty(status)
        .map_err(|err| format!("Failed to serialize bridge status: {}", err))?;

    let mut last_err: Option<String> = None;
    for attempt in 0..3 {
        if attempt > 0 {
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
        // Write to a temp file next to the target, then rename atomically.
        let tmp_path = bridge_path.with_extension("json.tmp");
        match (|| -> Result<(), String> {
            let mut f = fs::File::create(&tmp_path).map_err(|err| {
                format!("Failed to create temp bridge file: {}", err)
            })?;
            f.write_all(content.as_bytes()).map_err(|err| {
                format!("Failed to write temp bridge file: {}", err)
            })?;
            f.sync_all().map_err(|err| {
                format!("Failed to sync temp bridge file: {}", err)
            })?;
            fs::rename(&tmp_path, &bridge_path).map_err(|err| {
                format!("Failed to rename bridge file: {}", err)
            })?;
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

/// Acquire a single-instance lock for the current user.
/// Returns a guard that releases the lock on drop.
/// Exits the process immediately if another instance is already running.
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
            Err(_) => {
                match read_pid_from_lock(&lock_path) {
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
                }
            }
        }
    }
}

/// RAII guard that removes the single-instance lock file on drop.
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
        std::path::PathBuf::from(format!("/tmp/repohub-gui-{}.lock", uid))
    }
    #[cfg(not(unix))]
    {
        std::env::temp_dir().join("repohub-gui.lock")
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
