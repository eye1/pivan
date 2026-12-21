use super::*;

pub(crate) fn sync_workspace_background(
    root: &Path,
    current: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    sync_workspace_background_observed(root, current, || {})
}

pub(super) fn list_all_git_changes_from_root(
    workspace_root: &Path,
) -> Result<Vec<GitRepoStatus>, String> {
    repo_scan::scan_git_status_from_root(workspace_root, false)
}
