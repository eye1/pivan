//! Estimated Bash file reads attached by Pivan's Bash delegate as display metadata.
//! Not provider context, not authority; malformed values are dropped, never repaired.
use serde_json::{Map, Value};

const MAX_READS: usize = 256;
const MAX_PATH_CHARS: usize = 4096;
const MAX_DETAILS_BYTES: usize = 64 * 1024;
const COMMANDS: [&str; 6] = ["cat", "nl", "head", "tail", "sed", "awk"];

fn bounded_count(value: &Value) -> Option<Value> {
    match value {
        Value::Null => Some(Value::Null),
        Value::Number(n) => n
            .as_u64()
            .filter(|n| *n <= 9_007_199_254_740_991)
            .map(Value::from),
        _ => None,
    }
}

fn line(value: &Value) -> Option<Value> {
    match bounded_count(value)? {
        Value::Number(n) if n.as_u64() == Some(0) => None,
        other => Some(other),
    }
}

fn read(value: &Value) -> Option<Value> {
    let path = value["path"].as_str().filter(|p| {
        p.starts_with('/')
            && p.len() <= MAX_PATH_CHARS
            && !p.chars().any(char::is_control)
            && !p.split('/').any(|part| part == "..")
    })?;
    let command = value["command"].as_str().filter(|c| COMMANDS.contains(c))?;
    let mut read = Map::new();
    read.insert("path".into(), serde_json::json!(path));
    read.insert("command".into(), serde_json::json!(command));
    read.insert("startLine".into(), line(&value["startLine"])?);
    read.insert("endLine".into(), line(&value["endLine"])?);
    read.insert("bytes".into(), bounded_count(&value["bytes"])?);
    read.insert("lines".into(), bounded_count(&value["lines"])?);
    Some(Value::Object(read))
}

/// Projects `details.pivanInferredReads` into the activity field `inferredReads`.
/// Only schema version 1 with a non-empty list of valid reads is accepted.
pub fn validated_inferred_reads(details: &Value) -> Option<Value> {
    let value = &details["pivanInferredReads"];
    if value["schemaVersion"] != 1 || serde_json::to_vec(value).ok()?.len() > MAX_DETAILS_BYTES {
        return None;
    }
    let reads = value["reads"].as_array()?;
    if reads.is_empty() || reads.len() > MAX_READS {
        return None;
    }
    let reads = reads.iter().map(read).collect::<Option<Vec<_>>>()?;
    Some(Value::Array(reads))
}

#[cfg(test)]
mod tests;
