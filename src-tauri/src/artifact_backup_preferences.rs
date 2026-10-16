//! Local, default-off artifact configuration. Never reads credential bytes.
use serde::{Deserialize, Serialize};
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
    sync::Mutex,
};
static LOCK: Mutex<()> = Mutex::new(());

#[derive(Clone, Debug, Default, Deserialize, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Configuration {
    pub enabled: bool,
    pub remote: String,
    pub folder: String,
}
impl Configuration {
    pub(crate) fn validate(&self) -> Result<(), String> {
        if self.remote.is_empty() && self.folder.is_empty() && !self.enabled {
            return Ok(());
        }
        if self.remote.len() > 128
            || !self
                .remote
                .as_bytes()
                .first()
                .is_some_and(u8::is_ascii_alphabetic)
            || !self
                .remote
                .bytes()
                .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
            || self.folder.len() > 2048
            || self.folder.is_empty()
            || self.folder.split('/').any(|p| {
                p.is_empty()
                    || p.starts_with('.')
                    || p.contains([':', '\\'])
                    || p.chars().any(char::is_control)
            })
        {
            return Err(
                "Choose a configured Drive alias and an explicit relative destination folder"
                    .into(),
            );
        }
        Ok(())
    }
    pub(crate) fn configured(&self) -> bool {
        !self.remote.is_empty() && self.validate().is_ok()
    }
    pub(crate) fn target(&self) -> String {
        format!("{}:{}", self.remote, self.folder)
    }
}
#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Preference {
    pub workspace_root: String,
    pub revision: u64,
    pub configuration: Configuration,
    pub last_success_at: Option<u64>,
}
#[derive(Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct Saved {
    schema_version: u32,
    revision: u64,
    workspaces: BTreeMap<String, Preference>,
}
fn path() -> Result<PathBuf, String> {
    crate::workspace_ops::pivan_app_support_dir()
        .map(|p| p.join("artifact-backup.json"))
        .ok_or("Artifact backup storage unavailable".into())
}
fn read(path: &Path) -> Result<Saved, String> {
    let bytes = match fs::read(path) {
        Ok(bytes) => bytes,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
            return Ok(Saved {
                schema_version: 1,
                ..Saved::default()
            })
        }
        Err(_) => return Err("Cannot read artifact backup settings".into()),
    };
    if bytes.len() > 4 * 1024 * 1024 {
        return Err("Artifact settings exceed storage capacity".into());
    }
    let value: Saved =
        serde_json::from_slice(&bytes).map_err(|_| "Malformed artifact backup settings")?;
    if value.schema_version != 1 {
        return Err("Unsupported artifact backup settings version".into());
    }
    for (root, preference) in &value.workspaces {
        if root != &preference.workspace_root {
            return Err("Invalid artifact workspace identity".into());
        }
        preference.configuration.validate()?;
    }
    Ok(value)
}
fn write(path: &Path, value: &Saved) -> Result<(), String> {
    fs::create_dir_all(path.parent().ok_or("Settings directory unavailable")?)
        .map_err(|_| "Cannot create artifact settings directory")?;
    let temporary = path.with_extension("json.tmp");
    fs::write(
        &temporary,
        serde_json::to_vec(value).map_err(|e| e.to_string())?,
    )
    .map_err(|_| "Cannot save artifact backup settings")?;
    fs::rename(temporary, path).map_err(|_| "Cannot commit artifact backup settings".into())
}
pub(crate) fn selected(expected: &str) -> Result<String, String> {
    let current = crate::workspace_ops::current_workspace_root()?
        .canonicalize()
        .map_err(|_| "Selected workspace unavailable")?;
    if current != Path::new(expected) || current.to_string_lossy() != expected {
        return Err("Workspace changed; reload artifact backup settings".into());
    }
    Ok(expected.into())
}
pub(crate) fn get(root: &str) -> Result<Preference, String> {
    selected(root)?;
    let _guard = LOCK
        .lock()
        .map_err(|_| "Artifact settings lock unavailable")?;
    let saved = read(&path()?)?;
    Ok(saved.workspaces.get(root).cloned().unwrap_or(Preference {
        workspace_root: root.into(),
        revision: saved.revision,
        configuration: Configuration::default(),
        last_success_at: None,
    }))
}
pub(crate) fn save(
    root: &str,
    configuration: Configuration,
    expected_revision: u64,
) -> Result<Preference, String> {
    selected(root)?;
    configuration.validate()?;
    let _guard = LOCK
        .lock()
        .map_err(|_| "Artifact settings lock unavailable")?;
    let path = path()?;
    let mut saved = read(&path)?;
    let current = saved.workspaces.get(root);
    if current.map_or(saved.revision, |p| p.revision) != expected_revision {
        return Err("Artifact settings changed; reload before saving".into());
    }
    let last_success_at = current
        .filter(|p| p.configuration.target() == configuration.target())
        .and_then(|p| p.last_success_at);
    saved.revision = saved
        .revision
        .checked_add(1)
        .ok_or("Artifact revision exhausted")?;
    let value = Preference {
        workspace_root: root.into(),
        revision: saved.revision,
        configuration,
        last_success_at,
    };
    saved.workspaces.insert(root.into(), value.clone());
    write(&path, &saved)?;
    Ok(value)
}
/// Retain verified scoped success only for the captured target, never relabel a target edit.
pub(crate) fn success(request: &Preference, at: u64) -> Result<(), String> {
    let _guard = LOCK
        .lock()
        .map_err(|_| "Artifact settings lock unavailable")?;
    let path = path()?;
    let mut saved = read(&path)?;
    if let Some(current) = saved.workspaces.get_mut(&request.workspace_root) {
        if current.configuration.target() == request.configuration.target() {
            current.last_success_at = Some(at);
            write(&path, &saved)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fresh_is_off_malformed_is_not_reset_and_roundtrip_retains_identity() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("prefs.json");
        assert!(read(&path).unwrap().workspaces.is_empty());
        assert!(!Configuration::default().enabled);
        let mut saved = read(&path).unwrap();
        saved.workspaces.insert(
            "/fixture".into(),
            Preference {
                workspace_root: "/fixture".into(),
                revision: 2,
                configuration: Configuration {
                    enabled: true,
                    remote: "drive".into(),
                    folder: "folder/a b".into(),
                },
                last_success_at: Some(123),
            },
        );
        write(&path, &saved).unwrap();
        assert_eq!(
            read(&path).unwrap().workspaces["/fixture"].last_success_at,
            Some(123)
        );
        fs::write(&path, "broken").unwrap();
        assert!(read(&path).is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), "broken");
    }
    #[test]
    fn save_revision_target_success_and_wrong_root_are_bound_to_selected_workspace() {
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = tempfile::tempdir().unwrap();
        let root = workspace.path().canonicalize().unwrap();
        fs::write(root.join("README.md"), "# Fixture").unwrap();
        fs::write(root.join("AGENTS.md"), "# Fixture").unwrap();
        fs::create_dir_all(root.join("epics")).unwrap();
        fs::create_dir_all(root.join(".agents/skills")).unwrap();
        let _isolation = crate::test_support::IsolatedWorkspaceRootGuard::set(&root, home.path());
        let root = root.to_str().unwrap();
        let fresh = get(root).unwrap();
        assert!(!fresh.configuration.enabled);
        assert!(get("/wrong-root").is_err());
        let configuration = Configuration {
            enabled: false,
            remote: "drive".into(),
            folder: "first".into(),
        };
        let first = save(root, configuration.clone(), fresh.revision).unwrap();
        success(&first, 100).unwrap();
        assert_eq!(get(root).unwrap().last_success_at, Some(100));
        assert!(save(root, configuration.clone(), fresh.revision).is_err());
        let next = save(
            root,
            Configuration {
                folder: "second".into(),
                ..configuration
            },
            first.revision,
        )
        .unwrap();
        assert_eq!(next.last_success_at, None);
        success(&first, 200).unwrap();
        assert_eq!(get(root).unwrap().last_success_at, None);
        assert_eq!(get(root).unwrap().configuration.folder, "second");
    }

    #[test]
    fn explicit_folder_no_backend_or_hidden_escape() {
        for folder in ["", "/root", "a/../b", ".hidden", "a//b", "a:b", "a\\b"] {
            assert!(Configuration {
                enabled: true,
                remote: "drive".into(),
                folder: folder.into()
            }
            .validate()
            .is_err());
        }
    }
}
