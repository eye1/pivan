//! Persisted Pi activity values and policy, independent of live sessions.
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;
pub mod activity_range;
pub mod attachments;
pub mod compactions;
pub mod diff;
pub mod origin;
pub mod settings;

/// Saved display classification only; never a launch role or execution claim.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum PiSessionDisplayType {
    Epic,
    Creator,
    Task,
    Other,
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

/// Minimal read-only setting facts; never retain transcript bodies for restoration.
pub fn resume_settings_entry(entry: &JsonValue) -> JsonValue {
    serde_json::json!({
        "id": entry["id"], "parentId": entry["parentId"], "type": entry["type"],
        "provider": entry["provider"], "modelId": entry["modelId"],
        "thinkingLevel": entry["thinkingLevel"],
        "message": {"role": entry["message"]["role"],
                    "provider": entry["message"]["provider"], "model": entry["message"]["model"]}
    })
}

/// Reopened Pi uses the last entry as leaf, then follows parent IDs, not file order.
/// Legacy unbranched records without IDs retain their sequential interpretation.
pub fn saved_session_settings(entries: &[JsonValue]) -> JsonValue {
    use std::collections::{HashMap, HashSet};
    let index: HashMap<_, _> = entries
        .iter()
        .enumerate()
        .filter(|(_, entry)| entry["type"] != "session")
        .filter_map(|(i, entry)| entry["id"].as_str().map(|id| (id, i)))
        .collect();
    let mut branch = Vec::new();
    if let Some(mut current) = entries
        .iter()
        .rposition(|entry| entry["type"] != "session" && entry["id"].is_string())
    {
        let mut visited = HashSet::new();
        while visited.insert(current) {
            branch.push(&entries[current]);
            let Some(parent) = entries[current]["parentId"]
                .as_str()
                .and_then(|id| index.get(id))
            else {
                break;
            };
            current = *parent;
        }
        branch.reverse();
    } else {
        branch.extend(entries.iter());
    }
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
        match entry["type"].as_str() {
            Some("thinking_level_change") => thinking = nonempty(&entry["thinkingLevel"]),
            Some("model_change") => {
                model = match (nonempty(&entry["provider"]), nonempty(&entry["modelId"])) {
                    (Some(provider), Some(id)) => serde_json::json!({"provider":provider,"id":id}),
                    _ => JsonValue::Null,
                };
            }
            Some("message") => {
                has_messages = true;
                if entry["message"]["role"] == "assistant" {
                    model = match (
                        nonempty(&entry["message"]["provider"]),
                        nonempty(&entry["message"]["model"]),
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
mod tests {
    use super::*;

    #[test]
    fn resume_settings_follow_latest_current_branch_and_assistant_model() {
        let entries = serde_json::json!([
            {"type":"session","id":"session"},
            {"type":"model_change","id":"a","parentId":null,"provider":"p","modelId":"A"},
            {"type":"thinking_level_change","id":"x","parentId":"a","thinkingLevel":"low"},
            {"type":"message","id":"m","parentId":"x","message":{"role":"user","content":"hello"}},
            {"type":"model_change","id":"b","parentId":"m","provider":"p","modelId":"B"},
            {"type":"thinking_level_change","id":"y","parentId":"b","thinkingLevel":"high"},
            {"type":"model_change","id":"other","parentId":"m","provider":"p","modelId":"OTHER"},
            {"type":"session_info","id":"leaf","parentId":"y","name":"saved"}
        ]);
        assert_eq!(
            saved_session_settings(entries.as_array().unwrap()),
            serde_json::json!({"model":{"provider":"p","id":"B"},"thinkingLevel":"high"})
        );
        let mut branch = entries.as_array().unwrap().clone();
        branch.push(serde_json::json!({"type":"message","id":"assistant","parentId":"leaf","message":{"role":"assistant","provider":"q","model":"C"}}));
        branch.push(serde_json::json!({"type":"thinking_level_change","id":"off","parentId":"assistant","thinkingLevel":"off"}));
        assert_eq!(
            saved_session_settings(&branch),
            serde_json::json!({"model":{"provider":"q","id":"C"},"thinkingLevel":"off"})
        );
    }

    #[test]
    fn resume_settings_missing_malformed_empty_and_cycles_are_bounded() {
        let empty = serde_json::json!({"model":null,"thinkingLevel":null});
        assert_eq!(saved_session_settings(&[]), empty);
        assert_eq!(
            saved_session_settings(&[
                serde_json::json!({"id":"a","type":"model_change","provider":"p","modelId":"A"})
            ]),
            empty
        );
        let legacy = vec![
            serde_json::json!({"type":"session","id":"header","version":1}),
            serde_json::json!({"type":"message","message":{"role":"user"}}),
            serde_json::json!({"type":"thinking_level_change","thinkingLevel":"off"}),
        ];
        assert_eq!(
            saved_session_settings(&legacy),
            serde_json::json!({"model":null,"thinkingLevel":"off"})
        );
        let malformed = vec![
            serde_json::json!({"type":"message","id":"m","parentId":"m","message":{"role":"user"}}),
            serde_json::json!({"type":"model_change","id":"a","parentId":"m","provider":" ","modelId":42}),
            serde_json::json!({"type":"thinking_level_change","id":"b","parentId":"a","thinkingLevel":false}),
        ];
        assert_eq!(saved_session_settings(&malformed), empty);
        let minimal = resume_settings_entry(
            &serde_json::json!({"type":"message","message":{"role":"assistant","content":"secret body","provider":"p","model":"A"}}),
        );
        assert!(minimal["message"].get("content").is_none());
    }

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
