use serde::{Deserialize, Serialize};
use serde_json::Value;

#[derive(Clone, Debug, Default, Deserialize, Eq, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SpendState {
    last_time: Option<i64>,
    model_reply: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    current_model: Option<String>,
}

pub(super) struct EntryFacts<'a> {
    pub(super) time: Option<i64>,
    pub(super) entry_time: Option<i64>,
    pub(super) assistant: bool,
    pub(super) priced: Option<Priced<'a>>,
}

pub(super) struct Priced<'a> {
    pub(super) entry: &'a Value,
    pub(super) model: Option<String>,
}

impl SpendState {
    pub fn has_model_reply(&self) -> bool {
        self.model_reply
    }

    pub(super) fn read<'a>(&mut self, entry: &'a Value) -> EntryFacts<'a> {
        let message = entry.get("message").unwrap_or(&Value::Null);
        let entry_type = entry.get("type").and_then(Value::as_str);
        let message_role = message.get("role").and_then(Value::as_str);
        let assistant = entry_type == Some("message") && message_role == Some("assistant");
        let entry_time = entry
            .get("timestamp")
            .and_then(Value::as_str)
            .and_then(super::timestamp);
        let time = (entry_type == Some("message"))
            .then(|| message.get("timestamp")?.as_i64())
            .flatten()
            .or(entry_time)
            .or(self.last_time);
        self.last_time = time;
        let replying = assistant.then(|| super::model(message, "model")).flatten();
        self.model_reply |= replying.is_some();
        if entry_type == Some("model_change") {
            self.current_model = super::model(entry, "modelId");
        } else if replying.is_some() {
            self.current_model = replying;
        }
        let priced = match (entry_type, message_role) {
            (Some("message"), Some("assistant")) => Some(message),
            (Some("message"), Some("toolResult")) if super::has_usage(message) => Some(message),
            (Some("usage"), _) => Some(entry),
            (Some("compaction" | "branch_summary"), _) if super::has_usage(entry) => Some(entry),
            _ => None,
        };
        let priced = priced.map(|entry| Priced {
            entry,
            model: super::model(entry, "model")
                .or_else(|| super::model(entry.get("usage")?, "model"))
                .or_else(|| self.current_model.clone()),
        });
        EntryFacts {
            time,
            entry_time,
            assistant,
            priced,
        }
    }
}

pub(super) fn priced_usd(priced: &Value) -> Option<f64> {
    super::cost(
        priced
            .get("usage")
            .and_then(|usage| usage.get("cost")?.get("total")?.as_f64()),
    )
}
