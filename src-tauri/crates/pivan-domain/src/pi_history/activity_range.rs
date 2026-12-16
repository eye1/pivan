use super::layout_compat;
use serde_json::Value;

const MAX_SAFE_MS: u64 = 9_007_199_254_740_991;

pub fn record(entry: &Value, has_activity: bool) -> Value {
    let timestamp = entry
        .pointer("/message/timestamp")
        .and_then(Value::as_u64)
        .filter(|value| *value <= MAX_SAFE_MS)
        .or_else(|| {
            entry
                .get("timestamp")
                .and_then(Value::as_str)
                .and_then(|value| {
                    chrono::DateTime::parse_from_rfc3339(value)
                        .ok()
                        .and_then(|time| u64::try_from(time.timestamp_millis()).ok())
                        .filter(|value| *value <= MAX_SAFE_MS)
                })
        });
    let mut fact = serde_json::json!({
        "type": entry.get("type"), "id": entry.get("id"),
        "ts": if has_activity { timestamp } else { None }
    });
    if let Some(parent) = entry.get("parentId") {
        if let Some(fields) = fact.as_object_mut() {
            fields.insert("parentId".into(), parent.clone());
        }
    }
    fact
}

pub fn derive(records: &[Value], stop: Option<&str>, reached_cut: bool) -> Value {
    let session_id = records
        .iter()
        .find(|entry| entry.get("type").and_then(Value::as_str) == Some("session"))
        .and_then(|entry| entry.get("id").and_then(Value::as_str))
        .filter(|id| !id.trim().is_empty());
    let (selected, ancestry_complete) = layout_compat::activity_branch(records);
    let mut complete = reached_cut && ancestry_complete;
    let mut start = None;
    let mut end = None;
    let mut count = 0_u64;
    for entry in selected {
        if let Some(ts) = entry
            .get("ts")
            .and_then(Value::as_u64)
            .filter(|value| *value <= MAX_SAFE_MS)
        {
            if end.is_some_and(|last| ts < last) {
                complete = false;
            }
            start.get_or_insert(ts);
            end = Some(ts);
            count += 1;
        }
    }
    serde_json::json!({
        "sessionId": session_id, "stopMessageId": stop, "complete": complete,
        "startMs": if complete { start } else { None },
        "endMs": if complete { end } else { None },
        "activityCount": if complete { count } else { 0 }
    })
}

#[cfg(test)]
mod tests;
