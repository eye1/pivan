//! Fixed Git/filesystem/app-operation adapters for synchronization.
//! Command construction and native partial-effect semantics stay here.
use super::{
    checkout_head, checkout_ours, collect_git_changes, current_branch,
    ensure_generated_summary_paths_marker_free, epic_status_commit_diff_is_status_only,
    epic_status_conflict_slug, epic_status_dirty_diff_is_status_only, epics_with_tasks,
    filter_task_locks_without_root_checklist, first_task_id_for_epic, git_add_paths,
    has_staged_changes, has_staged_changes_for_paths, is_rebase_in_progress,
    pending_repo_relative_paths, remote_changed_paths_since_head, resolve_git_root, run_git,
    run_git_command, run_git_command_dynamic, run_git_output, run_sync_progress,
    selected_status_paths_for_commit, sync_commit_message, task_ids_for_epic, unmerged_paths,
    unpushed_commit_count, workspace_status_lines, workspace_sync_state,
};
use pivan_application::git_sync::execution::{
    GitMutation, RebaseContinuation, SummaryWorkspace, WorkspacePaths,
};
use pivan_application::git_sync::manual;
use pivan_domain::git_sync::RepositoryFacts as WorkspaceSyncState;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub(super) struct NativeSync;

impl manual::ManualCommit for NativeSync {
    fn changed_count(&self, root: &Path) -> Result<usize, String> {
        Ok(collect_git_changes(root, None)?.len())
    }
    fn stage_all(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["add", "-A"])
    }
    fn commit_all(&self, root: &Path, message: &str) -> Result<(), String> {
        run_git_command(root, ["commit", "-m", message])
    }
    fn push_default(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["push"])
    }
    fn short_head(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["rev-parse", "--short", "HEAD"])
    }
    fn subject(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["log", "-1", "--pretty=%s"])
    }
    fn selected_changes(&self, root: &Path, paths: &[String]) -> Result<Vec<String>, String> {
        selected_status_paths_for_commit(root, paths)
    }
    fn stage_selected(&self, root: &Path, paths: &[String]) -> Result<(), String> {
        git_add_paths(root, paths)
    }
    fn selected_staged(&self, root: &Path, paths: &[String]) -> Result<bool, String> {
        has_staged_changes_for_paths(root, paths)
    }
    fn commit_selected(&self, root: &Path, paths: &[String], message: &str) -> Result<(), String> {
        let mut args = vec![
            "commit".to_string(),
            "-m".to_string(),
            message.to_string(),
            "--".to_string(),
        ];
        args.extend(paths.iter().cloned());
        run_git_command_dynamic(root, &args)
    }
}

impl WorkspacePaths for NativeSync {
    fn resolve_git_root(&self, root: &Path) -> Result<Option<PathBuf>, String> {
        resolve_git_root(root)
    }
    fn pending_repo_relative_paths(
        &self,
        workspace: &Path,
        root: &Path,
        paths: &[String],
    ) -> HashSet<String> {
        pending_repo_relative_paths(workspace, root, paths)
    }
    fn filter_task_locks_without_root_checklist(
        &self,
        root: &Path,
        paths: Vec<String>,
    ) -> Vec<String> {
        filter_task_locks_without_root_checklist(root, paths)
    }
}

impl GitMutation for NativeSync {
    fn workspace_sync_state(&self, root: &Path) -> Result<WorkspaceSyncState, String> {
        workspace_sync_state(root)
    }
    fn workspace_status_lines(&self, root: &Path) -> Result<Vec<String>, String> {
        workspace_status_lines(root)
    }
    fn current_branch(&self, root: &Path) -> Result<Option<String>, String> {
        current_branch(root)
    }
    fn remote_changed_paths_since_head(&self, root: &Path) -> Result<HashSet<String>, String> {
        remote_changed_paths_since_head(root)
    }
    fn epic_status_dirty_diff_is_status_only(
        &self,
        root: &Path,
        path: &str,
    ) -> Result<bool, String> {
        epic_status_dirty_diff_is_status_only(root, path)
    }
    fn epic_status_commit_diff_is_status_only(
        &self,
        root: &Path,
        path: &str,
    ) -> Result<bool, String> {
        epic_status_commit_diff_is_status_only(root, path)
    }
    fn checkout_head(&self, root: &Path, paths: &[String]) -> Result<(), String> {
        checkout_head(root, paths)
    }
    fn checkout_ours(&self, root: &Path, paths: &[String]) -> Result<(), String> {
        checkout_ours(root, paths)
    }
    fn git_add_paths(&self, root: &Path, paths: &[String]) -> Result<(), String> {
        git_add_paths(root, paths)
    }
    fn has_staged_changes(&self, root: &Path) -> Result<bool, String> {
        has_staged_changes(root)
    }
    fn unpushed_commit_count(&self, root: &Path) -> Result<u32, String> {
        unpushed_commit_count(root)
    }
    fn sync_commit_message(&self, root: &Path, reason: &str) -> String {
        sync_commit_message(root, reason)
    }
    fn is_rebase_in_progress(&self, root: &Path) -> Result<bool, String> {
        is_rebase_in_progress(root)
    }
    fn unmerged_paths(&self, root: &Path) -> Result<Vec<String>, String> {
        unmerged_paths(root)
    }
    fn fetch_main(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["fetch", "origin", "main", "--quiet"])
    }
    fn fast_forward_main(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["merge", "--ff-only", "origin/main", "--quiet"])
    }
    fn push_main(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["push", "origin", "main"])
    }
    fn pull_rebase_main(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["pull", "--rebase", "origin", "main"])
    }
    fn abort_rebase(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["rebase", "--abort"])
    }
    fn skip_rebase(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["rebase", "--skip"])
    }
    fn commit_index(&self, root: &Path, message: &str) -> Result<(), String> {
        run_git_command_dynamic(
            root,
            &["commit".to_string(), "-m".to_string(), message.to_string()],
        )
    }
    fn head_revision(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["rev-parse", "HEAD"])
    }
    fn main_revision(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["rev-parse", "origin/main"])
    }
    fn local_ahead_paths(&self, root: &Path) -> Result<String, String> {
        run_git(root, ["diff", "--name-only", "origin/main..HEAD", "--"])
    }
    fn continue_rebase(&self, root: &Path) -> Result<RebaseContinuation, String> {
        let output = run_git_output(root, ["-c", "core.editor=true", "rebase", "--continue"])?;
        Ok(RebaseContinuation {
            success: output.status.success(),
            output: format!(
                "{}{}",
                String::from_utf8_lossy(&output.stderr),
                String::from_utf8_lossy(&output.stdout)
            ),
        })
    }
}

impl SummaryWorkspace for NativeSync {
    fn epics_with_tasks(&self, root: &Path) -> Result<Vec<String>, String> {
        epics_with_tasks(root)
    }
    fn first_task_id_for_epic(&self, root: &Path, epic: &str) -> Result<String, String> {
        first_task_id_for_epic(root, epic)
    }
    fn task_ids_for_epic(&self, root: &Path, epic: &str) -> Result<Vec<String>, String> {
        task_ids_for_epic(root, epic)
    }
    fn run_sync_progress(&self, root: &Path, epic: &str, task: &str) -> Result<(), String> {
        run_sync_progress(root, epic, task)
    }
    fn epic_status_conflict_slug(&self, root: &Path, path: &str) -> Result<Option<String>, String> {
        epic_status_conflict_slug(root, path)
    }
    fn path_exists(&self, root: &Path, path: &str) -> bool {
        root.join(path).exists()
    }
    fn ensure_generated_summary_paths_marker_free(
        &self,
        root: &Path,
        paths: &[String],
    ) -> Result<(), String> {
        ensure_generated_summary_paths_marker_free(root, paths)
    }
}
