use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
pub mod activity;
pub mod activity_range;
pub mod attachments;
pub mod compactions;
pub mod delivery;
pub mod diff;
pub mod inferred_reads;
mod layout_compat;
pub mod metadata;
pub mod origin;
pub mod prompt_context;
pub mod protocol;
pub mod redaction;
pub mod settings;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PiSessionDisplayType {
    Epic,
    Creator,
    Task,
    Reviewer,
    Friction,
    Duty,
    Other,
}

impl PiSessionDisplayType {
    /// Epic assistants, including the one Pivan starts for Duty.
    pub fn is_assistant(self) -> bool {
        matches!(self, Self::Epic | Self::Duty)
    }

    pub fn side_session_role(self) -> Option<crate::session_idle::Role> {
        use crate::session_idle::Role;
        match self {
            Self::Reviewer => Some(Role::Review),
            Self::Friction => Some(Role::Friction),
            Self::Epic | Self::Creator | Self::Task | Self::Duty | Self::Other => None,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct PiRpcActivityHydrateRef {
    pub session_path: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub line_number: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub block_index: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tool_use_id: Option<String>,
}

pub fn hydrated_entry_matches(
    entry: &JsonValue,
    hydrate_ref: &PiRpcActivityHydrateRef,
    original_type: &str,
) -> bool {
    if entry.get("type").and_then(|v| v.as_str()) != Some(original_type) {
        return false;
    }
    if let Some(tool_use_id) = hydrate_ref.tool_use_id.as_deref() {
        let entry_tool_id = entry
            .get("id")
            .or_else(|| entry.get("toolUseId"))
            .and_then(|v| v.as_str());
        if entry_tool_id != Some(tool_use_id) {
            return false;
        }
    }
    if let Some(block_index) = hydrate_ref.block_index {
        return entry
            .get("hydrateRef")
            .and_then(|value| value.get("blockIndex"))
            .and_then(|value| value.as_u64())
            == Some(block_index as u64);
    }
    true
}

pub fn bounded_session_activity_entries(
    entries: Vec<JsonValue>,
    max_entries: usize,
) -> Vec<JsonValue> {
    let start = entries.len().saturating_sub(max_entries);
    entries.into_iter().skip(start).collect::<Vec<_>>()
}

pub fn resume_settings_entry(entry: &JsonValue) -> JsonValue {
    serde_json::json!({
        "id": entry.get("id"), "parentId": entry.get("parentId"), "type": entry.get("type"),
        "provider": entry.get("provider"), "modelId": entry.get("modelId"),
        "thinkingLevel": entry.get("thinkingLevel"),
        "message": {"role": entry.pointer("/message/role"),
                    "provider": entry.pointer("/message/provider"), "model": entry.pointer("/message/model")}
    })
}

pub fn saved_session_settings(entries: &[JsonValue]) -> JsonValue {
    let branch = layout_compat::settings_branch(entries);
    let nonempty = |value: &JsonValue| {
        value
            .as_str()
            .filter(|s| !s.trim().is_empty())
            .map(str::to_string)
    };
    let mut model = JsonValue::Null;
    let mut thinking = None;
    let mut has_messages = false;
    for entry in branch {
        match entry.get("type").and_then(JsonValue::as_str) {
            Some("thinking_level_change") => {
                thinking = entry.get("thinkingLevel").and_then(nonempty)
            }
            Some("model_change") => {
                model = match (
                    entry.get("provider").and_then(nonempty),
                    entry.get("modelId").and_then(nonempty),
                ) {
                    (Some(provider), Some(id)) => serde_json::json!({"provider":provider,"id":id}),
                    _ => JsonValue::Null,
                };
            }
            Some("message") => {
                has_messages = true;
                if entry.pointer("/message/role").and_then(JsonValue::as_str) == Some("assistant") {
                    model = match (
                        entry.pointer("/message/provider").and_then(nonempty),
                        entry.pointer("/message/model").and_then(nonempty),
                    ) {
                        (Some(provider), Some(id)) => {
                            serde_json::json!({"provider":provider,"id":id})
                        }
                        _ => JsonValue::Null,
                    };
                }
            }
            Some("custom_message") => has_messages = true,
            _ => {}
        }
    }
    if !has_messages {
        model = JsonValue::Null;
        thinking = None;
    }
    serde_json::json!({"model":model,"thinkingLevel":thinking})
}

#[cfg(test)]
mod tests;
