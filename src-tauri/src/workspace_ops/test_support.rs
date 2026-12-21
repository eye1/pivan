use super::selection_state::{
    clear_runtime_workspace_root, runtime_workspace_root, set_runtime_workspace_root,
};
use super::*;
use pivan_domain::workspace::lifecycle::WorkspaceCloneResult;

pub(crate) fn delete_storage_fixture(root: &Path, path: &Path) -> Result<(), String> {
    files::delete_entry(&NativeWorkspace, root, &path.to_string_lossy())
}

pub(super) fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    scan_workspace_for_tasks(&[])
}

pub(super) fn scan_workspace_from_roots(
    root_path: PathBuf,
    repositories_root: &Path,
) -> Result<WorkspaceSummary, String> {
    pivan_application::workspace::scan_workspace(
        &crate::workspace_scan::FsWorkspaceCatalog,
        root_path,
        repositories_root,
    )
}

pub(crate) struct RuntimeWorkspaceRootGuard {
    previous: Option<PathBuf>,
}

impl RuntimeWorkspaceRootGuard {
    pub(crate) fn clear() -> Self {
        let previous = runtime_workspace_root();
        clear_runtime_workspace_root();
        Self { previous }
    }

    pub(crate) fn set(path: &Path) -> Self {
        let previous = runtime_workspace_root();
        set_runtime_workspace_root(path.to_path_buf());
        Self { previous }
    }
}

impl Drop for RuntimeWorkspaceRootGuard {
    fn drop(&mut self) {
        match self.previous.take() {
            Some(previous) => set_runtime_workspace_root(previous),
            None => clear_runtime_workspace_root(),
        }
    }
}

pub(super) fn finalize_cloned_workspace(target: PathBuf) -> Result<WorkspaceCloneResult, String> {
    lifecycle::finalize_clone(&NativeWorkspace, target)
}
