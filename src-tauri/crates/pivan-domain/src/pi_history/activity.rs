use super::briefs::brief_tool_path;
use super::delivery;
use super::diff::{diff_payload_from_pi_tool_diff, PiRpcDiffPayload};
use super::protocol::{
    assistant_failure, block_text, error_message_from_value, input_path_at, is_tool_call_block,
    is_tool_call_type, message_content_text, tool_call_block_id, tool_call_block_input,
    tool_call_block_name, tool_failure_detail,
};
use super::PiRpcActivityHydrateRef;
use serde_json::Value as JsonValue;
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy)]
pub struct ProjectionEffects {
    pub operator_key: fn(&str) -> String,
    pub workspace_input_path: fn(&JsonValue) -> Option<PathBuf>,
}

#[derive(Default)]
pub struct ActivityProjector {
    snapshot: bool,
    read_cwd: Option<PathBuf>,
    tool_calls: HashMap<String, (String, JsonValue)>,
    origins: HashMap<String, JsonValue>,
    pending_origins: HashSet<String>,
}

impl ActivityProjector {
    pub fn new(snapshot: bool) -> Self {
        Self {
            snapshot,
            ..Self::default()
        }
    }

    pub fn finish_entry(&mut self, value: &JsonValue) {
        if let Some(call) = result_call(value) {
            self.origins.remove(call);
        }
    }

    pub fn observe(&mut self, value: &JsonValue, line_number: usize) {
        if line_number == 1 && string_field(value, "type") == Some("session") {
            self.read_cwd = string_field(value, "cwd")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute());
        }
        if let Some(message) = value.get("message") {
            if string_field(message, "role") == Some("assistant") {
                if let Some(blocks) = message.get("content").and_then(JsonValue::as_array) {
                    for block in blocks.iter().filter(|block| is_tool_call_block(block)) {
                        let call = tool_call_block_id(block);
                        self.origins.remove(call);
                        self.pending_origins.insert(call.to_string());
                    }
                }
            }
        }
        if let Some(call) = result_call(value) {
            self.pending_origins.remove(call);
        }
        if let Some((call, origin)) = self.pending_origin(value) {
            self.origins.insert(call.to_string(), origin);
        }
    }

    fn pending_origin<'a>(&self, value: &'a JsonValue) -> Option<(&'a str, JsonValue)> {
        if !is_origin_entry(value) {
            return None;
        }
        let data = value.get("data")?;
        if data.get("schemaVersion").and_then(JsonValue::as_i64) != Some(1) {
            return None;
        }
        let call = string_field(data, "toolCallId")?;
        if !self.pending_origins.contains(call) {
            return None;
        }
        Some((call, super::origin::validated_origin(data, call)?))
    }

    pub fn project(
        &mut self,
        value: &JsonValue,
        session_path: &Path,
        line_number: usize,
        effects: ProjectionEffects,
    ) -> Vec<JsonValue> {
        if is_origin_entry(value) {
            return self
                .pending_origin(value)
                .into_iter()
                .map(|(_, origin)| serde_json::json!({"type":"tool-log-origin", "origin":origin}))
                .collect();
        }
        let mut entries = Vec::new();
        append_session_activity_entries(
            &mut entries,
            &mut self.tool_calls,
            value,
            session_path,
            line_number,
            effects,
        );
        for fields in entries.iter_mut().filter_map(JsonValue::as_object_mut) {
            if fields.get("type").and_then(JsonValue::as_str) != Some("tool-result") {
                continue;
            }
            let Some(name) = fields.get("toolName").and_then(JsonValue::as_str) else {
                continue;
            };
            let Some((_, input)) = fields
                .get("toolUseId")
                .and_then(JsonValue::as_str)
                .and_then(|id| self.tool_calls.get(id))
            else {
                continue;
            };
            let brief = if fields.get("isError").and_then(JsonValue::as_bool) == Some(false) {
                brief_tool_path(name, input, self.read_cwd.as_deref())
            } else {
                None
            };
            if name.eq_ignore_ascii_case("read") {
                if let Some(path) = input_path_at(input, self.read_cwd.as_deref()) {
                    fields.insert("filePath".into(), serde_json::json!(path.to_string_lossy()));
                }
            }
            if let Some(path) = brief {
                fields.insert(
                    "briefPath".into(),
                    serde_json::json!(path.to_string_lossy()),
                );
            }
        }
        if self.snapshot {
            for entry in &mut entries {
                if let Some(reference) = entry
                    .get_mut("hydrateRef")
                    .and_then(JsonValue::as_object_mut)
                {
                    reference.remove("lineNumber");
                }
            }
        }
        entries
    }

    pub fn index_tool_calls(&mut self, value: &JsonValue) {
        index_session_activity_tool_calls(&mut self.tool_calls, value);
    }

    pub fn origin(&self, call: &str) -> Option<JsonValue> {
        self.origins.get(call).cloned()
    }
}

pub fn is_tool_result(value: &JsonValue) -> bool {
    value
        .get("message")
        .and_then(|message| string_field(message, "role"))
        == Some("toolResult")
}

pub fn ends_origin_search(value: &JsonValue, call: &str) -> bool {
    value.get("message").is_some_and(|message| {
        string_field(message, "toolCallId") == Some(call)
            || message
                .get("content")
                .and_then(JsonValue::as_array)
                .is_some_and(|blocks| {
                    blocks
                        .iter()
                        .any(|block| is_tool_call_block(block) && tool_call_block_id(block) == call)
                })
    })
}

fn result_call(value: &JsonValue) -> Option<&str> {
    is_tool_result(value).then(|| string_field(value.get("message")?, "toolCallId"))?
}

fn is_origin_entry(value: &JsonValue) -> bool {
    string_field(value, "type") == Some("custom")
        && string_field(value, "customType") == Some("pivan-tool-origin")
}

fn string_field<'a>(value: &'a JsonValue, key: &str) -> Option<&'a str> {
    value.get(key).and_then(JsonValue::as_str)
}

fn session_activity_ts(message: &JsonValue, fallback: usize) -> u64 {
    message
        .get("timestamp")
        .and_then(|v| v.as_u64())
        .unwrap_or(fallback as u64)
}

fn index_session_activity_tool_calls(
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
) {
    let Some(message) = val.get("message") else {
        return;
    };
    if message.get("role").and_then(|v| v.as_str()) != Some("assistant") {
        return;
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    for block in blocks {
        if !is_tool_call_block(block) {
            continue;
        }
        let id = tool_call_block_id(block);
        if id.is_empty() {
            continue;
        }
        let name = tool_call_block_name(block);
        let input = tool_call_block_input(block);
        tool_calls.insert(id.to_string(), (name.to_string(), input));
    }
}

fn append_session_activity_entries(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    val: &JsonValue,
    session_path: &Path,
    line_number: usize,
    effects: ProjectionEffects,
) {
    let message = val.get("message").unwrap_or(&JsonValue::Null);
    let ts = session_activity_ts(message, line_number);
    if matches!(
        val.get("type").and_then(|v| v.as_str()),
        Some("error" | "extension_error")
    ) {
        append_session_error_activity(entries, val, ts);
        return;
    }

    let context = SessionActivityLineContext {
        val,
        session_path,
        line_number,
        ts,
    };
    match message
        .get("role")
        .and_then(JsonValue::as_str)
        .unwrap_or("")
    {
        "user" => append_user_activity(entries, message, &context, effects.operator_key),
        "assistant" => append_assistant_activity(entries, tool_calls, message, &context),
        "toolResult" | "tool_result" => append_tool_result_activity(
            entries,
            tool_calls,
            message,
            &context,
            effects.workspace_input_path,
        ),
        _ => {}
    }
}

fn append_user_activity(
    entries: &mut Vec<JsonValue>,
    message: &JsonValue,
    context: &SessionActivityLineContext<'_>,
    operator_key: fn(&str) -> String,
) {
    let text = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    if delivery::delivery_body(&text).is_some() {
        let mut entry = serde_json::json!({"type":"status", "status":text, "ts":context.ts});
        if let (Some(delivery), Some(fields)) = (delivery::parse(&text), entry.as_object_mut()) {
            fields.insert("delivery".into(), serde_json::json!(delivery));
        }
        entries.push(entry);
        return;
    }
    let text = super::attachments::attachment_prompt_display_text(&text).unwrap_or(text);
    if !text.is_empty() {
        entries.push(serde_json::json!({
            "type": "user-input",
            "operatorKey": operator_key(&text),
            "text": text,
            "ts": context.ts,
            "hydrateRef": session_activity_hydrate_ref(context.session_path, context.line_number, context.val.get("id").and_then(JsonValue::as_str), None, None),
        }));
    }
}

fn append_session_error_activity(entries: &mut Vec<JsonValue>, val: &JsonValue, ts: u64) {
    let message = error_message_from_value(val);
    if message.trim().is_empty() {
        return;
    }
    entries.push(serde_json::json!({
        "type": "status",
        "status": format!("error: {message}"),
        "ts": ts,
    }));
}

struct SessionActivityLineContext<'a> {
    val: &'a JsonValue,
    session_path: &'a Path,
    line_number: usize,
    ts: u64,
}

fn append_assistant_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    message: &JsonValue,
    context: &SessionActivityLineContext<'_>,
) {
    if let Some(error) = assistant_failure(message) {
        entries.push(
            serde_json::json!({ "type": "status", "status": format!("error: {error}"), "ts": context.ts }),
        );
    }
    let Some(blocks) = message.get("content").and_then(|v| v.as_array()) else {
        return;
    };
    for (block_index, block) in blocks.iter().enumerate() {
        append_assistant_activity_block(entries, tool_calls, block, block_index, context);
    }
}

fn append_assistant_activity_block(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    match block.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "thinking" => append_assistant_text_block(
            entries,
            "thinking",
            "thinking",
            block,
            block_index,
            context,
        ),
        "text" => append_assistant_text_block(entries, "text", "text", block, block_index, context),
        raw_type if is_tool_call_type(raw_type) => {
            append_tool_call_activity(entries, tool_calls, block, block_index, context)
        }
        _ => {}
    }
}

fn session_activity_hydrate_ref(
    session_path: &Path,
    line_number: usize,
    message_id: Option<&str>,
    block_index: Option<usize>,
    tool_use_id: Option<&str>,
) -> JsonValue {
    serde_json::to_value(PiRpcActivityHydrateRef {
        session_path: session_path.to_string_lossy().to_string(),
        line_number: Some(line_number),
        message_id: message_id.map(|id| id.to_string()),
        block_index,
        tool_use_id: tool_use_id.map(|id| id.to_string()),
    })
    .unwrap_or(JsonValue::Null)
}

fn append_assistant_text_block(
    entries: &mut Vec<JsonValue>,
    entry_type: &str,
    block_key: &str,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let delta = block_text(block, block_key);
    if delta.is_empty() {
        return;
    }
    let mut entry = serde_json::json!({
        "type": entry_type,
        "delta": delta,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            None,
        ),
    });
    if let Some(fields) = entry.as_object_mut().filter(|_| entry_type == "thinking") {
        fields.insert("complete".into(), JsonValue::Bool(true));
    }
    entries.push(entry);
}

fn append_tool_call_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &mut HashMap<String, (String, JsonValue)>,
    block: &JsonValue,
    block_index: usize,
    context: &SessionActivityLineContext<'_>,
) {
    let id = tool_call_block_id(block);
    let name = tool_call_block_name(block);
    let input = tool_call_block_input(block);
    if !id.is_empty() {
        tool_calls.insert(id.to_string(), (name.to_string(), input.clone()));
    }
    entries.push(serde_json::json!({
        "type": "tool-use",
        "id": id,
        "name": name,
        "input": input,
        "ts": context.ts,
        "hydrateRef": session_activity_hydrate_ref(
            context.session_path,
            context.line_number,
            context.val.get("id").and_then(|v| v.as_str()),
            Some(block_index),
            Some(id),
        ),
    }));
}

fn append_tool_result_activity(
    entries: &mut Vec<JsonValue>,
    tool_calls: &HashMap<String, (String, JsonValue)>,
    message: &JsonValue,
    context: &SessionActivityLineContext<'_>,
    workspace_input_path: fn(&JsonValue) -> Option<PathBuf>,
) {
    let is_error = message
        .get("isError")
        .and_then(JsonValue::as_bool)
        .unwrap_or(false);
    let content = message_content_text(message.get("content").unwrap_or(&JsonValue::Null));
    let content = if is_error {
        tool_failure_detail(&content)
    } else {
        content
    };
    let tool_call_id = message
        .get("toolCallId")
        .or_else(|| message.get("toolUseId"))
        .or_else(|| message.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("");
    let stored_tool = tool_calls.get(tool_call_id);
    let tool_name = session_activity_tool_name(message, stored_tool);
    let file_path = stored_tool.and_then(|(_, input)| {
        if tool_name.eq_ignore_ascii_case("read") {
            input_path_at(input, None)
        } else {
            workspace_input_path(input)
        }
    });
    let diff_payload =
        session_activity_diff_payload(message, stored_tool, &file_path, tool_call_id, tool_name);

    let mut fields = serde_json::Map::from_iter([
        ("type".into(), JsonValue::from("tool-result")),
        ("toolUseId".into(), JsonValue::from(tool_call_id)),
        ("toolName".into(), JsonValue::from(tool_name)),
        ("content".into(), JsonValue::from(content.as_str())),
        ("isError".into(), JsonValue::from(is_error)),
        ("ts".into(), JsonValue::from(context.ts)),
        (
            "hydrateRef".into(),
            session_activity_hydrate_ref(
                context.session_path,
                context.line_number,
                context.val.get("id").and_then(JsonValue::as_str),
                None,
                Some(tool_call_id),
            ),
        ),
    ]);
    if let Some(duration) = message
        .get("durationMs")
        .and_then(JsonValue::as_f64)
        .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 9_007_199_254_740_991.0)
    {
        fields.insert("durationMs".into(), serde_json::json!(duration));
        fields.insert(
            "durationBasis".into(),
            serde_json::json!("native-execution"),
        );
    }
    if let Some(path) = file_path {
        fields.insert("filePath".into(), serde_json::json!(path.to_string_lossy()));
        if tool_name.eq_ignore_ascii_case("read")
            && !is_error
            && message
                .get("content")
                .is_some_and(has_authoritative_read_text)
        {
            fields.insert("exactResultBytes".into(), serde_json::json!(content.len()));
        }
    }
    if let Some(payload) = diff_payload {
        fields.insert(
            "diffPayload".into(),
            serde_json::to_value(payload).unwrap_or(JsonValue::Null),
        );
    }
    if !is_error {
        if let Some(reads) = message
            .get("details")
            .and_then(super::inferred_reads::validated_inferred_reads)
        {
            fields.insert("inferredReads".into(), reads);
        }
    }
    entries.push(JsonValue::Object(fields));
}

fn has_authoritative_read_text(content: &JsonValue) -> bool {
    content.is_string()
        || content.as_array().is_some_and(|blocks| {
            !blocks.is_empty()
                && blocks.iter().all(|block| {
                    block.get("type").and_then(JsonValue::as_str) == Some("text")
                        && ["text", "content", "output"]
                            .iter()
                            .find_map(|key| block.get(key))
                            .is_some_and(JsonValue::is_string)
                })
        })
}

fn session_activity_tool_name<'a>(
    message: &'a JsonValue,
    stored_tool: Option<&'a (String, JsonValue)>,
) -> &'a str {
    message
        .get("toolName")
        .or_else(|| message.get("tool_name"))
        .or_else(|| message.get("name"))
        .and_then(|v| v.as_str())
        .or_else(|| stored_tool.map(|(name, _)| name.as_str()))
        .unwrap_or("tool")
}

fn session_activity_diff_payload(
    message: &JsonValue,
    stored_tool: Option<&(String, JsonValue)>,
    file_path: &Option<PathBuf>,
    tool_call_id: &str,
    tool_name: &str,
) -> Option<PiRpcDiffPayload> {
    let diff = message
        .get("details")
        .and_then(|details| details.get("diff"))
        .and_then(|value| value.as_str())?;
    stored_tool?;
    let path = file_path.as_ref()?;
    diff_payload_from_pi_tool_diff(tool_call_id, tool_name, &path.to_string_lossy(), diff).ok()
}

#[cfg(test)]
mod tests;
