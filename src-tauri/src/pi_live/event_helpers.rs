use pivan_domain::pi_live::PiRpcEvent;

use super::{EventLoopEmitter, PendingFileEditMap, ToolCallAccumulator};

impl<R: tauri::Runtime> EventLoopEmitter<R> {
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
}
