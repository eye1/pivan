use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
use std::io::Write;
use std::process::{Command, Stdio};
use tauri::{AppHandle, Manager, Runtime};

use crate::{exec_env, pi_runtime};

const AUTH_HELPER_TIMEOUT_MS: u64 = 90_000;

const NODE_AUTH_HELPER: &str = r#"
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const chunks = [];
for await (const chunk of process.stdin) chunks.push(chunk);
const input = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
const cliPath = input.cliPath;
const packageRoot = path.dirname(path.dirname(cliPath));
const { ModelRuntime } = await import(pathToFileURL(path.join(packageRoot, 'dist/core/model-runtime.js')).href);

function sanitizeText(value) {
  return String(value ?? '').replace(/[A-Za-z0-9_=-]{24,}/g, '[redacted]').slice(0, 2000);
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
          const safe = { ...event };
          if (safe.message) safe.message = sanitizeText(safe.message);
          if (safe.instructions) safe.instructions = sanitizeText(safe.instructions);
          send({ kind: 'event', event: safe });
        },
        async prompt(prompt) {
          send({
            kind: 'event',
            event: {
              type: 'prompt',
              promptType: prompt.type,
              message: sanitizeText(prompt.message),
              options: Array.isArray(prompt.options) ? prompt.options.map((option) => ({ id: option.id, label: sanitizeText(option.label), description: sanitizeText(option.description ?? '') })) : undefined,
            },
          });
          const response = promptResponses.shift();
          if (typeof response !== 'string' || response.length === 0) throw new Error('Login cancelled');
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

    #[test]
    fn helper_script_contains_no_credential_print_commands() {
        let script = helper_script();
        assert!(!script.contains("print-api-key"));
        assert!(!script.contains("print-bearer-token"));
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
