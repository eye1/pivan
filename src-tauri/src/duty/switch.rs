use std::{
    collections::BTreeMap,
    fs,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
};

use serde::{Deserialize, Serialize};

static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Switches {
    schema_version: u32,
    workspaces: BTreeMap<String, BTreeMap<String, i64>>,
}

pub(super) fn path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .map(|dir| dir.join("duty-switches.json"))
        .ok_or_else(|| "Cannot locate the Duty switches: home directory unavailable".into())
}

fn read(path: &Path) -> Result<Switches, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Ok(Switches {
                schema_version: 1,
                workspaces: BTreeMap::new(),
            });
        }
        Err(error) => return Err(format!("Cannot read the Duty switches: {error}")),
    };
    let value: Switches = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid Duty switches: {error}"))?;
    if value.schema_version != 1 {
        return Err("Unsupported Duty switch version".into());
    }
    Ok(value)
}

pub(super) fn epics(path: &Path, workspace: &str) -> Result<BTreeMap<String, i64>, String> {
    Ok(read(path)?.workspaces.remove(workspace).unwrap_or_default())
}

pub(super) fn save(
    path: &Path,
    workspace: &str,
    epic: &str,
    enabled: bool,
    now_ms: i64,
) -> Result<(), String> {
    let _guard = WRITE_LOCK.lock().map_err(|error| error.to_string())?;
    let mut value = read(path)?;
    let epics = value.workspaces.entry(workspace.to_owned()).or_default();
    if enabled {
        epics.entry(epic.to_owned()).or_insert(now_ms);
    } else {
        epics.remove(epic);
    }
    let bytes = serde_json::to_vec_pretty(&value).map_err(|error| error.to_string())?;
    fs::create_dir_all(path.parent().ok_or("Missing Duty switch directory")?)
        .map_err(|error| format!("Cannot create the Duty switch directory: {error}"))?;
    crate::atomic_file::replace(path, &bytes)
        .map_err(|error| format!("Cannot save the Duty switches: {error}"))
}

#[cfg(test)]
#[path = "switch_tests.rs"]
mod tests;
