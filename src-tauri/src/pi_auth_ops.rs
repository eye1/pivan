use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::{exec_env, pi_runtime};
use pivan_application::pi_auth::{self as auth, Events};
#[cfg(test)]
use pivan_domain::pi_auth::PiAuthProviderOption;
use pivan_domain::pi_auth::{PiAuthListResult, PiAuthOperationResult, PiAuthStartResult};

const AUTH_HELPER_TIMEOUT_MS: u64 = 90_000;
const PI_AUTH_EVENT_NAME: &str = "pi-auth-event";
static NEXT_OPERATION_ID: AtomicU64 = AtomicU64::new(1);
const NODE_AUTH_HELPER: &str = include_str!("pi_auth_ops/helper.js");

#[derive(Clone)]
pub(crate) struct PiAuthRunningOperation {
    stdin: Arc<Mutex<ChildStdin>>,
    child: Arc<Mutex<Child>>,
}

#[derive(Clone, Default)]
pub(crate) struct PiAuthOperationRegistry {
    inner: Arc<Mutex<HashMap<String, PiAuthRunningOperation>>>,
}

fn helper_script() -> String {
    NODE_AUTH_HELPER.replace(
        "AUTH_HELPER_TIMEOUT_MS_PLACEHOLDER",
        &AUTH_HELPER_TIMEOUT_MS.to_string(),
    )
}

fn bundled_cli_path<R: Runtime>(app: &AppHandle<R>) -> Result<(String, String), String> {
    let resource_dir = app.path().resource_dir().ok();
    let spec = pi_runtime::resolve_pi_command(resource_dir.as_deref())?;
    if spec.source != "bundled" {
        return Err("GUI auth bridge requires Pivan's bundled Pi runtime; unset PIVAN_PI_RPC_SOURCE=system and retry.".to_string());
    }
    Ok((spec.program, spec.pi_path))
}

fn add_claude_code_resource<R: Runtime>(
    app: &AppHandle<R>,
    input: &mut JsonValue,
) -> Result<(), String> {
    if crate::claude_code_subscription::enabled()? {
        let fields = input
            .as_object_mut()
            .ok_or("Invalid Pi authentication request")?;
        fields.insert(
            "claudeCodeExtension".into(),
            JsonValue::String(
                pi_runtime::claude_code_extension(app.path().resource_dir().ok().as_deref())?
                    .to_string_lossy()
                    .into_owned(),
            ),
        );
    }
    Ok(())
}

fn login_input(input: auth::Login<'_>) -> JsonValue {
    serde_json::json!({ "op": "login", "providerId": input.provider_id, "method": input.method, "secret": input.secret.unwrap_or_default() })
}

struct NativeAuth<R: Runtime> {
    app: AppHandle<R>,
    registry: PiAuthOperationRegistry,
}

impl<R: Runtime> auth::Transport for NativeAuth<R> {
    fn execute(&self, request: auth::Request<'_>) -> Result<auth::Reply, String> {
        let input = match request {
            auth::Request::List => serde_json::json!({ "op": "list" }),
            auth::Request::Login(input) => login_input(input),
            auth::Request::Logout(id) => serde_json::json!({ "op": "logout", "providerId": id }),
        };
        let (result, events) = run_auth_helper(&self.app, input)?;
        Ok(auth::Reply {
            ok: result.get("ok").and_then(JsonValue::as_bool) == Some(true),
            provider_id: result
                .get("providerId")
                .and_then(JsonValue::as_str)
                .map(str::to_string),
            provider_name: result
                .get("providerName")
                .and_then(JsonValue::as_str)
                .map(str::to_string),
            message: result
                .get("message")
                .and_then(JsonValue::as_str)
                .map(str::to_string),
            error: result
                .get("error")
                .and_then(JsonValue::as_str)
                .map(str::to_string),
            events,
            providers: serde_json::from_value(
                result
                    .get("providers")
                    .cloned()
                    .unwrap_or(JsonValue::Array(Vec::new())),
            )
            .map_err(|error| format!("Pi auth bridge returned malformed provider list: {error}")),
        })
    }
}

impl<R: Runtime + 'static> auth::Launch for NativeAuth<R> {
    fn fresh_id(&self) -> String {
        let now_ms = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|duration| duration.as_millis())
            .unwrap_or_default();
        let seq = NEXT_OPERATION_ID.fetch_add(1, Ordering::Relaxed);
        format!("pi-auth-{now_ms}-{seq}")
    }
    fn start(&self, operation_id: &str, input: auth::Login<'_>) -> Result<(), String> {
        start_live_auth_helper(
            self.app.clone(),
            self.registry.clone(),
            operation_id.to_string(),
            login_input(input),
        )
    }
}

impl auth::Registry for PiAuthOperationRegistry {
    type Operation = PiAuthRunningOperation;
    fn get(&self, id: &str) -> Result<Option<Self::Operation>, String> {
        Ok(self
            .inner
            .lock()
            .map_err(|_| "Pi auth operation registry is unavailable.".to_string())?
            .get(id)
            .cloned())
    }
    fn remove(&self, id: &str) -> Result<Option<Self::Operation>, String> {
        Ok(self
            .inner
            .lock()
            .map_err(|_| "Pi auth operation registry is unavailable.".to_string())?
            .remove(id))
    }
}

impl auth::RunningOperation for PiAuthRunningOperation {
    fn respond(&self, prompt_id: &str, value: &str) -> Result<(), String> {
        let line = serde_json::to_string(
            &serde_json::json!({ "kind": "response", "promptId": prompt_id, "value": value }),
        )
        .map_err(|error| error.to_string())?;
        let mut stdin = self
            .stdin
            .lock()
            .map_err(|_| "Pi auth operation input is unavailable.".to_string())?;
        stdin
            .write_all(line.as_bytes())
            .and_then(|_| stdin.write_all(b"\n"))
            .and_then(|_| stdin.flush())
            .map_err(|error| format!("Failed to send Pi auth prompt response: {error}"))
    }
    fn cancel(&self) {
        if let Ok(mut stdin) = self.stdin.lock() {
            let _ = stdin.write_all(b"{\"kind\":\"cancel\"}\n");
            let _ = stdin.flush();
        }
        if let Ok(mut child) = self.child.lock() {
            let _ = child.kill();
        }
    }
}

struct TauriAuthEvents<R: Runtime>(AppHandle<R>);
impl<R: Runtime> Events for TauriAuthEvents<R> {
    fn emit(&self, operation_id: &str, event: JsonValue) {
        let _ = self.0.emit(
            PI_AUTH_EVENT_NAME,
            serde_json::json!({ "operationId": operation_id, "event": event }),
        );
    }
}

fn run_auth_helper<R: Runtime>(
    app: &AppHandle<R>,
    mut input: JsonValue,
) -> Result<(JsonValue, Vec<JsonValue>), String> {
    let (node_path, cli_path) = bundled_cli_path(app)?;
    input
        .as_object_mut()
        .ok_or("Invalid Pi authentication request")?
        .insert("cliPath".into(), JsonValue::String(cli_path));
    add_claude_code_resource(app, &mut input)?;
    let mut child = Command::new(node_path)
        .arg("--input-type=module")
        .arg("--eval")
        .arg(helper_script())
        .env("PATH", exec_env::augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Failed to start Pi auth bridge: {error}"))?;
    if let Some(mut stdin) = child.stdin.take() {
        let body = serde_json::to_vec(&input).map_err(|error| error.to_string())?;
        stdin
            .write_all(&body)
            .map_err(|error| format!("Failed to write Pi auth bridge input: {error}"))?;
    }
    let output = child
        .wait_with_output()
        .map_err(|error| format!("Pi auth bridge failed: {error}"))?;
    decode_batch_output(&output)
}

fn decode_batch_output(
    output: &std::process::Output,
) -> Result<(JsonValue, Vec<JsonValue>), String> {
    let stdout = String::from_utf8_lossy(&output.stdout);
    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut events = Vec::new();
    let mut result: Option<JsonValue> = None;
    for line in stdout.lines() {
        let Ok(record) = serde_json::from_str::<JsonValue>(line) else {
            continue;
        };
        match record.get("kind").and_then(JsonValue::as_str) {
            Some("event") => events.push(record.get("event").cloned().unwrap_or(JsonValue::Null)),
            Some("result") => result = Some(record),
            _ => {}
        }
    }
    let Some(result) = result else {
        let err = stderr
            .lines()
            .next()
            .unwrap_or("auth bridge returned no result");
        return Err(format!(
            "Pi auth bridge returned no structured result: {err}"
        ));
    };
    if !output.status.success() && result.get("ok").and_then(JsonValue::as_bool) != Some(false) {
        return Err("Pi auth bridge failed without a structured safe error.".to_string());
    }
    Ok((result, events))
}

fn result_record_to_event(record: &JsonValue) -> JsonValue {
    if record.get("ok").and_then(JsonValue::as_bool) == Some(true) {
        serde_json::json!({ "type": "complete", "result": {
            "ok": true,
            "providerId": record.get("providerId").cloned().unwrap_or(JsonValue::Null),
            "providerName": record.get("providerName").cloned().unwrap_or(JsonValue::Null),
            "message": record.get("message").cloned().unwrap_or_else(|| JsonValue::String("Login complete".to_string())),
            "events": [],
            "providers": record.get("providers").cloned().unwrap_or_else(|| JsonValue::Array(Vec::new())),
        } })
    } else {
        serde_json::json!({ "type": "failed", "message": record.get("error").and_then(JsonValue::as_str).unwrap_or("Login failed") })
    }
}

struct NativeAuthStream {
    lines: std::io::Lines<BufReader<ChildStdout>>,
    child: Arc<Mutex<Child>>,
    registry: PiAuthOperationRegistry,
    stderr_lines: Arc<Mutex<Vec<String>>>,
}
impl auth::Stream for NativeAuthStream {
    fn next(&mut self) -> Option<auth::Record> {
        loop {
            let line = self.lines.next()?.ok()?;
            let Ok(record) = serde_json::from_str::<JsonValue>(&line) else {
                continue;
            };
            match record.get("kind").and_then(JsonValue::as_str) {
                Some("event") => {
                    return Some(auth::Record::Event(
                        record.get("event").cloned().unwrap_or(JsonValue::Null),
                    ))
                }
                Some("result") => {
                    return Some(auth::Record::Result(result_record_to_event(&record)))
                }
                _ => {}
            }
        }
    }
    fn wait(&mut self) {
        let _ = self.child.lock().map(|mut running| running.wait());
    }
    fn remove(&mut self, operation_id: &str) {
        let _ = self
            .registry
            .inner
            .lock()
            .map(|mut operations| operations.remove(operation_id));
    }
    fn failure_detail(&self) -> String {
        self.stderr_lines
            .lock()
            .ok()
            .and_then(|lines| lines.first().cloned())
            .unwrap_or_else(|| "Pi auth bridge exited before returning a result.".to_string())
    }
}

fn start_live_auth_helper<R: Runtime + 'static>(
    app: AppHandle<R>,
    registry: PiAuthOperationRegistry,
    operation_id: String,
    mut input: JsonValue,
) -> Result<(), String> {
    let (node_path, cli_path) = bundled_cli_path(&app)?;
    input
        .as_object_mut()
        .ok_or("Invalid Pi authentication request")?
        .insert("cliPath".into(), JsonValue::String(cli_path));
    add_claude_code_resource(&app, &mut input)?;
    let mut child = Command::new(node_path)
        .arg("--input-type=module")
        .arg("--eval")
        .arg(helper_script())
        .arg("--")
        .arg("--live-auth")
        .env("PATH", exec_env::augmented_path())
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|error| format!("Failed to start live Pi auth bridge: {error}"))?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| "Live Pi auth bridge stdin was unavailable.".to_string())?;
    let stdout = child
        .stdout
        .take()
        .ok_or_else(|| "Live Pi auth bridge stdout was unavailable.".to_string())?;
    let stderr = child
        .stderr
        .take()
        .ok_or_else(|| "Live Pi auth bridge stderr was unavailable.".to_string())?;
    let input_line = serde_json::to_string(&input).map_err(|error| error.to_string())?;
    stdin
        .write_all(input_line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|error| format!("Failed to write live Pi auth bridge input: {error}"))?;
    let stdin = Arc::new(Mutex::new(stdin));
    let child = Arc::new(Mutex::new(child));
    registry
        .inner
        .lock()
        .map_err(|_| "Pi auth operation registry is unavailable.".to_string())?
        .insert(
            operation_id.clone(),
            PiAuthRunningOperation {
                stdin: stdin.clone(),
                child: child.clone(),
            },
        );
    let stderr_lines: Arc<Mutex<Vec<String>>> = Arc::new(Mutex::new(Vec::new()));
    let stderr_lines_for_thread = stderr_lines.clone();
    thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            if let Ok(mut lines) = stderr_lines_for_thread.lock() {
                if lines.len() < 5 {
                    lines.push(line.chars().take(500).collect());
                }
            }
        }
    });
    thread::spawn(move || {
        let mut stream = NativeAuthStream {
            lines: BufReader::new(stdout).lines(),
            child,
            registry,
            stderr_lines,
        };
        auth::run(&mut stream, &TauriAuthEvents(app), &operation_id);
    });
    Ok(())
}

#[tauri::command]
pub(crate) async fn pi_auth_list_providers<R: Runtime>(
    app: AppHandle<R>,
) -> Result<PiAuthListResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        auth::list(&NativeAuth {
            app,
            registry: PiAuthOperationRegistry::default(),
        })
    })
    .await
    .map_err(|error| format!("Pi auth provider task failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn pi_auth_login<R: Runtime>(
    app: AppHandle<R>,
    provider_id: String,
    method: String,
    secret: Option<String>,
) -> Result<PiAuthOperationResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        auth::login(
            &NativeAuth {
                app,
                registry: PiAuthOperationRegistry::default(),
            },
            auth::Login {
                provider_id: &provider_id,
                method: &method,
                secret: secret.as_deref(),
            },
        )
    })
    .await
    .map_err(|error| format!("Pi auth login task failed: {error}"))?
}

#[tauri::command]
pub(crate) async fn pi_auth_start_login<R: Runtime + 'static>(
    app: AppHandle<R>,
    registry: State<'_, PiAuthOperationRegistry>,
    operation_id: Option<String>,
    provider_id: String,
    method: String,
    secret: Option<String>,
) -> Result<PiAuthStartResult, String> {
    auth::start_login(
        &NativeAuth {
            app,
            registry: registry.inner().clone(),
        },
        operation_id,
        auth::Login {
            provider_id: &provider_id,
            method: &method,
            secret: secret.as_deref(),
        },
    )
}

#[tauri::command]
pub(crate) async fn pi_auth_respond_prompt(
    registry: State<'_, PiAuthOperationRegistry>,
    operation_id: String,
    prompt_id: String,
    value: String,
) -> Result<(), String> {
    auth::respond_prompt(registry.inner(), &operation_id, &prompt_id, &value)
}

#[tauri::command]
pub(crate) async fn pi_auth_cancel_operation<R: Runtime>(
    app: AppHandle<R>,
    registry: State<'_, PiAuthOperationRegistry>,
    operation_id: String,
) -> Result<(), String> {
    auth::cancel(registry.inner(), &TauriAuthEvents(app), &operation_id)
}

#[tauri::command]
pub(crate) async fn pi_auth_logout<R: Runtime>(
    app: AppHandle<R>,
    provider_id: String,
) -> Result<PiAuthOperationResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        auth::logout(
            &NativeAuth {
                app,
                registry: PiAuthOperationRegistry::default(),
            },
            &provider_id,
        )
    })
    .await
    .map_err(|error| format!("Pi auth logout task failed: {error}"))?
}

#[cfg(test)]
mod story_tests;
#[cfg(test)]
mod tests;
