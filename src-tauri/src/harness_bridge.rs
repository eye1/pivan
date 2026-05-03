use serde::{Deserialize, Serialize};
use std::fs;
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager, State};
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
    const PORT_CANDIDATES: [u16; 5] = [47831, 47832, 47833, 47834, 47835];

    for port in PORT_CANDIDATES {
        let listener = match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => listener,
            Err(_) => continue,
        };

        let server = Server::from_listener(listener, None)
            .map_err(|err| format!("Failed to start harness bridge server: {}", err))?;
        let status = HarnessBridgeStatus {
            port,
            url: format!("http://127.0.0.1:{}", port),
            version: 1,
        };

        write_harness_bridge_file(&workspace_root, &status)?;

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

        return Ok(status);
    }

    Err("Failed to bind localhost harness bridge on any candidate port".to_string())
}

pub(crate) fn get_harness_bridge_status(
    state: State<HarnessBridgeState>,
) -> Result<Option<HarnessBridgeStatus>, String> {
    state
        .status
        .lock()
        .map_err(|_| "Failed to lock harness bridge state".to_string())
        .map(|status| status.clone())
}

fn write_harness_bridge_file(
    workspace_root: &Path,
    status: &HarnessBridgeStatus,
) -> Result<(), String> {
    let bridge_path = workspace_root.join(".repohub-gui-bridge.json");
    let content = serde_json::to_string_pretty(status)
        .map_err(|err| format!("Failed to serialize bridge status: {}", err))?;
    fs::write(&bridge_path, content).map_err(|err| {
        format!(
            "Failed to write bridge file {}: {}",
            bridge_path.display(),
            err
        )
    })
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
