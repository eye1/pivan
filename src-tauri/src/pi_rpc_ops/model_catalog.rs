use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use serde::Deserialize;
use serde_json::{json, Value};
use std::collections::{HashMap, VecDeque};
use std::path::Path;
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub(crate) enum Source {
    General,
    ClaudeCode,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Request {
    pub(crate) id: String,
    pub(crate) source: Source,
    #[serde(default)]
    pub(crate) cancel: bool,
}

fn requests() -> &'static Mutex<HashMap<String, Arc<AtomicBool>>> {
    static REQUESTS: OnceLock<Mutex<HashMap<String, Arc<AtomicBool>>>> = OnceLock::new();
    REQUESTS.get_or_init(Mutex::default)
}

fn early_cancellations() -> &'static Mutex<VecDeque<(String, Instant)>> {
    static CANCELLED: OnceLock<Mutex<VecDeque<(String, Instant)>>> = OnceLock::new();
    CANCELLED.get_or_init(Mutex::default)
}

pub(crate) fn register(request: &Request) -> Result<Arc<AtomicBool>, String> {
    if request.id.is_empty() || request.id.len() > 100 {
        return Err("Invalid model-choice request identity".into());
    }
    let mut requests = requests()
        .lock()
        .map_err(|_e| "Model-choice registry unavailable")?;
    if request.cancel {
        if let Some(flag) = requests.get(&request.id) {
            flag.store(true, Ordering::Release);
        } else {
            let mut early = early_cancellations()
                .lock()
                .map_err(|_e| "Model-choice cancellation unavailable")?;
            early.retain(|(_, at)| at.elapsed() < Duration::from_secs(60));
            if early.len() >= 32 {
                early.pop_front();
            }
            early.push_back((request.id.clone(), Instant::now()));
        }
        return Ok(Arc::new(AtomicBool::new(true)));
    }
    let mut early = early_cancellations()
        .lock()
        .map_err(|_e| "Model-choice cancellation unavailable")?;
    early.retain(|(_, at)| at.elapsed() < Duration::from_secs(60));
    if let Some(index) = early.iter().position(|(id, _)| id == &request.id) {
        early.remove(index);
        return Err("Model-choice request cancelled before admission".into());
    }
    if requests.len() >= 32 || requests.contains_key(&request.id) {
        return Err("Model-choice request already active or capacity reached".into());
    }
    let flag = Arc::new(AtomicBool::new(false));
    requests.insert(request.id.clone(), flag.clone());
    Ok(flag)
}

pub(crate) fn run(
    resource: Option<&Path>,
    request: Request,
    flag: Arc<AtomicBool>,
) -> Result<Value, String> {
    if request.cancel {
        return Ok(json!({"models": []}));
    }
    let result = source_snapshot(resource, request.source, &flag);
    if let Ok(mut requests) = requests().lock() {
        requests.remove(&request.id);
    }
    result
}

fn source_snapshot(
    resource: Option<&Path>,
    source: Source,
    cancelled: &AtomicBool,
) -> Result<Value, String> {
    let general = matches!(source, Source::General);
    if !general && !crate::claude_code_subscription::enabled()? {
        return Ok(json!({"models": []}));
    }
    let pi = crate::pi_runtime::resolve_pi_command(resource)?;
    let extension = if general {
        None
    } else {
        Some(crate::pi_runtime::claude_code_extension(resource)?)
    };
    let mode = extension
        .as_deref()
        .map(|path| path.to_string_lossy().into_owned())
        .unwrap_or_else(|| "--general".into());
    let node = crate::pi_runtime::bundled_node(resource)?;
    let mut command = Command::new(node);
    command
        .args([
            "--input-type=module",
            "-e",
            include_str!("../claude_code_catalog.mjs"),
            &pi.pi_path,
            &mode,
        ])
        .env("PATH", crate::exec_env::startup_safe_augmented_path());
    if general {
        command.env("PI_OFFLINE", "1");
    }
    let output = crate::diagnostic_probe::output_cancellable(
        &mut command,
        Duration::from_secs(if general { 8 } else { 28 }),
        cancelled,
        512 * 1024,
    )
    .map_err(|_e| {
        if general {
            "Pi model choices failed, cancelled or timed out"
        } else {
            "Claude Code catalog failed, cancelled or timed out; check CLI login and connection"
        }
    })?;
    let value: Value = serde_json::from_str(&output)
        .inspect_err(|e| {
            eprintln!(
                "[model catalog] parse response: {}",
                sanitize_diagnostic(&e.to_string())
            )
        })
        .map_err(|_e| "Invalid model-choice response")?;
    let models = value
        .get("models")
        .and_then(Value::as_array)
        .ok_or("Missing model choices")?;
    if models.iter().any(|model| {
        model.get("id").and_then(Value::as_str).is_none()
            || model.get("provider").and_then(Value::as_str).is_none()
    }) {
        return Err("Invalid model-choice identity".into());
    }
    let error = value.get("error").unwrap_or(&Value::Null);
    Ok(json!({
        "models": models,
        "claudeCodeError": if general { &Value::Null } else { error },
        "error": if general { error } else { &Value::Null },
    }))
}

pub(crate) fn discovery_output(snapshot: &Value) -> Result<Value, String> {
    let models = snapshot
        .get("models")
        .and_then(Value::as_array)
        .ok_or("Model choices unavailable")?;
    let mut projected = Vec::with_capacity(models.len());
    for model in models {
        let provider = model
            .get("provider")
            .and_then(Value::as_str)
            .ok_or("Invalid model choices")?;
        let id = model
            .get("id")
            .and_then(Value::as_str)
            .ok_or("Invalid model choices")?;
        let levels = model
            .get("availableThinkingLevels")
            .and_then(Value::as_array)
            .cloned()
            .unwrap_or_default();
        if levels.iter().any(|level| !level.is_string()) {
            return Err("Invalid model choices".into());
        }
        projected.push(json!({
            "provider": provider,
            "id": id,
            "ref": format!("{provider}/{id}"),
            "reasoning": model.get("reasoning").and_then(Value::as_bool).unwrap_or(false),
            "thinkingLevels": levels,
        }));
    }
    let mut warnings = Vec::new();
    if snapshot.get("error").is_some_and(Value::is_string) {
        warnings.push(
            "General Pi model choices unavailable; check the app’s Pi runtime and provider setup.",
        );
    }
    if snapshot
        .get("claudeCodeError")
        .is_some_and(Value::is_string)
    {
        warnings.push("Claude Code choices unavailable; check CLI login and connection.");
    }
    Ok(json!({"status":"ok", "models":projected, "warnings":warnings}))
}

pub(crate) fn snapshot(resource: Option<&Path>) -> Result<Value, String> {
    std::thread::scope(|scope| {
        let claude =
            scope.spawn(|| source_snapshot(resource, Source::ClaudeCode, &AtomicBool::new(false)));
        let general = source_snapshot(resource, Source::General, &AtomicBool::new(false));
        let claude = claude
            .join()
            .map_err(|e| format!("Claude Code catalog worker failed: {e:?}"))?;
        let mut result = general
            .unwrap_or_else(|_| json!({"models": [], "error": "Pi model choices unavailable"}));
        let claude_error = match claude {
            Ok(value) => {
                if let (Some(models), Some(extra)) = (
                    result.get_mut("models").and_then(Value::as_array_mut),
                    value.get("models").and_then(Value::as_array),
                ) {
                    models.extend(extra.iter().cloned());
                }
                value.get("claudeCodeError").cloned().unwrap_or_default()
            }
            Err(error) => Value::String(error),
        };
        result
            .as_object_mut()
            .ok_or("Pi model choices unavailable")?
            .insert("claudeCodeError".into(), claude_error);
        if result
            .get("models")
            .and_then(Value::as_array)
            .is_some_and(|models| models.is_empty())
            && result.get("error").is_some_and(Value::is_string)
        {
            return Err("Pi model choices unavailable".into());
        }
        Ok(result)
    })
}

#[cfg(test)]
#[path = "model_catalog/tests.rs"]
mod tests;
