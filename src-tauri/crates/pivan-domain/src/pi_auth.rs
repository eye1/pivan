//! Shared authentication results; no credential storage or provider policy.
use serde::{Deserialize, Serialize};
use serde_json::Value as JsonValue;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthMethodOption {
    #[serde(rename = "type")]
    pub method_type: String,
    pub label: String,
    pub interactive: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthProviderOption {
    pub id: String,
    pub name: String,
    pub methods: Vec<PiAuthMethodOption>,
    pub status: String,
    pub source_label: Option<String>,
    pub stored_credential: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthListResult {
    pub providers: Vec<PiAuthProviderOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthOperationResult {
    pub ok: bool,
    pub provider_id: Option<String>,
    pub provider_name: Option<String>,
    pub message: String,
    pub events: Vec<JsonValue>,
    pub providers: Vec<PiAuthProviderOption>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiAuthStartResult {
    pub operation_id: String,
}

/// Requested correlation is lexical only; generation stays with the native clock/counter.
pub fn requested_operation_id(requested: Option<String>) -> Option<String> {
    let sanitized = requested
        .unwrap_or_default()
        .chars()
        .filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-' || *ch == '_')
        .take(80)
        .collect::<String>();
    if sanitized.is_empty() {
        None
    } else {
        Some(sanitized)
    }
}
