//! Additive non-provider invocation facts; legacy records remain unchanged.
use serde_json::Value;
use std::collections::HashMap;

fn text(value: &Value) -> bool {
    value
        .as_str()
        .is_some_and(|v| !v.is_empty() && v.len() <= 8192 && !v.contains(['\0', '\n', '\r']))
}
fn allowed(name: &str) -> bool {
    matches!(
        name,
        "PIVAN_WORKSPACE_ROOT"
            | "PIVAN_TASK_PATH"
            | "PIVAN_TASK_SCRATCH"
            | "PIVAN_EPIC_PATH"
            | "PIVAN_REPO_PATH"
            | "PIVAN_REPOSITORIES_ROOT"
            | "PIVAN_WORKTREE_ROOT"
            | "PIVAN_SOURCE_WORKTREE"
            | "PIVAN_EPIC_ID"
            | "PIVAN_REPO_NAME"
    ) || name
        .strip_prefix("PIVAN_SOURCE_REPO_")
        .and_then(|v| v.strip_suffix("_WORKTREE"))
        .is_some_and(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
}
pub fn validated_origin(value: &Value, call: &str) -> Option<Value> {
    if value["toolCallId"].as_str() != Some(call)
        || !text(&value["sessionId"])
        || !text(&value["workspaceRoot"])
        || !text(&value["cwd"])
        || !value["workspaceRoot"].as_str()?.starts_with('/')
        || !value["cwd"].as_str()?.starts_with('/')
        || serde_json::to_vec(value).ok()?.len() > 65536
    {
        return None;
    }
    let values = value["values"]
        .as_object()?
        .iter()
        .filter(|(key, v)| allowed(key) && text(v))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<serde_json::Map<_, _>>();
    let aliases = value["pathAliases"]
        .as_object()
        .map(|a| {
            a.iter()
                .filter(|(k, v)| {
                    k.starts_with('/')
                        && k.len() <= 8192
                        && text(v)
                        && v.as_str().is_some_and(|v| v.starts_with('/'))
                })
                .map(|(k, v)| (k.clone(), v.clone()))
                .collect::<serde_json::Map<_, _>>()
        })
        .unwrap_or_default();
    Some(
        serde_json::json!({"workspaceRoot":value["workspaceRoot"], "cwd":value["cwd"], "sessionId":value["sessionId"], "toolCallId":call, "values":values, "pathAliases":aliases}),
    )
}
pub fn attach_origins(entries: Vec<Value>) -> Vec<Value> {
    let mut origins = HashMap::new();
    let mut pending: HashMap<String, usize> = HashMap::new();
    let mut projected: Vec<Value> = Vec::new();
    for mut entry in entries {
        if entry["type"] == "tool-log-origin" {
            if let Some(id) = entry["origin"]["toolCallId"].as_str() {
                if let Some(&index) = pending.get(id) {
                    let origin = entry["origin"].clone();
                    projected[index]["origin"] = origin.clone();
                    origins.insert(id.to_string(), origin);
                }
            }
            continue;
        }
        if entry["type"] == "tool-use" {
            if let Some(id) = entry["id"].as_str() {
                origins.remove(id);
                pending.insert(id.to_string(), projected.len());
            }
        }
        if entry["type"] == "tool-result" {
            if let Some(id) = entry["toolUseId"].as_str() {
                let id = id.to_string();
                if let Some(origin) = origins.remove(&id) {
                    entry["origin"] = origin;
                }
                pending.remove(&id);
            }
        }
        projected.push(entry);
    }
    projected
}
