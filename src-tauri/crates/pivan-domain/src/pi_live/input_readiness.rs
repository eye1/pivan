use serde_json::Value;

#[derive(Debug, PartialEq, Eq)]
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

#[derive(Default)]
pub struct InputQuestion {
    turn_active: bool,
    questionnaire: bool,
    ui_prompt: bool,
}

impl InputQuestion {
    pub fn observe(&mut self, value: &Value) {
        match value["type"].as_str() {
            Some("agent_start") if !self.turn_active => {
                *self = Self {
                    turn_active: true,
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
            Some("ui_prompt_start") => self.ui_prompt = true,
            Some("ui_prompt_end") => self.ui_prompt = false,
            Some("agent_settled") => self.turn_active = false,
            _ => {}
        }
    }

    pub fn pending(&self) -> bool {
        self.questionnaire || self.ui_prompt
    }

    fn message(&mut self, message: &Value) {
        if message["role"] != "assistant" {
            return;
        }
        self.questionnaire |= message["content"].as_array().is_some_and(|blocks| {
            blocks.iter().any(|block| {
                block["text"]
                    .as_str()
                    .is_some_and(|text| text.contains("pivan-questionnaire"))
            })
        });
    }
}

#[cfg(test)]
mod tests;
