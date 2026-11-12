//! Shared native Pi wire interpretation; no event emission or process ownership.
use crate::workspace_ops::current_workspace_root;
use serde_json::Value as JsonValue;
use std::path::PathBuf;
pub(crate) fn non_empty_string(value: &serde_json::Value) -> Option<String> {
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

pub(crate) fn text_mentions_provider_rate_limit_error(message: &str) -> bool {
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

fn diagnostic_name_char(ch: char) -> bool {
    ch.is_alphanumeric() || matches!(ch, '_' | '-')
}

fn diagnostic_horizontal_space(ch: char) -> bool {
    matches!(ch, ' ' | '\t')
}

fn diagnostic_marker_at(chars: &[char], index: usize, marker: &str) -> bool {
    chars.get(index..index + marker.len()).is_some_and(|slice| {
        slice
            .iter()
            .zip(marker.bytes())
            .all(|(ch, byte)| ch.eq_ignore_ascii_case(&(byte as char)))
    })
}

// Quoted values support backslash escapes; an unclosed quote is uncertain to LF/end.
fn mask_diagnostic_value(chars: &[char], start: usize, header: bool) -> (usize, String) {
    if chars
        .get(start..start + 10)
        .is_some_and(|slice| slice.iter().copied().eq("[redacted]".chars()))
        && chars.get(start + 10).is_none_or(|ch| {
            ch.is_whitespace()
                || matches!(
                    ch,
                    ',' | ';' | '{' | '}' | '(' | ')' | '[' | ']' | '"' | '\''
                )
        })
    {
        return (start + 10, "[redacted]".into());
    }
    // Non-string structured values are uncertain; never expose their inner fragments.
    if chars
        .get(start)
        .is_some_and(|ch| matches!(ch, '[' | '(' | '{'))
    {
        let end = chars[start..]
            .iter()
            .position(|ch| *ch == '\n')
            .map_or(chars.len(), |offset| start + offset);
        return (end, "[redacted]".into());
    }
    if let Some(&quote @ ('\'' | '"')) = chars.get(start) {
        let mut end = start + 1;
        while end < chars.len() && chars[end] != '\n' {
            if chars[end] == quote {
                let masked = if end == start + 1 {
                    format!("{quote}{quote}")
                } else {
                    format!("{quote}[redacted]{quote}")
                };
                return (end + 1, masked);
            }
            if chars[end] == '\\' && end + 1 < chars.len() && chars[end + 1] != '\n' {
                end += 1;
            }
            end += 1;
        }
        return (end, format!("{quote}[redacted]"));
    }
    let mut end = start;
    while end < chars.len() {
        let ch = chars[end];
        let terminator = if header {
            matches!(ch, '\n' | ',' | ';' | '{' | '}')
        } else {
            ch.is_whitespace()
                || matches!(
                    ch,
                    ',' | ';' | '{' | '}' | '(' | ')' | '[' | ']' | '"' | '\''
                )
        };
        if terminator {
            break;
        }
        end += 1;
    }
    (
        end,
        if end > start {
            "[redacted]".into()
        } else {
            String::new()
        },
    )
}

fn redact_diagnostic_values(text: &str) -> String {
    let chars: Vec<char> = text.chars().collect();
    let mut result = String::new();
    let mut index = 0;
    while index < chars.len() {
        if index == 0 || !diagnostic_name_char(chars[index - 1]) {
            let mut value_start = index;
            let mut header = false;
            let field = [
                "authorization",
                "api_key",
                "api-key",
                "apikey",
                "access_token",
                "refresh_token",
                "token",
                "password",
                "secret",
            ]
            .into_iter()
            .find(|name| {
                diagnostic_marker_at(&chars, index, name)
                    && !chars
                        .get(index + name.len())
                        .is_some_and(|ch| diagnostic_name_char(*ch))
            });
            if let Some(field) = field {
                let mut cursor = index + field.len();
                if chars.get(cursor).is_some_and(|ch| matches!(ch, '"' | '\'')) {
                    cursor += 1;
                }
                while chars
                    .get(cursor)
                    .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                {
                    cursor += 1;
                }
                if chars.get(cursor).is_some_and(|ch| matches!(ch, ':' | '=')) {
                    cursor += 1;
                    while chars
                        .get(cursor)
                        .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                    {
                        cursor += 1;
                    }
                    value_start = cursor;
                    header = field == "authorization";
                    if header
                        && diagnostic_marker_at(&chars, cursor, "bearer")
                        && chars
                            .get(cursor + 6)
                            .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                    {
                        cursor += 6;
                        while chars
                            .get(cursor)
                            .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                        {
                            cursor += 1;
                        }
                        value_start = cursor;
                        header = false;
                    }
                }
            }
            if value_start == index
                && diagnostic_marker_at(&chars, index, "bearer")
                && chars
                    .get(index + 6)
                    .is_some_and(|ch| diagnostic_horizontal_space(*ch))
            {
                value_start = index + 6;
                while chars
                    .get(value_start)
                    .is_some_and(|ch| diagnostic_horizontal_space(*ch))
                {
                    value_start += 1;
                }
            }
            if value_start != index {
                let (end, masked) = mask_diagnostic_value(&chars, value_start, header);
                if end > value_start {
                    result.extend(chars[index..value_start].iter());
                    result.push_str(&masked);
                    index = end;
                    continue;
                }
            } else if ["sk-", "ghp_", "github_pat_"].into_iter().any(|prefix| {
                diagnostic_marker_at(&chars, index, prefix)
                    && chars
                        .get(index + prefix.len())
                        .is_some_and(|ch| diagnostic_name_char(*ch))
            }) {
                let (end, _) = mask_diagnostic_value(&chars, index, false);
                result.push_str("[redacted]");
                index = end;
                continue;
            }
        }
        result.push(chars[index]);
        index += 1;
    }
    result
}

/// Only diagnostic text crosses this boundary, never arbitrary provider metadata.
pub(crate) fn sanitize_diagnostic(message: &str) -> String {
    let mut clean = String::new();
    let mut escape = false;
    for ch in message.chars().take(8192) {
        if ch == '\u{1b}' {
            escape = true;
            continue;
        }
        if escape {
            if ch.is_ascii_alphabetic() {
                escape = false;
            }
            continue;
        }
        if !ch.is_control() || ch == '\n' || ch == '\t' {
            clean.push(ch);
        }
    }
    let clean = redact_diagnostic_values(&clean);
    let truncated: String = clean.chars().take(600).collect();
    if clean.chars().count() > 600 {
        format!("{truncated}…")
    } else {
        truncated
    }
}

fn truncate_error_detail(message: String) -> String {
    sanitize_diagnostic(&message)
}

pub(crate) fn assistant_failure(message: &JsonValue) -> Option<String> {
    (message["role"] == "assistant" && message["stopReason"] == "error")
        .then(|| error_message_from_value(message))
}

pub(crate) fn project_assistant_message(message: &JsonValue) -> JsonValue {
    if message["role"] != "assistant" {
        return message.clone();
    }
    let mut projected = serde_json::json!({
        "role": "assistant", "content": message["content"],
        "timestamp": message["timestamp"], "stopReason": message["stopReason"],
        "id": message["id"], "responseId": message["responseId"],
    });
    if let Some(error) = assistant_failure(message) {
        projected["errorMessage"] = error.into();
    }
    projected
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

pub(crate) fn unknown_event_error_message_from_value(val: &serde_json::Value) -> Option<String> {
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
            [val, &val["data"]]
                .iter()
                .any(|value| {
                    value
                        .get("error")
                        .is_some_and(|error| !error.is_null() && error != false)
                        || value.get("errorMessage").is_some()
                })
                .then(|| "Pi reported a failure without details".to_string())
        })
}

pub(crate) fn tool_failure_detail(content: &str) -> String {
    if content.trim().is_empty() {
        "Pi tool failed without details".to_string()
    } else {
        sanitize_diagnostic(content)
    }
}

pub(crate) fn error_message_from_value(val: &serde_json::Value) -> String {
    sanitize_diagnostic(
        &error_message_candidate_from_value(val)
            .unwrap_or_else(|| "Pi reported a failure without details".to_string()),
    )
}

pub(crate) fn input_path(input: &serde_json::Value) -> Option<PathBuf> {
    let path = input_path_at(input, None)?;
    if path.is_absolute() {
        Some(path)
    } else {
        current_workspace_root().ok().map(|root| root.join(path))
    }
}

/// A historical or live read uses its originating cwd, never today's selection.
/// Without provenance, retain the relative spelling rather than guess a root.
pub(crate) fn input_path_at(
    input: &serde_json::Value,
    cwd: Option<&std::path::Path>,
) -> Option<PathBuf> {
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

pub(crate) fn message_content_text(content: &JsonValue) -> String {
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

pub(crate) fn block_text(block: &JsonValue, key: &str) -> String {
    let aliases: &[&str] = match key {
        "text" => &["text", "content"],
        "thinking" => &["thinking", "text", "content"],
        _ => &[key],
    };
    text_like_value(block, aliases).unwrap_or_default()
}

pub(crate) fn is_tool_call_type(raw_type: &str) -> bool {
    matches!(raw_type, "toolCall" | "tool_use" | "tool-call")
}

pub(crate) fn is_tool_call_block(block: &JsonValue) -> bool {
    block
        .get("type")
        .and_then(|v| v.as_str())
        .is_some_and(is_tool_call_type)
}

pub(crate) fn tool_call_block_id(block: &JsonValue) -> &str {
    block
        .get("id")
        .or_else(|| block.get("toolCallId"))
        .or_else(|| block.get("tool_use_id"))
        .and_then(|v| v.as_str())
        .unwrap_or("")
}

pub(crate) fn tool_call_block_name(block: &JsonValue) -> &str {
    block
        .get("name")
        .or_else(|| block.get("toolName"))
        .or_else(|| block.get("tool_name"))
        .and_then(|v| v.as_str())
        .unwrap_or("tool")
}

pub(crate) fn tool_call_block_input(block: &JsonValue) -> JsonValue {
    block
        .get("arguments")
        .or_else(|| block.get("input"))
        .cloned()
        .unwrap_or(JsonValue::Null)
}
