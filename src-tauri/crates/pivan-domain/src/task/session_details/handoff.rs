use crate::task::progress::visible_lines;
use serde::{Deserialize, Deserializer, Serialize};
use serde_json::Value;

const DONE: &str = "## Task handoff <!-- pivan-task-handoff: done -->";
const CANCELLED: &str = "## Task handoff <!-- pivan-task-handoff: cancelled -->";
const MAX_BYTES: usize = 16 * 1024;

#[derive(Clone, Debug, PartialEq, Deserialize, Serialize)]
pub struct SessionHandoff {
    pub at: Option<i64>,
    pub text: Option<String>,
}

impl SessionHandoff {
    pub(super) fn from_message(message: &Value, at: Option<i64>) -> Option<Self> {
        let mut blocks = message
            .get("content")?
            .as_array()?
            .iter()
            .filter_map(|block| {
                (block.get("type")?.as_str()? == "text").then_some(block.get("text")?.as_str()?)
            });
        let first = blocks.next()?;
        let joined;
        let text = if let Some(second) = blocks.next() {
            joined = [first, second]
                .into_iter()
                .chain(blocks)
                .collect::<String>();
            &joined
        } else {
            first
        };
        if !text.contains(DONE) && !text.contains(CANCELLED) {
            return None;
        }
        let mut start = 0;
        let mut handoff = None;
        for (raw, visible) in text.split_inclusive('\n').zip(visible_lines(text)) {
            if matches!(visible, DONE | CANCELLED) {
                handoff = Some(&text[start..]);
            }
            start += raw.len();
        }
        let tail = handoff?;
        Some(Self {
            at,
            text: (tail.len() <= MAX_BYTES).then(|| tail.to_owned()),
        })
    }
}

pub(super) fn deserialize_optional<'de, D: Deserializer<'de>>(
    deserializer: D,
) -> Result<Option<SessionHandoff>, D::Error> {
    let value = Value::deserialize(deserializer)?;
    Ok(SessionHandoff::deserialize(value).ok().filter(|handoff| {
        handoff.text.as_ref().is_none_or(|text| {
            text.len() <= MAX_BYTES && matches!(text.lines().next(), Some(DONE | CANCELLED))
        })
    }))
}
