//! Settings read/modify/write preserves unrelated keys and historical fallback/partial effects.
use pivan_domain::pi_history::settings::frontend_to_settings_key;
use serde_json::Value;

pub trait SettingsStore {
    fn read(&self) -> Result<String, String>;
    fn write(&self, content: &str) -> Result<(), String>;
}

pub fn read_settings_json(store: &impl SettingsStore) -> Result<String, String> {
    store.read()
}

pub fn write_settings_key(
    store: &impl SettingsStore,
    key: &str,
    value: &Value,
) -> Result<(), String> {
    let content = store.read().unwrap_or_else(|_| "{}".to_string());
    let mut settings: Value = serde_json::from_str(&content).unwrap_or(serde_json::json!({}));
    if let Some(obj) = settings.as_object_mut() {
        obj.insert(frontend_to_settings_key(key).to_string(), value.clone());
    }
    let pretty = serde_json::to_string_pretty(&settings)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    store.write(&pretty)
}
