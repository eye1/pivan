//! Local preference IO and automatic-sync admission. Manual Git is deliberately separate.
use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};

static PREFERENCES_LOCK: Mutex<()> = Mutex::new(());
pub(crate) const SKIPPED: &str = "Automatic workspace Git sync skipped.";

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preference {
    pub workspace_root: String,
    pub enabled: bool,
    pub revision: u64,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Preferences {
    schema_version: u32,
    revision: u64,
    workspaces: BTreeMap<String, bool>,
}

fn state_path() -> Result<PathBuf, String> {
    crate::workspace_ops::pivan_app_support_dir()
        .map(|dir| dir.join("workspace-auto-sync.json"))
        .ok_or_else(|| "Cannot save automatic sync preference: HOME unavailable".into())
}

fn read(path: &Path) -> Result<Preferences, String> {
    let bytes =
        fs::read(path).map_err(|e| format!("Cannot read automatic sync preference: {e}"))?;
    let value: Preferences = serde_json::from_slice(&bytes)
        .map_err(|e| format!("Invalid automatic sync preference: {e}"))?;
    if value.schema_version != 1 {
        return Err("Unsupported automatic sync preference version".into());
    }
    Ok(value)
}

fn write(path: &Path, value: &Preferences) -> Result<(), String> {
    let parent = path.parent().ok_or("Missing preference directory")?;
    fs::create_dir_all(parent).map_err(|e| format!("Cannot create preference directory: {e}"))?;
    let temporary = path.with_extension("json.tmp");
    let bytes = serde_json::to_vec_pretty(value).map_err(|e| e.to_string())?;
    fs::write(&temporary, bytes)
        .map_err(|e| format!("Cannot save automatic sync preference: {e}"))?;
    fs::rename(&temporary, path)
        .map_err(|e| format!("Cannot commit automatic sync preference: {e}"))
}

fn initialize_at(path: &Path, legacy_root: Option<PathBuf>) -> Result<(), String> {
    match fs::metadata(path) {
        Ok(_) => return read(path).map(|_| ()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
        Err(error) => return Err(format!("Cannot inspect automatic sync preference: {error}")),
    }
    let mut workspaces = BTreeMap::new();
    if let Some(root) = legacy_root {
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        workspaces.insert(root.to_string_lossy().into_owned(), true);
    }
    // Persist even for fresh installs, BEFORE onboarding can save workspace.json.
    write(
        path,
        &Preferences {
            schema_version: 1,
            revision: 0,
            workspaces,
        },
    )
}

pub(crate) fn initialize() -> Result<(), String> {
    let _guard = PREFERENCES_LOCK.lock().map_err(|e| e.to_string())?;
    initialize_at(
        &state_path()?,
        crate::workspace_ops::legacy_auto_sync_workspace(),
    )
}

fn selected_root(expected: &str) -> Result<PathBuf, String> {
    let root = crate::workspace_ops::current_workspace_root()?
        .canonicalize()
        .map_err(|e| e.to_string())?;
    let expected_root = Path::new(expected)
        .canonicalize()
        .map_err(|e| e.to_string())?;
    if root != expected_root {
        return Err("Workspace changed; reload the automatic sync preference".into());
    }
    Ok(root)
}

pub(crate) fn get(workspace_root: String) -> Result<Preference, String> {
    let key = selected_root(&workspace_root)?
        .to_string_lossy()
        .into_owned();
    let _guard = PREFERENCES_LOCK.lock().map_err(|e| e.to_string())?;
    let value = read(&state_path()?)?;
    Ok(Preference {
        enabled: value.workspaces.get(&key).copied().unwrap_or(false),
        workspace_root,
        revision: value.revision,
    })
}

pub(crate) fn set(workspace_root: String, enabled: bool) -> Result<Preference, String> {
    let key = selected_root(&workspace_root)?
        .to_string_lossy()
        .into_owned();
    let _guard = PREFERENCES_LOCK.lock().map_err(|e| e.to_string())?;
    let path = state_path()?;
    let mut value = read(&path)?;
    value.revision = value
        .revision
        .checked_add(1)
        .ok_or("Preference revision exhausted")?;
    value.workspaces.insert(key, enabled);
    write(&path, &value)?;
    Ok(Preference {
        workspace_root,
        enabled,
        revision: value.revision,
    })
}

/// Called after waiting for the Git lock. A stale root/revision or unreadable
/// preference never authorizes mutation. Existing operations finish normally.
pub(crate) fn admitted(request: &Preference) -> Result<bool, String> {
    if !request.enabled {
        return Ok(false);
    }
    let current = match get(request.workspace_root.clone()) {
        Ok(value) => value,
        Err(_) => return Ok(false),
    };
    Ok(current.enabled && current.revision == request.revision)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn fresh_marker_precedes_selection_and_survives_restart() {
        let home = tempdir().unwrap();
        let path = home.path().join("preferences.json");
        initialize_at(&path, None).unwrap();
        initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
        assert!(read(&path).unwrap().workspaces.is_empty());
    }

    #[test]
    fn legacy_migration_is_idempotent_and_explicit_choices_win() {
        let home = tempdir().unwrap();
        let path = home.path().join("preferences.json");
        let key = home
            .path()
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
        let mut saved = read(&path).unwrap();
        assert_eq!(saved.workspaces.get(&key), Some(&true));
        saved.workspaces.insert(key.clone(), false);
        saved.workspaces.insert(format!("{key}/other"), true);
        write(&path, &saved).unwrap();
        initialize_at(&path, Some(home.path().to_path_buf())).unwrap();
        let restored = read(&path).unwrap();
        assert_eq!(restored.workspaces.get(&key), Some(&false));
        assert_eq!(
            restored.workspaces.get(&format!("{key}/other")),
            Some(&true)
        );
        assert_eq!(restored.workspaces.get("/different/other"), None);
    }

    #[test]
    fn malformed_or_unwritable_storage_is_not_replaced_or_acknowledged() {
        let home = tempdir().unwrap();
        let path = home.path().join("preferences.json");
        fs::write(&path, "malformed").unwrap();
        assert!(initialize_at(&path, Some(home.path().to_path_buf())).is_err());
        assert_eq!(fs::read_to_string(&path).unwrap(), "malformed");
        assert!(initialize_at(&path.join("child"), None).is_err());
    }
}
