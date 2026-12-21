#[cfg(target_os = "macos")]
mod macos;

use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::PathBuf,
    sync::Mutex,
};

static PREFERENCE: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Target {
    pub(crate) workspace: String,
    pub(crate) session_id: String,
    pub(crate) task: Option<String>,
}

#[derive(Debug)]
pub(crate) struct Notification {
    pub(crate) target: Target,
    text: String,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "status", content = "message", rename_all = "kebab-case")]
enum Outcome {
    #[cfg(target_os = "macos")]
    Delivered(&'static str),
    Suppressed(&'static str),
    #[cfg(target_os = "macos")]
    NotPermitted(&'static str),
    Unknown(&'static str),
}

impl Notification {
    pub(crate) fn new(target: Target, raw: &str) -> Result<Self, String> {
        if raw.len() > 256 {
            return Err("Notification reason exceeds 256 UTF-8 bytes".into());
        }
        let plain: String = raw.chars().filter(|ch| !ch.is_control()).collect();
        let text = plain.trim();
        if text.is_empty() {
            return Err("Supply a nonblank notification reason on stdin".into());
        }
        Ok(Self {
            target,
            text: text.to_owned(),
        })
    }

    pub(crate) fn deliver(self) -> serde_json::Value {
        serde_json::json!(deliver_if_enabled(enabled(), || {
            deliver(self.target, self.text)
        }))
    }
}

fn deliver_if_enabled(setting: Result<bool, String>, post: impl FnOnce() -> Outcome) -> Outcome {
    match setting {
        Ok(true) => post(),
        Ok(false) => Outcome::Suppressed("Needs-you notifications are off in Pivan Settings."),
        Err(_) => Outcome::Unknown("Could not read the Pivan notification setting."),
    }
}

#[cfg(target_os = "macos")]
fn deliver(target: Target, text: String) -> Outcome {
    macos::deliver(target, text)
}

#[cfg(not(target_os = "macos"))]
fn deliver(_: Target, _: String) -> Outcome {
    Outcome::Unknown("This platform does not support Pivan notifications.")
}

#[cfg(target_os = "macos")]
pub(crate) fn install(app: &tauri::AppHandle) {
    macos::install(app);
}

fn path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .filter(|root| root.is_absolute())
        .map(|dir| dir.join("needs-you-notifications.json"))
        .ok_or_else(|| "Notification settings storage is unavailable".into())
}

pub(crate) fn enabled() -> Result<bool, String> {
    let path = path()?;
    let file = match File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK)
        .open(&path)
    {
        Ok(file) => file,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound && !path.is_symlink() => {
            return Ok(true);
        }
        Err(error) => {
            return Err(format!(
                "Cannot open the notification setting: {}",
                error.kind()
            ))
        }
    };
    if !file.metadata().is_ok_and(|meta| meta.is_file()) {
        return Err("Invalid notification setting file".into());
    }
    let mut bytes = Vec::new();
    file.take(17)
        .read_to_end(&mut bytes)
        .map_err(|error| format!("Cannot read the notification setting: {}", error.kind()))?;
    if bytes.len() > 16 {
        return Err("Oversized notification setting file".into());
    }
    serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid notification setting file: {:?}", error.classify()))
}

pub(crate) fn set_enabled(enabled: bool) -> Result<bool, String> {
    let _guard = PREFERENCE
        .lock()
        .map_err(|error| format!("Notification settings are unavailable: {error}"))?;
    self::enabled()?;
    let path = path()?;
    fs::create_dir_all(
        path.parent()
            .ok_or("Notification settings directory is unavailable")?,
    )
    .map_err(|error| {
        format!(
            "Cannot create the notification settings directory: {}",
            error.kind()
        )
    })?;
    crate::atomic_file::replace(&path, if enabled { b"true\n" } else { b"false\n" })
        .map_err(|error| format!("Cannot save the notification setting: {}", error.kind()))?;
    Ok(enabled)
}

#[cfg(test)]
mod tests;
