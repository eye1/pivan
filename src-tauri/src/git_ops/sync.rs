use super::repo_scan::read_sorted_dirs;
use super::status::unmerged_status_paths;
use super::{
    collect_git_changes, current_branch, git_add_paths, has_staged_changes_for_paths,
    resolve_git_root, run_git, run_git_command, run_git_command_dynamic, run_git_output,
    selected_status_paths_for_commit,
};
use pivan_application::git_sync::execution::{self, status_line_path};
use pivan_application::git_sync::execution::{
    AheadCommit, AheadPath, GitMutation, RebaseContinuation, SummaryWorkspace, WorkspacePaths,
};
use pivan_application::git_sync::manual;
use pivan_domain::git_sync::RepositoryFacts as WorkspaceSyncState;
use pivan_domain::git_sync::{
    conflict_text_changes_are_status_only, diff_text_changes_are_status_only,
    epic_index_conflict_slug, epic_status_path_slug,
};
use pivan_domain::task::identity::canonical_task_owner;
use pivan_domain::task::identity::valid_task_reference;
use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

pub(super) struct NativeSync;

pub(super) struct NativeManual {
    mutation: std::cell::RefCell<Option<std::sync::MutexGuard<'static, ()>>>,
    creation: std::cell::RefCell<Option<super::MutationGuard>>,
    report_head: std::cell::RefCell<Option<String>>,
}
impl NativeManual {
    pub(super) fn new(root: &Path) -> Result<Self, String> {
        let guard = super::sync_guard(true)?.held()?;
        let creation = super::creation_mutation_guard(root, true)?.held()?;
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
    fn selected_staged(&self, root: &Path, paths: &[String]) -> Result<bool, String> {
        has_staged_changes_for_paths(root, paths)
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
        let result = run_git_command(root, ["rebase", "--abort"]);
        if result.is_err() && !matches!(is_rebase_in_progress(root), Ok(false)) {
            eprintln!("[git-sync] Could not abort the rebase; check the worktree state");
        }
        result
    }
    fn skip_rebase(&self, root: &Path) -> Result<(), String> {
        run_git_command(root, ["rebase", "--skip"])
    }
    fn commit_selected(&self, root: &Path, paths: &[String], message: &str) -> Result<(), String> {
        let mut args = vec![
            "--literal-pathspecs".into(),
            "commit".into(),
            "-m".into(),
            message.into(),
            "--".into(),
        ];
        args.extend_from_slice(paths);
        run_git_command_dynamic(root, &args)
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

pub(super) fn sync_pull_rebase(workspace_root: &Path) -> Result<String, String> {
    execution::sync_pull_rebase(&NativeSync, workspace_root)
}

fn workspace_sync_state(repo_root: &Path) -> Result<WorkspaceSyncState, String> {
    let branch = current_branch(repo_root)?;
    let output = run_git(
        repo_root,
        ["rev-list", "--left-right", "--count", "HEAD...origin/main"],
    )?;
    let mut parts = output.split_whitespace();
    let ahead = parts
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);
    let behind = parts
        .next()
        .and_then(|value| value.parse::<u32>().ok())
        .unwrap_or(0);
    Ok(WorkspaceSyncState {
        branch,
        ahead,
        behind,
    })
}

fn remote_changed_paths_since_head(repo_root: &Path) -> Result<HashSet<String>, String> {
    let output = run_git(
        repo_root,
        ["diff", "--name-only", "HEAD..origin/main", "--"],
    )?;
    Ok(output
        .lines()
        .map(str::trim)
        .filter(|line| !line.is_empty())
        .map(|line| line.to_string())
        .collect())
}

fn epic_status_dirty_diff_is_status_only(repo_root: &Path, rel: &str) -> Result<bool, String> {
    let unstaged = run_git(
        repo_root,
        [
            "-c",
            "diff.autoRefreshIndex=false",
            "diff",
            "--unified=0",
            "--",
            rel,
        ],
    )?;
    let staged = run_git(repo_root, ["diff", "--cached", "--unified=0", "--", rel])?;
    let combined = format!("{unstaged}\n{staged}");
    Ok(diff_text_changes_are_status_only(&combined))
}

fn checkout_head(repo_root: &Path, paths: &[String]) -> Result<(), String> {
    let mut args = vec!["checkout".to_string(), "--".to_string()];
    args.extend(paths.iter().cloned());
    run_git_command_dynamic(repo_root, &args)
}

pub(super) fn commit_and_push_workspace(
    workspace_root: &Path,
    pending_paths: &[String],
) -> Result<String, String> {
    execution::commit_and_push_workspace(&NativeSync, workspace_root, pending_paths)
}

fn sync_commit_message(repo_root: &Path, reason: &str) -> String {
    let sync_user = run_git(repo_root, ["config", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    format!("sync({sync_user}): {reason}")
}

pub(super) fn pending_repo_relative_paths(
    workspace_root: &Path,
    repo_root: &Path,
    pending_paths: &[String],
) -> HashSet<String> {
    pending_paths
        .iter()
        .filter_map(|path| pending_path_to_repo_relative(workspace_root, repo_root, path))
        .filter(|rel| !rel.starts_with("repos/"))
        .collect()
}

fn pending_path_to_repo_relative(
    workspace_root: &Path,
    repo_root: &Path,
    pending_path: &str,
) -> Option<String> {
    let path = Path::new(pending_path);
    let absolute_path = if path.is_absolute() {
        path.to_path_buf()
    } else {
        workspace_root.join(path)
    };
    absolute_path
        .strip_prefix(repo_root)
        .or_else(|_| absolute_path.strip_prefix(workspace_root))
        .ok()
        .map(|rel| rel.to_string_lossy().replace('\\', "/"))
        .filter(|rel| !rel.is_empty())
}

pub(super) fn filter_task_locks_without_root_checklist(
    repo_root: &Path,
    paths: Vec<String>,
) -> Vec<String> {
    paths
        .into_iter()
        .filter(|rel| {
            task_dir_from_lock_path(rel)
                .map(|task_dir| task_has_root_checklist(repo_root, task_dir))
                .unwrap_or(true)
        })
        .collect()
}

pub(super) fn task_dir_from_lock_path(rel: &str) -> Option<&str> {
    let task_dir = rel.strip_suffix("/.lock")?;
    valid_task_reference(task_dir).then_some(task_dir)
}

fn task_has_root_checklist(repo_root: &Path, task_dir: &str) -> bool {
    repo_root.join(task_dir).join("checklist.md").is_file()
}

pub(super) fn commit_and_push_harness_changes(workspace_root: &Path) -> Result<String, String> {
    execution::commit_and_push_harness_changes(&NativeSync, workspace_root)
}

pub(super) fn workspace_status_lines(repo_root: &Path) -> Result<Vec<String>, String> {
    let output = run_git(
        repo_root,
        ["status", "--porcelain=v1", "--untracked-files=all"],
    )?;
    Ok(output
        .lines()
        .filter(|line| !line.is_empty())
        .filter(|line| match status_line_path(line) {
            Some(path) => !path.starts_with("repos/"),
            None => true,
        })
        .map(|line| line.to_string())
        .collect())
}

fn unpushed_commit_count(repo_root: &Path) -> Result<u32, String> {
    Ok(
        run_git(repo_root, ["rev-list", "--count", "origin/main..HEAD"])?
            .trim()
            .parse::<u32>()
            .unwrap_or(0),
    )
}

fn epic_status_commit_diff_is_status_only(repo_root: &Path, rel: &str) -> Result<bool, String> {
    let diff = run_git(
        repo_root,
        ["diff", "--unified=0", "origin/main..HEAD", "--", rel],
    )?;
    Ok(diff_text_changes_are_status_only(&diff))
}

fn epic_status_conflict_slug(repo_root: &Path, rel: &str) -> Result<Option<String>, String> {
    let Some(epic_slug) = epic_status_path_slug(rel) else {
        return Ok(None);
    };
    if epic_conflict_is_status_only(&repo_root.join(rel))? {
        Ok(Some(epic_slug))
    } else {
        Ok(None)
    }
}

fn epic_conflict_is_status_only(path: &Path) -> Result<bool, String> {
    let text = fs::read_to_string(path).map_err(|err| {
        format!(
            "Failed to read conflicted epic.md {}: {err}",
            path.display()
        )
    })?;
    Ok(conflict_text_changes_are_status_only(&text))
}

fn epics_with_tasks(repo_root: &Path) -> Result<Vec<String>, String> {
    let epics_dir = repo_root.join("epics");
    let mut epics = Vec::new();
    for entry in read_sorted_dirs(&epics_dir)? {
        let epic_slug = entry.file_name().to_string_lossy().to_string();
        if !task_ids_for_epic(repo_root, &epic_slug)?.is_empty() {
            epics.push(epic_slug);
        }
    }
    Ok(epics)
}

fn first_task_id_for_epic(repo_root: &Path, epic_slug: &str) -> Result<String, String> {
    task_ids_for_epic(repo_root, epic_slug)?
        .into_iter()
        .next()
        .ok_or_else(|| format!("No root checklist.md tasks found for epic {epic_slug}"))
}

fn task_ids_for_epic(repo_root: &Path, epic_slug: &str) -> Result<Vec<String>, String> {
    let epic_dir = repo_root.join("epics").join(epic_slug);
    let mut task_ids = Vec::new();
    for entry in read_sorted_dirs(&epic_dir)? {
        let name = entry.file_name().to_string_lossy().to_string();
        let Some(task_id) = name.split('-').next().filter(|part| part.starts_with('T')) else {
            continue;
        };
        if task_dir_has_root_checklist(&entry.path()) {
            task_ids.push(task_id.to_string());
        }
    }
    Ok(task_ids)
}

fn task_dir_has_root_checklist(task_dir: &Path) -> bool {
    task_dir.join("checklist.md").is_file()
}

fn run_sync_progress(repo_root: &Path, epic_slug: &str, task_id: &str) -> Result<(), String> {
    let value = crate::app_operations::call(
        repo_root,
        crate::app_operations::Operation::Regenerate {
            epic: epic_slug,
            task: task_id,
        },
    )?;
    crate::app_operations::require_validation_success(&value)
}

fn checkout_ours(repo_root: &Path, paths: &[String]) -> Result<(), String> {
    let mut args = vec![
        "checkout".to_string(),
        "--ours".to_string(),
        "--".to_string(),
    ];
    args.extend(paths.iter().cloned());
    run_git_command_dynamic(repo_root, &args)
}

fn ensure_generated_summary_paths_marker_free(
    repo_root: &Path,
    paths: &[String],
) -> Result<(), String> {
    for rel in paths {
        if rel != "README.md"
            && epic_index_conflict_slug(rel).is_none()
            && epic_status_path_slug(rel).is_none()
        {
            continue;
        }
        let text = fs::read_to_string(repo_root.join(rel)).map_err(|err| {
            format!("Failed to inspect regenerated generated-summary path {rel}: {err}")
        })?;
        if text.lines().any(|line| {
            line.starts_with("<<<<<<< ")
                || line.starts_with("=======")
                || line.starts_with(">>>>>>> ")
        }) {
            return Err(format!(
                "generated conflict regeneration left conflict markers in {rel}; refusing to stage generated summary path"
            ));
        }
    }
    Ok(())
}

pub(super) fn unmerged_paths(repo_root: &Path) -> Result<Vec<String>, String> {
    let mut paths = BTreeSet::new();
    paths.extend(unmerged_paths_from_status(repo_root)?);
    paths.extend(unmerged_paths_from_index(repo_root)?);
    Ok(paths.into_iter().collect())
}

fn unmerged_paths_from_status(repo_root: &Path) -> Result<Vec<String>, String> {
    let output = run_git_output(repo_root, ["status", "--porcelain=v1", "-z"])?;
    if !output.status.success() {
        return Err(format!(
            "Failed to inspect unmerged paths from status: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    Ok(unmerged_status_paths(&String::from_utf8_lossy(
        &output.stdout,
    )))
}

fn unmerged_paths_from_index(repo_root: &Path) -> Result<Vec<String>, String> {
    let output = run_git_output(repo_root, ["ls-files", "-u", "-z"])?;
    if !output.status.success() {
        return Err(format!(
            "Failed to inspect unmerged paths from index: {}",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut paths = BTreeSet::new();
    for record in stdout.split('\0').filter(|record| !record.is_empty()) {
        let Some((_, path)) = record.split_once('\t') else {
            continue;
        };
        let path = path.trim_end_matches('/').to_string();
        if !path.is_empty() {
            paths.insert(path);
        }
    }
    Ok(paths.into_iter().collect())
}

pub(super) fn is_rebase_in_progress(repo_root: &Path) -> Result<bool, String> {
    let rebase_merge = run_git(repo_root, ["rev-parse", "--git-path", "rebase-merge"])?;
    let rebase_apply = run_git(repo_root, ["rev-parse", "--git-path", "rebase-apply"])?;
    Ok(
        repo_root.join(rebase_merge.trim()).exists()
            || repo_root.join(rebase_apply.trim()).exists(),
    )
}
