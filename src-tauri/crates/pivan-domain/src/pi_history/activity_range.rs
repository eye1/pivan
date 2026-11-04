//! Complete applicable activity bounds, independent of display tail and phase accounting.
use serde_json::Value;
use std::collections::{HashMap, HashSet};

const MAX_SAFE_MS: u64 = 9_007_199_254_740_991;

/// Preserve provenance before the native display projection substitutes physical line numbers.
/// This companion retains no message bodies and requires no second storage pass.
pub fn record(entry: &Value, has_activity: bool) -> Value {
    let timestamp = entry["message"]["timestamp"]
        .as_u64()
        .filter(|value| *value <= MAX_SAFE_MS)
        .or_else(|| {
            entry["timestamp"].as_str().and_then(|value| {
                chrono::DateTime::parse_from_rfc3339(value)
                    .ok()
                    .and_then(|time| u64::try_from(time.timestamp_millis()).ok())
                    .filter(|value| *value <= MAX_SAFE_MS)
            })
        });
    let mut fact = serde_json::json!({
        "type": entry["type"], "id": entry["id"],
        "ts": if has_activity { timestamp } else { None }
    });
    if let Some(parent) = entry.get("parentId") {
        fact["parentId"] = parent.clone();
    }
    fact
}

/// Follow the selected last leaf (or inclusive cut), not unrelated physical branches.
/// Legacy linear histories are supported; ambiguous/broken ancestry fails closed.
pub fn derive(records: &[Value], stop: Option<&str>, reached_cut: bool) -> Value {
    let session_id = records
        .iter()
        .find(|entry| entry["type"] == "session")
        .and_then(|entry| entry["id"].as_str())
        .filter(|id| !id.trim().is_empty());
    let mut complete = reached_cut;
    let mut selected = Vec::new();
    let history: Vec<_> = records
        .iter()
        .filter(|entry| entry["type"] != "session")
        .collect();
    if history.iter().any(|entry| entry.get("parentId").is_some()) {
        let mut index = HashMap::new();
        for (i, entry) in history.iter().enumerate() {
            if let Some(id) = entry["id"].as_str() {
                if index.insert(id, i).is_some() {
                    complete = false;
                }
            } else {
                complete = false;
            }
        }
        let mut current = history.len().checked_sub(1);
        let mut visited = HashSet::new();
        while let Some(i) = current {
            if !visited.insert(i) {
                complete = false;
                break;
            }
            let entry = history[i];
            selected.push(entry);
            current = match entry.get("parentId") {
                Some(Value::Null) => None,
                Some(Value::String(parent)) => match index.get(parent.as_str()) {
                    Some(parent) if *parent < i => Some(*parent),
                    _ => {
                        complete = false;
                        None
                    }
                },
                _ => {
                    complete = false;
                    None
                }
            };
        }
        selected.reverse();
    } else {
        selected = history;
    }
    let mut start = None;
    let mut end = None;
    let mut count = 0_u64;
    for entry in selected {
        if let Some(ts) = entry["ts"].as_u64().filter(|value| *value <= MAX_SAFE_MS) {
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
mod tests {
    use super::*;
    #[test]
    fn invalid_provenance_partial_intervals_and_ambiguous_scope_stay_unavailable() {
        let message = |ts: Value| {
            record(
                &serde_json::json!({"type":"message", "message":{"timestamp":ts}}),
                true,
            )
        };
        for ts in [
            Value::Null,
            serde_json::json!(-1),
            serde_json::json!(1e100),
            serde_json::json!("1000"),
        ] {
            assert_eq!(message(ts)["ts"], Value::Null);
        }
        assert_eq!(
            derive(&[message(serde_json::json!(1000))], None, true)["activityCount"],
            1
        );
        let zero = derive(
            &[
                message(serde_json::json!(1000)),
                message(serde_json::json!(1000)),
            ],
            None,
            true,
        );
        assert_eq!(zero["complete"], true);
        assert_eq!(zero["startMs"], zero["endMs"]);
        for records in [
            vec![
                message(serde_json::json!(2000)),
                message(serde_json::json!(1000)),
                message(serde_json::json!(3000)),
            ],
            vec![serde_json::json!({"id":"a","parentId":"missing","ts":1000})],
            vec![serde_json::json!({"id":"a","parentId":"a","ts":1000})],
            vec![
                serde_json::json!({"id":"a","parentId":null,"ts":1000}),
                serde_json::json!({"id":"a","parentId":"a","ts":2000}),
            ],
        ] {
            assert_eq!(derive(&records, None, true)["complete"], false);
        }
        assert_eq!(derive(&[], Some("missing"), false)["complete"], false);
    }
}
