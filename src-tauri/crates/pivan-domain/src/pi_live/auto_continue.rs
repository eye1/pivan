use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_CAP: u8 = 10;
pub const REQUEST_ID_PREFIX: &str = "pivan-auto-continue-";

#[derive(Clone, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct Settings {
    cap: u8,
    escalation_model: Option<Model>,
}

#[derive(Clone, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Model {
    provider: String,
    id: String,
}

impl Model {
    fn current(value: &Value) -> Option<Self> {
        let model = Self {
            provider: value["provider"].as_str()?.into(),
            id: value["id"].as_str()?.into(),
        };
        model.valid().then_some(model)
    }

    fn valid(&self) -> bool {
        [&self.provider, &self.id]
            .iter()
            .all(|part| !part.is_empty() && part.len() <= 512 && !part.contains(char::is_control))
    }

    pub fn provider(&self) -> &str {
        &self.provider
    }

    pub fn id(&self) -> &str {
        &self.id
    }

    pub fn label(&self) -> String {
        format!("{}/{}", self.provider, self.id)
    }
}

impl Settings {
    pub fn cap(&self) -> u8 {
        self.cap
    }

    pub fn validate(&self) -> Result<(), String> {
        if self.cap > MAX_CAP
            || self
                .escalation_model
                .as_ref()
                .is_some_and(|model| !model.valid())
        {
            Err("Invalid automatic continuation settings".into())
        } else {
            Ok(())
        }
    }

    pub fn enabled(&self) -> bool {
        self.cap > 0 || self.escalation_model.is_some()
    }
}

#[derive(Default)]
pub struct Continuation {
    turn: Turn,
    count: u8,
    regular: u8,
    escalated: bool,
    stopped: bool,
    sequence: u64,
    own_prompt: Option<String>,
    pending: Option<Pending>,
}

pub struct Pending {
    pub id: String,
    pub task: String,
    pub history: String,
    pub settings: Settings,
    pub stage: Stage,
}

pub enum Stage {
    Probe,
    Escalation(Model),
}

pub fn idle_model(response: &Value, history: &str) -> Option<Model> {
    let data = &response["data"];
    if response["command"] != "get_state"
        || response["success"] != true
        || data["sessionFile"] != history
        || data["isStreaming"] != false
        || data["isCompacting"] != false
        || data["pendingMessageCount"].as_u64() != Some(0)
    {
        return None;
    }
    Model::current(&data["model"])
}

pub fn escalation_failure(response: &Value, model: &Model) -> Option<String> {
    (response["command"] != "set_model"
        || response["success"] != true
        || Model::current(&response["data"]).as_ref() != Some(model))
    .then(|| "Automatic continuation stopped: the escalation model is unavailable.".into())
}

#[derive(Debug, PartialEq, Eq)]
pub enum Decision {
    Continue,
    Escalate(Model),
    Stop,
}

impl Continuation {
    pub fn observe(&mut self, value: &Value, healthy: bool) {
        self.turn.observe(value, healthy);
    }

    pub fn take_ready(&mut self) -> bool {
        self.turn.take_ready()
    }

    pub fn unobstructed(&self) -> bool {
        self.turn.unobstructed()
    }

    pub fn input_question_pending(&self) -> bool {
        self.turn.context.questionnaire || self.turn.context.ui_prompt
    }

    pub fn count(&self) -> u8 {
        self.count
    }

    pub fn escalated(&self) -> bool {
        self.escalated
    }

    pub fn stopped(&self) -> bool {
        self.stopped
    }

    pub fn set_stopped(&mut self, stopped: bool) {
        self.stopped = stopped;
    }

    pub fn set_own_prompt(&mut self, id: Option<String>) {
        self.own_prompt = id;
    }

    pub fn has_pending(&self) -> bool {
        self.pending.is_some()
    }

    pub fn set_pending(&mut self, pending: Pending) {
        self.pending = Some(pending);
    }

    pub fn take_pending(&mut self, id: &Value) -> Option<Pending> {
        if self
            .pending
            .as_ref()
            .is_some_and(|pending| *id == pending.id)
        {
            self.pending.take()
        } else {
            None
        }
    }

    pub fn operator_input(&mut self) {
        self.count = 0;
        self.regular = 0;
        self.escalated = false;
        self.stopped = false;
        self.pending = None;
    }

    pub fn command(&mut self, value: &Value) -> bool {
        self.turn.command(value);
        let kind = value["type"].as_str().unwrap_or("");
        if matches!(kind, "steer" | "follow_up") {
            self.operator_input();
        }
        if !kind.starts_with("get_") && !matches!(kind, "session_info" | "list_sessions") {
            self.pending = None;
        }
        self.own_prompt
            .as_deref()
            .is_some_and(|id| value["id"] == id && kind == "prompt")
    }

    pub fn next_id(&mut self) -> String {
        self.sequence = self.sequence.wrapping_add(1);
        format!("{REQUEST_ID_PREFIX}{}", self.sequence)
    }

    pub fn decision(&self, settings: &Settings) -> Decision {
        if self.regular < settings.cap {
            Decision::Continue
        } else if let Some(model) = settings
            .escalation_model
            .as_ref()
            .filter(|_| !self.escalated)
        {
            Decision::Escalate(model.clone())
        } else {
            Decision::Stop
        }
    }

    pub fn sent(&mut self, escalated: bool) {
        self.count += 1;
        self.escalated |= escalated;
        self.regular += u8::from(!escalated);
    }
}

#[derive(Default)]
struct TurnActivity {
    active: bool,
    ready: bool,
    aborted: bool,
}

#[derive(Default)]
struct TurnContext {
    assistant_error: bool,
    questionnaire: bool,
    ui_prompt: bool,
}

#[derive(Default)]
struct Turn {
    activity: TurnActivity,
    context: TurnContext,
}

impl Turn {
    fn command(&mut self, value: &Value) {
        match value["type"].as_str() {
            Some("abort") => {
                self.activity.aborted = true;
                self.activity.ready = false;
            }
            Some(
                "prompt"
                | "steer"
                | "follow_up"
                | "compact"
                | "bash"
                | "set_model"
                | "cycle_model"
                | "extension_ui_response",
            ) => {
                self.activity.ready = false;
            }
            _ => {}
        }
    }

    fn observe(&mut self, value: &Value, healthy: bool) {
        match value["type"].as_str() {
            Some("agent_start") if !self.activity.active => {
                *self = Self {
                    activity: TurnActivity {
                        active: true,
                        ..TurnActivity::default()
                    },
                    ..Self::default()
                };
            }
            Some("message_end" | "turn_end") => self.message(&value["message"]),
            Some("agent_end") => {
                if let Some(message) = value["messages"].as_array().and_then(|messages| {
                    messages
                        .iter()
                        .rev()
                        .find(|message| message["role"] == "assistant")
                }) {
                    self.message(message);
                }
            }
            Some("ui_prompt_start") => self.context.ui_prompt = true,
            Some("ui_prompt_end") => self.context.ui_prompt = false,
            Some("error") => {
                self.activity.aborted = true;
                self.activity.ready = false;
            }
            Some("agent_settled") => {
                self.activity.aborted |=
                    !matches!(value.get("aborted"), None | Some(Value::Bool(false)));
                self.activity.ready = self.activity.active && self.unobstructed() && healthy;
                self.activity.active = false;
            }
            _ => {}
        }
    }

    fn message(&mut self, message: &Value) {
        if message["role"] != "assistant" {
            return;
        }
        self.context.assistant_error =
            matches!(message["stopReason"].as_str(), Some("error" | "aborted"));
        self.context.questionnaire |= message["content"].as_array().is_some_and(|blocks| {
            blocks.iter().any(|block| {
                block["text"]
                    .as_str()
                    .is_some_and(|text| text.contains("pivan-questionnaire"))
            })
        });
    }

    fn unobstructed(&self) -> bool {
        !self.activity.aborted
            && !self.context.assistant_error
            && !self.context.questionnaire
            && !self.context.ui_prompt
    }

    fn take_ready(&mut self) -> bool {
        std::mem::take(&mut self.activity.ready)
    }
}

#[cfg(test)]
mod tests;
