use serde_json::Value as JsonValue;
use std::io::{Read, Write};
use std::net::{TcpListener, TcpStream};
use std::thread;
use tauri::{AppHandle, Emitter, Runtime};

const DEFAULT_PORT: u16 = 17654;
const MAX_BODY_BYTES: usize = 64 * 1024;

pub(crate) fn start<R: Runtime>(app: AppHandle<R>) {
    if !is_bridge_enabled() {
        return;
    }
    let port = std::env::var("REPOHUB_DEV_BRIDGE_PORT")
        .or_else(|_| std::env::var("REPOHUB_SMOKE_BRIDGE_PORT"))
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
        eprintln!("[dev-bridge] listening on http://127.0.0.1:{port}");
        for incoming in listener.incoming() {
            match incoming {
                Ok(stream) => handle_stream(&app, stream),
                Err(err) => eprintln!("[dev-bridge] accept error: {err}"),
            }
        }
    });
}

fn is_bridge_enabled() -> bool {
    let dev_bridge = std::env::var("REPOHUB_DEV_BRIDGE").ok();
    let smoke_bridge = std::env::var("REPOHUB_SMOKE_BRIDGE").ok();
    bridge_enabled_for_env(
        cfg!(debug_assertions),
        dev_bridge.as_deref(),
        smoke_bridge.as_deref(),
    )
}

fn bridge_enabled_for_env(
    debug_build: bool,
    dev_bridge: Option<&str>,
    smoke_bridge: Option<&str>,
) -> bool {
    if debug_build {
        return dev_bridge != Some("0");
    }
    is_truthy(smoke_bridge) || is_truthy(dev_bridge)
}

fn is_truthy(value: Option<&str>) -> bool {
    matches!(
        value,
        Some("1" | "true" | "TRUE" | "yes" | "YES" | "on" | "ON")
    )
}

fn handle_stream<R: Runtime>(app: &AppHandle<R>, mut stream: TcpStream) {
    match read_request(&mut stream).and_then(|request| handle_request(app, request)) {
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
                "endpoints": ["GET /health", "POST /command"],
            }),
        ));
    }
    if request.method != "POST" || request.path != "/command" {
        return Err((404, "expected POST /command".to_string()));
    }

    let payload = serde_json::from_slice::<JsonValue>(&request.body)
        .map_err(|err| (400, format!("invalid JSON: {err}")))?;
    let command_type = payload
        .get("type")
        .and_then(|value| value.as_str())
        .ok_or_else(|| (400, "command requires string field 'type'".to_string()))?;
    app.emit("repohub-dev-bridge", payload.clone())
        .map_err(|err| (500, format!("emit failed: {err}")))?;

    Ok(json_response(
        202,
        &serde_json::json!({
            "ok": true,
            "accepted": command_type,
        }),
    ))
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
    use super::bridge_enabled_for_env;

    #[test]
    fn bridge_enabled_by_default_only_for_debug_builds() {
        assert!(bridge_enabled_for_env(true, None, None));
        assert!(!bridge_enabled_for_env(false, None, None));
    }

    #[test]
    fn debug_bridge_can_be_disabled() {
        assert!(!bridge_enabled_for_env(true, Some("0"), None));
    }

    #[test]
    fn release_bridge_requires_explicit_opt_in() {
        assert!(bridge_enabled_for_env(false, None, Some("1")));
        assert!(bridge_enabled_for_env(false, Some("true"), None));
        assert!(!bridge_enabled_for_env(false, Some("0"), Some("0")));
    }
}
