use std::collections::{BTreeSet, HashSet};
use std::fs;
use std::path::{Component, Path, PathBuf};
#[cfg(test)]
use std::process::Command;
use std::process::Output;
use std::sync::{Mutex, OnceLock};

#[cfg(test)]
use pivan_application::git_sync::execution::GeneratedConflictPlan;
use pivan_application::git_sync::manual;
use pivan_domain::git_sync::{
    epic_index_conflict_slug, epic_status_path_slug, RepositoryFacts as WorkspaceSyncState,
};

use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use crate::workspace_ops::{current_workspace_root, ensure_workspace_path_allow_missing};
use pivan_application::git_inspection;
#[cfg(test)]
use pivan_domain::git_inspection::normalize_git_hub_remote;
use pivan_domain::git_inspection::{
    parse_git_status_line, GitChangedFile, GitRepoCandidate, GitRepoStatus, GitRootKind,
};
use pivan_domain::workspace::files::MAX_FILE_SIZE;
mod comparison;
pub(crate) mod inspection;

static GIT_SYNC_LOCK: Mutex<()> = Mutex::new(());

fn sync_guard(interactive: bool) -> Result<Option<std::sync::MutexGuard<'static, ()>>, String> {
    let deadline = std::time::Instant::now()
        + if interactive {
            std::time::Duration::from_secs(3)
        } else {
            std::time::Duration::ZERO
        };
    loop {
        match GIT_SYNC_LOCK.try_lock() {
            Ok(guard) => return Ok(Some(guard)),
            Err(std::sync::TryLockError::Poisoned(error)) => {
                return Err(format!("Git sync lock error: {error}"))
            }
            Err(std::sync::TryLockError::WouldBlock) => {
                if std::time::Instant::now() >= deadline {
                    return Ok(None);
                }
                std::thread::sleep(std::time::Duration::from_millis(20));
            }
        }
    }
}

/// Cross-process exclusion shared only with canonical creation/publication.
/// The kernel releases descriptors on cancellation/crash. Never unlink the file
/// or hold it across a helper that takes this same exclusion.
struct CreationMutationGuard(fs::File);
impl Drop for CreationMutationGuard {
    fn drop(&mut self) {
        #[cfg(unix)]
        {
            use std::os::fd::AsRawFd;
            unsafe { libc::flock(self.0.as_raw_fd(), libc::LOCK_UN) };
        }
    }
}

fn creation_mutation_guard(
    root: &Path,
    interactive: bool,
) -> Result<Option<CreationMutationGuard>, String> {
    let before = fs::metadata(root).map_err(|e| e.to_string())?;
    let common = run_git(
        root,
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    let path = Path::new(common.trim()).join("pivan-creation-mutation.lock");
    let mut options = fs::OpenOptions::new();
    options.create(true).truncate(false).write(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.custom_flags(libc::O_NOFOLLOW).mode(0o600);
    }
    let lock = options
        .open(&path)
        .map_err(|e| format!("Creation mutation exclusion unavailable: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::fd::AsRawFd;
        let deadline = std::time::Instant::now()
            + if interactive {
                std::time::Duration::from_secs(3)
            } else {
                std::time::Duration::ZERO
            };
        loop {
            if unsafe { libc::flock(lock.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) } == 0 {
                use std::os::unix::fs::MetadataExt;
                let after = fs::metadata(root).map_err(|e| e.to_string())?;
                let held = lock.metadata().map_err(|e| e.to_string())?;
                let named = fs::symlink_metadata(&path).map_err(|e| e.to_string())?;
                if (before.dev(), before.ino()) != (after.dev(), after.ino())
                    || !held.is_file()
                    || !named.is_file()
                    || (held.dev(), held.ino()) != (named.dev(), named.ino())
                {
                    return Err("Creation mutation workspace/lock identity changed".into());
                }
                return Ok(Some(CreationMutationGuard(lock)));
            }
            let error = std::io::Error::last_os_error();
            if error.kind() != std::io::ErrorKind::WouldBlock {
                return Err(format!("Creation mutation exclusion failed: {error}"));
            }
            if std::time::Instant::now() >= deadline {
                return Ok(None);
            }
            std::thread::sleep(std::time::Duration::from_millis(20));
        }
    }
    #[cfg(not(unix))]
    Err("Creation mutation exclusion requires kernel flock support".into())
}

use pivan_application::git_sync::execution;
#[cfg(test)]
use pivan_application::git_sync::execution::GeneratedConflictResolution;
mod sync;

#[cfg(test)]
mod sync_test_bindings {
    use super::*;

    pub(super) fn sync_operational_state_paths_to_main(
        _workspace_root: &Path,
        repo_root: &Path,
        paths: &[String],
        reason: &str,
    ) -> Result<String, String> {
        execution::sync_operational_state_paths_to_main(
            &sync::NativeSync,
            _workspace_root,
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

    pub(super) fn is_operational_local_ahead_path(
        repo_root: &Path,
        rel: &str,
    ) -> Result<bool, String> {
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
}
#[cfg(test)]
use sync_test_bindings::*;

pub(crate) fn list_all_git_changes(include_clean: bool) -> Result<Vec<GitRepoStatus>, String> {
    let workspace_root = current_workspace_root()?;
    scan_git_status_from_root(&workspace_root, include_clean)
}

pub(crate) fn observe_git_comparison(
    root: String,
    base: String,
    refresh_target: bool,
    part: Option<String>,
) -> Result<pivan_domain::git_comparison::GitComparison, String> {
    let workspace = current_workspace_root()?;
    let worktrees = pivan_worktrees_root();
    comparison::observe_part(
        &inspection::NativeDiff {
            workspace: &workspace,
            worktrees: worktrees.as_deref(),
        },
        &root,
        &base,
        refresh_target,
        part.as_deref().unwrap_or("full"),
    )
}

pub(crate) fn read_git_comparison_file(
    comparison: pivan_domain::git_comparison::GitComparison,
    entry: pivan_domain::git_comparison::ComparisonEntry,
) -> Result<pivan_domain::git_comparison::ComparisonContent, String> {
    let workspace = current_workspace_root()?;
    let worktrees = pivan_worktrees_root();
    comparison::content(
        &inspection::NativeDiff {
            workspace: &workspace,
            worktrees: worktrees.as_deref(),
        },
        &comparison,
        &entry,
    )
}

pub(crate) fn read_git_head_file(path: String) -> Result<Option<String>, String> {
    let workspace_root = current_workspace_root()?;
    read_git_head_file_from_root(&workspace_root, &path)
}

fn read_git_head_file_from_root(
    workspace_root: &Path,
    path: &str,
) -> Result<Option<String>, String> {
    let worktrees_root = pivan_worktrees_root();
    read_git_head_file_from_roots(workspace_root, worktrees_root.as_deref(), path)
}

fn read_git_head_file_from_roots(
    workspace_root: &Path,
    worktrees_root: Option<&Path>,
    path: &str,
) -> Result<Option<String>, String> {
    git_inspection::read_head(
        &inspection::NativeDiff {
            workspace: workspace_root,
            worktrees: worktrees_root,
        },
        path,
    )
}

pub(crate) fn read_git_working_tree_file(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    read_git_working_tree_file_from_root(&workspace_root, &path)
}

fn read_git_working_tree_file_from_root(
    workspace_root: &Path,
    path: &str,
) -> Result<String, String> {
    let worktrees_root = pivan_worktrees_root();
    read_git_working_tree_file_from_roots(workspace_root, worktrees_root.as_deref(), path)
}

fn read_git_working_tree_file_from_roots(
    workspace_root: &Path,
    worktrees_root: Option<&Path>,
    path: &str,
) -> Result<String, String> {
    git_inspection::read_working_tree(
        &inspection::NativeDiff {
            workspace: workspace_root,
            worktrees: worktrees_root,
        },
        path,
        MAX_FILE_SIZE,
    )
}

pub(crate) fn ensure_git_diff_path_allow_missing_from_roots(
    workspace_root: &Path,
    worktrees_root: Option<&Path>,
    requested_path: &str,
) -> Result<PathBuf, String> {
    let candidate = PathBuf::from(requested_path);
    let normalized = if candidate.is_absolute() {
        candidate
    } else {
        workspace_root.join(candidate)
    };

    if !normalized.exists()
        && normalized
            .components()
            .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(format!(
            "Path is outside allowed git diff roots: {}",
            normalized.display()
        ));
    }

    let canonical_target = if normalized.exists() {
        normalized
            .canonicalize()
            .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?
    } else {
        let mut ancestor = normalized.as_path();
        while !ancestor.exists() {
            ancestor = ancestor.parent().ok_or_else(|| {
                format!(
                    "Failed to resolve existing ancestor for path {}",
                    normalized.display()
                )
            })?;
        }
        let canonical_ancestor = ancestor
            .canonicalize()
            .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;
        let missing_suffix = normalized.strip_prefix(ancestor).map_err(|err| {
            format!(
                "Failed to resolve missing path {} from ancestor {}: {}",
                normalized.display(),
                ancestor.display(),
                err
            )
        })?;
        canonical_ancestor.join(missing_suffix)
    };

    let mut allowed_roots = vec![workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?];
    if let Some(repositories_root) = pivan_repositories_root() {
        if let Ok(canonical_root) = repositories_root.canonicalize() {
            allowed_roots.push(canonical_root);
        }
    }
    if let Some(worktrees_root) = worktrees_root {
        if let Ok(canonical_root) = worktrees_root.canonicalize() {
            allowed_roots.push(canonical_root);
        }
    }

    if !allowed_roots
        .iter()
        .any(|allowed_root| canonical_target.starts_with(allowed_root))
    {
        return Err(format!(
            "Path is outside allowed git diff roots: {}",
            normalized.display()
        ));
    }

    Ok(canonical_target)
}

pub(crate) fn resolve_git_hub_url(path: String) -> Result<Option<String>, String> {
    let workspace_root = current_workspace_root()?;
    let worktrees_root = pivan_worktrees_root();
    git_inspection::github_url(
        &inspection::NativeDiff {
            workspace: &workspace_root,
            worktrees: worktrees_root.as_deref(),
        },
        &path,
    )
}

pub(crate) fn commit_and_push_all(path: String, message: Option<String>) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let worktrees_root = pivan_worktrees_root();
    let target_path = ensure_git_diff_path_allow_missing_from_roots(
        &workspace_root,
        worktrees_root.as_deref(),
        &path,
    )?;
    let repo_root = match resolve_git_root(&target_path)? {
        Some(repo_root) => repo_root,
        None => return Err("No git repository found for the current diff context.".to_string()),
    };

    let adapter = sync::NativeManual::new(&repo_root)?;
    if current_workspace_root()? != workspace_root {
        return Err("Workspace changed while waiting for Git; reload before committing".into());
    }
    manual::commit_all(&adapter, &repo_root, message.as_deref())
}

pub(crate) fn commit_and_push_selected(
    path: String,
    selected_paths: Vec<String>,
    message: Option<String>,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;
    let repo_root = match resolve_git_root(&target_path)? {
        Some(repo_root) => repo_root,
        None => return Err("No git repository found for the current diff context.".to_string()),
    };
    let workspace_repo_root = resolve_git_root(&workspace_root)?
        .ok_or_else(|| "No git repository found for the workspace root.".to_string())?;
    if repo_root != workspace_repo_root {
        return Err(
            "Selected-file commits are only supported for the pivan-workspace harness repo."
                .to_string(),
        );
    }

    let adapter = sync::NativeManual::new(&repo_root)?;
    if current_workspace_root()? != workspace_root {
        return Err("Workspace changed while waiting for Git; reload before committing".into());
    }
    let trimmed_message = message
        .as_deref()
        .unwrap_or("wip: commit selected harness files")
        .trim();
    if trimmed_message.is_empty() {
        return Err("Commit message is required.".to_string());
    }

    let requested_paths =
        selected_file_paths_to_repo_relative(&workspace_root, &repo_root, &selected_paths)?;
    manual::commit_selected(&adapter, &repo_root, &requested_paths, trimmed_message)
}

pub(crate) fn sync_workspace_on_pi_start(
    request: crate::workspace_auto_sync::Preference,
) -> Result<String, String> {
    let Some(_guard) = sync_guard(true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let workspace_root = PathBuf::from(&request.workspace_root);
    let Some(_creation) = creation_mutation_guard(&workspace_root, true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    sync_pull_rebase(&workspace_root)
}

pub(crate) fn sync_workspace_on_pi_turn_done(
    request: crate::workspace_auto_sync::Preference,
    pending_paths: Vec<String>,
) -> Result<String, String> {
    let Some(_guard) = sync_guard(true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let workspace_root = PathBuf::from(&request.workspace_root);
    let Some(_creation) = creation_mutation_guard(&workspace_root, true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    commit_and_push_workspace(&workspace_root, &pending_paths)
}

pub(crate) fn sync_workspace_harness_changes(
    request: crate::workspace_auto_sync::Preference,
) -> Result<String, String> {
    let Some(_guard) = sync_guard(true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let workspace_root = PathBuf::from(&request.workspace_root);
    let Some(_creation) = creation_mutation_guard(&workspace_root, true)? else {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    };
    if !crate::workspace_auto_sync::admitted(&request)? {
        return Ok(crate::workspace_auto_sync::SKIPPED.into());
    }
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    commit_and_push_harness_changes(&workspace_root)
}

/// Each background effect rechecks generation and preference AFTER waiting for
/// the existing Git mutex. Cleanup completion is not a permit for the pull.
#[cfg(test)]
pub(crate) fn sync_workspace_background(
    request: crate::workspace_auto_sync::Preference,
    current: impl Fn() -> bool,
) -> Result<Vec<String>, String> {
    sync_workspace_background_observed(request, current, || {})
}

pub(crate) fn sync_workspace_background_observed(
    request: crate::workspace_auto_sync::Preference,
    current: impl Fn() -> bool,
    mut admitted: impl FnMut(),
) -> Result<Vec<String>, String> {
    let mut effect = |run: fn(&Path) -> Result<String, String>| {
        let Some(_guard) = sync_guard(false)? else {
            return Ok(crate::workspace_auto_sync::SKIPPED.into());
        };
        if !crate::git_background::environment_allowed()
            || !crate::workspace_auto_sync::admitted(&request)?
        {
            return Ok(crate::workspace_auto_sync::SKIPPED.into());
        }
        let root = Path::new(&request.workspace_root);
        let Some(_creation) = creation_mutation_guard(root, false)? else {
            return Ok(crate::workspace_auto_sync::SKIPPED.into());
        };
        let _lease = crate::task_resource_fence::admit(root)?;
        if !current() || !crate::workspace_auto_sync::admitted(&request)? {
            return Ok(crate::workspace_auto_sync::SKIPPED.into());
        }
        admitted();
        run(root)
    };
    let cleanup = effect(commit_and_push_harness_changes)?;
    if cleanup == crate::workspace_auto_sync::SKIPPED {
        return Ok(vec![cleanup]);
    }
    let pull = effect(sync_pull_rebase)?;
    Ok(vec![cleanup, pull])
}

/// Explicit repair formation shares the native Git mutex and canonical helper
/// exclusion. It neither enables automatic sync nor performs implementation Start.
pub(crate) fn create_remote_ci_repair(
    workspace: &Path,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let _guard = sync_guard(true)?.ok_or("workspace Git owner busy")?;
    if crate::workspace_ops::current_workspace_root()? != workspace {
        return Err("repair workspace changed before publication; no replay".into());
    }
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::CreateRemoteCiRepair(payload),
    )
}

pub(crate) fn reconcile_pending_publication(
    request: crate::workspace_auto_sync::Preference,
    publication: &Path,
    origin: &str,
    current: impl Fn() -> bool,
) -> Result<serde_json::Value, String> {
    let Some(_guard) = sync_guard(false)? else {
        return Err("publication owner busy; no effect admitted".into());
    };
    if !crate::git_background::environment_allowed()
        || !current()
        || !crate::workspace_auto_sync::admitted(&request)?
    {
        return Err("publication owner unavailable; no effect admitted".into());
    }
    let root = Path::new(&request.workspace_root);
    let _lease = crate::task_resource_fence::admit(root)?;
    if !current() || !crate::workspace_auto_sync::admitted(&request)? {
        return Err("publication owner changed; no effect admitted".into());
    }
    crate::app_operations::call(
        root,
        crate::app_operations::Operation::ReconcilePublication {
            request: publication,
            origin,
        },
    )
}

fn sync_pull_rebase(workspace_root: &Path) -> Result<String, String> {
    execution::sync_pull_rebase(&sync::NativeSync, workspace_root)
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

fn diff_text_changes_are_status_only(diff_text: &str) -> bool {
    let mut saw_change = false;
    for line in diff_text.lines() {
        if line.starts_with("+++")
            || line.starts_with("---")
            || line.starts_with("@@")
            || line.starts_with("diff ")
            || line.starts_with("index ")
        {
            continue;
        }
        if let Some(changed_line) = line.strip_prefix('+').or_else(|| line.strip_prefix('-')) {
            saw_change = true;
            if !changed_line.trim().is_empty() && !changed_line.starts_with("**Status:**") {
                return false;
            }
        }
    }
    saw_change
}

fn checkout_head(repo_root: &Path, paths: &[String]) -> Result<(), String> {
    let mut args = vec!["checkout".to_string(), "--".to_string()];
    args.extend(paths.iter().cloned());
    run_git_command_dynamic(repo_root, &args)
}

fn commit_and_push_workspace(
    workspace_root: &Path,
    pending_paths: &[String],
) -> Result<String, String> {
    execution::commit_and_push_workspace(&sync::NativeSync, workspace_root, pending_paths)
}

fn sync_commit_message(repo_root: &Path, reason: &str) -> String {
    let sync_user = run_git(repo_root, ["config", "user.name"])
        .ok()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "unknown".to_string());
    format!("sync({sync_user}): {reason}")
}

fn current_branch(repo_root: &Path) -> Result<Option<String>, String> {
    let branch = run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])?;
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed == "HEAD" {
        Ok(None)
    } else {
        Ok(Some(trimmed.to_string()))
    }
}

fn pending_repo_relative_paths(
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

fn filter_task_locks_without_root_checklist(repo_root: &Path, paths: Vec<String>) -> Vec<String> {
    paths
        .into_iter()
        .filter(|rel| {
            task_dir_from_lock_path(rel)
                .map(|task_dir| task_has_root_checklist(repo_root, &task_dir))
                .unwrap_or(true)
        })
        .collect()
}

fn task_dir_from_lock_path(rel: &str) -> Option<String> {
    let task_dir = rel.strip_suffix("/.lock")?;
    let mut parts = task_dir.split('/');
    let epics = parts.next()?;
    let epic = parts.next()?;
    let task = parts.next()?;
    if parts.next().is_some()
        || epics != "epics"
        || !epic.starts_with('E')
        || !task.starts_with('T')
    {
        return None;
    }
    Some(task_dir.to_string())
}

fn task_has_root_checklist(repo_root: &Path, task_dir: &str) -> bool {
    repo_root.join(task_dir).join("checklist.md").is_file()
}

fn commit_and_push_harness_changes(workspace_root: &Path) -> Result<String, String> {
    execution::commit_and_push_harness_changes(&sync::NativeSync, workspace_root)
}

fn workspace_status_lines(repo_root: &Path) -> Result<Vec<String>, String> {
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

use pivan_application::git_sync::execution::status_line_path;

#[cfg(test)]
use pivan_domain::git_sync::is_operational_state_path as is_harness_path;

fn git_add_paths(repo_root: &Path, paths: &[String]) -> Result<(), String> {
    let (existing_paths, missing_paths): (Vec<String>, Vec<String>) = paths
        .iter()
        .cloned()
        .partition(|path| repo_root.join(path).exists());

    if !existing_paths.is_empty() {
        let mut args = vec!["add".to_string(), "-A".to_string(), "--".to_string()];
        args.extend(existing_paths);
        run_git_command_dynamic(repo_root, &args)?;
    }

    if !missing_paths.is_empty() {
        // Missing paths from `git status --porcelain` represent tracked deletes
        // or already-staged deletes. `git add -- <missing-file>` can fail with
        // "pathspec ... did not match any files", so stage/keep the deletion via
        // `git rm --cached --ignore-unmatch` instead. This also treats stale
        // removed hook sentinel files as non-fatal during native Pi git sync.
        let mut args = vec![
            "rm".to_string(),
            "--cached".to_string(),
            "--ignore-unmatch".to_string(),
            "--".to_string(),
        ];
        args.extend(missing_paths);
        run_git_command_dynamic(repo_root, &args)?;
    }

    Ok(())
}

fn selected_file_paths_to_repo_relative(
    workspace_root: &Path,
    repo_root: &Path,
    paths: &[String],
) -> Result<Vec<String>, String> {
    if paths.is_empty() {
        return Err("Select at least one changed file to commit.".to_string());
    }

    let mut rel_paths = BTreeSet::new();
    for path in paths {
        let selected_path = ensure_workspace_path_allow_missing(workspace_root, path)?;
        let rel = selected_path
            .strip_prefix(workspace_root)
            .or_else(|_| selected_path.strip_prefix(repo_root))
            .map_err(|_| format!("Selected path is outside the harness repo: {path}"))?
            .to_string_lossy()
            .replace('\\', "/");
        if rel.is_empty() || rel.starts_with("repos/") || rel == ".git" || rel.starts_with(".git/")
        {
            return Err(format!("Selected path is not a harness-root file: {rel}"));
        }
        rel_paths.insert(rel);
    }

    Ok(rel_paths.into_iter().collect())
}

fn selected_status_paths_for_commit(
    repo_root: &Path,
    requested_paths: &[String],
) -> Result<Vec<String>, String> {
    let requested = requested_paths.iter().cloned().collect::<BTreeSet<_>>();
    let mut selected = BTreeSet::new();
    let status_lines = workspace_status_lines(repo_root)?;

    for line in status_lines {
        if line.len() < 4 {
            continue;
        }
        let raw_path = line[3..].trim().trim_end_matches('/');
        let mut rename_parts = raw_path.split(" -> ");
        let first_path = rename_parts
            .next()
            .unwrap_or(raw_path)
            .trim_end_matches('/');
        let final_path = rename_parts
            .last()
            .unwrap_or(first_path)
            .trim_end_matches('/');
        if requested.contains(final_path) {
            selected.insert(final_path.to_string());
            if final_path != first_path {
                selected.insert(first_path.to_string());
            }
        }
    }

    let missing = requested.difference(&selected).cloned().collect::<Vec<_>>();
    if !missing.is_empty() {
        return Err(format!(
            "Selected path(s) have no current harness changes: {}",
            missing.join(", ")
        ));
    }

    Ok(selected.into_iter().collect())
}

fn has_staged_changes_for_paths(repo_root: &Path, paths: &[String]) -> Result<bool, String> {
    let mut args = vec![
        "diff".to_string(),
        "--cached".to_string(),
        "--quiet".to_string(),
        "--".to_string(),
    ];
    args.extend(paths.iter().cloned());
    let output = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;
    match output.status.code() {
        Some(0) => Ok(false),
        Some(1) => Ok(true),
        _ => Err(format!(
            "Git command failed in {}: {}",
            repo_root.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        )),
    }
}

fn has_staged_changes(repo_root: &Path) -> Result<bool, String> {
    let output = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(repo_root)
        .args(["diff", "--cached", "--quiet"])
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;
    Ok(!output.status.success())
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
    let mut in_conflict = false;
    let mut saw_separator = false;
    let mut saw_conflict = false;

    for line in text.lines() {
        if line.starts_with("<<<<<<< ") {
            if in_conflict {
                return Ok(false);
            }
            in_conflict = true;
            saw_separator = false;
            saw_conflict = true;
            continue;
        }
        if in_conflict && line.starts_with("=======") {
            saw_separator = true;
            continue;
        }
        if in_conflict && line.starts_with(">>>>>>> ") {
            if !saw_separator {
                return Ok(false);
            }
            in_conflict = false;
            continue;
        }
        if in_conflict && !line.trim().is_empty() && !line.starts_with("**Status:**") {
            return Ok(false);
        }
    }

    Ok(saw_conflict && !in_conflict)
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
        if task_dir_has_root_checklist(&entry.path())? {
            task_ids.push(task_id.to_string());
        }
    }
    Ok(task_ids)
}

fn task_dir_has_root_checklist(task_dir: &Path) -> Result<bool, String> {
    Ok(task_dir.join("checklist.md").is_file())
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

fn unmerged_paths(repo_root: &Path) -> Result<Vec<String>, String> {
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

    let stdout = String::from_utf8_lossy(&output.stdout);
    let mut paths = Vec::new();
    for record in stdout.split('\0').filter(|record| !record.is_empty()) {
        if record.len() < 4 {
            continue;
        }
        let status = &record[..2];
        let is_unmerged = status.contains('U') || matches!(status, "AA" | "DD");
        if is_unmerged {
            let path = record[3..]
                .split(" -> ")
                .last()
                .unwrap_or("")
                .trim_end_matches('/')
                .to_string();
            if !path.is_empty() {
                paths.push(path);
            }
        }
    }
    Ok(paths)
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

fn is_rebase_in_progress(repo_root: &Path) -> Result<bool, String> {
    let rebase_merge = run_git(repo_root, ["rev-parse", "--git-path", "rebase-merge"])?;
    let rebase_apply = run_git(repo_root, ["rev-parse", "--git-path", "rebase-apply"])?;
    Ok(
        repo_root.join(rebase_merge.trim()).exists()
            || repo_root.join(rebase_apply.trim()).exists(),
    )
}

fn reject_redirected_git_environment() -> Result<(), String> {
    for key in [
        "GIT_DIR",
        "GIT_WORK_TREE",
        "GIT_COMMON_DIR",
        "GIT_INDEX_FILE",
    ] {
        if std::env::var_os(key).is_some_and(|value| !value.is_empty()) {
            return Err(format!(
                "Unset {key}; native Git requires the selected checkout"
            ));
        }
    }
    Ok(())
}

fn run_git_output<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<Output, String> {
    reject_redirected_git_environment()?;
    let mut command = crate::managed_git_tools::command("git");
    command.arg("-C").arg(repo_root).args(args);
    command
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))
}

/// Thread pool for parallel repo scanning. Created once, reused across all scans.
/// 8 threads: benchmarked as the sweet spot for 30 repos — beyond 8 the gain
/// plateaus because OS process-spawn overhead becomes the bottleneck.
fn git_scan_pool() -> Result<&'static rayon::ThreadPool, String> {
    static POOL: OnceLock<Result<rayon::ThreadPool, String>> = OnceLock::new();
    POOL.get_or_init(|| {
        rayon::ThreadPoolBuilder::new()
            .num_threads(8)
            .build()
            .map_err(|err| format!("Failed to build git scan thread pool: {err}"))
    })
    .as_ref()
    .map_err(Clone::clone)
}

#[cfg(test)]
fn list_all_git_changes_from_root(workspace_root: &Path) -> Result<Vec<GitRepoStatus>, String> {
    scan_git_status_from_root(workspace_root, false)
}

fn scan_git_status_from_root(
    workspace_root: &Path,
    include_clean: bool,
) -> Result<Vec<GitRepoStatus>, String> {
    git_inspection::list_changes(
        &inspection::NativeCatalog {
            repositories: pivan_repositories_root(),
            worktrees: pivan_worktrees_root(),
        },
        workspace_root,
        include_clean,
    )
}

fn discover_git_repo_candidates(
    workspace_root: &Path,
    repositories_root: Option<&Path>,
    worktrees_root: Option<&Path>,
) -> Result<Vec<GitRepoCandidate>, String> {
    let mut candidates = Vec::new();
    let mut seen_roots = HashSet::new();

    if let Some(workspace_repo_root) = resolve_git_root(workspace_root)? {
        push_candidate(
            &mut candidates,
            &mut seen_roots,
            GitRepoCandidate {
                repo_root: workspace_repo_root,
                display_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string())
                    .unwrap_or_else(|| "workspace".to_string()),
                root_kind: GitRootKind::HarnessControl,
                repo_name: workspace_root
                    .file_name()
                    .map(|name| name.to_string_lossy().to_string()),
                worktree_name: None,
                display_prefix: None,
            },
        );
    }

    if let Some(repositories_root) = repositories_root.filter(|root| root.is_dir()) {
        for entry in read_sorted_dirs(repositories_root)? {
            let path = entry.path();
            let name = entry.file_name().to_string_lossy().to_string();
            discover_direct_repo_candidate(
                &path,
                &name,
                GitRootKind::CanonicalClone,
                &mut candidates,
                &mut seen_roots,
            )?;
        }
    }

    // Legacy task worktrees remain migration-discoverable, but primary clones
    // under <workspace>/repos are intentionally not scanned.
    let legacy_worktrees_root = workspace_root.join("repos/_worktrees");
    if legacy_worktrees_root.is_dir() {
        discover_worktree_candidates(&legacy_worktrees_root, &mut candidates, &mut seen_roots)?;
    }

    if let Some(app_worktrees_root) = worktrees_root {
        discover_worktree_candidates(app_worktrees_root, &mut candidates, &mut seen_roots)?;
    }

    Ok(candidates)
}

fn discover_direct_repo_candidate(
    path: &Path,
    name: &str,
    root_kind: GitRootKind,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) -> Result<(), String> {
    let Some(repo_root) = resolve_git_root(path)? else {
        return Ok(());
    };
    if repo_root != path.canonicalize().unwrap_or_else(|_| path.to_path_buf()) {
        return Ok(());
    }
    push_candidate(
        candidates,
        seen_roots,
        GitRepoCandidate {
            repo_root,
            display_name: name.to_string(),
            root_kind,
            repo_name: Some(name.to_string()),
            worktree_name: None,
            display_prefix: Some(name.to_string()),
        },
    );
    Ok(())
}

fn discover_worktree_candidates(
    worktrees_root: &Path,
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
) -> Result<(), String> {
    if !worktrees_root.is_dir() {
        return Ok(());
    }

    for repo_entry in read_sorted_dirs(worktrees_root)? {
        let repo_name = repo_entry.file_name().to_string_lossy().to_string();
        for worktree_entry in read_sorted_dirs(&repo_entry.path())? {
            let worktree_path = worktree_entry.path();
            let worktree_name = worktree_entry.file_name().to_string_lossy().to_string();
            let Some(repo_root) = resolve_git_root(&worktree_path)? else {
                continue;
            };
            if repo_root != worktree_path.canonicalize().unwrap_or(worktree_path) {
                continue;
            }
            push_candidate(
                candidates,
                seen_roots,
                GitRepoCandidate {
                    repo_root,
                    display_name: format!("{repo_name} / {worktree_name}"),
                    root_kind: GitRootKind::FeatureWorktree,
                    repo_name: Some(repo_name.clone()),
                    worktree_name: Some(worktree_name.clone()),
                    display_prefix: Some(format!("{repo_name}/{worktree_name}")),
                },
            );
        }
    }

    Ok(())
}

fn push_candidate(
    candidates: &mut Vec<GitRepoCandidate>,
    seen_roots: &mut HashSet<PathBuf>,
    candidate: GitRepoCandidate,
) {
    let canonical = candidate
        .repo_root
        .canonicalize()
        .unwrap_or_else(|_| candidate.repo_root.clone());
    if seen_roots.insert(canonical) {
        candidates.push(candidate);
    }
}

fn read_sorted_dirs(path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(path)
        .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
    entries.retain(|entry| entry.path().is_dir());
    entries.sort_by_key(|entry| entry.file_name());
    Ok(entries)
}

pub(crate) fn resolve_git_root(path: &Path) -> Result<Option<PathBuf>, String> {
    let mut working_dir = if path.is_dir() {
        path.to_path_buf()
    } else {
        path.parent().unwrap_or(path).to_path_buf()
    };

    while !working_dir.exists() {
        let Some(parent) = working_dir.parent() else {
            return Ok(None);
        };
        working_dir = parent.to_path_buf();
    }

    let output = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(&working_dir)
        .arg("rev-parse")
        .arg("--show-toplevel")
        .output()
        .map_err(|err| format!("Failed to run git for {}: {}", working_dir.display(), err))?;

    if !output.status.success() {
        return Ok(None);
    }

    let repo_root = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if repo_root.is_empty() {
        return Ok(None);
    }

    Ok(Some(PathBuf::from(repo_root)))
}

fn current_upstream(repo_root: &Path) -> Option<String> {
    run_git(
        repo_root,
        ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
    )
    .ok()
    .map(|value| value.trim().to_string())
    .filter(|value| !value.is_empty())
}

fn upstream_ahead_behind(repo_root: &Path) -> Result<(Option<u32>, Option<u32>), String> {
    let output = run_git(
        repo_root,
        ["rev-list", "--left-right", "--count", "HEAD...@{u}"],
    )?;
    let mut parts = output.split_whitespace();
    let ahead = parts.next().and_then(|value| value.parse::<u32>().ok());
    let behind = parts.next().and_then(|value| value.parse::<u32>().ok());
    Ok((ahead, behind))
}

// Retained for commit preflight until the T0982 execution migration.
fn collect_git_changes(
    repo_root: &Path,
    display_prefix: Option<&str>,
) -> Result<Vec<GitChangedFile>, String> {
    let output = run_git(
        repo_root,
        ["status", "--porcelain=v1", "--untracked-files=all"],
    )?;
    let mut files = Vec::new();
    for line in output.lines() {
        files.extend(parse_git_status_line(repo_root, line, display_prefix)?);
    }
    Ok(files)
}

fn run_git<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<String, String> {
    let output = crate::managed_git_tools::command("git")
        .arg("-C")
        .arg(repo_root)
        .args(args)
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    if !output.status.success() {
        return Err(format!(
            "Git command failed in {}: {}",
            repo_root.display(),
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }

    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

fn run_git_command<const N: usize>(repo_root: &Path, args: [&str; N]) -> Result<(), String> {
    reject_redirected_git_environment()?;
    let mut command = crate::managed_git_tools::command("git");
    command.arg("-C").arg(repo_root).args(args);
    let output = command
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    git_command_result(repo_root, output)
}

fn run_git_command_dynamic(repo_root: &Path, args: &[String]) -> Result<(), String> {
    reject_redirected_git_environment()?;
    let mut command = crate::managed_git_tools::command("git");
    command.arg("-C").arg(repo_root).args(args);
    let output = command
        .output()
        .map_err(|err| format!("Failed to run git in {}: {}", repo_root.display(), err))?;

    git_command_result(repo_root, output)
}

fn git_command_result(repo_root: &Path, output: std::process::Output) -> Result<(), String> {
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        return Err(if stderr.is_empty() {
            format!("Git command failed in {}", repo_root.display())
        } else {
            format!("Git command failed in {}: {}", repo_root.display(), stderr)
        });
    }

    Ok(())
}

#[cfg(test)]
mod tests;
