use serde_json::Value as JsonValue;
use std::path::Path;

#[derive(Clone, Debug, Default)]
pub struct SessionCatalogMeta {
    pub label: String,
    pub created_ts: String,
    pub last_ts: String,
    pub session_id: Option<String>,
}

pub struct SessionMeta {
    default_label: String,
    label: String,
    created_ts: String,
    last_ts: String,
    session_id: Option<String>,
}

impl SessionMeta {
    pub fn new(path: &Path) -> Self {
        let default_label = path
            .file_stem()
            .and_then(|n| n.to_str())
            .unwrap_or("unknown")
            .to_string();
        Self {
            label: default_label.clone(),
            default_label,
            created_ts: String::new(),
            last_ts: String::new(),
            session_id: None,
        }
    }

    pub fn default_label(&self) -> &str {
        &self.default_label
    }

    pub fn user_fallback(&self, entry: &JsonValue) -> String {
        let mut unnamed = Self {
            default_label: self.default_label.clone(),
            label: self.default_label.clone(),
            created_ts: String::new(),
            last_ts: String::new(),
            session_id: None,
        };
        apply_session_message_meta(&mut unnamed, entry);
        unnamed.label
    }

    pub fn finish(mut self) -> SessionCatalogMeta {
        if self.last_ts.is_empty() {
            self.last_ts = self.created_ts.clone();
        }
        SessionCatalogMeta {
            label: self.label,
            created_ts: self.created_ts,
            last_ts: self.last_ts,
            session_id: self.session_id,
        }
    }
}

pub fn apply_session_meta_entry(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        if !ts.is_empty() {
            meta.last_ts = ts.to_string();
        }
    }

    match entry.get("type").and_then(|v| v.as_str()).unwrap_or("") {
        "session_info" => apply_session_info_meta(meta, entry),
        "session" => apply_session_start_meta(meta, entry),
        "message" => apply_session_message_meta(meta, entry),
        _ => {}
    }
}

fn apply_session_info_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if let Some(name) = entry.get("name").and_then(|v| v.as_str()) {
        if !name.trim().is_empty() {
            meta.label = name.to_string();
        }
    }
}

fn apply_session_start_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    if meta.session_id.is_none() {
        meta.session_id = entry
            .get("id")
            .and_then(JsonValue::as_str)
            .filter(|id| !id.trim().is_empty())
            .map(str::to_owned);
    }
    if let Some(ts) = entry.get("timestamp").and_then(|v| v.as_str()) {
        meta.created_ts = ts.to_string();
    }
}

fn apply_session_message_meta(meta: &mut SessionMeta, entry: &JsonValue) {
    let Some(msg) = entry.get("message") else {
        return;
    };
    if meta.label != meta.default_label || msg.get("role").and_then(|v| v.as_str()) != Some("user")
    {
        return;
    }
    let Some(content) = msg.get("content") else {
        return;
    };
    let text = message_content_label_text(content);
    let text = super::prompt_context::operator_prompt_display_text(&text).unwrap_or(text);
    if !text.is_empty() {
        meta.label = truncate_session_label(&text);
    }
}

fn message_content_label_text(content: &JsonValue) -> String {
    if let Some(s) = content.as_str() {
        return s.to_string();
    }
    content
        .as_array()
        .map(|blocks| {
            blocks
                .iter()
                .filter_map(|block| block.get("text").and_then(|v| v.as_str()))
                .collect::<Vec<_>>()
                .join(" ")
        })
        .unwrap_or_default()
}

fn truncate_session_label(text: &str) -> String {
    let truncated: String = text.chars().take(120).collect();
    if text.len() > 120 {
        format!("{}…", truncated)
    } else {
        truncated
    }
}

#[cfg(test)]
mod tests;
