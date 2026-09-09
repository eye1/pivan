use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, Manager, Runtime, State};

use crate::{exec_env, pi_runtime};

const AUTH_HELPER_TIMEOUT_MS: u64 = 90_000;
const PI_AUTH_EVENT_NAME: &str = "pi-auth-event";

static NEXT_OPERATION_ID: AtomicU64 = AtomicU64::new(1);

const NODE_AUTH_HELPER: &str = r#"
import { createInterface } from 'node:readline';
import { pathToFileURL } from 'node:url';

const liveMode = process.argv.includes('--live-auth');
let lineReader = null;
let promptCounter = 0;

async function readInitialInput() {
  if (!liveMode) {
    const chunks = [];
    for await (const chunk of process.stdin) chunks.push(chunk);
    return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
  }
  lineReader = createInterface({ input: process.stdin, crlfDelay: Infinity });
  const line = await readProtocolLine();
  return JSON.parse(line || '{}');
}

function readProtocolLine(signal) {
  if (!lineReader) throw new Error('Auth bridge protocol is not initialized');
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      lineReader.off('line', onLine);
      lineReader.off('close', onClose);
      if (signal) signal.removeEventListener('abort', onAbort);
    };
    const onLine = (line) => {
      cleanup();
      resolve(line);
    };
    const onClose = () => {
      cleanup();
      reject(new Error('Login cancelled by closed auth bridge'));
    };
    const onAbort = () => {
      cleanup();
      reject(new Error('Timed out waiting for provider authentication'));
    };
    lineReader.once('line', onLine);
    lineReader.once('close', onClose);
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
  });
}

const input = await readInitialInput();
const cliPath = input.cliPath;
// The pinned bundled CLI is dist/bundle/cli.js; the auth runtime is its core sibling.
const { ModelRuntime } = await import(new URL('../core/model-runtime.js', pathToFileURL(cliPath)).href);

function sanitizeText(value) {
  return String(value ?? '').replace(/[A-Za-z0-9_=-]{24,}/g, '[redacted]').slice(0, 2000);
}

function sanitizeUrl(value) {
  return String(value ?? '').replace(/[A-Za-z0-9_=-]{48,}/g, '[redacted]').slice(0, 2000);
}

function send(record) {
  process.stdout.write(`${JSON.stringify(record)}\n`);
}

function authStatus(runtime, providerId) {
  const status = runtime.getProviderAuthStatus(providerId);
  if (!status || typeof status !== 'object') return { configured: false, sourceLabel: undefined };
  return {
    configured: Boolean(status.configured),
    sourceLabel: sanitizeText(status.label ?? status.source ?? ''),
    type: runtime.isUsingOAuth(providerId) ? 'oauth' : 'api_key',
  };
}

function providerOption(runtime, provider, storedSet) {
  const methods = [];
  if (provider.auth?.oauth) {
    methods.push({
      type: 'oauth',
      label: sanitizeText(provider.auth.oauth.loginLabel ?? provider.auth.oauth.name ?? 'OAuth / subscription'),
      interactive: true,
    });
  }
  if (provider.auth?.apiKey) {
    methods.push({
      type: 'api_key',
      label: sanitizeText(provider.auth.apiKey.name ?? 'API key'),
      interactive: Boolean(provider.auth.apiKey.login),
    });
  }
  const status = authStatus(runtime, provider.id);
  return {
    id: provider.id,
    name: sanitizeText(provider.name ?? provider.id),
    methods,
    status: status.configured ? 'configured' : methods.some((m) => m.interactive) ? 'missing' : 'ambient',
    sourceLabel: status.sourceLabel || undefined,
    storedCredential: storedSet.has(provider.id),
  };
}

async function createRuntime() {
  return await ModelRuntime.create({ allowModelNetwork: false, modelRefreshTimeoutMs: 15_000 });
}

async function listProviders(runtime) {
  const stored = await runtime.listCredentials({ signal: AbortSignal.timeout(15_000) });
  const storedSet = new Set(stored.map((item) => item.providerId));
  return runtime.getProviders().map((provider) => providerOption(runtime, provider, storedSet)).sort((a, b) => a.name.localeCompare(b.name));
}

function normalizePromptType(prompt) {
  const raw = String(prompt?.type ?? '').toLowerCase();
  if (raw === 'secret') return 'secret';
  if (raw === 'manual_code' || raw === 'code') return 'manual_code';
  if (Array.isArray(prompt?.options)) return 'select';
  return 'text';
}

async function waitForLivePromptResponse(promptId, signal) {
  while (true) {
    const line = await readProtocolLine(signal);
    let message;
    try {
      message = JSON.parse(line || '{}');
    } catch {
      continue;
    }
    if (message?.kind === 'cancel') throw new Error('Login cancelled by user');
    if (message?.kind === 'response' && message.promptId === promptId) {
      return typeof message.value === 'string' ? message.value : '';
    }
  }
}

function safeNotifyEvent(event) {
  const safe = { ...(event ?? {}) };
  if (safe.type === 'auth' && safe.url) safe.type = 'auth_url';
  if (safe.type === 'deviceCode') safe.type = 'device_code';
  const isActionableAuthUrl = (safe.type === 'auth_url' || safe.type === 'auth') && typeof safe.url === 'string';
  if (safe.message) safe.message = sanitizeText(safe.message);
  if (safe.instructions) safe.instructions = sanitizeText(safe.instructions);
  // The auth URL is the credential handoff itself. Keep it transient and raw for the UI link;
  // summaries/logs stay URL-free, and non-auth URLs remain conservatively sanitized.
  if (safe.url && !isActionableAuthUrl) safe.url = sanitizeUrl(safe.url);
  if (safe.verificationUri) safe.verificationUri = sanitizeUrl(safe.verificationUri);
  if (safe.userCode) safe.userCode = sanitizeText(safe.userCode);
  return safe;
}

try {
  const runtime = await createRuntime();
  if (input.op === 'list') {
    send({ kind: 'result', ok: true, providers: await listProviders(runtime) });
    process.exit(0);
  }

  const provider = runtime.getProvider(input.providerId);
  if (!provider) throw new Error(`Unknown provider ${input.providerId}`);

  if (input.op === 'logout') {
    await runtime.logout(provider.id, { signal: AbortSignal.timeout(15_000) });
    await runtime.refresh({ providers: [provider.id], signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
    send({
      kind: 'result',
      ok: true,
      providerId: provider.id,
      providerName: sanitizeText(provider.name ?? provider.id),
      message: `Removed saved credentials for ${sanitizeText(provider.name ?? provider.id)}. Environment variables and models.json config are unchanged.`,
      providers: await listProviders(runtime),
    });
    process.exit(0);
  }

  if (input.op === 'login') {
    const method = input.method === 'oauth' ? 'oauth' : 'api_key';
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error('Timed out waiting for provider authentication')), AUTH_HELPER_TIMEOUT_MS_PLACEHOLDER);
    const promptResponses = Array.isArray(input.promptResponses) ? [...input.promptResponses] : [];
    if (typeof input.secret === 'string' && input.secret.length > 0) promptResponses.unshift(input.secret);
    try {
      await runtime.login(provider.id, method, {
        signal: controller.signal,
        notify(event) {
          send({ kind: 'event', event: safeNotifyEvent(event) });
        },
        async prompt(prompt) {
          const promptId = `prompt-${++promptCounter}`;
          const promptType = normalizePromptType(prompt);
          send({
            kind: 'event',
            event: {
              type: 'prompt',
              prompt: {
                id: promptId,
                type: promptType,
                message: sanitizeText(prompt.message),
                options: Array.isArray(prompt.options) ? prompt.options.map((option) => ({ id: String(option.id), label: sanitizeText(option.label), description: sanitizeText(option.description ?? '') })) : undefined,
              },
            },
          });
          if (liveMode) return await waitForLivePromptResponse(promptId, controller.signal);
          const response = promptResponses.shift();
          if (typeof response !== 'string' || response.length === 0) throw new Error('Prompt response unavailable');
          return response;
        },
      });
      await runtime.refresh({ providers: [provider.id], signal: AbortSignal.timeout(15_000) }).catch(() => undefined);
      send({
        kind: 'result',
        ok: true,
        providerId: provider.id,
        providerName: sanitizeText(provider.name ?? provider.id),
        message: method === 'oauth' ? `Logged in to ${sanitizeText(provider.name ?? provider.id)}.` : `Saved API key for ${sanitizeText(provider.name ?? provider.id)}.`,
        providers: await listProviders(runtime),
      });
      process.exit(0);
    } finally {
      clearTimeout(timeout);
    }
  }

  throw new Error(`Unknown auth bridge operation ${input.op}`);
} catch (error) {
  send({ kind: 'result', ok: false, error: sanitizeText(error?.message ?? error) });
  process.exit(1);
}
"#;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiAuthMethodOption {
    #[serde(rename = "type")]
    method_type: String,
    label: String,
    interactive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiAuthProviderOption {
    id: String,
    name: String,
    methods: Vec<PiAuthMethodOption>,
    status: String,
    source_label: Option<String>,
    stored_credential: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiAuthListResult {
    providers: Vec<PiAuthProviderOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiAuthOperationResult {
    ok: bool,
    provider_id: Option<String>,
    provider_name: Option<String>,
    message: String,
    events: Vec<JsonValue>,
    providers: Vec<PiAuthProviderOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiAuthStartResult {
    operation_id: String,
}

#[derive(Clone)]
struct PiAuthRunningOperation {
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

fn run_auth_helper<R: Runtime>(
    app: &AppHandle<R>,
    mut input: JsonValue,
) -> Result<(JsonValue, Vec<JsonValue>), String> {
    let (node_path, cli_path) = bundled_cli_path(app)?;
    input["cliPath"] = JsonValue::String(cli_path);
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

fn sanitize_operation_id(requested: Option<String>) -> String {
    let sanitized = requested
        .unwrap_or_default()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
        .take(80)
        .collect::<String>();
    if !sanitized.is_empty() {
        return sanitized;
    }
    let now_ms = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    let seq = NEXT_OPERATION_ID.fetch_add(1, Ordering::Relaxed);
    format!("pi-auth-{now_ms}-{seq}")
}

fn emit_live_event<R: Runtime>(app: &AppHandle<R>, operation_id: &str, event: JsonValue) {
    let _ = app.emit(
        PI_AUTH_EVENT_NAME,
        serde_json::json!({
            "operationId": operation_id,
            "event": event,
        }),
    );
}

fn result_record_to_event(record: &JsonValue) -> JsonValue {
    if record.get("ok").and_then(JsonValue::as_bool) == Some(true) {
        serde_json::json!({
            "type": "complete",
            "result": {
                "ok": true,
                "providerId": record.get("providerId").cloned().unwrap_or(JsonValue::Null),
                "providerName": record.get("providerName").cloned().unwrap_or(JsonValue::Null),
                "message": record.get("message").cloned().unwrap_or_else(|| JsonValue::String("Login complete".to_string())),
                "events": [],
                "providers": record.get("providers").cloned().unwrap_or_else(|| JsonValue::Array(Vec::new())),
            }
        })
    } else {
        serde_json::json!({
            "type": "failed",
            "message": record.get("error").and_then(JsonValue::as_str).unwrap_or("Login failed"),
        })
    }
}

fn start_live_auth_helper<R: Runtime + 'static>(
    app: AppHandle<R>,
    registry: PiAuthOperationRegistry,
    operation_id: String,
    mut input: JsonValue,
) -> Result<(), String> {
    let (node_path, cli_path) = bundled_cli_path(&app)?;
    input["cliPath"] = JsonValue::String(cli_path);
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
        let reader = BufReader::new(stderr);
        for line in reader.lines().map_while(Result::ok) {
            if let Ok(mut lines) = stderr_lines_for_thread.lock() {
                if lines.len() < 5 {
                    lines.push(line.chars().take(500).collect());
                }
            }
        }
    });

    let app_for_thread = app.clone();
    let registry_for_thread = registry.clone();
    thread::spawn(move || {
        let mut saw_result = false;
        let reader = BufReader::new(stdout);
        for line in reader.lines().map_while(Result::ok) {
            let Ok(record) = serde_json::from_str::<JsonValue>(&line) else {
                continue;
            };
            match record.get("kind").and_then(JsonValue::as_str) {
                Some("event") => {
                    let event = record.get("event").cloned().unwrap_or(JsonValue::Null);
                    emit_live_event(&app_for_thread, &operation_id, event);
                }
                Some("result") => {
                    saw_result = true;
                    emit_live_event(
                        &app_for_thread,
                        &operation_id,
                        result_record_to_event(&record),
                    );
                }
                _ => {}
            }
        }
        let _ = child.lock().map(|mut running| running.wait());
        let _ = registry_for_thread
            .inner
            .lock()
            .map(|mut operations| operations.remove(&operation_id));
        if !saw_result {
            let detail = stderr_lines
                .lock()
                .ok()
                .and_then(|lines| lines.first().cloned())
                .unwrap_or_else(|| "Pi auth bridge exited before returning a result.".to_string());
            emit_live_event(
                &app_for_thread,
                &operation_id,
                serde_json::json!({ "type": "failed", "message": detail }),
            );
        }
    });

    Ok(())
}

#[tauri::command]
pub(crate) async fn pi_auth_list_providers<R: Runtime>(
    app: AppHandle<R>,
) -> Result<PiAuthListResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = serde_json::json!({ "op": "list" });
        let (result, _) = run_auth_helper(&app, input)?;
        let providers = serde_json::from_value(
            result
                .get("providers")
                .cloned()
                .unwrap_or(JsonValue::Array(Vec::new())),
        )
        .map_err(|error| format!("Pi auth bridge returned malformed provider list: {error}"))?;
        Ok(PiAuthListResult { providers })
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
        let input = serde_json::json!({
            "op": "login",
            "providerId": provider_id,
            "method": method,
            "secret": secret.unwrap_or_default(),
        });
        let (result, events) = run_auth_helper(&app, input)?;
        if result.get("ok").and_then(JsonValue::as_bool) != Some(true) {
            let error = result
                .get("error")
                .and_then(JsonValue::as_str)
                .unwrap_or("Login failed");
            return Ok(PiAuthOperationResult {
                ok: false,
                provider_id: None,
                provider_name: None,
                message: error.to_string(),
                events,
                providers: Vec::new(),
            });
        }
        Ok(PiAuthOperationResult {
            ok: true,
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
                .unwrap_or("Login complete")
                .to_string(),
            events,
            providers: serde_json::from_value(
                result
                    .get("providers")
                    .cloned()
                    .unwrap_or(JsonValue::Array(Vec::new())),
            )
            .unwrap_or_default(),
        })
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
    let operation_id = sanitize_operation_id(operation_id);
    let input = serde_json::json!({
        "op": "login",
        "providerId": provider_id,
        "method": method,
        "secret": secret.unwrap_or_default(),
    });
    start_live_auth_helper(app, registry.inner().clone(), operation_id.clone(), input)?;
    Ok(PiAuthStartResult { operation_id })
}

#[tauri::command]
pub(crate) async fn pi_auth_respond_prompt(
    registry: State<'_, PiAuthOperationRegistry>,
    operation_id: String,
    prompt_id: String,
    value: String,
) -> Result<(), String> {
    let operation = registry
        .inner
        .lock()
        .map_err(|_| "Pi auth operation registry is unavailable.".to_string())?
        .get(&operation_id)
        .cloned()
        .ok_or_else(|| "Pi auth operation is no longer running.".to_string())?;
    let line = serde_json::to_string(&serde_json::json!({
        "kind": "response",
        "promptId": prompt_id,
        "value": value,
    }))
    .map_err(|error| error.to_string())?;
    let mut stdin = operation
        .stdin
        .lock()
        .map_err(|_| "Pi auth operation input is unavailable.".to_string())?;
    stdin
        .write_all(line.as_bytes())
        .and_then(|_| stdin.write_all(b"\n"))
        .and_then(|_| stdin.flush())
        .map_err(|error| format!("Failed to send Pi auth prompt response: {error}"))
}

#[tauri::command]
pub(crate) async fn pi_auth_cancel_operation<R: Runtime>(
    app: AppHandle<R>,
    registry: State<'_, PiAuthOperationRegistry>,
    operation_id: String,
) -> Result<(), String> {
    let operation = registry
        .inner
        .lock()
        .map_err(|_| "Pi auth operation registry is unavailable.".to_string())?
        .remove(&operation_id);
    if let Some(operation) = operation {
        if let Ok(mut stdin) = operation.stdin.lock() {
            let _ = stdin.write_all(b"{\"kind\":\"cancel\"}\n");
            let _ = stdin.flush();
        }
        if let Ok(mut child) = operation.child.lock() {
            let _ = child.kill();
        }
    }
    emit_live_event(
        &app,
        &operation_id,
        serde_json::json!({ "type": "cancelled", "message": "Login cancelled." }),
    );
    Ok(())
}

#[tauri::command]
pub(crate) async fn pi_auth_logout<R: Runtime>(
    app: AppHandle<R>,
    provider_id: String,
) -> Result<PiAuthOperationResult, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let input = serde_json::json!({ "op": "logout", "providerId": provider_id });
        let (result, events) = run_auth_helper(&app, input)?;
        if result.get("ok").and_then(JsonValue::as_bool) != Some(true) {
            let error = result
                .get("error")
                .and_then(JsonValue::as_str)
                .unwrap_or("Logout failed");
            return Ok(PiAuthOperationResult {
                ok: false,
                provider_id: None,
                provider_name: None,
                message: error.to_string(),
                events,
                providers: Vec::new(),
            });
        }
        Ok(PiAuthOperationResult {
            ok: true,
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
                .unwrap_or("Logout complete")
                .to_string(),
            events,
            providers: serde_json::from_value(
                result
                    .get("providers")
                    .cloned()
                    .unwrap_or(JsonValue::Array(Vec::new())),
            )
            .unwrap_or_default(),
        })
    })
    .await
    .map_err(|error| format!("Pi auth logout task failed: {error}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run_synthetic_auth_helper(include_runtime: bool, live: bool) -> std::process::Output {
        let fixture = tempfile::Builder::new()
            .prefix("pivan auth # fixture ")
            .tempdir()
            .unwrap();
        let package = fixture.path().join("pi-coding-agent");
        let cli = package.join("dist/bundle/cli.js");
        std::fs::create_dir_all(cli.parent().unwrap()).unwrap();
        std::fs::write(&cli, "// Synthetic bundled CLI entry; never executed.\n").unwrap();
        std::fs::write(package.join("package.json"), r#"{"type":"module"}"#).unwrap();
        if include_runtime {
            let runtime = package.join("dist/core/model-runtime.js");
            std::fs::create_dir_all(runtime.parent().unwrap()).unwrap();
            std::fs::write(
                runtime,
                r#"
export class ModelRuntime {
  static async create() { return new ModelRuntime(); }
  async listCredentials() { return []; }
  getProviders() {
    return [{ id: 'synthetic', name: 'Synthetic Provider', auth: {
      oauth: { loginLabel: 'Synthetic account' }
    } }];
  }
  getProviderAuthStatus() { return { configured: false }; }
  isUsingOAuth() { return false; }
}
"#,
            )
            .unwrap();
        }
        let mut command = Command::new("node");
        command.args(["--input-type=module", "--eval", &helper_script()]);
        if live {
            command.args(["--", "--live-auth"]);
        }
        let mut child = command
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .expect("Node is required to test the bundled auth helper");
        let input = serde_json::json!({ "op": "list", "cliPath": cli });
        writeln!(child.stdin.take().unwrap(), "{input}").unwrap();
        child.wait_with_output().unwrap()
    }

    #[test]
    fn helper_imports_runtime_from_bundled_cli_layout_with_spaces_and_url_characters() {
        for live in [false, true] {
            let output = run_synthetic_auth_helper(true, live);
            assert!(
                output.status.success(),
                "auth helper failed: {}",
                String::from_utf8_lossy(&output.stderr)
            );
            let result: JsonValue = serde_json::from_slice(&output.stdout).unwrap();
            assert_eq!(result["kind"], "result");
            assert_eq!(result["ok"], true);
            assert_eq!(result["providers"][0]["id"], "synthetic");
            assert_eq!(result["providers"][0]["methods"][0]["type"], "oauth");
        }
    }

    #[test]
    fn helper_missing_runtime_fails_without_reporting_providers() {
        let output = run_synthetic_auth_helper(false, false);
        assert!(!output.status.success());
        assert!(output.stdout.is_empty());
        assert!(String::from_utf8_lossy(&output.stderr).contains("ERR_MODULE_NOT_FOUND"));
    }

    #[test]
    fn helper_script_contains_no_credential_print_commands() {
        let script = helper_script();
        assert!(!script.contains("print-api-key"));
        assert!(!script.contains("print-bearer-token"));
    }

    #[test]
    fn oauth_prompt_bridge_does_not_cancel_unanswered_live_prompts() {
        let script = helper_script();
        assert!(script.contains("waitForLivePromptResponse"));
        assert!(
            !script.contains("throw new Error('Login cancelled')"),
            "OAuth prompts must be bridged live instead of treated as pre-seeded API-key prompts"
        );
    }

    #[test]
    fn helper_script_emits_live_prompt_ids_and_responses() {
        let script = helper_script();
        assert!(script.contains("promptId"));
        assert!(script.contains("message?.kind === 'response'"));
        assert!(script.contains("message?.kind === 'cancel'"));
    }

    #[test]
    fn helper_script_preserves_actionable_auth_urls_for_browser_handoff() {
        let script = helper_script();
        assert!(script.contains("const isActionableAuthUrl"));
        assert!(script
            .contains("if (safe.url && !isActionableAuthUrl) safe.url = sanitizeUrl(safe.url);"));
        assert!(!script.contains("if (safe.url) safe.url = sanitizeUrl(safe.url);"));
    }

    #[test]
    fn provider_option_deserializes_without_secrets() {
        let value = serde_json::json!({
            "id": "anthropic",
            "name": "Anthropic",
            "methods": [{ "type": "api_key", "label": "Anthropic API key", "interactive": true }],
            "status": "missing",
            "sourceLabel": "ANTHROPIC_API_KEY",
            "storedCredential": false
        });
        let option: PiAuthProviderOption = serde_json::from_value(value).unwrap();
        assert_eq!(option.id, "anthropic");
        assert_eq!(option.methods[0].method_type, "api_key");
        assert_eq!(option.source_label.as_deref(), Some("ANTHROPIC_API_KEY"));
    }
}
