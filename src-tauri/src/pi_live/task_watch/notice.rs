use super::PiRpcSessionHandle;
use pivan_domain::pi_live::task_watch::coordinator_notice::{
    user_message_text, Notice, SavedNotices,
};
use serde_json::{json, Value};
use std::{
    fs::File,
    io::{BufRead, BufReader},
    path::Path,
};

pub(super) fn saved_coordinator_notice(path: &Path) -> Option<bool> {
    let file = File::open(path).ok()?;
    let mut notices = SavedNotices::default();
    for line in BufReader::new(file).lines().map_while(Result::ok) {
        if let Ok(entry) = serde_json::from_str::<Value>(&line) {
            notices.observe(&entry);
        }
    }
    notices.latest()
}

#[derive(Default)]
pub(super) struct Notices {
    told: Option<bool>,
    sent: Vec<Sent>,
    queued_count: u64,
}

struct Sent {
    id: String,
    notice: Notice,
    text: String,
}

impl Notices {
    pub(super) fn from_saved(told: Option<bool>) -> Self {
        Self {
            told,
            ..Self::default()
        }
    }

    fn last_sent(&self) -> Option<bool> {
        self.sent.last().map(|sent| sent.notice.enabled())
    }

    fn take_sent_text(&mut self, text: &str) -> Option<Sent> {
        let index = self.sent.iter().position(|sent| sent.text == text)?;
        Some(self.sent.remove(index))
    }

    pub(super) fn observe(&mut self, value: &mut Value) -> Option<String> {
        match value["type"].as_str() {
            Some("message_start") => {
                let text = user_message_text(&value["message"])?;
                let sent = self.take_sent_text(text)?;
                self.told = Some(sent.notice.enabled());
                return Some(sent.text);
            }
            Some("queue_update") => {
                if let Some(steering) = value["steering"].as_array_mut() {
                    let mut count = 0;
                    for sent in &self.sent {
                        if let Some(index) = steering
                            .iter()
                            .position(|item| item.as_str() == Some(&sent.text))
                        {
                            steering.remove(index);
                            count += 1;
                        }
                    }
                    self.queued_count = count;
                }
            }
            Some("response") if value["command"] == "steer" => {
                if value["success"] == false
                    || value.pointer("/data/disposition").and_then(Value::as_str) == Some("handled")
                {
                    self.sent.retain(|sent| value["id"] != sent.id);
                }
            }
            Some("response") if value["command"] == "clear_queue" && value["success"] == true => {
                if let Some(steering) = value
                    .pointer_mut("/data/steering")
                    .and_then(Value::as_array_mut)
                {
                    steering.retain(|item| {
                        item.as_str()
                            .and_then(|text| self.take_sent_text(text))
                            .is_none()
                    });
                }
                self.queued_count = 0;
            }
            Some("response")
                if value["command"] == "get_state"
                    && value["success"] == true
                    && self.queued_count > 0 =>
            {
                if let Some(pending) = value.pointer_mut("/data/pendingMessageCount") {
                    if let Some(count) = pending.as_u64() {
                        *pending = json!(count.saturating_sub(self.queued_count));
                    }
                }
            }
            _ => {}
        }
        None
    }
}

impl PiRpcSessionHandle {
    pub(super) fn send_coordinator_notice(&mut self) {
        if self.task_watch.binding().is_none() {
            return;
        }
        let Some((enabled, ended)) = self
            .task_watch
            .coordinator
            .as_ref()
            .and_then(|control| control.notice_state())
        else {
            return;
        };
        let state = &self.task_watch.notices;
        let Some(notice) = Notice::pending(enabled, state.last_sent(), state.told, ended) else {
            return;
        };
        if self
            .task_path
            .as_deref()
            .is_some_and(|task| crate::task_start::check_worker_controls(task).is_err())
        {
            return;
        }
        let id = format!("pivan-coordinator-notice-{}", uuid::Uuid::new_v4());
        let text = notice.render();
        let command = json!({"type":"steer", "id":id, "message":text});
        match self.write_stdin(&command.to_string()) {
            Ok(()) => self.task_watch.notices.sent.push(Sent { id, notice, text }),
            Err(error) => eprintln!("[Coordinator mode] Could not write status notice: {error}"),
        }
    }

    pub(in super::super) fn write_run_input(
        &mut self,
        value: &Value,
        encoded: &str,
        was_busy: bool,
    ) -> Result<(), String> {
        let kind = value["type"].as_str();
        let run_input =
            kind == Some("prompt") || (was_busy && matches!(kind, Some("steer" | "follow_up")));
        if run_input
            && value["message"]
                .as_str()
                .is_some_and(|text| !text.starts_with('/'))
        {
            self.send_coordinator_notice();
        }
        self.write_stdin(encoded)
    }
}

#[cfg(test)]
#[path = "notice_tests.rs"]
mod tests;
