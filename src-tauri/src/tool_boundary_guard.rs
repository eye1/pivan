//! Live-session-owned atomic configuration. Never persistence or restart authority.
use std::io::Write;
use std::path::{Path, PathBuf};

pub(crate) struct SessionToolBoundaryGuard {
    directory: tempfile::TempDir,
    enabled: bool,
    mode: &'static str,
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
            mode: "baseline",
        };
        guard.publish(true)?;
        Ok(guard)
    }

    pub(crate) fn publish(&mut self, enabled: bool) -> Result<(), String> {
        self.publish_options(enabled, None)
    }

    pub(crate) fn publish_options(
        &mut self,
        enabled: bool,
        mode: Option<&str>,
    ) -> Result<(), String> {
        let mode = match mode.unwrap_or(self.mode) {
            "baseline" => "baseline",
            "shadow" => "shadow",
            "strict" => "strict",
            _ => return Err("Unknown tool-boundary mode".into()),
        };
        let mut staged =
            tempfile::NamedTempFile::new_in(self.directory.path()).map_err(|e| e.to_string())?;
        write!(
            staged,
            "{}",
            serde_json::json!({"schemaVersion": 1, "enabled": enabled, "mode": mode})
        )
        .map_err(|e| e.to_string())?;
        staged
            .persist(self.config_path())
            .map_err(|e| e.to_string())?;
        self.enabled = enabled;
        self.mode = mode;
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
mod tests;
