//! Native effects for the read-only scanner. No interpretation policy lives here.
use pivan_application::workspace::{metadata::TaskRead, Directory, WorkspaceCatalog};
use pivan_domain::workspace::WorkspaceCurrentUser;
use std::{collections::BTreeMap, fs, path::Path};

pub(crate) struct FsWorkspaceCatalog;
impl TaskRead for FsWorkspaceCatalog {
    fn read_text(&self, path: &Path) -> Option<String> {
        fs::read_to_string(path).ok()
    }
    fn local_evidence_assessment(&self, task: &Path) -> Option<serde_json::Value> {
        let workspace = task.parent()?.parent()?.parent()?;
        crate::app_operations::call(
            workspace,
            crate::app_operations::Operation::AssessTaskEvidence(task),
        )
        .ok()
    }
}
impl WorkspaceCatalog for FsWorkspaceCatalog {
    fn path_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn path_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn path_is_symlink(&self, path: &Path) -> bool {
        path.is_symlink()
    }
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String> {
        let mut entries = fs::read_dir(path)
            .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
        entries.retain(|entry| entry.path().is_dir());
        entries.sort_by_key(|entry| entry.file_name());
        Ok(entries
            .into_iter()
            .map(|entry| Directory {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry.path(),
            })
            .collect())
    }
    fn current_user(&self, root: &Path) -> WorkspaceCurrentUser {
        crate::workspace_ops::read_workspace_current_user(root)
    }
    fn historical_paths(&self, root: &Path) -> Result<BTreeMap<String, String>, String> {
        crate::task_identity::read_historical_paths(root)
    }
}
