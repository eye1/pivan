use std::{
    collections::BTreeMap,
    path::{Path, PathBuf},
    sync::{Mutex, MutexGuard},
};

use serde::{Deserialize, Serialize};

static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Setting {
    schema_version: u32,
    on: bool,
    since: BTreeMap<String, i64>,
}

pub(super) fn path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .map(|dir| dir.join("duty.json"))
        .ok_or_else(|| "Cannot locate the Duty setting: home directory unavailable".into())
}

fn lock() -> MutexGuard<'static, ()> {
    WRITE_LOCK
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

fn read(path: &Path) -> Result<Setting, String> {
    let text = super::work::read_optional(path)
        .map_err(|error| format!("Cannot read the Duty setting: {error}"))?;
    let Some(text) = text else {
        return Ok(Setting {
            schema_version: 1,
            on: true,
            since: BTreeMap::new(),
        });
    };
    let value: Setting =
        serde_json::from_str(&text).map_err(|error| format!("Invalid Duty setting: {error}"))?;
    if value.schema_version != 1 {
        return Err("Unsupported Duty setting version".into());
    }
    Ok(value)
}

fn save(path: &Path, value: &Setting) -> Result<(), String> {
    let bytes = serde_json::to_vec_pretty(value).map_err(|error| error.to_string())?;
    std::fs::create_dir_all(path.parent().ok_or("Missing Duty setting directory")?)
        .map_err(|error| format!("Cannot create the Duty setting directory: {error}"))?;
    crate::atomic_file::replace(path, &bytes)
        .map_err(|error| format!("Cannot save the Duty setting: {error}"))
}

pub(super) fn on(path: &Path) -> Result<bool, String> {
    Ok(read(path)?.on)
}

pub(super) fn since(path: &Path, workspace: &str) -> Result<Option<i64>, String> {
    let value = read(path)?;
    Ok(value.since.get(workspace).copied().filter(|_| value.on))
}

pub(super) fn open(path: &Path, workspace: &str, now_ms: i64) -> Result<bool, String> {
    let _guard = lock();
    let mut value = read(path)?;
    if value.on && !value.since.contains_key(workspace) {
        value.since.insert(workspace.to_owned(), now_ms);
        save(path, &value)?;
    }
    Ok(value.on)
}

pub(super) fn set(
    path: &Path,
    on: bool,
    workspace: Option<&str>,
    now_ms: i64,
) -> Result<(), String> {
    let _guard = lock();
    let mut value = read(path)?;
    if value.on == on {
        return Ok(());
    }
    value.on = on;
    value.since = workspace
        .filter(|_| on)
        .map(|workspace| (workspace.to_owned(), now_ms))
        .into_iter()
        .collect();
    save(path, &value)
}

#[cfg(test)]
#[path = "switch_tests.rs"]
mod tests;
