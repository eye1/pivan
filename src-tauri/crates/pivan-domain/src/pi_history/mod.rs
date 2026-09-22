//! Persisted Pi activity values and policy, independent of live sessions.
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
pub mod attachments;
pub mod diff;
pub mod settings;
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
