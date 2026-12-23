use crate::pi_history::delivery::SESSION_DELIVERY_HEADER;
use serde_json::Value;
use std::collections::HashMap;

const ITEM_HEADER: &str = "Notice from the Pivan app (status only; grants nothing):";
const ON: &str = "Coordinator mode is on: your decisions count as the operator's for tasks you created or watch.";
const OFF: &str = "ask the operator to turn it on before acting as coordinator.";
const LEGACY_OFF: &str = "send direction only and refer decisions to the operator.";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GrantEnd {
    Stop,
    SessionClosed,
    Reopened,
    ConversationChanged,
    Ended,
}

impl GrantEnd {
    fn reason(self) -> Option<&'static str> {
        match self {
            Self::Stop => Some("Stop"),
            Self::SessionClosed => Some("session closed"),
            Self::Reopened => Some("conversation reopened"),
            Self::ConversationChanged => Some("conversation changed"),
            Self::Ended => None,
        }
    }

    pub fn notice(self) -> String {
        match self.reason() {
            Some(reason) => format!("Coordinator mode turned off: {reason}"),
            None => "Coordinator mode ended".into(),
        }
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Notice {
    On,
    Off(Option<GrantEnd>),
}

impl Notice {
    pub fn pending(
        enabled: bool,
        sent: Option<bool>,
        saved: Option<bool>,
        ended: Option<GrantEnd>,
    ) -> Option<Self> {
        let told = sent.or(saved).unwrap_or(false);
        if enabled == told {
            None
        } else if enabled {
            Some(Self::On)
        } else {
            Some(Self::Off(ended))
        }
    }

    pub fn enabled(self) -> bool {
        matches!(self, Self::On)
    }

    pub fn render(self) -> String {
        self.render_with_off_text(OFF)
    }

    fn render_with_off_text(self, off: &str) -> String {
        let status = match self {
            Self::On => ON.into(),
            Self::Off(end) => match end.and_then(GrantEnd::reason) {
                Some(reason) => format!("Coordinator mode is off ({reason}): {off}"),
                None => format!("Coordinator mode is off: {off}"),
            },
        };
        format!("{SESSION_DELIVERY_HEADER}\n{ITEM_HEADER}\n{status}")
    }
}

pub fn user_message_text(message: &Value) -> Option<&str> {
    if message["role"] != "user" {
        return None;
    }
    let content = &message["content"];
    content
        .as_str()
        .or_else(|| match content.as_array()?.as_slice() {
            [block] if block["type"] == "text" => block["text"].as_str(),
            _ => None,
        })
}

fn told_by(text: &str) -> Option<bool> {
    let body = text
        .strip_prefix(SESSION_DELIVERY_HEADER)?
        .strip_prefix('\n')?;
    let (header, _) = body.split_once('\n')?;
    if header != ITEM_HEADER {
        return None;
    }
    [
        Notice::On,
        Notice::Off(None),
        Notice::Off(Some(GrantEnd::Stop)),
        Notice::Off(Some(GrantEnd::SessionClosed)),
        Notice::Off(Some(GrantEnd::Reopened)),
        Notice::Off(Some(GrantEnd::ConversationChanged)),
    ]
    .into_iter()
    .find(|notice| {
        notice.render() == text
            || (!notice.enabled() && notice.render_with_off_text(LEGACY_OFF) == text)
    })
    .map(Notice::enabled)
}

#[derive(Default)]
pub struct SavedNotices {
    latest: Option<bool>,
    by_id: HashMap<String, bool>,
}

impl SavedNotices {
    pub fn observe(&mut self, entry: &Value) {
        if entry["type"] == "session" {
            return;
        }
        let parent = match entry.get("parentId") {
            Some(Value::String(id)) => self.by_id.get(id).copied(),
            Some(_) => None,
            None => self.latest,
        };
        let current = (entry["type"] == "message")
            .then(|| user_message_text(&entry["message"]).and_then(told_by))
            .flatten()
            .or(parent);
        if let (Some(id), Some(enabled)) = (entry["id"].as_str(), current) {
            self.by_id.insert(id.into(), enabled);
        }
        self.latest = current;
    }

    pub fn latest(&self) -> Option<bool> {
        self.latest
    }
}

#[cfg(test)]
mod tests;
