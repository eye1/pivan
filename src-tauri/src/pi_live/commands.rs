//! Command encoding and legacy aliases stay on the Pi wire boundary.
use pivan_domain::pi_live::CommandIntent;
use serde_json::Value;

pub(super) fn intent(kind: &str) -> CommandIntent {
    match kind {
        "abort" => CommandIntent::Abort,
        "new_session" | "clone" | "switch_session" | "resume_session" | "fork"
        | "session_branch" => CommandIntent::ChangeSession,
        _ => CommandIntent::Continue,
    }
}

/// Pi `response.command` values for identity commands after alias encoding.
pub(super) const IDENTITY_WIRE_KINDS: [&str; 4] =
    ["new_session", "clone", "switch_session", "fork"];

/// The wire kind an identity-changing command is answered under, if any.
pub(super) fn identity_wire_kind(kind: &str) -> Option<&'static str> {
    match kind {
        "new_session" => Some("new_session"),
        "clone" => Some("clone"),
        "switch_session" | "resume_session" => Some("switch_session"),
        "fork" | "session_branch" => Some("fork"),
        _ => None,
    }
}

pub(super) fn encode(original: &str, value: &Value) -> Result<String, String> {
    let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
    let mut command = match kind {
        "resume_session" => {
            serde_json::json!({"type":"switch_session", "sessionPath":value.get("sessionPath").and_then(Value::as_str).unwrap_or("")})
        }
        "session_branch" => {
            serde_json::json!({"type":"fork", "entryId":value.get("entryId").and_then(Value::as_str).unwrap_or("")})
        }
        "get_session_tree" => return Ok("{\"type\":\"get_fork_messages\"}".into()),
        "session_info" => return Ok("{\"type\":\"get_session_stats\"}".into()),
        "reload" => {
            return Err(
                "reload is not available in RPC mode. Restart the pi tab to reload extensions."
                    .into(),
            )
        }
        "set_setting" => {
            let key = value.get("key").and_then(Value::as_str).unwrap_or("");
            let value = value.get("value").cloned().unwrap_or(Value::Null);
            match key {
                "thinkingLevel" => {
                    serde_json::json!({"type":"set_thinking_level", "level":validated_thinking_level(&value)?})
                }
                "compactionEnabled" => {
                    serde_json::json!({"type":"set_auto_compaction", "enabled":value.as_bool().unwrap_or(true)})
                }
                "retryEnabled" => {
                    serde_json::json!({"type":"set_auto_retry", "enabled":value.as_bool().unwrap_or(true)})
                }
                _ => return Err(format!("set_setting({key}) handled at Tauri command level")),
            }
        }
        "get_settings" | "list_sessions" | "get_extensions" => {
            return Err(format!("{kind} handled at Tauri command level"))
        }
        "set_thinking_level" => {
            validated_thinking_level(value.get("level").unwrap_or(&Value::Null))?;
            return Ok(original.to_owned());
        }
        // Direct RPC commands and unknown extensions preserve original bytes.
        _ => return Ok(original.to_owned()),
    };
    if let Some(id) = value.get("id") {
        command["id"] = id.clone();
    }
    serde_json::to_string(&command).map_err(|error| error.to_string())
}

fn validated_thinking_level(value: &Value) -> Result<&str, String> {
    match value.as_str() {
        Some(level @ ("off" | "minimal" | "low" | "medium" | "high" | "xhigh" | "max")) => {
            Ok(level)
        }
        _ => Err("Invalid Pi thinking level".into()),
    }
}
