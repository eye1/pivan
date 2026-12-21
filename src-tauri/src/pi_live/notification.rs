use serde_json::Value;
use std::collections::HashMap;
use std::sync::mpsc::Sender;

#[derive(Default)]
pub(crate) struct NotificationRpc {
    pub(crate) sequence: u64,
    pub(super) command_revision: u64,
    pub(crate) busy: bool,
    pub(crate) question: bool,
    pub(crate) history: Option<String>,
    pub(crate) notification_turn: bool,
    pending_notification: Option<(String, u64)>,
    waiters: HashMap<String, Sender<Value>>,
}

impl NotificationRpc {
    pub(super) fn command(&mut self, value: &Value) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if kind.starts_with("get_") || matches!(kind, "session_info" | "list_sessions") {
            return;
        }
        self.sequence = self.sequence.wrapping_add(1);
        self.command_revision = self.command_revision.wrapping_add(1);
        if matches!(kind, "prompt" | "steer" | "follow_up" | "compact" | "bash") {
            self.busy = true;
        }
        if matches!(
            kind,
            "switch_session" | "resume_session" | "new_session" | "fork" | "clone"
        ) {
            self.history = None;
        }
        if kind == "extension_ui_response" {
            self.question = false;
        }
    }

    pub(super) fn wait_for_response(&mut self, id: String, sender: Sender<Value>) {
        self.waiters.insert(id, sender);
    }

    pub(super) fn forget_response(&mut self, id: &str) {
        self.waiters.remove(id);
    }

    pub(super) fn observe(&mut self, value: &Value) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if kind == "response" {
            if let Some((id, sent_sequence)) = &self.pending_notification {
                if value.get("id").and_then(Value::as_str) == Some(id)
                    && value.get("command").and_then(Value::as_str) == Some("prompt")
                {
                    match value.get("success").and_then(Value::as_bool) {
                        Some(true) => {
                            self.notification_turn = true;
                            self.pending_notification = None;
                        }
                        Some(false) => {
                            if self.sequence == *sent_sequence {
                                self.busy = false;
                            }
                            self.pending_notification = None;
                        }
                        None => {}
                    }
                }
            }
            if value.get("command").and_then(Value::as_str) == Some("get_state")
                && value.get("success").and_then(Value::as_bool) == Some(true)
            {
                self.history = value
                    .pointer("/data/sessionFile")
                    .and_then(Value::as_str)
                    .map(str::to_owned);
            }
            if let Some(id) = value.get("id").and_then(Value::as_str) {
                if let Some(sender) = self.waiters.remove(id) {
                    let _requester_stopped_receiving = sender.send(value.clone());
                }
            }
            return;
        }
        self.sequence = self.sequence.wrapping_add(1);
        match kind {
            "agent_settled" => self.busy = false,
            "agent_start"
            | "turn_start"
            | "tool_execution_start"
            | "auto_retry_start"
            | "compaction_start"
            | "summarization_retry_scheduled" => self.busy = true,
            "extension_ui_request"
                if matches!(
                    value.get("method").and_then(Value::as_str),
                    Some("select" | "confirm" | "input" | "editor")
                ) =>
            {
                self.question = true
            }
            "queue_update"
                if ["steering", "followUp"].iter().any(|key| {
                    value
                        .get(key)
                        .and_then(Value::as_array)
                        .is_some_and(|items| !items.is_empty())
                }) =>
            {
                self.busy = true
            }
            _ => {}
        }
    }
}

#[cfg(test)]
#[path = "notification/tests.rs"]
mod tests;
