use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, OnceLock};
use std::thread;
use std::time::{Duration, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Runtime};

type ChatDropSmoke<R> = fn(&AppHandle<R>, &JsonValue) -> Result<JsonValue, String>;

const DEFAULT_PORT: u16 = 17654;
const MAX_BODY_BYTES: usize = 64 * 1024;
const DEFAULT_RESPONSE_TIMEOUT_MS: u64 = 10_000;
const NATIVE_CAPTURE_RESPONSE_TIMEOUT_MS: u64 = 30_000;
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

pub(crate) fn start<R: Runtime>(app: AppHandle<R>, chat_drop_smoke: Option<ChatDropSmoke<R>>) {
    let mode = bridge_mode_for_current_env();
    if mode == BridgeMode::Disabled {
        return;
    }
    let port = std::env::var("PIVAN_DEV_BRIDGE_PORT")
        .or_else(|_| std::env::var("PIVAN_CAPTURE_BRIDGE_PORT"))
        .or_else(|_| std::env::var("PIVAN_PROD_BRIDGE_PORT"))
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
                Ok(stream) => handle_stream(&app, stream, mode, chat_drop_smoke),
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
    let dev_bridge = std::env::var("PIVAN_DEV_BRIDGE").ok();
    let capture_bridge = std::env::var("PIVAN_CAPTURE_BRIDGE").ok();
    bridge_mode_for_env(
        cfg!(debug_assertions),
        dev_bridge.as_deref(),
        capture_bridge.as_deref(),
    )
}

fn bridge_mode_for_env(
    debug_build: bool,
    dev_bridge: Option<&str>,
    capture_bridge: Option<&str>,
) -> BridgeMode {
    if debug_build {
        return if dev_bridge == Some("0") {
            BridgeMode::Disabled
        } else {
            BridgeMode::Full
        };
    }
    if is_falsey(capture_bridge) {
        BridgeMode::Disabled
    } else {
        BridgeMode::CaptureOnly
    }
}

fn is_falsey(value: Option<&str>) -> bool {
    matches!(
        value,
        Some("0" | "false" | "FALSE" | "no" | "NO" | "off" | "OFF")
    )
}

fn handle_stream<R: Runtime>(
    app: &AppHandle<R>,
    mut stream: TcpStream,
    mode: BridgeMode,
    chat_drop_smoke: Option<ChatDropSmoke<R>>,
) {
    let response = match read_request(&mut stream)
        .and_then(|r| handle_request(app, r, mode, chat_drop_smoke))
    {
        Ok(response) => response,
        Err((status, message)) => {
            json_response(status, &serde_json::json!({"ok": false, "error": message}))
        }
    };
    stream.write_all(response.as_bytes()).ok();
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
            return Err((400, "connection closed before headers".into()));
        }
        buffer.extend(temp.into_iter().take(n));
        if buffer.len() > MAX_BODY_BYTES {
            return Err((413, "request too large".into()));
        }
        if let Some(pos) = find_header_end(&buffer) {
            break pos;
        }
    };

    let header = String::from_utf8_lossy(buffer.get(..header_end).unwrap_or_default());
    let mut lines = header.lines();
    let bad = |message: &str| (400, message.to_owned());
    let request_line = lines.next().ok_or_else(|| bad("missing request line"))?;
    let mut parts = request_line.split_whitespace();
    let method = parts.next().ok_or_else(|| bad("missing method"))?.into();
    let path = parts.next().ok_or_else(|| bad("missing path"))?.into();
    let content_length = lines
        .filter_map(|line| line.split_once(':'))
        .find(|(name, _)| name.eq_ignore_ascii_case("content-length"))
        .and_then(|(_, value)| value.trim().parse::<usize>().ok())
        .unwrap_or(0);
    if content_length > MAX_BODY_BYTES {
        return Err((413, "request body too large".into()));
    }

    let body_start = header_end + 4;
    while buffer.len() < body_start + content_length {
        let n = stream
            .read(&mut temp)
            .map_err(|err| (400, format!("body read failed: {err}")))?;
        if n == 0 {
            return Err((400, "connection closed before body".into()));
        }
        buffer.extend(temp.into_iter().take(n));
        if buffer.len() > body_start + MAX_BODY_BYTES {
            return Err((413, "request too large".into()));
        }
    }

    Ok(Request {
        method,
        path,
        body: buffer
            .into_iter()
            .skip(body_start)
            .take(content_length)
            .collect(),
    })
}

fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

fn handle_request<R: Runtime>(
    app: &AppHandle<R>,
    request: Request,
    mode: BridgeMode,
    chat_drop_smoke: Option<ChatDropSmoke<R>>,
) -> Result<String, (u16, String)> {
    if request.method == "OPTIONS" {
        return Ok(empty_response(204));
    }
    if request.method == "GET" && (request.path == "/" || request.path == "/health") {
        return Ok(json_response(
            200,
            &serde_json::json!({
                "ok": true,
                "name": "pivan-dev-bridge",
                "mode": bridge_mode_label(mode),
                "endpoints": bridge_endpoints(mode),
                "resultCommands": mode == BridgeMode::Full,
                "captureSelf": true,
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
    let timeout_guidance = capture_timeout_guidance(&payload);

    if mode == BridgeMode::CaptureOnly && !is_capture_only_safe_command(&command_type) {
        return Err((
            403,
            "production capture bridge accepts only capture-self and memory-diagnostic-export"
                .to_string(),
        ));
    }

    if let Some(exercise) = chat_drop_smoke.filter(|_| command_type == "chat-drop-smoke") {
        let result = exercise(app, &payload).map_err(|error| (409, error))?;
        return Ok(json_response(
            200,
            &serde_json::json!({"ok": true, "accepted": command_type, "requestId": request_id, "result": result}),
        ));
    }

    payload
        .as_object_mut()
        .ok_or_else(|| (400, "command payload must be a JSON object".to_string()))?
        .insert(
            "requestId".to_string(),
            JsonValue::String(request_id.clone()),
        );
    let pending = register_pending_command(&request_id);
    app.emit("pivan-dev-bridge", payload).map_err(|err| {
        remove_pending_command(&request_id);
        (500, format!("emit failed: {err}"))
    })?;
    let result =
        wait_for_command_result(&request_id, pending, response_timeout_ms, timeout_guidance)?;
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
    matches!(command_type, "capture-self" | "memory-diagnostic-export")
}

fn bridge_endpoints(mode: BridgeMode) -> Vec<&'static str> {
    match mode {
        BridgeMode::Disabled => Vec::new(),
        BridgeMode::CaptureOnly => vec![
            "GET /health",
            "POST /command capture-self",
            "POST /command memory-diagnostic-export",
        ],
        BridgeMode::Full => vec!["GET /health", "POST /command"],
    }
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
        .unwrap_or_else(|| {
            let method = payload.get("method").and_then(JsonValue::as_str);
            match (payload.get("type").and_then(JsonValue::as_str), method) {
                (Some("demo-capture"), None | Some("native"))
                | (Some("capture-self"), Some("native")) => NATIVE_CAPTURE_RESPONSE_TIMEOUT_MS,
                _ => DEFAULT_RESPONSE_TIMEOUT_MS,
            }
        })
        .clamp(1, MAX_RESPONSE_TIMEOUT_MS)
}

fn capture_timeout_guidance(payload: &JsonValue) -> Option<&'static str> {
    let implicit_or_dom = payload
        .get("method")
        .is_none_or(|method| method == "self-dom");
    let whole_window = match payload.get("selector") {
        None | Some(JsonValue::Null) => true,
        Some(value) => value.as_str() == Some(""),
    };
    (payload.get("type").and_then(JsonValue::as_str) == Some("capture-self")
        && implicit_or_dom
        && whole_window)
        .then_some(
            "Use a narrower CSS selector or the native method (macOS development builds only).",
        )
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
    timeout_guidance: Option<&str>,
) -> Result<JsonValue, (u16, String)> {
    let guard = pending
        .result
        .lock()
        .map_err(|_e| (500, "pending command mutex poisoned".to_string()))?;
    let (mut guard, wait_result) = pending
        .ready
        .wait_timeout_while(guard, Duration::from_millis(timeout_ms), |result| {
            result.is_none()
        })
        .map_err(|_e| (500, "pending command mutex poisoned".to_string()))?;
    let result = guard.take();
    drop(guard);
    remove_pending_command(request_id);

    if let Some(result) = result {
        return Ok(result);
    }
    let reason = if wait_result.timed_out() {
        let mut reason = format!("command {request_id} timed out after {timeout_ms}ms");
        if let Some(guidance) = timeout_guidance {
            reason.push_str(". ");
            reason.push_str(guidance);
        }
        reason
    } else {
        format!("command {request_id} completed without result")
    };
    Err((504, reason))
}

pub(crate) fn complete_command(request_id: String, result: JsonValue) -> Result<(), String> {
    let pending = pending_commands()
        .lock()
        .map_err(|_e| "pending command mutex poisoned".to_string())?
        .get(&request_id)
        .cloned()
        .ok_or_else(|| format!("unknown dev bridge requestId: {request_id}"))?;
    let mut guard = pending
        .result
        .lock()
        .map_err(|_e| "pending command mutex poisoned".to_string())?;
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
mod tests;
