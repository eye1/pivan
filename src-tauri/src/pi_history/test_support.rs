use super::*;

struct NativeSettings {
    path: PathBuf,
}

impl pivan_application::pi_history::settings::SettingsStore for NativeSettings {
    fn read(&self) -> Result<String, String> {
        fs::read_to_string(&self.path).map_err(|e| format!("Failed to read settings.json: {e}"))
    }
    fn write(&self, content: &str) -> Result<(), String> {
        fs::write(&self.path, content).map_err(|e| format!("Failed to write settings.json: {e}"))
    }
}

pub(crate) fn read_settings_json() -> Result<String, String> {
    pivan_application::pi_history::settings::read_settings_json(&NativeSettings {
        path: pi_agent_dir()?.join("settings.json"),
    })
}

pub(crate) fn write_settings_key(key: &str, value: &JsonValue) -> Result<(), String> {
    pivan_application::pi_history::settings::write_settings_key(
        &NativeSettings {
            path: pi_agent_dir()?.join("settings.json"),
        },
        key,
        value,
    )
}
