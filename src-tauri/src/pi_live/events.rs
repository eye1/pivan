use crate::pi_protocol::input_path;
use crate::pi_rpc_diff::file_edit_payload;
use pivan_domain::pi_history::diff::diff_payload_from_pi_tool_diff;
use pivan_domain::pi_history::diff::PiRpcDiffPayload;
use pivan_domain::pi_history::protocol::{error_message_from_value, input_path_at};
use pivan_domain::pi_history::redaction::sanitize_diagnostic;
use pivan_domain::pi_live::{
    final_tool_call_args_and_name, streaming_tool_call_update_id, PiRpcEvent,
    ToolCallAccumulatorEntry,
};
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, fs, path::PathBuf};
use tauri::{AppHandle, Emitter, Runtime};
#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PiRpcEventPayload {
    pub(crate) session_id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) recovery_sequence: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) measurement: Option<pivan_domain::pi_live::measurement::Snapshot>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) cockpit_session_id: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) delta: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) input: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) tool_use_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) content: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) is_error: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) duration_ms: Option<f64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) origin: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) inferred_reads: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) method: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) title: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) options: Option<Vec<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) reason: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) aborted: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) will_retry: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error_message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) is_context_overflow: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) status: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) data: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) success: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) response_id: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) error: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) event_type: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) partial_result: Option<serde_json::Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) steering_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) follow_up_count: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) attempt: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) max_attempts: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) delay_ms: Option<u64>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) transient_connection: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) file_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) diff_payload: Option<PiRpcDiffPayload>,
}

pub(super) fn emit_event<R: Runtime>(app: &AppHandle<R>, event: &str, payload: PiRpcEventPayload) {
    if app.emit(event, payload).is_err() {
        eprintln!("[pi-rpc] Could not emit live session event");
    }
}

#[derive(Debug, Clone)]
pub(super) struct PendingFileEdit {
    pub(super) tool_call_id: String,
    pub(super) tool_name: String,
    pub(super) path: PathBuf,
    pub(super) before: Option<String>,
    pub(super) input: serde_json::Value,
}

pub(super) fn pending_file_edit(
    tool_call_id: &str,
    tool_name: &str,
    input: &serde_json::Value,
) -> Option<PendingFileEdit> {
    if tool_name != "edit" && tool_name != "write" {
        return None;
    }
    let path = input_path(input)?;
    let before = fs::read_to_string(&path).ok();
    Some(PendingFileEdit {
        tool_call_id: tool_call_id.to_string(),
        tool_name: tool_name.to_string(),
        path,
        before,
        input: input.clone(),
    })
}

pub(super) fn pending_file_edit_from_args_json(
    tool_call_id: &str,
    tool_name: &str,
    args_json: &str,
) -> Option<PendingFileEdit> {
    let input = serde_json::from_str::<serde_json::Value>(args_json).ok()?;
    pending_file_edit(tool_call_id, tool_name, &input)
}

pub(super) fn finalized_edit_diff_payload(
    pending: PendingFileEdit,
    details: Option<&serde_json::Value>,
) -> Result<PiRpcDiffPayload, String> {
    if pending.tool_name == "edit" {
        let diff = details
            .and_then(|value| value.get("diff"))
            .and_then(|value| value.as_str())
            .ok_or_else(|| "Pi edit result did not include details.diff".to_string())?;
        return diff_payload_from_pi_tool_diff(
            &pending.tool_call_id,
            &pending.tool_name,
            &pending.path.to_string_lossy(),
            diff,
        );
    }
    finalize_pending_file_edit(pending)
}

pub(super) fn finalize_pending_file_edit(
    pending: PendingFileEdit,
) -> Result<PiRpcDiffPayload, String> {
    let current_text = if pending.tool_name == "write" {
        None
    } else {
        fs::read_to_string(&pending.path).ok()
    };
    file_edit_payload(
        &pending.tool_call_id,
        &pending.tool_name,
        &pending.path.to_string_lossy(),
        pending.before.as_deref(),
        &pending.input,
        current_text,
    )
}

pub(super) type ToolCallAccumulator = HashMap<usize, ToolCallAccumulatorEntry>;
pub(super) type PendingFileEditMap = HashMap<String, PendingFileEdit>;

pub(super) struct EventLoopEmitter<R: Runtime> {
    pub(super) recovery: super::recovery::Shared,
    pub(super) app: AppHandle<R>,
    pub(super) sid: String,
    pub(super) numeric_id: u32,
    pub(super) read_cwd: Option<std::path::PathBuf>,
    saved_counts:
        std::sync::Arc<std::sync::Mutex<crate::pi_history::compactions::SavedSessionCounts>>,
}

impl<R: Runtime> Clone for EventLoopEmitter<R> {
    fn clone(&self) -> Self {
        Self {
            recovery: self.recovery.clone(),
            app: self.app.clone(),
            sid: self.sid.clone(),
            numeric_id: self.numeric_id,
            read_cwd: self.read_cwd.clone(),
            saved_counts: self.saved_counts.clone(),
        }
    }
}

impl<R: Runtime> EventLoopEmitter<R> {
    pub(super) fn new(app: AppHandle<R>, sid: String, numeric_id: u32) -> Self {
        Self {
            recovery: Default::default(),
            app,
            sid,
            numeric_id,
            read_cwd: None,
            saved_counts: Default::default(),
        }
    }

    pub(super) fn session_payload(&self) -> PiRpcEventPayload {
        PiRpcEventPayload {
            session_id: self.sid.clone(),
            ..Default::default()
        }
    }

    pub(super) fn emit_status(&self, status: &str) {
        self.emit(
            "pi-rpc:status",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                status: Some(status.into()),
                ..Default::default()
            },
        );
    }

    pub(super) fn emit(&self, event: &str, mut payload: PiRpcEventPayload) {
        if let Ok(mut recovery) = self.recovery.lock() {
            recovery.sequence = recovery.sequence.saturating_add(1);
            payload.recovery_sequence = Some(recovery.sequence);
            emit_event(&self.app, event, payload);
        } else {
            emit_event(&self.app, event, payload);
        }
    }

    pub(super) fn handle_event(
        &self,
        event: PiRpcEvent,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        match event {
            e @ (PiRpcEvent::ToolUse { .. }
            | PiRpcEvent::ToolResult { .. }
            | PiRpcEvent::Question { .. }
            | PiRpcEvent::ToolExecutionUpdate { .. }
            | PiRpcEvent::ToolCallStart { .. }
            | PiRpcEvent::ToolCallDelta { .. }
            | PiRpcEvent::ToolCallEnd { .. }) => {
                self.handle_io_events(e, tool_call_acc, pending_file_edits);
            }
            e @ (PiRpcEvent::TextDelta(_)
            | PiRpcEvent::ThinkingDelta(_)
            | PiRpcEvent::ThinkingEnd
            | PiRpcEvent::MessageEnd { .. }
            | PiRpcEvent::AssistantBoundary { .. }
            | PiRpcEvent::AgentStart
            | PiRpcEvent::TurnStart
            | PiRpcEvent::AgentEnd { .. }
            | PiRpcEvent::AgentSettled { .. }
            | PiRpcEvent::TurnEnd
            | PiRpcEvent::QueueUpdate { .. }
            | PiRpcEvent::Progress { .. }
            | PiRpcEvent::Response { .. }
            | PiRpcEvent::CompactionStart { .. }
            | PiRpcEvent::CompactionEnd { .. }
            | PiRpcEvent::Error { .. }
            | PiRpcEvent::Skipped(_)) => self.handle_session_events(e),
        }
    }

    pub(super) fn handle_session_events(&self, event: PiRpcEvent) {
        match event {
            PiRpcEvent::TextDelta(delta) => self.emit_text_delta(delta),
            PiRpcEvent::ThinkingDelta(delta) => self.emit_thinking_delta(delta),
            PiRpcEvent::ThinkingEnd => self.emit("pi-rpc:thinking-end", self.session_payload()),
            PiRpcEvent::MessageEnd { message } => self.emit_message_end_payload(message),
            PiRpcEvent::AssistantBoundary {
                message,
                will_retry,
            } => self.handle_assistant_boundary_event(message, will_retry),
            PiRpcEvent::AgentStart => self.handle_agent_start("agent_start"),
            PiRpcEvent::TurnStart => self.handle_agent_start("turn_start"),
            PiRpcEvent::AgentEnd { will_retry } => self.handle_agent_end(will_retry),
            PiRpcEvent::AgentSettled { aborted } => self.handle_done(aborted),
            PiRpcEvent::TurnEnd => self.handle_progress(
                "turn_end".to_string(),
                "Turn ended; awaiting Pi settlement".to_string(),
            ),
            PiRpcEvent::QueueUpdate {
                steering_count,
                follow_up_count,
            } => self.handle_queue_update(steering_count, follow_up_count),
            PiRpcEvent::Progress {
                event_type,
                message,
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
                transient_connection,
            } => self.emit_progress_event(
                event_type,
                message,
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
                transient_connection,
            ),
            PiRpcEvent::Response {
                id,
                command,
                data,
                success,
                error,
            } => self.emit_response(id, command, data, success, error),
            PiRpcEvent::CompactionStart { reason } => self.handle_compaction_start(reason),
            PiRpcEvent::CompactionEnd {
                reason,
                result,
                aborted,
                will_retry,
                error_message,
            } => self.handle_compaction_end(reason, result, aborted, will_retry, error_message),
            PiRpcEvent::Error {
                message,
                is_context_overflow,
            } => self.emit_error(message, is_context_overflow),
            PiRpcEvent::Skipped(_) => {}
            PiRpcEvent::ToolUse { .. }
            | PiRpcEvent::ToolResult { .. }
            | PiRpcEvent::Question { .. }
            | PiRpcEvent::ToolExecutionUpdate { .. }
            | PiRpcEvent::ToolCallStart { .. }
            | PiRpcEvent::ToolCallDelta { .. }
            | PiRpcEvent::ToolCallEnd { .. } => {
                unreachable!("IO event dispatched to session handler")
            }
        }
    }

    pub(super) fn handle_io_events(
        &self,
        event: PiRpcEvent,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        match event {
            PiRpcEvent::ToolUse { id, name, input } => {
                self.handle_tool_use(id, name, input, pending_file_edits);
            }
            PiRpcEvent::ToolResult {
                tool_use_id,
                content,
                is_error,
                details,
                duration_ms,
            } => self.handle_tool_result(
                tool_use_id,
                content,
                is_error,
                details,
                duration_ms,
                pending_file_edits,
            ),
            PiRpcEvent::Question {
                id,
                method,
                title,
                options,
                message,
            } => self.emit_question(id, method, title, options, message),
            PiRpcEvent::ToolExecutionUpdate {
                tool_use_id,
                name,
                input,
                partial_result,
            } => self.handle_tool_execution_update(tool_use_id, name, input, partial_result),
            PiRpcEvent::ToolCallStart {
                content_index,
                tool_name,
                tool_call_id,
            } => self.handle_tool_call_start_event(
                content_index,
                tool_name,
                tool_call_id,
                tool_call_acc,
            ),
            PiRpcEvent::ToolCallDelta {
                content_index,
                delta,
            } => self.handle_tool_call_delta(content_index, delta, tool_call_acc),
            PiRpcEvent::ToolCallEnd {
                content_index,
                tool_call_id,
                tool_name,
                args_json,
            } => self.handle_tool_call_end_actions(
                content_index,
                tool_call_id,
                tool_name,
                args_json,
                tool_call_acc,
                pending_file_edits,
            ),
            PiRpcEvent::TextDelta(_)
            | PiRpcEvent::ThinkingDelta(_)
            | PiRpcEvent::ThinkingEnd
            | PiRpcEvent::MessageEnd { .. }
            | PiRpcEvent::AssistantBoundary { .. }
            | PiRpcEvent::AgentStart
            | PiRpcEvent::TurnStart
            | PiRpcEvent::AgentEnd { .. }
            | PiRpcEvent::AgentSettled { .. }
            | PiRpcEvent::TurnEnd
            | PiRpcEvent::QueueUpdate { .. }
            | PiRpcEvent::Progress { .. }
            | PiRpcEvent::Response { .. }
            | PiRpcEvent::CompactionStart { .. }
            | PiRpcEvent::CompactionEnd { .. }
            | PiRpcEvent::Error { .. }
            | PiRpcEvent::Skipped(_) => {
                unreachable!("session event dispatched to IO handler")
            }
        }
    }

    pub(super) fn emit_message_end_payload(&self, data: Option<serde_json::Value>) {
        self.emit(
            "pi-rpc:message-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                data,
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_assistant_boundary_event(
        &self,
        message: serde_json::Value,
        will_retry: bool,
    ) {
        self.emit(
            "pi-rpc:message-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                data: Some(message),
                ..Default::default()
            },
        );
        self.handle_agent_end(will_retry);
    }

    #[allow(clippy::too_many_arguments, reason = "progress event fields")]
    pub(super) fn emit_progress_event(
        &self,
        event_type: String,
        message: String,
        attempt: Option<usize>,
        max_attempts: Option<usize>,
        delay_ms: Option<u64>,
        will_retry: Option<bool>,
        transient_connection: bool,
    ) {
        self.emit(
            "pi-rpc:progress",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                event_type: Some(event_type),
                message: Some(message),
                attempt,
                max_attempts,
                delay_ms,
                will_retry,
                transient_connection: transient_connection.then_some(true),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_call_start_event(
        &self,
        content_index: usize,
        tool_name: String,
        tool_call_id: String,
        tool_call_acc: &mut ToolCallAccumulator,
    ) {
        let entry = tool_call_acc.entry(content_index).or_default();
        if tool_call_id.is_empty() || entry.tool_call_id != tool_call_id {
            *entry = ToolCallAccumulatorEntry {
                tool_name,
                tool_call_id,
                ..Default::default()
            };
        }
        self.emit(
            "pi-rpc:toolcall-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(streaming_tool_call_update_id(
                    &entry.tool_call_id,
                    content_index,
                )),
                name: Some(entry.tool_name.clone()),
                input: Some(serde_json::Value::String(entry.args_json.clone())),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_call_end_actions(
        &self,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        args_json: String,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        self.handle_tool_call_end(
            content_index,
            tool_call_id,
            tool_name,
            args_json,
            tool_call_acc,
            pending_file_edits,
        );
        self.handle_progress("model_output_end".into(), "Model output ended".into());
    }

    pub(super) fn emit_text_delta(&self, delta: String) {
        self.emit(
            "pi-rpc:text",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                delta: Some(delta),
                ..Default::default()
            },
        );
    }

    pub(super) fn emit_thinking_delta(&self, delta: String) {
        self.emit(
            "pi-rpc:thinking",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                delta: Some(delta),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_use(
        &self,
        id: String,
        name: String,
        input: serde_json::Value,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        if let Some(pending) = pending_file_edit(&id, &name, &input) {
            pending_file_edits.entry(id.clone()).or_insert(pending);
        }

        self.emit(
            "pi-rpc:tool-use",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                cockpit_session_id: Some(self.numeric_id),
                id: Some(id),
                file_path: name
                    .eq_ignore_ascii_case("read")
                    .then(|| input_path_at(&input, self.read_cwd.as_deref()))
                    .flatten()
                    .map(|path| path.to_string_lossy().into_owned()),
                name: Some(name),
                input: Some(input),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_result(
        &self,
        tool_use_id: String,
        content: String,
        is_error: bool,
        details: Option<serde_json::Value>,
        duration_ms: Option<f64>,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        let origin = details.as_ref().and_then(|details| {
            pivan_domain::pi_history::origin::validated_origin(
                &details["pivanOrigin"],
                &tool_use_id,
            )
        });
        let inferred_reads = details
            .as_ref()
            .filter(|_| !is_error)
            .and_then(pivan_domain::pi_history::inferred_reads::validated_inferred_reads);
        let mut diff_payload_for_tool_result = None;
        if let Some(pending) = pending_file_edits.remove(&tool_use_id) {
            if !is_error {
                diff_payload_for_tool_result =
                    finalized_edit_diff_payload(pending, details.as_ref()).ok();
            }
        }

        self.emit(
            "pi-rpc:tool-result",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                cockpit_session_id: Some(self.numeric_id),
                tool_use_id: Some(tool_use_id),
                content: Some(content),
                is_error: Some(is_error),
                duration_ms,
                origin,
                inferred_reads,
                diff_payload: diff_payload_for_tool_result,
                ..Default::default()
            },
        );
    }

    pub(super) fn emit_question(
        &self,
        id: String,
        method: String,
        title: Option<String>,
        options: Option<Vec<String>>,
        message: Option<String>,
    ) {
        self.emit(
            "pi-rpc:question",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(id),
                method: Some(method),
                title,
                options,
                message,
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_agent_start(&self, event_type: &str) {
        self.emit(
            "pi-rpc:agent-start",
            PiRpcEventPayload {
                event_type: Some(event_type.to_string()),
                ..self.session_payload()
            },
        );
    }

    pub(super) fn handle_agent_end(&self, will_retry: bool) {
        self.emit(
            "pi-rpc:agent-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                will_retry: Some(will_retry),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_done(&self, aborted: Option<bool>) {
        self.emit(
            "pi-rpc:done",
            PiRpcEventPayload {
                aborted,
                ..self.session_payload()
            },
        );
    }

    pub(super) fn handle_queue_update(&self, steering_count: usize, follow_up_count: usize) {
        self.emit(
            "pi-rpc:queue-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                steering_count: Some(steering_count),
                follow_up_count: Some(follow_up_count),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_execution_update(
        &self,
        tool_use_id: String,
        name: String,
        input: serde_json::Value,
        partial_result: serde_json::Value,
    ) {
        self.emit(
            "pi-rpc:tool-output-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                tool_use_id: Some(tool_use_id),
                name: Some(name),
                input: Some(input),
                partial_result: Some(partial_result),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_progress(&self, event_type: String, message: String) {
        self.emit(
            "pi-rpc:progress",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                event_type: Some(event_type),
                message: Some(message),
                ..Default::default()
            },
        );
    }

    pub(super) fn emit_response(
        &self,
        id: Option<serde_json::Value>,
        command: String,
        data: serde_json::Value,
        success: bool,
        error: Option<serde_json::Value>,
    ) {
        if !success {
            self.emit(
                "pi-rpc:response",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    command: Some(command),
                    success: Some(false),
                    response_id: id,
                    error: Some(
                        error_message_from_value(
                            &serde_json::json!({"error": error, "data": data}),
                        )
                        .into(),
                    ),
                    ..Default::default()
                },
            );
            return;
        }
        match command.as_str() {
            "get_fork_messages" => self.emit_session_tree_response(data),
            "get_session_stats" => self.emit_session_stats_response(id, data),
            _ => self.emit(
                "pi-rpc:response",
                PiRpcEventPayload {
                    session_id: self.sid.clone(),
                    command: Some(command),
                    data: Some(data),
                    success: Some(success),
                    response_id: id,
                    error,
                    ..Default::default()
                },
            ),
        }
    }

    pub(super) fn emit_session_tree_response(&self, data: serde_json::Value) {
        let entries = data
            .get("messages")
            .and_then(|messages| messages.as_array())
            .map(|messages| {
                messages
                    .iter()
                    .map(|message| {
                        serde_json::json!({
                            "id": message.get("entryId").and_then(|v| v.as_str()).unwrap_or(""),
                            "parentId": null,
                            "type": "message",
                            "role": message.get("role").and_then(|v| v.as_str()).unwrap_or("unknown"),
                            "text": message.get("text").and_then(|v| v.as_str()).unwrap_or(""),
                            "isCurrent": false,
                            "isLeaf": true,
                            "childCount": 0,
                        })
                    })
                    .collect::<Vec<_>>()
            })
            .unwrap_or_default();

        self.emit(
            "pi-rpc:response",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                command: Some("get_session_tree".to_string()),
                data: Some(serde_json::json!({ "entries": entries })),
                ..Default::default()
            },
        );
    }

    pub(super) fn emit_session_stats_response(
        &self,
        id: Option<serde_json::Value>,
        data: serde_json::Value,
    ) {
        let tokens = data.get("tokens").cloned();
        let cost = data
            .get("cost")
            .and_then(|value| value.as_f64())
            .unwrap_or(0.0);
        let context_usage = data.get("contextUsage").cloned();
        let assistant_msgs = data.get("assistantMessages").cloned();
        let saved_counts = data
            .get("sessionFile")
            .and_then(serde_json::Value::as_str)
            .zip(data.get("sessionId").and_then(serde_json::Value::as_str))
            .and_then(|(path, id)| self.saved_counts.lock().ok()?.read(path, id));

        self.emit(
            "pi-rpc:response",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                command: Some("get_session_stats".to_string()),
                success: Some(true),
                response_id: id,
                data: Some(serde_json::json!({
                    "sessionId": data.get("sessionId"),
                    "sessionFile": data.get("sessionFile"),
                    "tokens": tokens,
                    "cost": cost,
                    "contextUsage": context_usage,
                    "assistantMessages": assistant_msgs,
                    "sessionCompactionCount": saved_counts.map(|counts| counts.compactions),
                    "sessionUserMessageCount": saved_counts.and_then(|counts| counts.user_messages),
                })),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_call_delta(
        &self,
        content_index: usize,
        delta: String,
        tool_call_acc: &mut ToolCallAccumulator,
    ) {
        let entry = tool_call_acc.entry(content_index).or_default();
        if !entry.append_delta(&delta) {
            return;
        }

        self.emit(
            "pi-rpc:toolcall-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(streaming_tool_call_update_id(
                    &entry.tool_call_id,
                    content_index,
                )),
                name: Some(entry.tool_name.clone()),
                input: Some(serde_json::Value::String(entry.args_json.clone())),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_tool_call_end(
        &self,
        content_index: usize,
        tool_call_id: String,
        tool_name: String,
        args_json: String,
        tool_call_acc: &mut ToolCallAccumulator,
        pending_file_edits: &mut PendingFileEditMap,
    ) {
        let (final_args, final_tool_name) = final_tool_call_args_and_name(
            tool_call_acc.remove(&content_index).filter(|entry| {
                entry.tool_call_id.is_empty() || entry.tool_call_id == tool_call_id
            }),
            &tool_name,
            &args_json,
        );
        if !tool_call_id.is_empty() {
            if let Some(pending) =
                pending_file_edit_from_args_json(&tool_call_id, &final_tool_name, &final_args)
            {
                pending_file_edits
                    .entry(tool_call_id.clone())
                    .or_insert(pending);
            }
        }

        self.emit(
            "pi-rpc:toolcall-update",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                id: Some(tool_call_id),
                name: Some(final_tool_name),
                input: Some(serde_json::Value::String(final_args)),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_compaction_start(&self, reason: String) {
        self.emit(
            "pi-rpc:compaction-start",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                reason: Some(reason),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_compaction_end(
        &self,
        reason: String,
        result: Option<serde_json::Value>,
        aborted: bool,
        will_retry: bool,
        error_message: Option<String>,
    ) {
        self.emit(
            "pi-rpc:compaction-end",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                reason: Some(reason),
                result,
                aborted: Some(aborted),
                will_retry: Some(will_retry),
                error_message: error_message.map(|message| sanitize_diagnostic(&message)),
                ..Default::default()
            },
        );
    }

    pub(super) fn handle_error(&self, message: String, is_context_overflow: bool) {
        self.emit_error(message, is_context_overflow);
        self.emit_status("error");
    }

    fn emit_error(&self, message: String, is_context_overflow: bool) {
        self.emit(
            "pi-rpc:error",
            PiRpcEventPayload {
                session_id: self.sid.clone(),
                message: Some(sanitize_diagnostic(&message)),
                is_context_overflow: Some(is_context_overflow),
                ..Default::default()
            },
        );
    }
}
