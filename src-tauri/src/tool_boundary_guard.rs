//! App-owned live projection of the frontend preference. Never restart authority.
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

#[derive(Default)]
pub(crate) struct ToolBoundaryGuardState(Mutex<Option<tempfile::TempDir>>);

impl ToolBoundaryGuardState {
    pub(crate) fn publish(&self, cache_root: &Path, enabled: bool) -> Result<(), String> {
        let mut directory = self.0.lock().map_err(|e| e.to_string())?;
        // Keep new state local until publication succeeds. Existing sessions keep the
        // previous complete file if creation, writing, or atomic replacement fails.
        let fresh = if directory.is_none() {
            std::fs::create_dir_all(cache_root).map_err(|e| e.to_string())?;
            Some(
                tempfile::Builder::new()
                    .prefix("tool-boundary-")
                    .tempdir_in(cache_root)
                    .map_err(|e| e.to_string())?,
            )
        } else {
            None
        };
        let root = directory
            .as_ref()
            .or(fresh.as_ref())
            .ok_or("Tool-boundary runtime directory unavailable")?
            .path();
        let mut staged = tempfile::NamedTempFile::new_in(root).map_err(|e| e.to_string())?;
        write!(
            staged,
            "{}",
            serde_json::json!({"schemaVersion": 1, "enabled": enabled})
        )
        .map_err(|e| e.to_string())?;
        staged
            .persist(root.join("config.json"))
            .map_err(|e| e.to_string())?;
        if let Some(fresh) = fresh {
            *directory = Some(fresh);
        }
        Ok(())
    }

    pub(crate) fn config_path(&self) -> Result<PathBuf, String> {
        self.0
            .lock()
            .map_err(|e| e.to_string())?
            .as_ref()
            .map(|directory| directory.path().join("config.json"))
            .ok_or_else(|| {
                "Tool-boundary guard preference is not initialized. Retry in App Settings.".into()
            })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hydration_and_updates_share_one_path_for_all_sessions() {
        let cache = tempfile::tempdir().unwrap();
        let state = ToolBoundaryGuardState::default();
        assert!(state.config_path().is_err());
        state.publish(cache.path(), false).unwrap();
        let first = state.config_path().unwrap();
        let second = state.config_path().unwrap();
        for enabled in [false, true, false, true] {
            state.publish(cache.path(), enabled).unwrap();
            assert_eq!(first, state.config_path().unwrap());
            for session in [&first, &second, &state.config_path().unwrap()] {
                let value: serde_json::Value =
                    serde_json::from_str(&std::fs::read_to_string(session).unwrap()).unwrap();
                assert_eq!(
                    value,
                    serde_json::json!({"schemaVersion": 1, "enabled": enabled})
                );
            }
        }
        let other_app = ToolBoundaryGuardState::default();
        other_app.publish(cache.path(), false).unwrap();
        assert_ne!(first, other_app.config_path().unwrap());
    }

    #[test]
    fn failed_initialization_does_not_allow_startup() {
        let file = tempfile::NamedTempFile::new().unwrap();
        let state = ToolBoundaryGuardState::default();
        assert!(state.publish(file.path(), false).is_err());
        assert!(state.config_path().is_err());
    }

    #[test]
    fn failed_replacement_reports_error_and_allows_retry() {
        let cache = tempfile::tempdir().unwrap();
        let state = ToolBoundaryGuardState::default();
        state.publish(cache.path(), true).unwrap();
        let path = state.config_path().unwrap();
        let original = std::fs::read_to_string(&path).unwrap();
        // Force rename failure deterministically, even when tests run as root.
        std::fs::remove_file(&path).unwrap();
        std::fs::create_dir(&path).unwrap();
        assert!(state.publish(cache.path(), false).is_err());
        std::fs::remove_dir(&path).unwrap();
        std::fs::write(&path, original).unwrap();
        state.publish(cache.path(), true).unwrap();
    }
}
