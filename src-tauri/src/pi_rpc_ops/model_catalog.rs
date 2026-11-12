//! Future-process presentation discovery. Never a launch/readiness cache.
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

// Register before entering spawn_blocking, so cancellation can reach queued work.
// Bounded short-lived tombstones also handle reordered async command admission.
pub(crate) fn register(request: &Request) -> Result<Arc<AtomicBool>, String> {
    if request.id.is_empty() || request.id.len() > 100 {
        return Err("Invalid model-choice request identity".into());
    }
    let mut requests = requests()
        .lock()
        .map_err(|_| "Model-choice registry unavailable")?;
    if request.cancel {
        if let Some(flag) = requests.get(&request.id) {
            flag.store(true, Ordering::Release);
        } else {
            let mut early = early_cancellations()
                .lock()
                .map_err(|_| "Model-choice cancellation unavailable")?;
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
        .map_err(|_| "Model-choice cancellation unavailable")?;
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
    let node =
        crate::exec_env::resolved_path("node").ok_or("Node unavailable for model choices")?;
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
    .map_err(|_| {
        if general {
            "Pi model choices failed, cancelled or timed out"
        } else {
            "Claude Code catalog failed, cancelled or timed out; check CLI login and connection"
        }
    })?;
    let value: Value =
        serde_json::from_str(&output).map_err(|_| "Invalid model-choice response")?;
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
    Ok(
        json!({"models": models, "claudeCodeError": if general { Value::Null } else { value["error"].clone() }, "error": if general { value["error"].clone() } else { Value::Null }}),
    )
}

// Authoritative callers always perform fresh reads, with independent provider
// failure isolation. UI preparation alone uses the scoped/cancellable path above.
pub(crate) fn snapshot(resource: Option<&Path>) -> Result<Value, String> {
    std::thread::scope(|scope| {
        let claude =
            scope.spawn(|| source_snapshot(resource, Source::ClaudeCode, &AtomicBool::new(false)));
        let general = source_snapshot(resource, Source::General, &AtomicBool::new(false));
        let claude = claude
            .join()
            .map_err(|_| "Claude Code catalog worker failed")?;
        let mut result = general
            .unwrap_or_else(|_| json!({"models": [], "error": "Pi model choices unavailable"}));
        match claude {
            Ok(value) => {
                if let (Some(models), Some(extra)) =
                    (result["models"].as_array_mut(), value["models"].as_array())
                {
                    models.extend(extra.iter().cloned());
                }
                result["claudeCodeError"] = value["claudeCodeError"].clone();
            }
            Err(error) => result["claudeCodeError"] = Value::String(error),
        }
        if result["models"]
            .as_array()
            .is_some_and(|models| models.is_empty())
            && result["error"].is_string()
        {
            return Err("Pi model choices unavailable".into());
        }
        Ok(result)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn general_metadata_is_nonrefreshing_allowlisted_and_honestly_unknown() {
        let root = tempfile::tempdir().unwrap();
        let core = root.path().join("core");
        std::fs::create_dir_all(core.join("extensions")).unwrap();
        std::fs::create_dir_all(root.path().join("bundle")).unwrap();
        std::fs::write(root.path().join("package.json"), r#"{"type":"module"}"#).unwrap();
        std::fs::write(
            core.join("extensions/loader.js"),
            "export function loadExtensions() { throw Error('must not load extensions'); }",
        )
        .unwrap();
        std::fs::write(core.join("model-runtime.js"), r#"
          export class ModelRuntime {
            static async create(options) {
              if (options.allowModelNetwork !== false || options.refreshOnCreate !== false) throw Error('refresh forbidden');
              return new ModelRuntime();
            }
            getAvailableSnapshot() { return [
              {provider:'anthropic',id:'same',reasoning:true,apiKey:'SECRET_FIXTURE',thinkingLevels:['high']},
              {provider:'ambient',id:'same',auth:{token:'SECRET_FIXTURE'}},
              {provider:'claude-code',id:'excluded'}
            ]; }
            async getAvailable(provider, options) {
              if (provider !== undefined || !options.signal) throw Error('general observation must be scoped and cancellable');
              return this.getAvailableSnapshot();
            }
            isUsingOAuth(provider) { return provider === 'anthropic'; }
          }
        "#).unwrap();
        let node = crate::exec_env::resolved_path("node").unwrap();
        let output = crate::diagnostic_probe::output(
            Command::new(node)
                .args([
                    "--input-type=module",
                    "-e",
                    include_str!("../claude_code_catalog.mjs"),
                ])
                .arg(root.path().join("bundle/cli.js"))
                .arg("--general")
                .env_clear()
                .env("HOME", root.path())
                .env("PI_OFFLINE", "1"),
            Duration::from_secs(5),
        )
        .unwrap();
        assert!(!output.contains("SECRET_FIXTURE"));
        let value: Value = serde_json::from_str(&output).unwrap();
        assert_eq!(value["models"].as_array().unwrap().len(), 2);
        assert_eq!(value["models"][0]["authMethod"], "oauth");
        assert_eq!(value["models"][1]["authMethod"], "unknown");
        assert_eq!(value["models"][0]["thinkingLevels"], json!(["high"]));
    }

    #[test]
    fn cancellation_reaches_registered_and_queued_interest() {
        let mut request = Request {
            id: "catalog-cancel-test".into(),
            source: Source::General,
            cancel: false,
        };
        let flag = register(&request).unwrap();
        assert!(!flag.load(Ordering::Acquire));
        assert!(register(&request).is_err());
        request.cancel = true;
        register(&request).unwrap();
        assert!(flag.load(Ordering::Acquire));
        requests().lock().unwrap().remove(&request.id);
        request.id = "catalog-cancel-before-admission".into();
        register(&request).unwrap();
        request.cancel = false;
        assert!(register(&request)
            .unwrap_err()
            .contains("cancelled before admission"));
    }
}
