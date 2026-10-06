//! Persisted Pi activity values and policy, independent of live sessions.
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
pub mod attachments;
pub mod diff;
pub mod origin;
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

/// Recorded edits are a separate read projection from the bounded transcript tail.
/// Keep original order, successful correlated pairs and their prompt context only.
/// Failed/unfinished calls and unrelated transcript bodies never enter this projection.
pub fn resumed_edit_activity_entries(entries: &[JsonValue]) -> Vec<JsonValue> {
    use std::collections::{HashMap, HashSet};
    let mut calls = HashMap::new();
    let mut selected = HashSet::new();
    let mut prompt = None;
    for (index, entry) in entries.iter().enumerate() {
        match entry["type"].as_str() {
            Some("user-input") => prompt = Some(index),
            Some("tool-use") => {
                if let Some(id) = entry["id"].as_str() {
                    calls.insert(id, (index, prompt));
                }
            }
            Some("tool-result") if entry["isError"] != true => {
                let Some((call_index, call_prompt)) =
                    entry["toolUseId"].as_str().and_then(|id| calls.get(id))
                else {
                    continue;
                };
                let name = entry["toolName"]
                    .as_str()
                    .or_else(|| entries[*call_index]["name"].as_str())
                    .unwrap_or("");
                if name.eq_ignore_ascii_case("edit") || name.eq_ignore_ascii_case("write") {
                    selected.insert(*call_index);
                    selected.insert(index);
                    if let Some(prompt_index) = call_prompt {
                        selected.insert(*prompt_index);
                    }
                }
            }
            _ => {}
        }
    }
    entries
        .iter()
        .enumerate()
        .filter(|(index, _)| selected.contains(index))
        .map(|(_, entry)| entry.clone())
        .collect()
}

pub fn bounded_session_activity_entries(
    entries: Vec<JsonValue>,
    max_entries: usize,
) -> Vec<JsonValue> {
    let start = entries.len().saturating_sub(max_entries);
    entries.into_iter().skip(start).collect::<Vec<_>>()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn edit_projection_preserves_correlation_order_context_and_excludes_failures() {
        let entries = serde_json::json!([
            {"type":"user-input","text":"first"},
            {"type":"tool-use","id":"edit","name":"edit","input":{"path":"src.rs"}},
            {"type":"tool-use","id":"read","name":"read"},
            {"type":"tool-result","toolUseId":"read"},
            {"type":"tool-result","toolUseId":"edit","diffPayload":{"before":"old","after":"new"}},
            {"type":"user-input","text":"second"},
            {"type":"tool-use","id":"failed","name":"edit"},
            {"type":"tool-result","toolUseId":"failed","isError":true},
            {"type":"tool-use","id":"unfinished","name":"write"},
            {"type":"tool-result","toolUseId":"missing","toolName":"edit"},
            {"type":"tool-use","id":"write","name":"WRITE","input":{"file_path":"new.rs","text":"created"}},
            {"type":"tool-result","toolUseId":"write","isError":false}
        ]);
        let entries = entries.as_array().unwrap();
        assert_eq!(
            resumed_edit_activity_entries(entries),
            vec![
                entries[0].clone(),
                entries[1].clone(),
                entries[4].clone(),
                entries[5].clone(),
                entries[10].clone(),
                entries[11].clone()
            ]
        );
        assert!(resumed_edit_activity_entries(&[]).is_empty());
    }
}
