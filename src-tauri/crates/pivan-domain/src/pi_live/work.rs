use serde_json::Value;

#[derive(Default, PartialEq, Eq)]
enum Turn {
    #[default]
    Idle,
    Starting,
    Running,
}

#[derive(Default)]
pub struct Work {
    requests: Vec<(&'static str, Option<Value>)>,
    turn: Turn,
    stream_settled: bool,
    operator_reply: bool,
}

pub fn contains_operator_reply_marker(message: &Value) -> bool {
    message["role"] == "assistant"
        && message["content"].as_array().is_some_and(|blocks| {
            blocks.iter().any(|block| {
                block["text"].as_str().is_some_and(|text| {
                    text.contains("pivan-questionnaire") || text.contains("pivan-replies")
                })
            })
        })
}

fn request_kind(value: Option<&str>) -> Option<&'static str> {
    match value? {
        "prompt" => Some("prompt"),
        "steer" => Some("steer"),
        "follow_up" => Some("follow_up"),
        "bash" => Some("bash"),
        "compact" => Some("compact"),
        _ => None,
    }
}

impl Work {
    pub fn command(&mut self, value: &Value) {
        if let Some(kind) = request_kind(value["type"].as_str()) {
            self.requests.push((kind, value.get("id").cloned()));
        }
    }

    pub fn unfinished(&self, stream_activity: bool) -> bool {
        self.turn != Turn::Idle
            || !self.requests.is_empty()
            || (!self.stream_settled && stream_activity)
    }

    pub fn operator_reply_pending(&self) -> bool {
        self.operator_reply
    }

    pub fn write_failed(&mut self, value: &Value) {
        if let Some(kind) = request_kind(value["type"].as_str()) {
            if let Some(index) = self
                .requests
                .iter()
                .rposition(|(command, id)| *command == kind && id.as_ref() == value.get("id"))
            {
                self.requests.remove(index);
            }
        }
    }

    pub fn observe(&mut self, value: &Value) -> bool {
        let kind = value["type"].as_str();
        match kind {
            Some("agent_start" | "turn_start") => {
                if kind == Some("agent_start") && self.turn != Turn::Running {
                    self.operator_reply = false;
                }
                self.turn = Turn::Running;
                self.stream_settled = false;
            }
            Some("tool_execution_start" | "tool_execution_update" | "compaction_start") => {
                self.stream_settled = false;
            }
            Some("agent_settled") => {
                self.turn = Turn::Idle;
                self.stream_settled = true;
                return value["aborted"].as_bool() == Some(true);
            }
            Some("error") => {
                self.end();
                return true;
            }
            Some("message_end" | "turn_end") => {
                self.operator_reply |= contains_operator_reply_marker(&value["message"]);
                return kind == Some("message_end")
                    && value.pointer("/message/role").and_then(Value::as_str) == Some("assistant")
                    && matches!(
                        value.pointer("/message/stopReason").and_then(Value::as_str),
                        Some("error" | "aborted")
                    );
            }
            Some("agent_end") => {
                if let Some(message) = value["messages"].as_array().and_then(|messages| {
                    messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                }) {
                    self.operator_reply |= contains_operator_reply_marker(message);
                }
            }
            Some("response") => return self.response(value),
            _ => {}
        }
        false
    }

    fn response(&mut self, value: &Value) -> bool {
        let Some(success) = value["success"].as_bool() else {
            return false;
        };
        let command = value["command"].as_str();
        match command {
            Some(
                "switch_session" | "resume_session" | "new_session" | "clone" | "fork"
                | "session_branch" | "navigate_tree",
            ) if success
                && value.pointer("/data/cancelled").and_then(Value::as_bool) != Some(true) =>
            {
                self.end();
                self.operator_reply = false;
                return true;
            }
            _ => {}
        }
        let Some(index) = self
            .requests
            .iter()
            .position(|(kind, id)| Some(*kind) == command && id.as_ref() == value.get("id"))
        else {
            return false;
        };
        self.requests.remove(index);
        if success
            && self.turn == Turn::Idle
            && command == Some("prompt")
            && value.pointer("/data/disposition").and_then(Value::as_str) == Some("started")
        {
            self.turn = Turn::Starting;
        }
        !success
            || (command == Some("bash")
                && (value.pointer("/data/cancelled").and_then(Value::as_bool) == Some(true)
                    || value
                        .pointer("/data/exitCode")
                        .and_then(Value::as_i64)
                        .is_some_and(|code| code != 0)))
    }

    fn end(&mut self) {
        self.requests.clear();
        self.turn = Turn::Idle;
        self.stream_settled = true;
    }
}

#[cfg(test)]
mod tests;
