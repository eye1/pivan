use serde_json::Value;

const RESPONSE_LIMIT: usize = 8192;

#[derive(Default, PartialEq, Eq)]
enum Activity {
    #[default]
    Idle,
    Active,
    Failed,
}

#[derive(Clone, Copy, Default, PartialEq, Eq)]
pub enum Input {
    #[default]
    Direct,
    WatchEvents,
    TaskMessage,
}

#[derive(Default)]
pub struct Turn {
    activity: Activity,
    reportable: bool,
    input: Input,
    keep_response: bool,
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
    pub fn observe(&mut self, value: &Value, input: Input) {
        match value["type"].as_str() {
            Some("agent_start" | "turn_start") => self.begin(),
            Some("message_start")
                if value.pointer("/message/role").and_then(Value::as_str) == Some("user") =>
            {
                self.begin();
                self.input = input;
                self.keep_response =
                    input == Input::WatchEvents || (input == Input::TaskMessage && self.reportable);
                self.reportable |= input != Input::WatchEvents;
            }
            Some("message_end" | "turn_end") if !self.keep_response => {
                let message = &value["message"];
                if message["role"] == "assistant" {
                    self.reportable = true;
                    self.response = Response::from_message(message);
                }
            }
            Some("agent_end") if !self.keep_response => {
                if let Some(message) = value["messages"].as_array().and_then(|messages| {
                    messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                }) {
                    self.reportable = true;
                    self.response = Response::from_message(message);
                }
            }
            Some("error") if !self.keep_response && self.activity != Activity::Idle => {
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
        self.input != Input::Direct
    }

    pub fn event_only(&self) -> bool {
        self.input == Input::WatchEvents && !self.reportable
    }

    pub fn settle(&mut self, aborted: bool) -> Option<(&'static str, Response)> {
        let turn = std::mem::take(self);
        if turn.activity == Activity::Idle || turn.event_only() {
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
