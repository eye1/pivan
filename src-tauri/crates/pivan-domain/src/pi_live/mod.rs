//! Normalized live Pi facts and bounded tool-argument accumulation. No wire I/O.
pub mod call_statistics;
pub mod measurement;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum CommandIntent {
    Continue,
    Abort,
    ChangeSession,
}
#[derive(Debug, PartialEq, Eq)]
pub enum PiRpcSkippedReason {
    Internal,
    FireAndForget,
}

#[derive(Debug)]
pub enum PiRpcEvent {
    TextDelta(String),
    ThinkingDelta(String),
    ThinkingEnd,
    MessageEnd {
        message: Option<serde_json::Value>,
    },
    AssistantBoundary {
        message: serde_json::Value,
        will_retry: bool,
    },
    ToolUse {
        id: String,
        name: String,
        input: serde_json::Value,
    },
    ToolResult {
        tool_use_id: String,
        content: String,
        is_error: bool,
        details: Option<serde_json::Value>,
        duration_ms: Option<f64>,
    },
    ToolCallStart {
        content_index: usize,
        tool_name: String,
        tool_call_id: String,
    },
    ToolCallDelta {
        content_index: usize,
        delta: String,
    },
    ToolCallEnd {
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        args_json: String,
    },
    Question {
        id: String,
        method: String,
        title: Option<String>,
        options: Option<Vec<String>>,
        message: Option<String>,
    },
    AgentStart,
    AgentEnd {
        will_retry: bool,
    },
    AgentSettled {
        aborted: Option<bool>,
    },
    TurnStart,
    TurnEnd,
    QueueUpdate {
        steering_count: usize,
        follow_up_count: usize,
    },
    ToolExecutionUpdate {
        tool_use_id: String,
        name: String,
        input: serde_json::Value,
        partial_result: serde_json::Value,
    },
    Progress {
        event_type: String,
        message: String,
        attempt: Option<usize>,
        max_attempts: Option<usize>,
        delay_ms: Option<u64>,
        will_retry: Option<bool>,
    },
    Response {
        id: Option<serde_json::Value>,
        command: String,
        data: serde_json::Value,
        success: bool,
        error: Option<serde_json::Value>,
    },
    CompactionStart {
        reason: String,
    },
    CompactionEnd {
        reason: String,
        result: Option<serde_json::Value>,
        aborted: bool,
        will_retry: bool,
        error_message: Option<String>,
    },
    Error {
        message: String,
        is_context_overflow: bool,
    },
    Skipped(PiRpcSkippedReason),
}

pub fn streaming_tool_call_update_id(tool_call_id: &str, content_index: usize) -> String {
    if tool_call_id.is_empty() {
        format!("streaming-toolcall-{content_index}")
    } else {
        tool_call_id.to_string()
    }
}

pub fn final_tool_call_args_and_name(
    accumulated: Option<ToolCallAccumulatorEntry>,
    tool_name: &str,
    args_json: &str,
) -> (String, String) {
    let accumulated = accumulated.unwrap_or_default();
    let acc_json = accumulated.args_json;
    let acc_name = accumulated.tool_name;
    let final_args_available = !args_json.is_empty() && args_json != "{}";
    let final_name_available = !tool_name.is_empty() && tool_name != "tool";

    let args = if final_args_available {
        args_json.to_string()
    } else {
        acc_json
    };
    let name = if final_name_available {
        tool_name.to_string()
    } else {
        acc_name
    };
    (args, name)
}

pub const TOOL_CALL_STREAM_EMIT_MIN_BYTES: usize = 256;

#[derive(Default)]
pub struct ToolCallAccumulatorEntry {
    pub args_json: String,
    pub tool_name: String,
    pub tool_call_id: String,
    pub last_emitted_len: Option<usize>,
}

impl ToolCallAccumulatorEntry {
    pub fn append_delta(&mut self, delta: &str) -> bool {
        self.args_json.push_str(delta);
        let current_len = self.args_json.len();
        let should_emit = self.last_emitted_len.is_none_or(|last_len| {
            current_len.saturating_sub(last_len) >= TOOL_CALL_STREAM_EMIT_MIN_BYTES
        });
        if should_emit {
            self.last_emitted_len = Some(current_len);
        }
        should_emit
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accumulation_uses_bytes_and_keeps_authoritative_final_arguments() {
        let mut entry = ToolCallAccumulatorEntry {
            tool_name: "draft".into(),
            ..Default::default()
        };
        assert!(entry.append_delta("{"));
        assert!(!entry.append_delta(&"λ".repeat(127)));
        assert!(entry.append_delta("λ"));
        assert_eq!(entry.args_json.len(), 257);
        assert_eq!(
            final_tool_call_args_and_name(Some(entry), "bash", "{\"final\":true}"),
            ("{\"final\":true}".into(), "bash".into())
        );
    }

    #[test]
    fn empty_final_fields_retain_accumulated_arguments_and_identity() {
        let entry = ToolCallAccumulatorEntry {
            args_json: "partial".into(),
            tool_name: "read".into(),
            ..Default::default()
        };
        assert_eq!(
            final_tool_call_args_and_name(Some(entry), "tool", "{}"),
            ("partial".into(), "read".into())
        );
        assert_eq!(streaming_tool_call_update_id("", 3), "streaming-toolcall-3");
        assert_eq!(streaming_tool_call_update_id("correlated", 3), "correlated");
    }
}
