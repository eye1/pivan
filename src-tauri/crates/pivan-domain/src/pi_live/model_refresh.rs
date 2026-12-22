use std::path::Path;

use serde_json::Value;

pub const EXTENSION_FILE: &str = "pivanReloadModels.ts";
pub const REQUEST: &str = "pivan_reload_models";
const COMMAND: &str = "pivan-reload-models";
const ID_PREFIX: &str = "pivan-reload-models-";

#[derive(Debug, PartialEq)]
pub enum ReloadEvent {
    Dispatch {
        id: String,
        prompt: Value,
    },
    Complete {
        id: String,
        error: Option<&'static str>,
    },
    Skip,
}

fn request_id(value: &Value, key: &str) -> Option<String> {
    let id = value.get(key)?.as_str()?;
    let suffix = id.strip_prefix(ID_PREFIX)?;
    (!suffix.is_empty()
        && suffix.len() <= 80
        && suffix
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'-'))
    .then(|| id.to_string())
}

pub fn probe(value: &Value) -> Result<Value, &'static str> {
    let id = request_id(value, "id").ok_or("Invalid Pi model reload request ID")?;
    Ok(serde_json::json!({"type":"get_commands", "id":id}))
}

fn confirmed_extension(value: &Value) -> bool {
    value.get("success").and_then(Value::as_bool) == Some(true)
        && value
            .pointer("/data/commands")
            .and_then(Value::as_array)
            .is_some_and(|commands| {
                commands.iter().any(|entry| {
                    entry.get("name").and_then(Value::as_str) == Some(COMMAND)
                        && entry.get("source").and_then(Value::as_str) == Some("extension")
                        && entry
                            .pointer("/sourceInfo/path")
                            .and_then(Value::as_str)
                            .is_some_and(|path| {
                                let path = Path::new(path);
                                path.is_absolute()
                                    && path.file_name().is_some_and(|file| file == EXTENSION_FILE)
                            })
                })
            })
}

pub fn observe(value: &Value) -> Option<ReloadEvent> {
    match value.get("type")?.as_str()? {
        "response" => match value.get("command")?.as_str()? {
            "get_commands" => {
                let id = request_id(value, "id")?;
                if !confirmed_extension(value) {
                    return Some(ReloadEvent::Complete {
                        id,
                        error: Some("Model refresh is unavailable in this session."),
                    });
                }
                let prompt = serde_json::json!({"type":"prompt", "id":id, "message":format!("/{COMMAND} {id}")});
                Some(ReloadEvent::Dispatch { id, prompt })
            }
            "prompt" => {
                let id = request_id(value, "id")?;
                if value.get("success").and_then(Value::as_bool) == Some(true)
                    && value.pointer("/data/disposition").and_then(Value::as_str) == Some("handled")
                {
                    Some(ReloadEvent::Skip)
                } else {
                    Some(ReloadEvent::Complete {
                        id,
                        error: Some("Pi did not handle the model refresh."),
                    })
                }
            }
            _ => None,
        },
        "extension_ui_request"
            if value.get("method").and_then(Value::as_str) == Some("setStatus") =>
        {
            let id = request_id(value, "statusKey")?;
            let success = value.get("statusText").and_then(Value::as_str) == Some("ok");
            Some(ReloadEvent::Complete {
                id,
                error: (!success).then_some("Pi could not refresh model choices."),
            })
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests;
