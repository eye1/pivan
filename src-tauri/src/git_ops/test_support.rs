use super::*;

/// Each background effect rechecks generation and preference AFTER waiting for
/// the existing Git mutex. Cleanup completion is not a permit for the pull.
pub(crate) fn sync_workspace_background(
    request: crate::workspace_auto_sync::Preference,
    current: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    sync_workspace_background_observed(request, current, || {})
}

pub(super) fn list_all_git_changes_from_root(
    workspace_root: &Path,
) -> Result<Vec<GitRepoStatus>, String> {
    scan_git_status_from_root(workspace_root, false)
}
