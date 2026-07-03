use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Runtime};

const DEFAULT_PORT: u16 = 17654;
const MAX_BODY_BYTES: usize = 64 * 1024;
const DEFAULT_RESPONSE_TIMEOUT_MS: u64 = 10_000;
const MAX_RESPONSE_TIMEOUT_MS: u64 = 120_000;

struct PendingCommand {
    result: Mutex<Option<JsonValue>>,
    ready: Condvar,
}

static NEXT_REQUEST_ID: AtomicU64 = AtomicU64::new(1);
static PENDING_COMMANDS: OnceLock<Mutex<HashMap<String, Arc<PendingCommand>>>> = OnceLock::new();

fn pending_commands() -> &'static Mutex<HashMap<String, Arc<PendingCommand>>> {
    PENDING_COMMANDS.get_or_init(|| Mutex::new(HashMap::new()))
}

fn lock_pending_commands() -> MutexGuard<'static, HashMap<String, Arc<PendingCommand>>> {
    pending_commands()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

pub(crate) fn start<R: Runtime>(app: AppHandle<R>) {
    let mode = bridge_mode_for_current_env();
    if mode == BridgeMode::Disabled {
        return;
    }
    let port = std::env::var("REPOHUB_DEV_BRIDGE_PORT")
        .or_else(|_| std::env::var("REPOHUB_SMOKE_BRIDGE_PORT"))
        .or_else(|_| std::env::var("REPOHUB_CAPTURE_BRIDGE_PORT"))
        .or_else(|_| std::env::var("REPOHUB_PROD_BRIDGE_PORT"))
        .ok()
        .and_then(|raw| raw.parse::<u16>().ok())
        .unwrap_or(DEFAULT_PORT);

    thread::spawn(move || {
        let listener = match TcpListener::bind(("127.0.0.1", port)) {
            Ok(listener) => listener,
            Err(err) => {
                eprintln!("[dev-bridge] failed to bind 127.0.0.1:{port}: {err}");
                return;
            }
        };
        eprintln!(
            "[dev-bridge] listening on http://127.0.0.1:{port} ({})",
            bridge_mode_label(mode)
        );
        for incoming in listener.incoming() {
            match incoming {
                Ok(stream) => handle_stream(&app, stream, mode),
                Err(err) => eprintln!("[dev-bridge] accept error: {err}"),
            }
        }
    });
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum BridgeMode {
    Disabled,
    CaptureOnly,
    Full,
}

fn bridge_mode_for_current_env() -> BridgeMode {
    let dev_bridge = std::env::var("REPOHUB_DEV_BRIDGE").ok();
    let smoke_bridge = std::env::var("REPOHUB_SMOKE_BRIDGE").ok();
    let capture_bridge = std::env::var("REPOHUB_CAPTURE_BRIDGE").ok();
    bridge_mode_for_env(
        cfg!(debug_assertions),
        dev_bridge.as_deref(),
        smoke_bridge.as_deref(),
        capture_bridge.as_deref(),
    )
}

fn bridge_mode_for_env(
    debug_build: bool,
    dev_bridge: Option<&str>,
    smoke_bridge: Option<&str>,
    capture_bridge: Option<&str>,
) -> BridgeMode {
    if debug_build {
        return if dev_bridge == Some("0") {
            BridgeMode::Disabled
        } else {
            BridgeMode::Full
        };
    }
    if is_truthy(smoke_bridge) {
        return BridgeMode::Full;
    }
    if is_falsey(capture_bridge) {
        return BridgeMode::Disabled;
    }
    BridgeMode::CaptureOnly
}

fn is_truthy(value: Option<&str>) -> bool {
    matches!(
        value,
        Some("1" | "true" | "TRUE" | "yes" | "YES" | "on" | "ON")
    )
}

fn is_falsey(value: Option<&str>) -> bool {
    matches!(
        value,
        Some("0" | "false" | "FALSE" | "no" | "NO" | "off" | "OFF")
    )
}

fn handle_stream<R: Runtime>(app: &AppHandle<R>, mut stream: TcpStream, mode: BridgeMode) {
    match read_request(&mut stream).and_then(|request| handle_request(app, request, mode)) {
        Ok(response) => {
            let _ = stream.write_all(response.as_bytes());
        }
        Err((status, message)) => {
            let _ = stream.write_all(
                json_response(
                    status,
                    &serde_json::json!({
                        "ok": false,
                        "error": message,
                    }),
                )
                .as_bytes(),
            );
        }
    }
}

struct Request {
    method: String,
    path: String,
    body: Vec<u8>,
}

fn read_request(stream: &mut TcpStream) -> Result<Request, (u16, String)> {
    let mut buffer = Vec::new();
    let mut temp = [0_u8; 1024];
    let header_end = loop {
        let n = stream
            .read(&mut temp)
            .map_err(|err| (400, format!("read failed: {err}")))?;
        if n == 0 {
            return Err((400, "connection closed before headers".to_string()));
        }
        buffer.extend_from_slice(&temp[..n]);
        if buffer.len() > MAX_BODY_BYTES {
            return Err((413, "request too large".to_string()));
        }
        if let Some(pos) = find_header_end(&buffer) {
            break pos;
        }
    };

    let header = String::from_utf8_lossy(&buffer[..header_end]);
    let mut lines = header.lines();
    let request_line = lines
        .next()
        .ok_or_else(|| (400, "missing request line".to_string()))?;
    let mut request_parts = request_line.split_whitespace();
    let method = request_parts
        .next()
        .ok_or_else(|| (400, "missing method".to_string()))?
        .to_string();
    let path = request_parts
        .next()
        .ok_or_else(|| (400, "missing path".to_string()))?
        .to_string();
    let content_length = lines
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return Err((413, "request body too large".to_string()));
    }

    let body_start = header_end + 4;
    while buffer.len() < body_start + content_length {
        let n = stream
            .read(&mut temp)
            .map_err(|err| (400, format!("body read failed: {err}")))?;
        if n == 0 {
            return Err((400, "connection closed before body".to_string()));
        }
        buffer.extend_from_slice(&temp[..n]);
        if buffer.len() > body_start + MAX_BODY_BYTES {
            return Err((413, "request too large".to_string()));
        }
    }

    Ok(Request {
        method,
        path,
        body: buffer[body_start..body_start + content_length].to_vec(),
    })
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

fn handle_request<R: Runtime>(
    app: &AppHandle<R>,
    request: Request,
    mode: BridgeMode,
) -> Result<String, (u16, String)> {
    if request.method == "OPTIONS" {
        return Ok(empty_response(204));
    }
    if request.method == "GET" && (request.path == "/" || request.path == "/health") {
        return Ok(json_response(
            200,
            &serde_json::json!({
                "ok": true,
                "name": "repohub-dev-bridge",
                "mode": bridge_mode_label(mode),
                "endpoints": bridge_endpoints(mode),
                "resultCommands": mode == BridgeMode::Full,
                "captureWindow": true,
            }),
        ));
    }
    if request.method != "POST" || request.path != "/command" {
        return Err((404, "expected POST /command".to_string()));
    }

    let mut payload = serde_json::from_slice::<JsonValue>(&request.body)
        .map_err(|err| (400, format!("invalid JSON: {err}")))?;
    let command_type = payload
        .get("type")
        .and_then(|value| value.as_str())
        .ok_or_else(|| (400, "command requires string field 'type'".to_string()))?
        .to_string();
    let request_id = payload
        .get("requestId")
        .and_then(|value| value.as_str())
        .map(ToString::to_string)
        .unwrap_or_else(next_request_id);
    let response_timeout_ms = response_timeout_ms(&payload);
    payload
        .as_object_mut()
        .ok_or_else(|| (400, "command payload must be a JSON object".to_string()))?
        .insert(
            "requestId".to_string(),
            JsonValue::String(request_id.clone()),
        );

    if command_type == "capture-window" {
        return Ok(handle_capture_window_command(&payload, &request_id));
    }
    if mode == BridgeMode::CaptureOnly && !is_capture_only_safe_command(&command_type) {
        return Err((
            403,
            "production capture bridge accepts only capture-window and ui-profiler-* diagnostics; launch with REPOHUB_SMOKE_BRIDGE=1 for full smoke control commands".to_string(),
        ));
    }

    let pending = register_pending_command(&request_id);
    app.emit("repohub-dev-bridge", payload.clone())
        .map_err(|err| {
            remove_pending_command(&request_id);
            (500, format!("emit failed: {err}"))
        })?;

    let result = wait_for_command_result(&request_id, pending, response_timeout_ms)?;
    let status = if result.get("ok").and_then(|value| value.as_bool()) == Some(false) {
        409
    } else {
        200
    };

    Ok(json_response(
        status,
        &serde_json::json!({
            "ok": status == 200,
            "accepted": command_type,
            "requestId": request_id,
            "result": result,
        }),
    ))
}

fn bridge_mode_label(mode: BridgeMode) -> &'static str {
    match mode {
        BridgeMode::Disabled => "disabled",
        BridgeMode::CaptureOnly => "capture-only",
        BridgeMode::Full => "full",
    }
}

fn is_capture_only_safe_command(command_type: &str) -> bool {
    matches!(
        command_type,
        "ui-profiler-enable" | "ui-profiler-disable" | "ui-profiler-reset" | "ui-profiler-summary"
    )
}

fn bridge_endpoints(mode: BridgeMode) -> Vec<&'static str> {
    match mode {
        BridgeMode::Disabled => Vec::new(),
        BridgeMode::CaptureOnly => vec![
            "GET /health",
            "POST /command capture-window",
            "POST /command ui-profiler-*",
        ],
        BridgeMode::Full => vec!["GET /health", "POST /command"],
    }
}

fn handle_capture_window_command(payload: &JsonValue, request_id: &str) -> String {
    let window_id = payload
        .get("windowId")
        .or_else(|| payload.get("window_id"))
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())
        .unwrap_or(0);
    let output_path = payload
        .get("out")
        .or_else(|| payload.get("outputPath"))
        .or_else(|| payload.get("output_path"))
        .and_then(|value| value.as_str())
        .unwrap_or("");
    let fallback_rect = parse_capture_rect(payload);
    let error_fallback_rect = fallback_rect.clone();

    match crate::screenshot_ops::capture_window(window_id, output_path, fallback_rect) {
        Ok(result) => json_response(
            200,
            &serde_json::json!({
                "ok": true,
                "accepted": "capture-window",
                "requestId": request_id,
                "result": result,
            }),
        ),
        Err(error) => json_response(
            409,
            &serde_json::json!({
                "ok": false,
                "accepted": "capture-window",
                "requestId": request_id,
                "result": {
                    "ok": false,
                    "error": error,
                    "windowId": window_id,
                    "outputPath": output_path,
                    "fallbackRect": error_fallback_rect,
                    "captureOwnerPid": std::process::id(),
                    "captureOwnerProcess": "RepoHub GUI",
                },
            }),
        ),
    }
}

fn parse_capture_rect(payload: &JsonValue) -> Option<crate::screenshot_ops::CaptureRect> {
    let rect = payload
        .get("fallbackRect")
        .or_else(|| payload.get("fallback_rect"))?;
    let x = rect
        .get("x")
        .and_then(|value| value.as_i64())
        .and_then(|value| i32::try_from(value).ok())?;
    let y = rect
        .get("y")
        .and_then(|value| value.as_i64())
        .and_then(|value| i32::try_from(value).ok())?;
    let width = rect
        .get("width")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())?;
    let height = rect
        .get("height")
        .and_then(|value| value.as_u64())
        .and_then(|value| u32::try_from(value).ok())?;
    crate::screenshot_ops::CaptureRect::new(x, y, width, height)
}

fn next_request_id() -> String {
    let seq = NEXT_REQUEST_ID.fetch_add(1, Ordering::Relaxed);
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or(0);
    format!("bridge-{millis}-{seq}")
}

fn response_timeout_ms(payload: &JsonValue) -> u64 {
    payload
        .get("responseTimeoutMs")
        .or_else(|| payload.get("timeoutMs"))
        .and_then(|value| value.as_u64())
        .unwrap_or(DEFAULT_RESPONSE_TIMEOUT_MS)
        .clamp(1, MAX_RESPONSE_TIMEOUT_MS)
}

fn register_pending_command(request_id: &str) -> Arc<PendingCommand> {
    let pending = Arc::new(PendingCommand {
        result: Mutex::new(None),
        ready: Condvar::new(),
    });
    lock_pending_commands().insert(request_id.to_string(), pending.clone());
    pending
}

fn remove_pending_command(request_id: &str) {
    lock_pending_commands().remove(request_id);
}

fn wait_for_command_result(
    request_id: &str,
    pending: Arc<PendingCommand>,
    timeout_ms: u64,
) -> Result<JsonValue, (u16, String)> {
    let guard = pending
        .result
        .lock()
        .map_err(|_| (500, "pending command mutex poisoned".to_string()))?;
    let (mut guard, wait_result) = pending
        .ready
        .wait_timeout_while(guard, Duration::from_millis(timeout_ms), |result| {
            result.is_none()
        })
        .map_err(|_| (500, "pending command mutex poisoned".to_string()))?;
    let result = guard.take();
    drop(guard);
    remove_pending_command(request_id);

    if let Some(result) = result {
        return Ok(result);
    }
    let reason = if wait_result.timed_out() {
        format!("command {request_id} timed out after {timeout_ms}ms")
    } else {
        format!("command {request_id} completed without result")
    };
    Err((504, reason))
}

pub(crate) fn complete_command(request_id: String, result: JsonValue) -> Result<(), String> {
    let pending = pending_commands()
        .lock()
        .map_err(|_| "pending command mutex poisoned".to_string())?
        .get(&request_id)
        .cloned()
        .ok_or_else(|| format!("unknown dev bridge requestId: {request_id}"))?;
    let mut guard = pending
        .result
        .lock()
        .map_err(|_| "pending command mutex poisoned".to_string())?;
    *guard = Some(result);
    pending.ready.notify_all();
    Ok(())
}

fn empty_response(status: u16) -> String {
    format!(
        "HTTP/1.1 {status} OK\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

fn json_response(status: u16, body: &JsonValue) -> String {
    let text = body.to_string();
    format!(
        "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        text.len(), text
    )
}

#[cfg(test)]
mod tests {
    use super::{bridge_endpoints, bridge_mode_for_env, is_capture_only_safe_command, BridgeMode};

    #[test]
    fn debug_bridge_defaults_to_full_control() {
        assert_eq!(
            bridge_mode_for_env(true, None, None, None),
            BridgeMode::Full
        );
    }

    #[test]
    fn debug_bridge_can_be_disabled() {
        assert_eq!(
            bridge_mode_for_env(true, Some("0"), None, None),
            BridgeMode::Disabled
        );
    }

    #[test]
    fn release_bridge_defaults_to_capture_only() {
        assert_eq!(
            bridge_mode_for_env(false, None, None, None),
            BridgeMode::CaptureOnly
        );
    }

    #[test]
    fn release_ignores_generic_dev_bridge_flag() {
        assert_eq!(
            bridge_mode_for_env(false, Some("1"), None, None),
            BridgeMode::CaptureOnly
        );
        assert_eq!(
            bridge_mode_for_env(false, Some("true"), None, None),
            BridgeMode::CaptureOnly
        );
        assert_eq!(
            bridge_mode_for_env(false, Some("0"), None, None),
            BridgeMode::CaptureOnly
        );
    }

    #[test]
    fn release_full_bridge_requires_explicit_smoke_opt_in() {
        assert_eq!(
            bridge_mode_for_env(false, None, Some("1"), None),
            BridgeMode::Full
        );
        assert_eq!(
            bridge_mode_for_env(false, Some("1"), Some("true"), None),
            BridgeMode::Full
        );
    }

    #[test]
    fn release_capture_bridge_can_be_disabled() {
        assert_eq!(
            bridge_mode_for_env(false, Some("0"), Some("0"), Some("0")),
            BridgeMode::Disabled
        );
        assert_eq!(
            bridge_mode_for_env(false, Some("1"), None, Some("false")),
            BridgeMode::Disabled
        );
    }

    #[test]
    fn capture_only_endpoint_list_is_narrow() {
        assert_eq!(
            bridge_endpoints(BridgeMode::CaptureOnly),
            vec![
                "GET /health",
                "POST /command capture-window",
                "POST /command ui-profiler-*"
            ]
        );
    }

    #[test]
    fn capture_only_safe_commands_are_diagnostics_only() {
        assert!(is_capture_only_safe_command("ui-profiler-enable"));
        assert!(is_capture_only_safe_command("ui-profiler-disable"));
        assert!(is_capture_only_safe_command("ui-profiler-reset"));
        assert!(is_capture_only_safe_command("ui-profiler-summary"));
        assert!(!is_capture_only_safe_command("dispatch"));
        assert!(!is_capture_only_safe_command("open-cockpit"));
    }
}
