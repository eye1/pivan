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

#[cfg(test)]
mod tests;
