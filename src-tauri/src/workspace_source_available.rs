use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

static WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preferences {
    schema_version: u32,
    workspaces: BTreeMap<PathBuf, bool>,
}

fn state_path() -> Result<PathBuf, String> {
    crate::app_paths::pivan_app_support_dir()
        .map(|dir| dir.join("source-available.json"))
        .ok_or_else(|| "Cannot locate Pivan source preference: home directory unavailable".into())
}

fn read(path: &Path) -> Result<Preferences, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == ErrorKind::NotFound => {
            return Ok(Preferences {
                schema_version: 1,
                workspaces: BTreeMap::new(),
            });
        }
        Err(error) => return Err(format!("Cannot read Pivan source preference: {error}")),
    };
    let value: Preferences = serde_json::from_slice(&bytes)
        .map_err(|error| format!("Invalid Pivan source preference: {error}"))?;
    if value.schema_version != 1 {
        return Err("Unsupported Pivan source preference version".into());
    }
    Ok(value)
}

fn read_enabled(path: &Path, root: &Path) -> Result<bool, String> {
    Ok(read(path)?.workspaces.get(root).copied().unwrap_or(false))
}

fn save(path: &Path, root: PathBuf, enabled: bool) -> Result<bool, String> {
    let _guard = WRITE_LOCK.lock().map_err(|error| error.to_string())?;
    let mut value = read(path)?;
    value.workspaces.insert(root, enabled);
    let bytes = serde_json::to_vec_pretty(&value).map_err(|error| error.to_string())?;
    fs::create_dir_all(path.parent().ok_or("Missing preference directory")?)
        .map_err(|error| format!("Cannot create preference directory: {error}"))?;
    crate::atomic_file::replace(path, &bytes)
        .map_err(|error| format!("Cannot save Pivan source preference: {error}"))?;
    Ok(enabled)
}

fn canonical_root(root: &Path) -> Result<PathBuf, String> {
    root.canonicalize()
        .map_err(|error| format!("Cannot resolve workspace for Pivan source preference: {error}"))
}

fn selected_root(expected: &str) -> Result<PathBuf, String> {
    let root = canonical_root(&crate::workspace_ops::current_workspace_root()?)?;
    if root != canonical_root(Path::new(expected))? {
        return Err(
            "Workspace changed; reopen Settings to load its Pivan source preference".into(),
        );
    }
    Ok(root)
}

pub(crate) fn get(workspace_root: &str) -> Result<bool, String> {
    read_enabled(&state_path()?, &selected_root(workspace_root)?)
}

pub(crate) fn with_enabled<T>(
    root: &Path,
    effect: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
    let _guard = WRITE_LOCK.lock().map_err(|error| error.to_string())?;
    if !read_enabled(&state_path()?, &canonical_root(root)?)? {
        return Err("Pivan source available for changes is off. Open a fresh preview.".into());
    }
    effect()
}

pub(crate) fn set(workspace_root: &str, enabled: bool) -> Result<bool, String> {
    save(&state_path()?, selected_root(workspace_root)?, enabled)
}

pub(crate) fn session_value(workspace_root: &Path) -> &'static str {
    let enabled = (|| read_enabled(&state_path()?, &canonical_root(workspace_root)?))();
    match enabled {
        Ok(true) => "1",
        Ok(false) => "0",
        Err(error) => {
            eprintln!("[Pi start] Pivan source preference unavailable; using Off: {error}");
            "0"
        }
    }
}

#[cfg(test)]
mod tests;
