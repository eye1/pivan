use crate::workspace_ops::current_workspace_root;
use pivan_domain::pi_history::protocol::{assistant_failure, input_path_at};
use serde_json::Value as JsonValue;
use std::path::PathBuf;

pub(crate) fn assistant_connection_failure(message: &JsonValue) -> bool {
    message.get("role").and_then(JsonValue::as_str) == Some("assistant")
        && message.get("stopReason").and_then(JsonValue::as_str) == Some("error")
        && message
            .get("errorMessage")
            .and_then(JsonValue::as_str)
            .is_some_and(pivan_domain::pi_live::connection_recovery::transient_connection_error)
}

pub(crate) fn project_assistant_message(message: &JsonValue) -> JsonValue {
    if message.get("role").and_then(JsonValue::as_str) != Some("assistant") {
        return message.clone();
    }
    let mut projected = serde_json::json!({
        "role": "assistant", "content": message.get("content"),
        "timestamp": message.get("timestamp"), "stopReason": message.get("stopReason"),
        "id": message.get("id"), "responseId": message.get("responseId"),
    });
    if let (Some(error), Some(fields)) = (assistant_failure(message), projected.as_object_mut()) {
        fields.insert("errorMessage".into(), error.into());
        if assistant_connection_failure(message) {
            fields.insert("transientConnection".into(), true.into());
        }
    }
    projected
}

pub(crate) fn input_path(input: &serde_json::Value) -> Option<PathBuf> {
    let path = input_path_at(input, None)?;
    if path.is_absolute() {
        Some(path)
    } else {
        current_workspace_root().ok().map(|root| root.join(path))
    }
}
