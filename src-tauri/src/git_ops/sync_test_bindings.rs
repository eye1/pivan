use super::*;
use pivan_application::git_sync::execution;

pub(super) fn sync_operational_state_paths_to_main(
    workspace_root: &Path,
    repo_root: &Path,
    paths: &[String],
    reason: &str,
) -> Result<String, String> {
    execution::sync_operational_state_paths_to_main(
        &sync::NativeSync,
        workspace_root,
        repo_root,
        paths,
        reason,
    )
}

pub(super) fn align_primary_main_to_origin_preserving_worktree(
    repo_root: &Path,
) -> Result<Option<String>, String> {
    execution::align_primary_main_to_origin_preserving_worktree(&sync::NativeSync, repo_root)
}

pub(super) fn eligible_status_paths_for_sync(
    status: &[String],
    pending_rel_paths: &HashSet<String>,
) -> Vec<String> {
    execution::eligible_status_paths_for_sync(status, pending_rel_paths)
}

pub(super) fn harness_status_paths_for_cleanup(status: &[String]) -> Vec<String> {
    execution::harness_status_paths_for_cleanup(status)
}

pub(super) fn is_operational_local_ahead_path(repo_root: &Path, rel: &str) -> Result<bool, String> {
    execution::is_operational_local_ahead_path(&sync::NativeSync, repo_root, rel)
}

pub(super) fn push_with_rebase_retry(
    repo_root: &Path,
) -> Result<Option<GeneratedConflictResolution>, String> {
    execution::push_with_rebase_retry(&sync::NativeSync, repo_root)
}

pub(super) fn classify_generated_conflicts(
    repo_root: &Path,
    unresolved_paths: &[String],
) -> Result<GeneratedConflictPlan, String> {
    execution::classify_generated_conflicts(&sync::NativeSync, repo_root, unresolved_paths)
}
