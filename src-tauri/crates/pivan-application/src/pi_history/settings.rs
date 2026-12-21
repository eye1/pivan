use serde_json::Value;

pub trait SettingsStore {
    fn read(&self) -> Result<String, String>;
    fn write(&self, content: &str) -> Result<(), String>;
}

pub fn write_control_key(
    store: &impl SettingsStore,
    key: &str,
    value: &Value,
) -> Result<Value, String> {
    let content = store.read()?;
    let updated =
        pivan_domain::pi_history::settings::update_control_settings(&content, key, value)?;
    store.write(&updated)?;
    pivan_domain::pi_history::settings::parse_control_settings(&updated)
}
