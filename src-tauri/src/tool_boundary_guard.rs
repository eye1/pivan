//! Live-session-owned atomic configuration. Never persistence or restart authority.
use std::io::Write;
use std::path::{Path, PathBuf};

pub(crate) struct SessionToolBoundaryGuard {
    directory: tempfile::TempDir,
    enabled: bool,
}

impl SessionToolBoundaryGuard {
    /// Publish protection before a child can inherit the path or execute tools.
    pub(crate) fn new(cache_root: &Path) -> Result<Self, String> {
        std::fs::create_dir_all(cache_root).map_err(|e| e.to_string())?;
        let directory = tempfile::Builder::new()
            .prefix("tool-boundary-")
            .tempdir_in(cache_root)
            .map_err(|e| e.to_string())?;
        let mut guard = Self {
            directory,
            enabled: true,
        };
        guard.publish(true)?;
        Ok(guard)
    }

    pub(crate) fn publish(&mut self, enabled: bool) -> Result<(), String> {
        let mut staged =
            tempfile::NamedTempFile::new_in(self.directory.path()).map_err(|e| e.to_string())?;
        write!(
            staged,
            "{}",
            serde_json::json!({"schemaVersion": 1, "enabled": enabled})
        )
        .map_err(|e| e.to_string())?;
        staged
            .persist(self.config_path())
            .map_err(|e| e.to_string())?;
        self.enabled = enabled;
        Ok(())
    }

    pub(crate) fn enabled(&self) -> bool {
        self.enabled
    }

    pub(crate) fn config_path(&self) -> PathBuf {
        self.directory.path().join("config.json")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn read(guard: &SessionToolBoundaryGuard) -> serde_json::Value {
        serde_json::from_str(&std::fs::read_to_string(guard.config_path()).unwrap()).unwrap()
    }

    #[test]
    fn new_and_resumed_workers_are_enabled_and_update_drop_isolated() {
        let cache = tempfile::tempdir().unwrap();
        let mut a = SessionToolBoundaryGuard::new(cache.path()).unwrap();
        let b = SessionToolBoundaryGuard::new(cache.path()).unwrap();
        assert_ne!(a.config_path(), b.config_path());
        assert_eq!(
            read(&a),
            serde_json::json!({"schemaVersion":1,"enabled":true})
        );
        let path = a.config_path();
        for enabled in [false, true, false] {
            a.publish(enabled).unwrap();
            assert_eq!(a.config_path(), path);
            assert_eq!(read(&a)["enabled"], enabled);
            assert_eq!(read(&b)["enabled"], true);
        }
        drop(a);
        assert!(!path.exists());
        assert_eq!(read(&b)["enabled"], true);
        let resumed = SessionToolBoundaryGuard::new(cache.path()).unwrap();
        assert_eq!(read(&resumed)["enabled"], true);
    }

    #[test]
    fn failed_initialization_refuses_startup() {
        let file = tempfile::NamedTempFile::new().unwrap();
        assert!(SessionToolBoundaryGuard::new(file.path()).is_err());
    }

    #[test]
    fn failed_replacement_keeps_confirmed_value_and_allows_retry() {
        let cache = tempfile::tempdir().unwrap();
        let mut guard = SessionToolBoundaryGuard::new(cache.path()).unwrap();
        let path = guard.config_path();
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(guard.publish(false).is_err());
        assert!(guard.enabled());
        std::fs::remove_dir(&path).unwrap();
        guard.publish(false).unwrap();
        assert!(!guard.enabled());
        assert_eq!(read(&guard)["enabled"], false);
    }
}
