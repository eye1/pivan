use serde_json::Value;

const RESPONSE_LIMIT: usize = 8192;

#[derive(Default, PartialEq, Eq)]
enum Activity {
    #[default]
    Idle,
    Active,
    Failed,
}

#[derive(Default)]
pub struct Turn {
    activity: Activity,
    real: bool,
    injected: bool,
    response: Response,
}

#[derive(Default)]
pub struct Response {
    pub text: String,
    pub truncated: bool,
    pub error: bool,
    pub stop: bool,
}

impl Turn {
    pub fn observe(&mut self, value: &Value, delivered: bool) {
        match value["type"].as_str() {
            Some("agent_start" | "turn_start") => self.begin(),
            Some("message_start")
                if value.pointer("/message/role").and_then(Value::as_str) == Some("user") =>
            {
                self.begin();
                self.injected = delivered;
                self.real |= !delivered;
            }
            Some("message_end" | "turn_end") if !self.injected => {
                let message = &value["message"];
                if message["role"] == "assistant" {
                    self.real = true;
                    self.response = Response::from_message(message);
                }
            }
            Some("agent_end") if !self.injected => {
                if let Some(message) = value["messages"].as_array().and_then(|messages| {
                    messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                }) {
                    self.real = true;
                    self.response = Response::from_message(message);
                }
            }
            Some("error") if !self.injected && self.activity != Activity::Idle => {
                self.activity = Activity::Failed;
            }
            _ => {}
        }
    }

    fn begin(&mut self) {
        if self.activity == Activity::Idle {
            *self = Self {
                activity: Activity::Active,
                ..Self::default()
            };
        }
    }

    pub fn injected(&self) -> bool {
        self.injected
    }

    pub fn delivered_only(&self) -> bool {
        self.injected && !self.real
    }

    pub fn settle(&mut self, aborted: bool) -> Option<(&'static str, Response)> {
        let turn = std::mem::take(self);
        if turn.activity == Activity::Idle || turn.delivered_only() {
            return None;
        }
        let ended = if aborted || turn.response.stop {
            "stop"
        } else if turn.activity == Activity::Failed || turn.response.error {
            "error"
        } else {
            "normal"
        };
        Some((ended, turn.response))
    }
}

impl Response {
    fn from_message(message: &Value) -> Self {
        let mut response = Self {
            error: message["stopReason"] == "error",
            stop: message["stopReason"] == "aborted",
            ..Self::default()
        };
        if let Some(text) = message["content"].as_str() {
            response.append(text);
        }
        for block in message["content"].as_array().into_iter().flatten() {
            if block["type"] == "text" {
                if let Some(text) = block["text"].as_str() {
                    response.append(text);
                }
            }
        }
        response
    }

    fn append(&mut self, text: &str) {
        if !self.truncated {
            let mut end = text.len().min(RESPONSE_LIMIT - self.text.len());
            while !text.is_char_boundary(end) {
                end -= 1;
            }
            if let Some(prefix) = text.get(..end) {
                self.text.push_str(prefix);
            }
            self.truncated = end != text.len();
        }
    }
}
