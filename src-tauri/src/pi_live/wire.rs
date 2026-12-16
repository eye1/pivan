use crate::pi_protocol::{
    error_message_from_value, message_content_text, project_assistant_message, sanitize_diagnostic,
    text_mentions_provider_rate_limit_error, tool_call_block_input, tool_failure_detail,
    unknown_event_error_message_from_value,
};
use pivan_domain::pi_live::{
    connection_recovery::transient_connection_error, PiRpcEvent, PiRpcSkippedReason,
};
pub(super) fn text_mentions_context_overflow(text: &str) -> bool {
    let lower = text.to_ascii_lowercase();
    lower.contains("context_length_exceeded")
        || lower.contains("context overflow")
        || lower.contains("context window")
        || lower.contains("exceeds the context")
        || lower.contains("input exceeds")
}

pub(super) fn json_mentions_context_overflow(value: &serde_json::Value) -> bool {
    match value {
        serde_json::Value::String(text) => text_mentions_context_overflow(text),
        serde_json::Value::Array(items) => items.iter().any(json_mentions_context_overflow),
        serde_json::Value::Object(map) => map.values().any(json_mentions_context_overflow),
        _ => false,
    }
}

pub(crate) fn map_raw_event(raw: &str) -> PiRpcEvent {
    let record = jsonl_record_without_delimiter(raw);
    if record.is_empty() {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    }
    let val: serde_json::Value = match serde_json::from_str(record) {
        Ok(value) => value,
        Err(_) if is_malformed_streaming_toolcall_delta(record) => {
            return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
        }
        Err(_) => return map_json_parse_error(raw),
    };

    if let Some(response) = map_response_event(&val) {
        return response;
    }

    match val
        .get("type")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("")
    {
        "agent_start" => PiRpcEvent::AgentStart,
        "agent_end" => {
            let will_retry = val
                .get("willRetry")
                .and_then(serde_json::Value::as_bool)
                .unwrap_or(false);
            match val
                .get("messages")
                .and_then(serde_json::Value::as_array)
                .and_then(|messages| {
                    messages.iter().rev().find(|message| {
                        message.get("role").and_then(serde_json::Value::as_str) == Some("assistant")
                    })
                }) {
                Some(message) => PiRpcEvent::AssistantBoundary {
                    message: project_assistant_message(message),
                    will_retry,
                },
                None => PiRpcEvent::AgentEnd { will_retry },
            }
        }
        "agent_settled" => PiRpcEvent::AgentSettled {
            aborted: val.get("aborted").and_then(serde_json::Value::as_bool),
        },
        "turn_start" => PiRpcEvent::TurnStart,
        "turn_end"
            if val
                .pointer("/message/role")
                .and_then(serde_json::Value::as_str)
                == Some("assistant") =>
        {
            map_message_end_event(&val)
        }
        "turn_end" => PiRpcEvent::TurnEnd,
        "message_start" => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
        "message_update" => map_message_update_event(&val),
        "message_end" => map_message_end_event(&val),
        "bash_execution_update" => map_bash_execution_update_event(&val),
        "tool_execution_start" => map_tool_execution_start_event(&val),
        "tool_execution_update" => map_tool_execution_update_event(&val),
        "tool_execution_end" => map_tool_execution_end_event(&val),
        "queue_update" => map_queue_update_event(&val),
        "compaction_start" => map_compaction_start_event(&val),
        "compaction_end" => map_compaction_end_event(&val),
        "auto_retry_start"
        | "auto_retry_end"
        | "summarization_retry_scheduled"
        | "summarization_retry_attempt_start"
        | "summarization_retry_finished" => map_progress_event(&val),
        "extension_ui_request" => map_extension_ui_request_event(&val),
        "extension_error" => map_progress_event(&val),
        "error" => map_error_event(&val),
        "thinking_level_changed" => PiRpcEvent::Progress {
            event_type: "thinking_level_changed".into(),
            message: "Pi effective thinking changed".into(),
            transient_connection: false,
            attempt: None,
            max_attempts: None,
            delay_ms: None,
            will_retry: None,
        },
        "entry_appended" | "session_info_changed" => {
            PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
        }
        "response" => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
        _ => {
            if let Some(message) = unknown_event_error_message_from_value(&val) {
                return PiRpcEvent::Progress {
                    event_type: "diagnostic".to_string(),
                    message: sanitize_diagnostic(&message),
                    transient_connection: false,
                    attempt: None,
                    max_attempts: None,
                    delay_ms: None,
                    will_retry: None,
                };
            }
            PiRpcEvent::Progress {
                event_type: val
                    .get("type")
                    .and_then(serde_json::Value::as_str)
                    .unwrap_or("unknown")
                    .to_string(),
                message: "Unknown Pi RPC event ignored".to_string(),
                transient_connection: false,
                attempt: None,
                max_attempts: None,
                delay_ms: None,
                will_retry: None,
            }
        }
    }
}

pub(super) fn jsonl_record_without_delimiter(raw: &str) -> &str {
    let without_lf = raw.strip_suffix('\n').unwrap_or(raw);
    without_lf.strip_suffix('\r').unwrap_or(without_lf)
}

pub(super) fn map_json_parse_error(_raw: &str) -> PiRpcEvent {
    PiRpcEvent::Error {
        message: "Failed to parse JSONL record from Pi RPC".to_string(),
        is_context_overflow: false,
    }
}

pub(super) fn is_malformed_streaming_toolcall_delta(raw: &str) -> bool {
    raw.contains("\"message_update\"") && raw.contains("\"toolcall_delta\"")
}

pub(super) fn map_response_event(val: &serde_json::Value) -> Option<PiRpcEvent> {
    if val.get("type").and_then(|v| v.as_str()) != Some("response") {
        return None;
    }

    val.get("command")
        .and_then(|v| v.as_str())
        .map(|command| PiRpcEvent::Response {
            id: val.get("id").cloned(),
            command: command.to_string(),
            data: val.get("data").cloned().unwrap_or(serde_json::Value::Null),
            success: val
                .get("success")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            error: val.get("error").cloned(),
        })
}

pub(super) fn map_message_update_event(val: &serde_json::Value) -> PiRpcEvent {
    let Some(assistant_event) = val.get("assistantMessageEvent") else {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    };

    match assistant_event
        .get("type")
        .and_then(|v| v.as_str())
        .unwrap_or("")
    {
        "text_delta" => map_text_delta_event(assistant_event),
        "text_start" | "thinking_start" => PiRpcEvent::Progress {
            event_type: "model_output_start".to_string(),
            message: "Model output started".to_string(),
            transient_connection: false,
            attempt: None,
            max_attempts: None,
            delay_ms: None,
            will_retry: None,
        },
        "text_end" => PiRpcEvent::Progress {
            event_type: "model_output_end".into(),
            message: "Model output ended".into(),
            transient_connection: false,
            attempt: None,
            max_attempts: None,
            delay_ms: None,
            will_retry: None,
        },
        "thinking_delta" => map_thinking_delta_event(assistant_event),
        "thinking_end" => PiRpcEvent::ThinkingEnd,
        "toolcall_start" => map_toolcall_start_event(val, assistant_event),
        "toolcall_delta" => map_toolcall_delta_event(assistant_event),
        "toolcall_end" => map_toolcall_end_event(assistant_event),
        _ => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
    }
}

pub(super) fn map_text_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::TextDelta(delta)
    }
}

pub(super) fn map_thinking_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::ThinkingDelta(delta)
    }
}

pub(super) fn map_toolcall_start_event(
    val: &serde_json::Value,
    assistant_event: &serde_json::Value,
) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let direct_identity = assistant_event
        .get("id")
        .and_then(serde_json::Value::as_str)
        .zip(
            assistant_event
                .get("toolName")
                .and_then(serde_json::Value::as_str),
        )
        .filter(|(id, name)| !id.trim().is_empty() && !name.trim().is_empty());
    let (tool_call_id, tool_name) = direct_identity
        .map(|(id, name)| (id.to_string(), name.to_string()))
        .or_else(|| {
            message_tool_use_at_content_index(val, content_index).map(|block| {
                (
                    block
                        .get("id")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                    block
                        .get("name")
                        .and_then(|v| v.as_str())
                        .unwrap_or("")
                        .to_string(),
                )
            })
        })
        .unwrap_or_else(|| (String::new(), String::new()));

    PiRpcEvent::ToolCallStart {
        content_index,
        tool_name,
        tool_call_id,
    }
}

pub(super) fn map_toolcall_delta_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let delta = assistant_event
        .get("delta")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    if delta.is_empty() {
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
    } else {
        PiRpcEvent::ToolCallDelta {
            content_index,
            delta,
        }
    }
}

pub(super) fn map_toolcall_end_event(assistant_event: &serde_json::Value) -> PiRpcEvent {
    let content_index = message_update_content_index(assistant_event);
    let Some(tool_call) = assistant_event.get("toolCall") else {
        return PiRpcEvent::Skipped(PiRpcSkippedReason::Internal);
    };

    PiRpcEvent::ToolCallEnd {
        content_index,
        tool_call_id: tool_call
            .get("id")
            .and_then(|v| v.as_str())
            .unwrap_or("")
            .to_string(),
        tool_name: tool_call
            .get("name")
            .and_then(|v| v.as_str())
            .unwrap_or("tool")
            .to_string(),
        args_json: tool_call_block_input(tool_call).to_string(),
    }
}

pub(super) fn message_update_content_index(assistant_event: &serde_json::Value) -> usize {
    assistant_event
        .get("contentIndex")
        .and_then(|v| v.as_u64())
        .unwrap_or(0) as usize
}

pub(super) fn message_tool_use_at_content_index(
    val: &serde_json::Value,
    content_index: usize,
) -> Option<&serde_json::Value> {
    val.get("message")
        .and_then(|m| m.get("content"))
        .and_then(|c| c.as_array())
        .and_then(|blocks| blocks.get(content_index))
        .filter(|block| {
            matches!(
                block.get("type").and_then(serde_json::Value::as_str),
                Some("tool_use" | "toolCall")
            )
        })
}

pub(super) fn map_message_end_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::MessageEnd {
        message: val.get("message").map(project_assistant_message),
    }
}

pub(super) fn map_tool_execution_start_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::ToolUse {
        id: val
            .get("toolCallId")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        name: val
            .get("toolName")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("tool")
            .to_string(),
        input: val.get("args").cloned().unwrap_or_default(),
    }
}

pub(super) fn map_tool_execution_update_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::ToolExecutionUpdate {
        tool_use_id: val
            .get("toolCallId")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        name: val
            .get("toolName")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("tool")
            .to_string(),
        input: val.get("args").cloned().unwrap_or(serde_json::Value::Null),
        partial_result: val
            .get("partialResult")
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    }
}

pub(super) fn map_bash_execution_update_event(val: &serde_json::Value) -> PiRpcEvent {
    let id = val
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or("bash")
        .to_string();
    PiRpcEvent::ToolExecutionUpdate {
        tool_use_id: id,
        name: "bash".to_string(),
        input: serde_json::json!({ "source": "bash_execution_update" }),
        partial_result: val
            .get("partialResult")
            .or_else(|| val.get("output"))
            .or_else(|| val.get("delta"))
            .cloned()
            .unwrap_or(serde_json::Value::Null),
    }
}

pub(super) fn map_tool_execution_end_event(val: &serde_json::Value) -> PiRpcEvent {
    let is_error = val
        .get("isError")
        .and_then(serde_json::Value::as_bool)
        .unwrap_or(false);
    let content = message_content_text(
        val.pointer("/result/content")
            .unwrap_or(&serde_json::Value::Null),
    );
    PiRpcEvent::ToolResult {
        duration_ms: val
            .get("durationMs")
            .and_then(serde_json::Value::as_f64)
            .filter(|n| n.is_finite() && *n >= 0.0 && *n <= 9_007_199_254_740_991.0),
        tool_use_id: val
            .get("toolCallId")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("")
            .to_string(),
        content: if is_error {
            tool_failure_detail(&content)
        } else {
            content
        },
        is_error,
        details: val
            .get("result")
            .and_then(|result| result.get("details"))
            .cloned(),
    }
}

pub(super) fn map_queue_update_event(val: &serde_json::Value) -> PiRpcEvent {
    let count = |canonical: &str, aliases: &[&str], numeric: &str| {
        val[canonical]
            .as_array()
            .filter(|items| items.iter().all(serde_json::Value::is_string))
            .map(Vec::len)
            .or_else(|| {
                aliases
                    .iter()
                    .find_map(|key| val[*key].as_array().map(Vec::len))
            })
            .or_else(|| val[numeric].as_u64().and_then(|n| usize::try_from(n).ok()))
    };
    match (
        count("steering", &["steeringQueue"], "steeringCount"),
        count("followUp", &["followUpQueue", "followUps"], "followUpCount"),
    ) {
        (Some(steering_count), Some(follow_up_count)) => PiRpcEvent::QueueUpdate {
            steering_count,
            follow_up_count,
        },
        _ => PiRpcEvent::Skipped(PiRpcSkippedReason::Internal),
    }
}

pub(super) fn map_progress_event(val: &serde_json::Value) -> PiRpcEvent {
    let event_type = if val.get("type").and_then(serde_json::Value::as_str)
        == Some("auto_retry_end")
        && val.get("success").and_then(serde_json::Value::as_bool) == Some(false)
    {
        "auto_retry_failed".to_string()
    } else {
        val.get("type")
            .and_then(serde_json::Value::as_str)
            .unwrap_or("progress")
            .to_string()
    };
    let message = val
        .get("errorMessage")
        .or_else(|| val.get("finalError"))
        .or_else(|| val.get("message"))
        .and_then(|v| v.as_str())
        .or_else(|| val.get("reason").and_then(|v| v.as_str()))
        .or_else(|| {
            val.get("error").and_then(|error| {
                error
                    .get("message")
                    .and_then(|v| v.as_str())
                    .or_else(|| error.as_str())
            })
        })
        .unwrap_or(event_type.as_str())
        .to_string();
    let transient_connection = matches!(
        val.get("type").and_then(serde_json::Value::as_str),
        Some("auto_retry_start" | "auto_retry_end")
    ) && transient_connection_error(&message);
    PiRpcEvent::Progress {
        event_type,
        message: sanitize_diagnostic(&message),
        transient_connection,
        attempt: val
            .get("attempt")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize),
        max_attempts: val
            .get("maxAttempts")
            .and_then(|v| v.as_u64())
            .map(|v| v as usize),
        delay_ms: val.get("delayMs").and_then(|v| v.as_u64()),
        will_retry: val.get("willRetry").and_then(|v| v.as_bool()),
    }
}

pub(super) fn map_extension_ui_request_event(val: &serde_json::Value) -> PiRpcEvent {
    let method = val
        .get("method")
        .and_then(serde_json::Value::as_str)
        .unwrap_or("notify")
        .to_string();
    match method.as_str() {
        "select" => PiRpcEvent::Question {
            id: val
                .get("id")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string(),
            method,
            title: val
                .get("title")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.to_string()),
            options: val
                .get("options")
                .and_then(serde_json::Value::as_array)
                .map(|arr| {
                    arr.iter()
                        .filter_map(|v| v.as_str().map(|s| s.to_string()))
                        .collect()
                }),
            message: None,
        },
        "confirm" => PiRpcEvent::Question {
            id: val
                .get("id")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string(),
            method,
            title: None,
            options: None,
            message: val
                .get("message")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.to_string()),
        },
        "input" | "editor" => PiRpcEvent::Question {
            id: val
                .get("id")
                .and_then(serde_json::Value::as_str)
                .unwrap_or("")
                .to_string(),
            method,
            title: None,
            options: None,
            message: val
                .get("placeholder")
                .and_then(serde_json::Value::as_str)
                .map(|s| s.to_string()),
        },
        "notify" if val.get("notifyType").and_then(serde_json::Value::as_str) == Some("error") => {
            map_progress_event(val)
        }
        _ => PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget),
    }
}

pub(super) fn map_compaction_start_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::CompactionStart {
        reason: val
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("manual")
            .to_string(),
    }
}

pub(super) fn map_compaction_end_event(val: &serde_json::Value) -> PiRpcEvent {
    PiRpcEvent::CompactionEnd {
        reason: val
            .get("reason")
            .and_then(|v| v.as_str())
            .unwrap_or("manual")
            .to_string(),
        result: val.get("result").cloned(),
        aborted: val
            .get("aborted")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        will_retry: val
            .get("willRetry")
            .and_then(|v| v.as_bool())
            .unwrap_or(false),
        error_message: val
            .get("errorMessage")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string()),
    }
}

pub(super) fn map_error_event(val: &serde_json::Value) -> PiRpcEvent {
    let error_value = val.get("error");
    let message = error_message_from_value(val);

    PiRpcEvent::Error {
        is_context_overflow: text_mentions_context_overflow(&message)
            || error_value.is_some_and(json_mentions_context_overflow),
        message,
    }
}

pub(super) fn terminal_error_message_from_stderr_line(line: &str) -> Option<String> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    (lower.starts_with("error:")
        || lower.starts_with("codex error:")
        || lower.contains(" codex error:")
        || lower.contains("websocket error")
        || lower.contains("invalid prompt")
        || lower.contains("usage policy")
        || lower.contains("usage limit")
        || lower.contains("servers are currently overloaded")
        || lower.contains("retry failed after")
        || lower.contains("insufficient balance")
        || lower.contains("insufficient_balance")
        || lower.contains("402 insufficient")
        || lower.contains("402: insufficient")
        || text_mentions_provider_rate_limit_error(trimmed))
    .then(|| sanitize_diagnostic(trimmed))
}

pub(super) fn is_skipped_event(event: &PiRpcEvent) -> bool {
    matches!(
        event,
        PiRpcEvent::Skipped(PiRpcSkippedReason::Internal)
            | PiRpcEvent::Skipped(PiRpcSkippedReason::FireAndForget)
    )
}
