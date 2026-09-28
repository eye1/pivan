//! Correlated native RPC observations used by background notification delivery.
use super::RpcGlobalState;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Sender};
use std::time::Duration;

#[derive(Default)]
pub(crate) struct NotificationRpc {
    pub(crate) sequence: u64,
    pub(crate) busy: bool,
    pub(crate) question: bool,
    pub(crate) history: Option<String>,
    pub(crate) notification_turn: bool,
    pending_notification: Option<(String, u64)>,
    waiters: HashMap<String, Sender<Value>>,
}

impl NotificationRpc {
    pub(crate) fn quiet(&self) -> bool {
        !self.busy
            && !self.question
            && !self.notification_turn
            && self.pending_notification.is_none()
    }

    pub(super) fn command(&mut self, value: &Value) {
        let kind = value.get("type").and_then(Value::as_str).unwrap_or("");
        if kind.starts_with("get_") || matches!(kind, "session_info" | "list_sessions") {
            return;
        }
        self.sequence = self.sequence.wrapping_add(1);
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
                    let _ = sender.send(value.clone());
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

pub(crate) fn request(
    state: &RpcGlobalState,
    session: &str,
    command: Value,
) -> Result<Value, String> {
    request_guarded(state, session, command, |_| Ok(()))
}

pub(crate) fn request_guarded(
    state: &RpcGlobalState,
    session: &str,
    command: Value,
    verify: impl FnOnce(&mut super::PiRpcSessionHandle) -> Result<(), String>,
) -> Result<Value, String> {
    request_guarded_mode(state, session, command, verify, true)
}

/// Only the separately admitted native hosted-recovery owner uses this lane.
/// No operator-message provenance is minted; existing execution authority applies.
pub(crate) fn request_recovery_guarded(
    state: &RpcGlobalState,
    session: &str,
    command: Value,
    verify: impl FnOnce(&mut super::PiRpcSessionHandle) -> Result<(), String>,
) -> Result<Value, String> {
    request_guarded_mode(state, session, command, verify, false)
}

fn request_guarded_mode(
    state: &RpcGlobalState,
    session: &str,
    mut command: Value,
    verify: impl FnOnce(&mut super::PiRpcSessionHandle) -> Result<(), String>,
    information_only: bool,
) -> Result<Value, String> {
    static NEXT: AtomicU64 = AtomicU64::new(1);
    let id = format!(
        "pivan-notification-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    );
    command["id"] = Value::String(id.clone());
    let (sender, receiver) = mpsc::channel();
    {
        let mut sessions = state.0.lock().map_err(|e| e.to_string())?;
        let handle = sessions
            .get_mut(session)
            .ok_or("Notification recipient disconnected")?;
        verify(handle)?;
        if information_only && command.get("type").and_then(Value::as_str) == Some("prompt") {
            handle.notification.pending_notification =
                Some((id.clone(), handle.notification.sequence.wrapping_add(1)));
        }
        handle.notification.waiters.insert(id.clone(), sender);
        if let Err(error) = handle.send_raw(&command.to_string()) {
            handle.notification.waiters.remove(&id);
            return Err(error);
        }
    }
    let result = receiver
        .recv_timeout(Duration::from_secs(5))
        .map_err(|_| "Notification RPC response uncertain".to_string());
    if let Ok(mut sessions) = state.0.lock() {
        if let Some(handle) = sessions.get_mut(session) {
            handle.notification.waiters.remove(&id);
        }
    }
    result
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_correlated_acceptance_arms_authority_suppression() {
        let mut rpc = NotificationRpc {
            pending_notification: Some(("ours".into(), 1)),
            ..Default::default()
        };
        rpc.command(&serde_json::json!({"type":"prompt"}));
        rpc.observe(
            &serde_json::json!({"type":"response","id":"other","command":"prompt","success":true}),
        );
        assert!(!rpc.notification_turn);
        rpc.observe(
            &serde_json::json!({"type":"response","id":"ours","command":"prompt","success":true}),
        );
        assert!(rpc.notification_turn);
        rpc.observe(&serde_json::json!({"type":"agent_settled"}));
        assert!(
            rpc.notification_turn,
            "settlement callbacks still need the authority fence"
        );
    }

    #[test]
    fn rejection_never_clears_an_unrelated_run_or_arms_notification_authority() {
        let mut rpc = NotificationRpc {
            pending_notification: Some(("ours".into(), 1)),
            ..Default::default()
        };
        rpc.command(&serde_json::json!({"type":"prompt"}));
        rpc.observe(&serde_json::json!({"type":"agent_start"}));
        rpc.observe(
            &serde_json::json!({"type":"response","id":"ours","command":"prompt","success":false}),
        );
        assert!(!rpc.notification_turn);
        assert!(!rpc.quiet());
    }

    #[test]
    fn liveness_never_treats_agent_end_or_retry_as_quiet() {
        let mut rpc = NotificationRpc::default();
        rpc.command(&serde_json::json!({"type":"prompt"}));
        rpc.observe(&serde_json::json!({"type":"agent_end"}));
        assert!(!rpc.quiet());
        rpc.observe(&serde_json::json!({"type":"agent_settled"}));
        assert!(rpc.quiet());
        rpc.observe(&serde_json::json!({"type":"extension_ui_request","method":"confirm"}));
        assert!(!rpc.quiet());
        rpc.observe(&serde_json::json!({"type":"response","command":"get_state","success":true,"data":{"isStreaming":false}}));
        assert!(!rpc.quiet());
    }
}
