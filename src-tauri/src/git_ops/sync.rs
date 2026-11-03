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
    AheadCommit, AheadPath, GitMutation, RebaseContinuation, SummaryWorkspace, WorkspacePaths,
};
use pivan_application::git_sync::manual;
use pivan_domain::git_sync::RepositoryFacts as WorkspaceSyncState;
use std::collections::HashSet;
use std::path::{Path, PathBuf};

pub(super) struct NativeSync;

/// Manual mutation ownership ends before potentially slow response reads. Pin
/// the completed HEAD first so another writer cannot change report identity.
pub(super) struct NativeManual {
    mutation: std::cell::RefCell<Option<std::sync::MutexGuard<'static, ()>>>,
    creation: std::cell::RefCell<Option<super::CreationMutationGuard>>,
    report_head: std::cell::RefCell<Option<String>>,
}
impl NativeManual {
    pub(super) fn new(root: &Path) -> Result<Self, String> {
        // Native mutex first, then the helper's Git-local mutation interval.
        let guard = super::sync_guard(true)?.ok_or_else(|| {
            "Native Git busy; retry after the current operation finishes".to_string()
        })?;
        let creation = super::creation_mutation_guard(root, true)?.ok_or_else(|| {
            "Task creation owns Git mutation; retry after it finishes".to_string()
        })?;
        Ok(Self {
            creation: std::cell::RefCell::new(Some(creation)),
            mutation: std::cell::RefCell::new(Some(guard)),
            report_head: std::cell::RefCell::new(None),
        })
    }
    fn require_transaction(&self) -> Result<(), String> {
        if self.mutation.borrow().is_some() {
            Ok(())
        } else {
            Err("Manual Git mutation interval already finished".into())
        }
    }
    fn report_head(&self) -> Result<String, String> {
        self.report_head
            .borrow()
            .clone()
            .ok_or_else(|| "Manual Git report has no settled commit identity".into())
    }
}

impl manual::ManualCommit for NativeManual {
    fn changed_count(&self, root: &Path) -> Result<usize, String> {
        Ok(collect_git_changes(root, None)?.len())
    }
    fn stage_all(&self, root: &Path) -> Result<(), String> {
        self.require_transaction()?;
        run_git_command(root, ["add", "-A"])
    }
    fn commit_all(&self, root: &Path, message: &str) -> Result<(), String> {
        self.require_transaction()?;
        run_git_command(root, ["commit", "-m", message])
    }
    fn push_default(&self, root: &Path) -> Result<(), String> {
        self.require_transaction()?;
        run_git_command(root, ["push"])?;
        let head = run_git(root, ["rev-parse", "HEAD"])?;
        self.report_head.replace(Some(head.trim().to_string()));
        drop(self.creation.borrow_mut().take());
        drop(self.mutation.borrow_mut().take());
        Ok(())
    }
    fn short_head(&self, root: &Path) -> Result<String, String> {
        let head = self.report_head()?;
        run_git(root, ["rev-parse", "--short", &head])
    }
    fn subject(&self, root: &Path) -> Result<String, String> {
        let head = self.report_head()?;
        run_git(root, ["log", "-1", "--pretty=%s", &head])
    }
    fn selected_changes(&self, root: &Path, paths: &[String]) -> Result<Vec<String>, String> {
        selected_status_paths_for_commit(root, paths)
    }
    fn stage_selected(&self, root: &Path, paths: &[String]) -> Result<(), String> {
        self.require_transaction()?;
        git_add_paths(root, paths)
    }
    fn selected_staged(&self, root: &Path, paths: &[String]) -> Result<bool, String> {
        has_staged_changes_for_paths(root, paths)
    }
    fn commit_selected(&self, root: &Path, paths: &[String], message: &str) -> Result<(), String> {
        self.require_transaction()?;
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
    fn local_ahead_details(&self, root: &Path) -> Result<Vec<AheadCommit>, String> {
        let revisions = run_git(root, ["rev-list", "--max-count=6", "origin/main..HEAD"])?;
        revisions
            .lines()
            .map(|revision| {
                let subject = run_git(root, ["log", "-1", "--format=%s", revision])?;
                let paths = run_git(
                    root,
                    [
                        "diff-tree",
                        "--root",
                        "-m",
                        "-r",
                        "--no-renames",
                        "--no-commit-id",
                        "--name-only",
                        "-z",
                        revision,
                        "--",
                    ],
                )?;
                Ok(AheadCommit {
                    revision: revision.to_string(),
                    subject: subject.trim_end_matches('\n').to_string(),
                    paths: paths
                        .split('\0')
                        .filter(|p| !p.is_empty())
                        .map(|path| AheadPath {
                            path: path.to_string(),
                            owner: canonical_task_owner(path),
                        })
                        .collect(),
                })
            })
            .collect()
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

fn canonical_task_owner(path: &str) -> Option<String> {
    let parts = path.split('/').collect::<Vec<_>>();
    // Diagnostic lexical identity only, not task admission or lifecycle ownership.
    // Keep Git independent of the task capability.
    fn canonical_directory(value: &str, prefix: char) -> Option<&str> {
        let (id, slug) = value.split_once('-')?;
        let bytes = id.as_bytes();
        (bytes.len() == 5
            && bytes[0] == prefix as u8
            && bytes[1..].iter().all(u8::is_ascii_digit)
            && &id[1..] != "0000"
            && !slug.is_empty()
            && !slug.starts_with('-')
            && !slug.ends_with('-')
            && !slug.contains("--")
            && slug
                .bytes()
                .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-'))
        .then_some(id)
    }
    if parts.len() < 4
        || parts[0] != "epics"
        || canonical_directory(parts[1], 'E').is_none()
        || canonical_directory(parts[2], 'T').is_none()
        || parts
            .iter()
            .any(|part| part.is_empty() || *part == "." || *part == "..")
    {
        return None;
    }
    Some(format!(
        "{}/{}",
        parts[1].split('-').next()?,
        parts[2].split('-').next()?
    ))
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

#[cfg(test)]
mod owner_tests {
    use super::canonical_task_owner;

    #[test]
    fn derives_ownership_only_from_canonical_path_identity() {
        assert_eq!(
            canonical_task_owner("epics/E0009-research/T0006-input/content/日本語\n.md"),
            Some("E0009/T0006".into())
        );
        assert_eq!(
            canonical_task_owner("epics/E0005-pivan/T1402-sync/content/input.md"),
            Some("E0005/T1402".into())
        );
        for path in [
            "authored.md",
            "epics/E0005-pivan/epic.md",
            "epics/E0005-pivan/T1402-sync/../T1401-other/content/x.md",
            "epics/E0000-invalid/T1402-sync/content/x.md",
            "epics/E0005-pivan/T1402-sync//content/x.md",
            "epics/E0005-pivan/T0000-invalid/content/x.md",
            "epics/E0005-pivan/T1402-bad_slug/content/x.md",
        ] {
            assert_eq!(canonical_task_owner(path), None, "{path}");
        }
    }
}
