use std::path::Path;

use pivan_application::pi_live::StreamItem;
use pivan_domain::pi_live::{model_refresh, model_refresh::ReloadEvent, PiRpcEvent};
use serde_json::{json, Value};

const SOURCE: &str = include_str!("../../../src/piExtensions/pivanReloadModels.ts");

pub(super) fn materialize(path: &Path) -> Result<(), String> {
    if std::fs::read_to_string(path).ok().as_deref() != Some(SOURCE) {
        crate::atomic_file::replace(path, SOURCE.as_bytes())
            .map_err(|error| format!("Failed to materialize Pi model reload extension: {error}"))?;
    }
    Ok(())
}

fn result(id: String, error: Option<&str>) -> StreamItem {
    StreamItem::Event(PiRpcEvent::Response {
        id: Some(Value::String(id)),
        command: model_refresh::REQUEST.into(),
        data: Value::Null,
        success: error.is_none(),
        error: error.map(|message| json!({"message":message})),
    })
}

pub(super) fn intercept(
    value: &Value,
    mut send: impl FnMut(&Value) -> Result<(), String>,
) -> Option<StreamItem> {
    match model_refresh::observe(value)? {
        ReloadEvent::Dispatch { id, prompt } => Some(if send(&prompt).is_ok() {
            StreamItem::Skip
        } else {
            result(id, Some("Could not reach this session."))
        }),
        ReloadEvent::Complete { id, error } => Some(result(id, error)),
        ReloadEvent::Skip => Some(StreamItem::Skip),
    }
}
