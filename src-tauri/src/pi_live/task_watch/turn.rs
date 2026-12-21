use serde_json::Value;

const RESPONSE_LIMIT: usize = 8192;

#[derive(Default)]
pub(super) struct Turn {
    active: bool,
    real: bool,
    injected: bool,
    failed: bool,
    response: Response,
}

#[derive(Default)]
pub(super) struct Response {
    pub(super) text: String,
    pub(super) truncated: bool,
    pub(super) error: bool,
    pub(super) stop: bool,
}

impl Turn {
    pub(super) fn observe(&mut self, value: &Value, delivered: bool) {
        match value["type"].as_str() {
            Some("agent_start" | "turn_start") => self.begin(),
            Some("message_start") if value["message"]["role"] == "user" => {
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
            Some("error") if !self.injected => self.failed = true,
            _ => {}
        }
    }

    fn begin(&mut self) {
        if !self.active {
            *self = Self {
                active: true,
                ..Self::default()
            };
        }
    }

    pub(super) fn injected(&self) -> bool {
        self.injected
    }

    pub(super) fn delivered_only(&self) -> bool {
        self.injected && !self.real
    }

    pub(super) fn settle(&mut self, aborted: bool) -> Option<(&'static str, Response)> {
        let turn = std::mem::take(self);
        if !turn.active || turn.delivered_only() {
            return None;
        }
        let ended = if aborted || turn.response.stop {
            "stop"
        } else if turn.failed || turn.response.error {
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
            self.text.push_str(&text[..end]);
            self.truncated = end != text.len();
        }
    }
}
