use super::pi_agent_dir;
use serde_json::Value as JsonValue;
use std::{fs, path::PathBuf};

#[cfg(test)]
mod tests;

struct ControlSettingsLock(PathBuf);
impl Drop for ControlSettingsLock {
    fn drop(&mut self) {
        if fs::remove_dir(&self.0).is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound)
        {
            eprintln!("[pi-history] Could not remove settings lock directory");
        }
    }
}
struct NativeControlSettings(PathBuf);
impl pivan_application::pi_history::settings::SettingsStore for NativeControlSettings {
    fn read(&self) -> Result<String, String> {
        match fs::symlink_metadata(&self.0) {
            Ok(metadata) if !metadata.file_type().is_file() => {
                return Err("settings.json must be a regular file, not a link or directory".into())
            }
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(format!("Failed to inspect settings.json: {e}"))
            }
            _ => {}
        }
        match fs::read_to_string(&self.0) {
            Ok(content) => Ok(content),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok("{}".into()),
            Err(e) => Err(format!("Failed to read settings.json: {e}")),
        }
    }
    fn write(&self, content: &str) -> Result<(), String> {
        use std::io::Write;
        static SEQUENCE: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
        let sequence = SEQUENCE.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        let temp = self
            .0
            .with_extension(format!("json.pivan-{}-{sequence}.tmp", std::process::id()));
        let mut created = false;
        let result = (|| {
            let mut options = fs::OpenOptions::new();
            options.write(true).create_new(true);
            #[cfg(unix)]
            {
                use std::os::unix::fs::OpenOptionsExt;
                options.mode(0o600);
            }
            let mut file = options.open(&temp)?;
            created = true;
            if let Ok(metadata) = fs::metadata(&self.0) {
                file.set_permissions(metadata.permissions())?;
            }
            file.write_all(content.as_bytes())?;
            file.sync_all()?;
            fs::rename(&temp, &self.0)
        })();
        if result.is_err()
            && created
            && fs::remove_file(&temp)
                .is_err_and(|error| error.kind() != std::io::ErrorKind::NotFound)
        {
            eprintln!("[pi-history] Could not remove temporary settings file");
        }
        result.map_err(|e: std::io::Error| format!("Failed to write settings.json: {e}"))
    }
}
pub(crate) fn control_settings_snapshot() -> Result<JsonValue, String> {
    use pivan_application::pi_history::settings::SettingsStore;
    let content = NativeControlSettings(pi_agent_dir()?.join("settings.json")).read()?;
    pivan_domain::pi_history::settings::parse_control_settings(&content)
}
pub(crate) fn write_control_setting(key: &str, value: &JsonValue) -> Result<JsonValue, String> {
    pivan_domain::pi_history::settings::control_path(key)?;
    if !value.is_boolean() {
        return Err("Pi configuration controls must be boolean".into());
    }
    let path = pi_agent_dir()?.join("settings.json");
    if let Ok(metadata) = fs::symlink_metadata(&path) {
        if !metadata.file_type().is_file() {
            return Err("settings.json must be a regular file, not a link or directory".into());
        }
    }
    fs::create_dir_all(path.parent().ok_or("Missing Pi settings directory")?)
        .map_err(|e| format!("Failed to create Pi settings directory: {e}"))?;
    let lock = path.with_extension("json.lock");
    fs::create_dir(&lock).map_err(|e| format!("Pi settings are busy or cannot be locked: {e}"))?;
    let _guard = ControlSettingsLock(lock);
    pivan_application::pi_history::settings::write_control_key(
        &NativeControlSettings(path),
        key,
        value,
    )
}
