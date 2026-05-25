#[cfg(debug_assertions)]
use serde_json::Value as JsonValue;
#[cfg(debug_assertions)]
use std::io::{Read, Write};
#[cfg(debug_assertions)]
use std::net::{TcpListener, TcpStream};
#[cfg(debug_assertions)]
use std::thread;
#[cfg(debug_assertions)]
use tauri::Emitter;
use tauri::{AppHandle, Runtime};

#[cfg(debug_assertions)]
const DEFAULT_PORT: u16 = 17654;
#[cfg(debug_assertions)]
const MAX_BODY_BYTES: usize = 64 * 1024;

#[cfg(debug_assertions)]
pub(crate) fn start<R: Runtime>(app: AppHandle<R>) {
    if std::env::var("REPOHUB_DEV_BRIDGE").ok().as_deref() == Some("0") {
        return;
    }
    let port = std::env::var("REPOHUB_DEV_BRIDGE_PORT")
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

#[cfg(not(debug_assertions))]
pub(crate) fn start<R: Runtime>(_app: AppHandle<R>) {}

#[cfg(debug_assertions)]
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

#[cfg(debug_assertions)]
struct Request {
    method: String,
    path: String,
    body: Vec<u8>,
}

#[cfg(debug_assertions)]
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

#[cfg(debug_assertions)]
fn find_header_end(buffer: &[u8]) -> Option<usize> {
    buffer.windows(4).position(|window| window == b"\r\n\r\n")
}

#[cfg(debug_assertions)]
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

#[cfg(debug_assertions)]
fn empty_response(status: u16) -> String {
    format!(
        "HTTP/1.1 {status} OK\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: 0\r\nConnection: close\r\n\r\n"
    )
}

#[cfg(debug_assertions)]
fn json_response(status: u16, body: &JsonValue) -> String {
    let text = body.to_string();
    format!(
        "HTTP/1.1 {status} OK\r\nContent-Type: application/json\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\nAccess-Control-Allow-Headers: Content-Type\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{}",
        text.len(), text
    )
}
