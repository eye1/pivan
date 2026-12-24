use std::fs;
use std::path::Path;

#[cfg(test)]
use pivan_domain::task::identity::task_parts;

pub(crate) fn runtime_supports_ids(runtime: &Path) -> bool {
    fs::read(runtime.join("task-identity-protocol.json"))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .is_some_and(|value| {
            value
                .get("schemaVersion")
                .and_then(serde_json::Value::as_i64)
                == Some(1)
                && value.get("digits").and_then(serde_json::Value::as_i64) == Some(4)
                && value.get("minimum").and_then(serde_json::Value::as_i64) == Some(1)
                && value.get("maximum").and_then(serde_json::Value::as_i64) == Some(9999)
        })
}

#[cfg(test)]
mod tests;
