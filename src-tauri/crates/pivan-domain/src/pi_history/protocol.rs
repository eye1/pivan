use super::redaction::sanitize_diagnostic;
use serde_json::Value as JsonValue;
use std::path::PathBuf;

fn non_empty_string(value: &serde_json::Value) -> Option<String> {
    value
        .as_str()
        .map(str::trim)
        .filter(|message| !message.is_empty())
        .map(ToString::to_string)
}

fn code_string_from_value(value: &serde_json::Value) -> Option<String> {
    if let Some(code) = value.as_i64() {
        return Some(code.to_string());
    }
    if let Some(code) = value.as_u64() {
        return Some(code.to_string());
    }
    non_empty_string(value)
}

fn provider_raw_detail_from_error_like(value: &serde_json::Value) -> Option<String> {
    value
        .get("metadata")
        .and_then(|metadata| metadata.get("raw"))
        .and_then(non_empty_string)
        .or_else(|| value.get("raw").and_then(non_empty_string))
}

pub fn text_mentions_provider_rate_limit_error(message: &str) -> bool {
    let lower = message.to_ascii_lowercase();
    lower.contains("provider returned error")
        || lower.contains("rate-limited")
        || lower.contains("rate limited")
        || lower.contains("rate limit")
        || lower.contains("upstream_provider_shared_pool")
        || lower.contains("limit_source")
        || lower.contains("code 429")
        || lower.contains("status 429")
        || lower.contains("429:")
}

fn truncate_error_detail(message: String) -> String {
    sanitize_diagnostic(&message)
}

pub fn assistant_failure(message: &JsonValue) -> Option<String> {
    (message.get("role").and_then(JsonValue::as_str) == Some("assistant")
        && message.get("stopReason").and_then(JsonValue::as_str) == Some("error"))
    .then(|| error_message_from_value(message))
}

fn compose_provider_error_message(
    base: &str,
    code: Option<&str>,
    raw_detail: Option<&str>,
) -> String {
    let mut message = base.trim().to_string();
    if let Some(code) = code.filter(|code| !code.trim().is_empty()) {
        if !message
            .to_ascii_lowercase()
            .contains(&code.to_ascii_lowercase())
        {
            message.push_str(&format!(" (code {code})"));
        }
    }
    if let Some(raw_detail) = raw_detail.filter(|raw| !raw.trim().is_empty()) {
        if raw_detail.trim() != base.trim() {
            message.push_str(": ");
            message.push_str(raw_detail.trim());
        }
    }
    truncate_error_detail(message)
}

fn message_from_error_like(value: &serde_json::Value) -> Option<String> {
    if let Some(message) = non_empty_string(value) {
        return Some(sanitize_diagnostic(&message));
    }
    let base_message = value
        .get("message")
        .and_then(non_empty_string)
        .or_else(|| value.get("errorMessage").and_then(non_empty_string));
    let code = value.get("code").and_then(code_string_from_value);
    let raw_detail = provider_raw_detail_from_error_like(value);
    let has_provider_signal = base_message
        .as_deref()
        .is_some_and(text_mentions_provider_rate_limit_error)
        || code.as_deref() == Some("429")
        || raw_detail
            .as_deref()
            .is_some_and(text_mentions_provider_rate_limit_error);

    if let Some(message) = base_message {
        if has_provider_signal {
            return Some(compose_provider_error_message(
                &message,
                code.as_deref(),
                raw_detail.as_deref(),
            ));
        }
        return Some(sanitize_diagnostic(&message));
    }

    if has_provider_signal || value.is_object() {
        let fallback = code
            .as_deref()
            .map(|code| format!("Provider error {code}"))
            .unwrap_or_else(|| "Provider error".to_string());
        return Some(compose_provider_error_message(
            &fallback,
            None,
            raw_detail.as_deref(),
        ));
    }

    None
}

fn error_message_candidate_from_value(val: &serde_json::Value) -> Option<String> {
    val.get("error")
        .and_then(message_from_error_like)
        .or_else(|| val.get("errorMessage").and_then(non_empty_string))
        .or_else(|| val.get("message").and_then(non_empty_string))
        .or_else(|| {
            let data = val.get("data")?;
            data.get("error")
                .and_then(message_from_error_like)
                .or_else(|| data.get("errorMessage").and_then(non_empty_string))
                .or_else(|| data.get("message").and_then(non_empty_string))
        })
}

pub fn unknown_event_error_message_from_value(val: &serde_json::Value) -> Option<String> {
    val.get("error")
        .and_then(message_from_error_like)
        .or_else(|| val.get("errorMessage").and_then(non_empty_string))
        .or_else(|| {
            let data = val.get("data")?;
            data.get("error")
                .and_then(message_from_error_like)
                .or_else(|| data.get("errorMessage").and_then(non_empty_string))
        })
        .or_else(|| {
            std::iter::once(val)
                .chain(val.get("data"))
                .any(|value| {
                    value
                        .get("error")
                        .is_some_and(|error| !error.is_null() && error != false)
                        || value.get("errorMessage").is_some()
                })
                .then(|| "Pi reported a failure without details".to_string())
        })
}

pub fn tool_failure_detail(content: &str) -> String {
    if content.trim().is_empty() {
        "Pi tool failed without details".to_string()
    } else {
        sanitize_diagnostic(content)
    }
}

pub fn error_message_from_value(val: &serde_json::Value) -> String {
    sanitize_diagnostic(
        &error_message_candidate_from_value(val)
            .unwrap_or_else(|| "Pi reported a failure without details".to_string()),
    )
}

pub fn input_path_at(input: &serde_json::Value, cwd: Option<&std::path::Path>) -> Option<PathBuf> {
    let path = PathBuf::from(
        input
            .get("path")
            .or_else(|| input.get("file_path"))?
            .as_str()?,
    );
    Some(if path.is_absolute() {
        path
    } else if let Some(cwd) = cwd.filter(|cwd| cwd.is_absolute()) {
        cwd.join(path)
    } else {
        path
    })
}

pub fn message_content_text(content: &JsonValue) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| text_like_value(block, &["text", "content", "output"]))
                .collect::<Vec<_>>()
                .join("\n")
        })
        .unwrap_or_default()
}

fn text_like_value(value: &JsonValue, keys: &[&str]) -> Option<String> {
    keys.iter().find_map(|key| match value.get(*key) {
        Some(JsonValue::String(text)) => Some(text.to_string()),
        Some(other) if other.is_number() || other.is_boolean() => Some(other.to_string()),
        _ => None,
    })
}

pub fn block_text(block: &JsonValue, key: &str) -> String {
    let aliases: &[&str] = match key {
        "text" => &["text", "content"],
        "thinking" => &["thinking", "text", "content"],
        _ => &[key],
    };
    text_like_value(block, aliases).unwrap_or_default()
}

pub fn is_tool_call_type(raw_type: &str) -> bool {
    matches!(raw_type, "toolCall" | "tool_use" | "tool-call")
}

pub fn is_tool_call_block(block: &JsonValue) -> bool {
    block
        .get("type")
        .and_then(|v| v.as_str())
        .is_some_and(is_tool_call_type)
}

pub fn tool_call_block_id(block: &JsonValue) -> &str {
    block
        .get("id")
        .or_else(|| block.get("toolCallId"))
        .or_else(|| block.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

pub fn tool_call_block_name(block: &JsonValue) -> &str {
    block
        .get("name")
        .or_else(|| block.get("toolName"))
        .or_else(|| block.get("tool_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("tool")
}

pub fn tool_call_block_input(block: &JsonValue) -> JsonValue {
    block
        .get("arguments")
        .or_else(|| block.get("input"))
        .cloned()
        .unwrap_or(JsonValue::Null)
}

#[cfg(test)]
mod tests;
