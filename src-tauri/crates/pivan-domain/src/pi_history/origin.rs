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
    if value.get("toolCallId").and_then(Value::as_str) != Some(call)
        || !value.get("sessionId").is_some_and(text)
        || !value.get("workspaceRoot").is_some_and(text)
        || !value.get("cwd").is_some_and(text)
        || !value
            .get("workspaceRoot")
            .and_then(Value::as_str)?
            .starts_with('/')
        || !value.get("cwd").and_then(Value::as_str)?.starts_with('/')
        || serde_json::to_vec(value).ok()?.len() > 65536
    {
        return None;
    }
    let values = value
        .get("values")
        .and_then(Value::as_object)?
        .iter()
        .filter(|(key, v)| allowed(key) && text(v))
        .map(|(k, v)| (k.clone(), v.clone()))
        .collect::<serde_json::Map<_, _>>();
    let aliases = value
        .get("pathAliases")
        .and_then(Value::as_object)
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
        serde_json::json!({"workspaceRoot":value.get("workspaceRoot"), "cwd":value.get("cwd"), "sessionId":value.get("sessionId"), "toolCallId":call, "values":values, "pathAliases":aliases}),
    )
}
pub fn attach_origins(entries: Vec<Value>) -> Vec<Value> {
    let mut origins = HashMap::new();
    let mut pending: HashMap<String, usize> = HashMap::new();
    let mut projected: Vec<Value> = Vec::new();
    for mut entry in entries {
        if entry.get("type").and_then(Value::as_str) == Some("tool-log-origin") {
            if let Some(id) = entry.pointer("/origin/toolCallId").and_then(Value::as_str) {
                if let Some(&index) = pending.get(id) {
                    let origin = entry.get("origin").cloned().unwrap_or_default();
                    if let Some(fields) = projected.get_mut(index).and_then(Value::as_object_mut) {
                        fields.insert("origin".into(), origin.clone());
                    }
                    origins.insert(id.to_string(), origin);
                }
            }
            continue;
        }
        if entry.get("type").and_then(Value::as_str) == Some("tool-use") {
            if let Some(id) = entry.get("id").and_then(Value::as_str) {
                origins.remove(id);
                pending.insert(id.to_string(), projected.len());
            }
        }
        if entry.get("type").and_then(Value::as_str) == Some("tool-result") {
            if let Some(id) = entry.get("toolUseId").and_then(Value::as_str) {
                let id = id.to_string();
                if let Some(origin) = origins.remove(&id) {
                    if let Some(fields) = entry.as_object_mut() {
                        fields.insert("origin".into(), origin);
                    }
                }
                pending.remove(&id);
            }
        }
        projected.push(entry);
    }
    projected
}
