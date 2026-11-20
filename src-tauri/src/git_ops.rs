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

use crate::workspace_ops::{
    current_workspace_root, ensure_workspace_path_allow_missing, pivan_repositories_root,
    pivan_worktrees_root,
};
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
mod tests {
    use super::*;
    use tempfile::TempDir;

    #[test]
    fn redirected_git_environment_refuses_at_command_owner() {
        let _env = crate::test_support::env_guard();
        let workspace = init_workspace(false);
        let before = fs::read(workspace.path().join(".git/index")).unwrap();
        for key in [
            "GIT_DIR",
            "GIT_WORK_TREE",
            "GIT_COMMON_DIR",
            "GIT_INDEX_FILE",
        ] {
            let _redirect = crate::test_support::EnvVarGuard::set(key, "/not-selected");
            assert!(run_git_output(workspace.path(), ["status"])
                .unwrap_err()
                .contains(key));
            assert!(run_git_command(workspace.path(), ["add", "-A"])
                .unwrap_err()
                .contains(key));
            assert!(
                run_git_command_dynamic(workspace.path(), &["add".into(), "-A".into()])
                    .unwrap_err()
                    .contains(key)
            );
            assert_eq!(
                fs::read(workspace.path().join(".git/index")).unwrap(),
                before
            );
        }
    }

    #[test]
    fn test_manual_reports_read_unlocked_immutable_commit_after_other_writer() {
        use pivan_application::git_sync::manual::ManualCommit;
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());
        fs::write(workspace.path().join("README.md"), "first writer\n").unwrap();
        let adapter = sync::NativeManual::new(workspace.path()).unwrap();
        assert!(GIT_SYNC_LOCK.try_lock().is_err());
        adapter.stage_all(workspace.path()).unwrap();
        adapter
            .commit_all(workspace.path(), "first writer")
            .unwrap();
        adapter.push_default(workspace.path()).unwrap();
        assert!(
            GIT_SYNC_LOCK.try_lock().is_ok(),
            "report reads release the app-local owner"
        );
        let expected = run_git(workspace.path(), ["rev-parse", "--short", "HEAD"]).unwrap();
        fs::write(workspace.path().join("README.md"), "second writer\n").unwrap();
        run_git_command(workspace.path(), ["add", "README.md"]).unwrap();
        run_git_command(workspace.path(), ["commit", "-m", "second writer"]).unwrap();
        assert_eq!(adapter.short_head(workspace.path()).unwrap(), expected);
        assert_eq!(
            adapter.subject(workspace.path()).unwrap().trim(),
            "first writer"
        );
        assert!(
            adapter.stage_all(workspace.path()).is_err(),
            "finished adapter cannot regain mutation authority"
        );
    }

    #[test]
    fn test_inspection_story_preserves_refs_index_and_authored_bytes() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let repo = init_nested_repo(workspace.path(), "inspection");
        let worktree = pivan_worktrees_root().unwrap().join("inspection/feature");
        fs::create_dir_all(worktree.parent().unwrap()).unwrap();
        git_ok(
            &repo,
            &[
                "worktree",
                "add",
                "-b",
                "feature",
                worktree.to_str().unwrap(),
            ],
        );
        let file = repo.join("src/main.ts");
        fs::write(&file, "staged\n").unwrap();
        git_ok(&repo, &["add", "src/main.ts"]);
        fs::write(&file, "unstaged\n").unwrap();
        let deleted = worktree.join("src/main.ts");
        fs::remove_file(&deleted).unwrap();
        let snapshot = |root: &Path| {
            (
                run_git(root, ["show-ref"]).unwrap(),
                run_git(root, ["ls-files", "--stage"]).unwrap(),
                run_git(root, ["rev-parse", "HEAD"]).unwrap(),
            )
        };
        let before = [
            snapshot(workspace.path()),
            snapshot(&repo),
            snapshot(&worktree),
        ];
        let statuses = list_all_git_changes(true).unwrap();
        assert_eq!(statuses.len(), 3);
        let wire = serde_json::to_value(&statuses).unwrap();
        let clone = wire
            .as_array()
            .unwrap()
            .iter()
            .find(|s| s["rootKind"] == "canonical-clone")
            .unwrap();
        assert_eq!(clone["branch"], "main");
        assert_eq!(clone["upstream"], serde_json::Value::Null);
        assert_eq!(clone["aheadBy"], serde_json::Value::Null);
        assert_eq!(clone["files"][0]["status"], "MM");
        assert_eq!(
            clone["files"][0]["repoRelativePath"],
            "inspection/src/main.ts"
        );
        assert_eq!(
            read_git_head_file(file.display().to_string()).unwrap(),
            Some("console.log('clean');\n".into())
        );
        assert_eq!(
            read_git_working_tree_file(file.display().to_string()).unwrap(),
            "unstaged\n"
        );
        assert_eq!(
            read_git_head_file(deleted.display().to_string()).unwrap(),
            Some("console.log('clean');\n".into())
        );
        assert!(read_git_working_tree_file(deleted.display().to_string())
            .unwrap_err()
            .contains("Not a file"));
        assert_eq!(
            read_git_head_file(repo.join("missing/new.txt").display().to_string()).unwrap(),
            None
        );
        let binary = repo.join("binary");
        fs::write(&binary, b"\0binary").unwrap();
        assert_eq!(
            read_git_working_tree_file(binary.display().to_string()).unwrap_err(),
            "Unsupported binary Git preview"
        );
        let invalid = repo.join("invalid");
        fs::write(&invalid, [0xff]).unwrap();
        assert_eq!(
            read_git_working_tree_file(invalid.display().to_string()).unwrap_err(),
            "Unsupported binary Git preview"
        );
        let large = repo.join("large");
        fs::File::create(&large)
            .unwrap()
            .set_len(MAX_FILE_SIZE + 1)
            .unwrap();
        assert!(read_git_working_tree_file(large.display().to_string())
            .unwrap_err()
            .starts_with("File too large"));
        assert_eq!(
            before,
            [
                snapshot(workspace.path()),
                snapshot(&repo),
                snapshot(&worktree)
            ]
        );
        assert_eq!(fs::read(&file).unwrap(), b"unstaged\n");
        assert!(!deleted.exists());
        assert_eq!(list_all_git_changes(false).unwrap().len(), 2);
    }

    // -----------------------------------------------------------------------
    // Sidebar diff content authorization
    // -----------------------------------------------------------------------

    #[test]
    fn test_git_diff_reads_modified_new_and_deleted_app_support_files() {
        let home = tempfile::tempdir().unwrap();
        let workspace = home.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let worktrees_root = home
            .path()
            .join("Library/Application Support/com.pivan.app/worktrees");
        let repo = init_repo_with_src(
            &worktrees_root.join("repohub-gui/task with spaces"),
            "src/modified.txt",
            "before\n",
        );
        let modified = repo.join("src/modified.txt");
        fs::write(&modified, "after\n").unwrap();

        assert_eq!(
            read_git_head_file_from_roots(
                &workspace,
                Some(&worktrees_root),
                modified.to_str().unwrap(),
            )
            .unwrap(),
            Some("before\n".to_string())
        );
        assert_eq!(
            read_git_working_tree_file_from_roots(
                &workspace,
                Some(&worktrees_root),
                modified.to_str().unwrap(),
            )
            .unwrap(),
            "after\n"
        );

        let new_file = repo.join("src/new.txt");
        fs::write(&new_file, "new\n").unwrap();
        assert_eq!(
            read_git_head_file_from_roots(
                &workspace,
                Some(&worktrees_root),
                new_file.to_str().unwrap(),
            )
            .unwrap(),
            None
        );
        assert_eq!(
            read_git_working_tree_file_from_roots(
                &workspace,
                Some(&worktrees_root),
                new_file.to_str().unwrap(),
            )
            .unwrap(),
            "new\n"
        );

        fs::remove_file(&modified).unwrap();
        assert_eq!(
            read_git_head_file_from_roots(
                &workspace,
                Some(&worktrees_root),
                modified.to_str().unwrap(),
            )
            .unwrap(),
            Some("before\n".to_string())
        );
        assert!(read_git_working_tree_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            modified.to_str().unwrap(),
        )
        .unwrap_err()
        .contains("Not a file"));
    }

    #[test]
    fn test_git_diff_reads_workspace_and_app_worktree_files() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let worktree = init_feature_worktree_repo(workspace.path(), "repohub-gui", "legacy");
        let worktrees_root = pivan_worktrees_root().unwrap();
        let workspace_file = workspace.path().join("README.md");
        let worktree_file = worktree.join("src/App.tsx");

        assert_eq!(
            read_git_working_tree_file_from_roots(
                workspace.path(),
                None,
                workspace_file.to_str().unwrap(),
            )
            .unwrap(),
            "workspace\n"
        );
        assert_eq!(
            read_git_working_tree_file_from_roots(
                workspace.path(),
                Some(&worktrees_root),
                worktree_file.to_str().unwrap(),
            )
            .unwrap(),
            "export const clean = true;\n"
        );
    }

    #[test]
    fn test_git_diff_reads_external_canonical_repository_files() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = home.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let repositories_root = pivan_repositories_root().unwrap();
        let repo = init_repo_with_src(
            &repositories_root.join("repohub-gui"),
            "src/modified.txt",
            "before\n",
        );
        let modified = repo.join("src/modified.txt");
        fs::write(&modified, "after\n").unwrap();

        assert_eq!(
            read_git_working_tree_file_from_roots(&workspace, None, modified.to_str().unwrap())
                .unwrap(),
            "after\n"
        );
    }

    #[test]
    fn test_git_diff_rejects_external_paths() {
        let home = tempfile::tempdir().unwrap();
        let workspace = home.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let worktrees_root = home.path().join("worktrees");
        fs::create_dir_all(&worktrees_root).unwrap();
        let external = tempfile::tempdir().unwrap();
        let repo = init_repo_with_src(external.path(), "src/private.txt", "secret\n");
        let external_file = repo.join("src/private.txt");

        let error = read_git_working_tree_file_from_roots(
            &workspace,
            Some(&worktrees_root),
            external_file.to_str().unwrap(),
        )
        .unwrap_err();
        assert!(error.contains("outside allowed git diff roots"));
    }

    #[cfg(unix)]
    #[test]
    fn test_git_diff_rejects_symlink_escapes_for_existing_and_missing_files() {
        use std::os::unix::fs::symlink;

        let home = tempfile::tempdir().unwrap();
        let workspace = home.path().join("workspace");
        fs::create_dir_all(&workspace).unwrap();
        let worktrees_root = home
            .path()
            .join("Library/Application Support/com.pivan.app/worktrees");
        fs::create_dir_all(&worktrees_root).unwrap();
        let external = tempfile::tempdir().unwrap();
        fs::write(external.path().join("private.txt"), "secret\n").unwrap();
        let escape = worktrees_root.join("escape");
        symlink(external.path(), &escape).unwrap();

        for path in [escape.join("private.txt"), escape.join("missing.txt")] {
            let error = ensure_git_diff_path_allow_missing_from_roots(
                &workspace,
                Some(&worktrees_root),
                path.to_str().unwrap(),
            )
            .unwrap_err();
            assert!(error.contains("outside allowed git diff roots"));
        }
    }

    // -----------------------------------------------------------------------
    // normalize_git_hub_remote
    // -----------------------------------------------------------------------

    #[test]
    fn test_normalize_git_hub_remote_ssh() {
        let result = normalize_git_hub_remote("git@github.com:user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_ssh_no_dot_git() {
        let result = normalize_git_hub_remote("git@github.com:user/repo");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_ssh_alt_syntax() {
        let result = normalize_git_hub_remote("ssh://git@github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_https() {
        let result = normalize_git_hub_remote("https://github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_http() {
        let result = normalize_git_hub_remote("http://github.com/user/repo.git");
        assert_eq!(result, Some("https://github.com/user/repo".to_string()));
    }

    #[test]
    fn test_normalize_git_hub_remote_non_github() {
        let result = normalize_git_hub_remote("https://gitlab.com/user/repo.git");
        assert_eq!(result, None);
    }

    #[test]
    fn test_normalize_git_hub_remote_empty() {
        let result = normalize_git_hub_remote("");
        assert_eq!(result, None);
    }

    // -----------------------------------------------------------------------
    // parse_git_status_line
    // -----------------------------------------------------------------------

    #[test]
    fn test_parse_git_status_modified() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " M src/main.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "src/main.rs");
        assert_eq!(files[0].status, "M");
        assert_eq!(files[0].path, "/tmp/test-repo/src/main.rs");
    }

    #[test]
    fn test_parse_git_status_untracked() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = "?? newfile.txt";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "newfile.txt");
        assert_eq!(files[0].status, "??");
    }

    #[test]
    fn test_parse_git_status_deleted() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " D removed.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "removed.rs");
        assert_eq!(files[0].status, "D");
    }

    #[test]
    fn test_parse_git_status_renamed() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = "R  old.rs -> new.rs";
        let files = parse_git_status_line(repo_root, line, None).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "new.rs");
    }

    #[test]
    fn test_parse_git_status_with_display_prefix() {
        let repo_root = Path::new("/tmp/test-repo");
        let line = " M sub/file.txt";
        let files = parse_git_status_line(repo_root, line, Some("nested")).unwrap();
        assert_eq!(files.len(), 1);
        assert_eq!(files[0].repo_relative_path, "nested/sub/file.txt");
    }

    #[test]
    fn test_parse_git_status_short_line() {
        let repo_root = Path::new("/tmp/test-repo");
        let files = parse_git_status_line(repo_root, " M", None).unwrap();
        assert!(files.is_empty());
    }

    #[test]
    fn test_parse_git_status_empty() {
        let repo_root = Path::new("/tmp/test-repo");
        let files = parse_git_status_line(repo_root, "", None).unwrap();
        assert!(files.is_empty());
    }

    #[test]
    fn test_status_line_path_handles_renames() {
        assert_eq!(
            status_line_path("R  old.rs -> new.rs"),
            Some("new.rs".to_string())
        );
        assert_eq!(
            status_line_path(" M src/main.rs"),
            Some("src/main.rs".to_string())
        );
        assert_eq!(status_line_path(" M"), None);
    }

    #[test]
    fn test_is_harness_path_classification() {
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/checklist.md"
        ));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/trace.md"
        ));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/kanban.json"
        ));
        assert!(is_harness_path("epics/E0007-repohub-gui/T0111-task/.lock"));
        assert!(is_harness_path("epics/E0007-repohub-gui/INDEX.md"));
        assert!(is_harness_path("epics/E0007-repohub-gui/epic.md"));
        assert!(is_harness_path("epics/E0007-repohub-gui/repos.json"));
        assert!(is_harness_path("README.md"));
        assert!(!is_harness_path(".agents/commands/rh-task.md"));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/plan.md"
        ));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/friction.md"
        ));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/content/spec.md"
        ));
        assert!(!is_harness_path("repohub-gui/src/App.tsx"));
        assert!(!is_harness_path("repos/km-payment/src/index.ts"));
        assert!(is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/tech-spec.md"
        ));
        assert!(!is_harness_path("epics/E0007-repohub-gui/tech-spec.md"));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/content/tech-spec.md"
        ));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T0111-task/tech-spec-draft.md"
        ));
        assert!(!is_harness_path("repos.json"));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T0837-task/repos.json"
        ));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/T0837-task/content/repos.json"
        ));
        assert!(!is_harness_path(
            "epics/E0007-repohub-gui/content/repos.json"
        ));
        assert!(!is_harness_path("repos/pivan/docs/repos.json"));
        assert!(!is_harness_path("repohub-gui/docs/repos.json"));
        assert!(!is_harness_path(".agents/skills/example/repos.json"));
    }

    #[test]
    fn test_epic_notes_sync_scope_and_pending_gate() {
        let notes = "epics/E0005-pivan/notes.md";
        assert!(is_harness_path(notes));
        let rejected = [
            "notes.md",
            "epics/notes.md",
            "epics/E0005-pivan/T0908-task/notes.md",
            "epics/E0005-pivan/content/notes.md",
            "epics/E0005-pivan/nested/notes.md",
            "epics/E0005-pivan/../notes.md",
            "epics/E0005-pivan/notes.md/child",
            "repos/pivan/notes.md",
            "src/notes.md",
            "/other/epics/E0005-pivan/notes.md",
        ];
        for path in rejected {
            assert!(
                !is_harness_path(path),
                "unexpected notes eligibility: {path}"
            );
        }
        let mut status = vec![format!("?? {notes}")];
        status.extend(rejected.iter().map(|path| format!(" M {path}")));
        assert!(eligible_status_paths_for_sync(&status, &HashSet::new()).is_empty());
        let pending = HashSet::from([notes.to_string(), "src/notes.md".to_string()]);
        assert_eq!(
            eligible_status_paths_for_sync(&status, &pending),
            vec![notes]
        );
        assert_eq!(harness_status_paths_for_cleanup(&status), vec![notes]);
    }

    #[test]
    fn test_epic_notes_sync_preserves_unrelated_deliverables() {
        let workspace = init_workspace(false);
        let notes = "epics/E0005-pivan/notes.md";
        fs::create_dir_all(workspace.path().join("epics/E0005-pivan")).unwrap();
        fs::write(workspace.path().join(notes), "").unwrap();
        fs::write(workspace.path().join("source.md"), "reviewed source\n").unwrap();
        git_commit_all(workspace.path(), "notes fixture");
        let _remote = attach_bare_origin(workspace.path());
        let text = "Maybe later\n\n- **Free-form** ideas\n";
        fs::write(workspace.path().join(notes), text).unwrap();
        fs::write(workspace.path().join("source.md"), "unreviewed change\n").unwrap();
        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &[notes.to_string()],
            "harness cleanup",
        )
        .unwrap();
        assert!(message.contains("Pushed 1 operational state commit"));
        assert_eq!(
            run_git(workspace.path(), ["show", &format!("origin/main:{notes}")]).unwrap(),
            text
        );
        assert_eq!(
            run_git(workspace.path(), ["show", "origin/main:source.md"]).unwrap(),
            "reviewed source\n"
        );
        assert!(workspace_status_lines(workspace.path())
            .unwrap()
            .iter()
            .any(|line| line.ends_with("source.md")));
    }

    #[test]
    fn test_eligible_status_paths_for_sync_requires_pending_paths() {
        let status = vec![" M README.md".to_string()];
        let pending = HashSet::new();

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert!(selected.is_empty());
    }

    #[test]
    fn test_eligible_status_paths_for_sync_selects_harness_only() {
        let status = vec![
            " M README.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
        ];
        let pending = HashSet::from([
            "README.md".to_string(),
            "repohub-gui/src/App.tsx".to_string(),
        ]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_eligible_status_paths_for_sync_keeps_source_paths_pending() {
        let status = vec![
            " M README.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
            " M repohub-gui/src/main.tsx".to_string(),
        ];
        let pending = HashSet::from([
            "README.md".to_string(),
            "repohub-gui/src/App.tsx".to_string(),
        ]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_selects_dirty_harness_paths_without_pending_gate() {
        let status = vec![
            " M README.md".to_string(),
            " M epics/E0007-repohub-gui/T0122-task/trace.md".to_string(),
            " M repohub-gui/src/App.tsx".to_string(),
            " M repos/km-payment/src/index.ts".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec![
                "README.md".to_string(),
                "epics/E0007-repohub-gui/T0122-task/trace.md".to_string()
            ]
        );
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_selects_dirty_repos_md() {
        let status = vec![
            " M epics/E0007-repohub-gui/repos.json".to_string(),
            " M repos.json".to_string(),
            " M epics/E0007-repohub-gui/T0837-task/repos.json".to_string(),
            " M epics/E0007-repohub-gui/T0837-task/content/repos.json".to_string(),
            " M epics/E0007-repohub-gui/content/repos.json".to_string(),
            " M repos/pivan/docs/repos.json".to_string(),
            " M repohub-gui/docs/repos.json".to_string(),
            " M .agents/skills/example/repos.json".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/repos.json".to_string()]
        );
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_selects_dirty_tech_spec() {
        let status = vec![
            " M epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string(),
            " M epics/E0007-repohub-gui/T0650-task/content/tech-spec.md".to_string(),
            " M repohub-gui/docs/tech-spec.md".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]
        );
    }

    #[test]
    fn test_eligible_status_paths_for_sync_selects_pending_tech_spec() {
        let status = vec![
            " M epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string(),
            " M epics/E0007-repohub-gui/T0650-task/content/tech-spec.md".to_string(),
        ];
        let pending =
            HashSet::from(["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/T0650-task/tech-spec.md".to_string()]
        );
    }

    #[test]
    fn test_eligible_status_paths_for_sync_selects_pending_repos_md() {
        let status = vec![
            " M epics/E0007-repohub-gui/repos.json".to_string(),
            " M epics/E0007-repohub-gui/T0837-task/content/repos.json".to_string(),
            " M repohub-gui/docs/repos.json".to_string(),
        ];
        let pending = HashSet::from([
            "epics/E0007-repohub-gui/repos.json".to_string(),
            "repohub-gui/docs/repos.json".to_string(),
        ]);

        let selected = eligible_status_paths_for_sync(&status, &pending);

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/repos.json".to_string()]
        );
    }

    #[test]
    fn test_harness_status_paths_for_cleanup_handles_renamed_harness_targets() {
        let status = vec![
            "R  old.md -> epics/E0007-repohub-gui/T0122-task/trace.md".to_string(),
            "R  old-plan.md -> epics/E0007-repohub-gui/T0122-task/plan.md".to_string(),
            "R  old.ts -> repohub-gui/src/App.tsx".to_string(),
        ];

        let selected = harness_status_paths_for_cleanup(&status);

        assert_eq!(
            selected,
            vec![
                "epics/E0007-repohub-gui/T0122-task/trace.md".to_string(),
                "epics/E0007-repohub-gui/T0122-task/plan.md".to_string(),
            ]
        );
    }

    #[test]
    fn test_filter_task_locks_without_root_checklist_skips_lock_only_task() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0135-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join(".lock"), "{}\n").unwrap();

        let selected = filter_task_locks_without_root_checklist(
            workspace.path(),
            vec![
                "epics/E0007-repohub-gui/T0135-task/.lock".to_string(),
                "README.md".to_string(),
            ],
        );

        assert_eq!(selected, vec!["README.md".to_string()]);
    }

    #[test]
    fn test_filter_task_locks_without_root_checklist_allows_lock_with_checklist() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0135-task");
        fs::create_dir_all(task_dir.join("v1")).unwrap();
        fs::write(task_dir.join(".lock"), "{}\n").unwrap();
        fs::write(task_dir.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();

        let selected = filter_task_locks_without_root_checklist(
            workspace.path(),
            vec!["epics/E0007-repohub-gui/T0135-task/.lock".to_string()],
        );

        assert_eq!(
            selected,
            vec!["epics/E0007-repohub-gui/T0135-task/.lock".to_string()]
        );
    }

    #[test]
    fn test_resolve_git_root_accepts_missing_parent_chain_inside_repo() {
        let workspace = init_workspace(false);
        let deleted_path = workspace
            .path()
            .join("epics/E0010/content/example-pipelines/deleted.yaml");

        let repo_root = resolve_git_root(&deleted_path).unwrap().unwrap();

        assert_eq!(repo_root, workspace.path().canonicalize().unwrap());
    }

    #[test]
    fn test_pending_repo_relative_paths_excludes_repos_and_keeps_missing_paths() {
        let workspace_root = Path::new("/ws");
        let repo_root = Path::new("/ws");
        let pending = vec![
            "/ws/README.md".to_string(),
            "/ws/tmp/deleted.md".to_string(),
            "/ws/repos/km-payment/src/index.ts".to_string(),
        ];

        let rels = pending_repo_relative_paths(workspace_root, repo_root, &pending);

        assert!(rels.contains("README.md"));
        assert!(rels.contains("tmp/deleted.md"));
        assert!(!rels.contains("repos/km-payment/src/index.ts"));
    }

    #[test]
    fn test_git_add_paths_handles_missing_deleted_files() {
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("remove-me.md"), "tracked\n").unwrap();
        git_commit_all(workspace.path(), "add remove-me");
        fs::remove_file(workspace.path().join("remove-me.md")).unwrap();

        git_add_paths(workspace.path(), &["remove-me.md".to_string()]).unwrap();

        let staged = run_git(workspace.path(), ["diff", "--cached", "--name-status"]).unwrap();
        assert!(staged.contains("D\tremove-me.md"));
    }

    #[test]
    fn test_direct_main_sync_uses_primary_checkout_when_on_main() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0153-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add trace fixture");
        let _remote = attach_bare_origin(workspace.path());

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T0153-task/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(
            message.contains("Pushed 1 operational state commit from primary checkout"),
            "unexpected sync message: {message}"
        );
        assert!(workspace_status_lines(workspace.path()).unwrap().is_empty());
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "new trace\n"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_direct_main_sync_from_primary_preserves_dirty_non_operational_paths() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0153-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add mixed fixtures");
        let _remote = attach_bare_origin(workspace.path());

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T0153-task/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Pushed 1 operational state commit from primary checkout"));
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(!status.iter().any(|line| line.ends_with("trace.md")));
        assert!(status.iter().any(|line| line.ends_with("App.tsx")));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        let trace_on_main = run_git(
            workspace.path(),
            [
                "show",
                "origin/main:epics/E0007-repohub-gui/T0153-task/trace.md",
            ],
        )
        .unwrap();
        let source_on_main = run_git(
            workspace.path(),
            ["show", "origin/main:repohub-gui/src/App.tsx"],
        )
        .unwrap();
        assert_eq!(trace_on_main, "new trace\n");
        assert_eq!(source_on_main, "old source\n");
    }

    #[test]
    fn test_primary_main_alignment_preserves_dirty_non_operational_paths() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0154-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(
            peer.join("epics/E0007-repohub-gui/T0154-task/trace.md"),
            "remote trace\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote operational sync");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T0154-task/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
        assert!(message.contains("Operational state already matches main"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(!status.iter().any(|line| line.ends_with("trace.md")));
        assert!(status.iter().any(|line| line.ends_with("App.tsx")));
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "remote trace\n"
        );
        assert_eq!(
            fs::read_to_string(source_dir.join("App.tsx")).unwrap(),
            "new source\n"
        );
    }

    #[test]
    fn test_primary_main_alignment_materializes_upstream_added_files() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0309-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::create_dir_all(peer.join("epics/E0007-repohub-gui/content")).unwrap();
        fs::write(
            peer.join("epics/E0007-repohub-gui/content/upstream-added.md"),
            "upstream content\n",
        )
        .unwrap();
        git_commit_all(&peer, "add upstream file");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();

        let message = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T0309-task/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap();

        assert!(message.contains("Primary checkout fast-forwarded to origin/main"));
        assert!(workspace
            .path()
            .join("epics/E0007-repohub-gui/content/upstream-added.md")
            .exists());
        let status = workspace_status_lines(workspace.path()).unwrap();
        assert!(
            !status
                .iter()
                .any(|line| line.ends_with("content/upstream-added.md")),
            "upstream-added file should be materialized cleanly, status: {status:?}"
        );
        assert_eq!(
            fs::read_to_string(task_dir.join("trace.md")).unwrap(),
            "new trace\n"
        );
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_primary_main_alignment_refuses_unsafe_fast_forward_without_moving_head() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0309-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        git_commit_all(workspace.path(), "add alignment fixtures");
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
        git_commit_all(&peer, "add remote notes");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

        let err = sync_operational_state_paths_to_main(
            workspace.path(),
            workspace.path(),
            &["epics/E0007-repohub-gui/T0309-task/trace.md".to_string()],
            "harness cleanup",
        )
        .unwrap_err();

        assert!(err.contains("could not fast-forward to origin/main"));
        assert!(err.contains("harness sync skipped"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            original_head
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
            "local notes\n"
        );
    }

    #[test]
    fn test_retained_content_blocker_reports_actual_commit_owner_without_mutation() {
        let workspace = init_workspace(false);
        let remote = attach_bare_origin(workspace.path());
        let path = "epics/E0007-repohub-gui/T0309-task/content/日本語\ninput.md";
        fs::create_dir_all(workspace.path().join(path).parent().unwrap()).unwrap();
        fs::write(workspace.path().join(path), "retained research\n").unwrap();
        git_commit_all(workspace.path(), "Retained content actual subject");
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        fs::write(workspace.path().join("unrelated.txt"), "staged state\n").unwrap();
        git_ok(workspace.path(), &["add", "unrelated.txt"]);
        let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
        let error = execution::align_primary_main_to_origin_preserving_worktree(
            &sync::NativeSync,
            workspace.path(),
        )
        .unwrap_err();
        assert!(error.contains(&head.trim()[..12]), "{error}");
        assert!(error.contains("Retained content actual subject"), "{error}");
        assert!(error.contains("owner \"E0007/T0309\""), "{error}");
        assert!(error.contains("日本語\\ninput.md"), "{error}");
        assert!(error.contains("feature-worktree/PR"), "{error}");
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
            index
        );
        assert_ne!(run_git(remote.path(), ["rev-parse", "main"]).unwrap(), head);
    }

    #[test]
    fn test_local_ahead_epic_policy_requires_observed_status_only_diff() {
        let workspace = init_generated_sync_workspace();
        let _remote = attach_bare_origin(workspace.path());
        let rel = "epics/E0001-demo/epic.md";
        let original = fs::read_to_string(workspace.path().join(rel)).unwrap();
        let status_changed = original.replace("🟡 In progress", "✅ Done");
        assert_ne!(status_changed, original);
        fs::write(workspace.path().join(rel), &status_changed).unwrap();
        git_commit_all(workspace.path(), "status only");
        assert!(is_operational_local_ahead_path(workspace.path(), rel).unwrap());
        fs::write(
            workspace.path().join(rel),
            format!("{status_changed}\nAuthored change.\n"),
        )
        .unwrap();
        git_commit_all(workspace.path(), "authored content");
        assert!(!is_operational_local_ahead_path(workspace.path(), rel).unwrap());
        assert!(
            !is_operational_local_ahead_path(workspace.path(), "epics/E0001-demo/notes.md")
                .unwrap()
        );
    }

    // Characterization: these connected tests also run before policy extraction.
    #[test]
    fn test_sync_pull_noop_precedes_branch_and_local_ahead_checks() {
        let workspace = init_workspace(false);
        let _remote = attach_bare_origin(workspace.path());
        fs::write(workspace.path().join("source.rs"), "local source\n").unwrap();
        git_commit_all(workspace.path(), "unsafe local ahead but not behind");
        for branch in ["main", "feature", "HEAD"] {
            match branch {
                "feature" => git_ok(workspace.path(), &["checkout", "-b", "feature"]),
                "HEAD" => git_ok(workspace.path(), &["checkout", "--detach"]),
                _ => {}
            }
            let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
            let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
            assert_eq!(
                sync_pull_rebase(workspace.path()).unwrap(),
                "Workspace already up to date."
            );
            assert_eq!(
                run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
                head
            );
            assert_eq!(
                run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
                index
            );
        }
    }

    fn enabled_auto_sync_request() -> crate::workspace_auto_sync::Preference {
        crate::workspace_auto_sync::initialize().unwrap();
        let root = current_workspace_root().unwrap().canonicalize().unwrap();
        crate::workspace_auto_sync::set(root.to_string_lossy().into_owned(), true).unwrap()
    }

    #[test]
    fn test_optional_auto_sync_denies_fresh_off_stale_and_queued_requests_without_git_effects() {
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());
        crate::workspace_auto_sync::initialize().unwrap();
        let root = workspace
            .path()
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        let off = crate::workspace_auto_sync::get(root.clone()).unwrap();
        assert!(!off.enabled);
        fs::write(
            workspace.path().join("README.md"),
            "pending operational edit\n",
        )
        .unwrap();
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
        assert_eq!(
            sync_workspace_on_pi_start(off.clone()).unwrap(),
            crate::workspace_auto_sync::SKIPPED
        );
        assert_eq!(
            sync_workspace_on_pi_turn_done(off.clone(), vec!["README.md".into()]).unwrap(),
            crate::workspace_auto_sync::SKIPPED
        );
        assert_eq!(
            sync_workspace_harness_changes(off).unwrap(),
            crate::workspace_auto_sync::SKIPPED
        );
        let enabled = crate::workspace_auto_sync::set(root.clone(), true).unwrap();
        let guard = GIT_SYNC_LOCK.lock().unwrap();
        let queued = std::thread::spawn(move || sync_workspace_on_pi_start(enabled));
        crate::workspace_auto_sync::set(root.clone(), false).unwrap();
        let current = crate::workspace_auto_sync::set(root, true).unwrap();
        drop(guard);
        assert_eq!(
            queued.join().unwrap().unwrap(),
            crate::workspace_auto_sync::SKIPPED
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
            index
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("README.md")).unwrap(),
            "pending operational edit\n"
        );
        assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
        assert_eq!(
            sync_workspace_on_pi_turn_done(current, vec!["README.md".into()]).unwrap(),
            "Pushed 1 workspace commit(s)."
        );
    }

    #[test]
    fn test_creation_interval_excludes_native_background_then_releases_without_foreign_changes() {
        let _env = crate::test_support::env_guard();
        let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let remote = attach_bare_origin(workspace.path());
        let request = enabled_auto_sync_request();
        fs::write(workspace.path().join("README.md"), "operational edit\n").unwrap();
        fs::write(
            workspace.path().join("foreign.txt"),
            "untracked foreign bytes\n",
        )
        .unwrap();
        let before = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        let index = fs::read(workspace.path().join(".git/index")).unwrap();
        let guard = creation_mutation_guard(workspace.path(), false)
            .unwrap()
            .unwrap();
        assert!(creation_mutation_guard(workspace.path(), false)
            .unwrap()
            .is_none());
        assert_eq!(
            sync_workspace_background(request.clone(), || true).unwrap(),
            vec![crate::workspace_auto_sync::SKIPPED.to_string()]
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            before
        );
        assert_eq!(
            fs::read(workspace.path().join(".git/index")).unwrap(),
            index
        );
        drop(guard);
        let messages = sync_workspace_background(request, || true).unwrap();
        assert!(messages[0].contains("Pushed"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(remote.path(), ["rev-parse", "main"]).unwrap()
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("foreign.txt")).unwrap(),
            "untracked foreign bytes\n"
        );
        assert!(workspace
            .path()
            .join(".git/pivan-creation-mutation.lock")
            .exists());
        assert!(GIT_SYNC_LOCK.try_lock().is_ok());
    }

    #[test]
    fn test_background_sequence_uses_real_git_and_denies_obsolete_followup_pull() {
        let _env = crate::test_support::env_guard();
        let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let remote = attach_bare_origin(workspace.path());
        let request = enabled_auto_sync_request();
        fs::write(workspace.path().join("README.md"), "operational edit\n").unwrap();
        fs::write(workspace.path().join("authored.md"), "not newly staged\n").unwrap();
        let checks = std::cell::Cell::new(0);
        let admissions = std::cell::Cell::new(0);
        let messages = sync_workspace_background_observed(
            request.clone(),
            || {
                checks.set(checks.get() + 1);
                if checks.get() == 2 {
                    crate::workspace_auto_sync::set(request.workspace_root.clone(), false).unwrap();
                    false
                } else {
                    true
                }
            },
            || admissions.set(admissions.get() + 1),
        )
        .unwrap();
        assert_eq!(checks.get(), 2);
        assert_eq!(
            admissions.get(),
            1,
            "Denied follow-up pull never admits another effect"
        );
        assert!(messages[0].contains("Pushed"));
        assert_eq!(messages[1], crate::workspace_auto_sync::SKIPPED);
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(remote.path(), ["rev-parse", "main"]).unwrap()
        );
        assert_eq!(
            run_git(
                workspace.path(),
                ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]
            )
            .unwrap()
            .trim(),
            "README.md"
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
            "not newly staged\n"
        );
        assert!(GIT_SYNC_LOCK.try_lock().is_ok());
        let request = enabled_auto_sync_request();
        let messages = sync_workspace_background(request, || true).unwrap();
        assert_eq!(messages.len(), 2);
        assert!(!messages
            .iter()
            .any(|message| message == crate::workspace_auto_sync::SKIPPED));
    }

    #[test]
    fn test_background_development_denial_and_post_mutex_generation_recheck() {
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());
        let request = enabled_auto_sync_request();
        fs::write(workspace.path().join("README.md"), "still pending\n").unwrap();
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        {
            let _gate =
                crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "0");
            assert_eq!(
                sync_workspace_background(request.clone(), || true).unwrap(),
                [crate::workspace_auto_sync::SKIPPED]
            );
        }
        let _gate = crate::test_support::EnvVarGuard::set("VITE_PIVAN_DEV_NATIVE_GIT_SYNC", "1");
        let current = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(true));
        let guard = GIT_SYNC_LOCK.lock().unwrap();
        let captured = current.clone();
        let queued = std::thread::spawn(move || {
            sync_workspace_background(request, || {
                captured.load(std::sync::atomic::Ordering::SeqCst)
            })
        });
        current.store(false, std::sync::atomic::Ordering::SeqCst);
        drop(guard);
        assert_eq!(
            queued.join().unwrap().unwrap(),
            [crate::workspace_auto_sync::SKIPPED]
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert!(
            run_git(workspace.path(), ["diff", "--cached", "--name-only"])
                .unwrap()
                .is_empty()
        );
        assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
    }

    #[test]
    fn test_native_mutation_failure_releases_mutex_and_admission_without_rollback() {
        use std::os::fd::AsRawFd;
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());
        let root = fs::File::open(workspace.path()).unwrap();
        fs::write(
            workspace.path().join("README.md"),
            "eligible operational edit\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("authored.md"),
            "protected authored dirt\n",
        )
        .unwrap();
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        // Real Git failure after stage, before commit: original partial index
        // changes remain, but both native lifetime guards must be released.
        fs::write(
            workspace.path().join(".git/hooks/pre-commit"),
            "#!/bin/sh\nexit 1\n",
        )
        .unwrap();
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(
            workspace.path().join(".git/hooks/pre-commit"),
            fs::Permissions::from_mode(0o755),
        )
        .unwrap();
        assert!(sync_workspace_on_pi_turn_done(
            enabled_auto_sync_request(),
            vec!["README.md".into()]
        )
        .is_err());
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["diff", "--cached", "--name-only"])
                .unwrap()
                .trim(),
            "README.md"
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
            "protected authored dirt\n"
        );
        assert!(GIT_SYNC_LOCK.try_lock().is_ok());
        assert_eq!(
            unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        assert_eq!(unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_UN) }, 0);
        fs::remove_file(workspace.path().join(".git/hooks/pre-commit")).unwrap();
        assert_eq!(
            sync_workspace_on_pi_turn_done(enabled_auto_sync_request(), vec!["README.md".into()])
                .unwrap(),
            "Pushed 1 workspace commit(s)."
        );
        assert_eq!(
            run_git(
                workspace.path(),
                ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"]
            )
            .unwrap()
            .trim(),
            "README.md"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("authored.md")).unwrap(),
            "protected authored dirt\n"
        );
    }

    #[test]
    fn test_manual_all_connected_response_and_clean_noop() {
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());
        let path = workspace.path().display().to_string();
        assert_eq!(
            commit_and_push_all(path.clone(), None).unwrap(),
            "Nothing to commit — working tree already clean."
        );
        fs::write(workspace.path().join("README.md"), "manual all\n").unwrap();
        let response = commit_and_push_all(path, None).unwrap();
        let hash = run_git(workspace.path(), ["rev-parse", "--short", "HEAD"]).unwrap();
        assert_eq!(
            response,
            format!(
                "Committed and pushed {} (1 file). wip: commit all uncommitted files",
                hash.trim()
            )
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
        assert!(workspace_status_lines(workspace.path()).unwrap().is_empty());
    }

    #[test]
    fn test_native_sync_story_preserves_staged_state_and_refuses_unsafe_ahead() {
        use std::os::fd::AsRawFd;
        let _env = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _selection =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let remote = attach_bare_origin(workspace.path());
        let root = fs::File::open(workspace.path()).unwrap();
        assert_eq!(
            unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
        assert!(sync_workspace_on_pi_start(enabled_auto_sync_request())
            .unwrap_err()
            .contains("reclaiming task resources"));
        assert!(!workspace.path().join(".git/FETCH_HEAD").exists());
        assert_eq!(unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_UN) }, 0);
        assert_eq!(
            sync_workspace_on_pi_start(enabled_auto_sync_request()).unwrap(),
            "Workspace already up to date."
        );

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote addition");
        git_ok(&peer, &["push", "origin", "main"]);
        fs::write(workspace.path().join("staged.rs"), "staged source\n").unwrap();
        git_ok(workspace.path(), &["add", "staged.rs"]);
        fs::write(workspace.path().join("dirty.rs"), "unstaged source\n").unwrap();
        let staged = run_git(workspace.path(), ["diff", "--cached"]).unwrap();
        assert_eq!(
            sync_workspace_on_pi_start(enabled_auto_sync_request()).unwrap(),
            "Pulled 1 remote commit(s) and preserved local dirty file(s)."
        );
        assert_eq!(
            run_git(workspace.path(), ["diff", "--cached"]).unwrap(),
            staged
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("dirty.rs")).unwrap(),
            "unstaged source\n"
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("remote-only.md")).unwrap(),
            "remote\n"
        );
        git_ok(
            workspace.path(),
            &["commit", "-m", "unsafe authored commit"],
        );
        fs::write(peer.join("remote-only.md"), "remote second\n").unwrap();
        git_commit_all(&peer, "remote second");
        git_ok(&peer, &["push", "origin", "main"]);
        fs::write(workspace.path().join("staged.rs"), "staged second\n").unwrap();
        git_ok(workspace.path(), &["add", "staged.rs"]);
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
        let remote_before = run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap();
        let message = sync_workspace_on_pi_start(enabled_auto_sync_request()).unwrap();
        // Classification compares the two tips, so remote-only authored changes
        // also appear in the existing conservative refusal, not just local commits.
        assert!(
            message.contains(
                "non-operational or ambiguous path(s): \"remote-only.md\", \"staged.rs\""
            ),
            "{message}"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
            index
        );
        assert_ne!(
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap(),
            remote_before
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("staged.rs")).unwrap(),
            "staged second\n"
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("dirty.rs")).unwrap(),
            "unstaged source\n"
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("remote-only.md")).unwrap(),
            "remote\n"
        );
        assert!(!workspace.path().join(".git/rebase-merge").exists());
        assert!(GIT_SYNC_LOCK.try_lock().is_ok());
        assert_eq!(
            unsafe { libc::flock(root.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) },
            0
        );
    }

    #[test]
    fn test_sync_pull_observes_branch_after_fetch_not_before_it() {
        use std::os::unix::fs::PermissionsExt;
        let workspace = init_workspace(false);
        let remote = attach_bare_origin(workspace.path());
        git_ok(workspace.path(), &["branch", "feature"]);
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote addition");
        git_ok(&peer, &["push", "origin", "main"]);
        let hook = workspace.path().join(".git/hooks/reference-transaction");
        fs::write(&hook, "#!/bin/sh\nif [ \"$1\" = committed ] && grep -q refs/remotes/origin/main; then\n  git symbolic-ref HEAD refs/heads/feature\nfi\nexit 0\n").unwrap();
        fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
        let head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();
        let index = run_git(workspace.path(), ["ls-files", "--stage"]).unwrap();
        let message = sync_pull_rebase(workspace.path()).unwrap();
        assert!(
            message.contains(
                "on feature; native pull skipped because the harness checkout is not on `main`"
            ),
            "{message}"
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            head
        );
        assert_eq!(
            run_git(workspace.path(), ["ls-files", "--stage"]).unwrap(),
            index
        );
        assert!(!workspace.path().join("remote-only.md").exists());
        fs::remove_file(hook).unwrap();
        git_ok(workspace.path(), &["checkout", "--detach"]);
        assert!(sync_pull_rebase(workspace.path())
            .unwrap()
            .contains("on detached HEAD; native pull skipped"));
    }

    #[test]
    fn test_sync_pull_fast_forwards_when_dirty_file_is_preserved() {
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
        git_commit_all(workspace.path(), "add notes");
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote add file");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.contains("preserved local dirty file"),
            "unexpected sync message: {message}"
        );
        assert_ne!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            original_head
        );
        assert!(workspace.path().join("remote-only.md").exists());
        assert_eq!(
            fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
            "local notes\n"
        );
    }

    #[test]
    fn test_generated_conflict_classifier_separates_safe_regen_and_unsafe_paths() {
        let workspace = tempfile::tempdir().unwrap();
        let unresolved_paths = vec![
            "README.md".to_string(),
            "epics/E0001-demo/INDEX.md".to_string(),
            "src/lib.rs".to_string(),
            "epics/E0001-demo/notes.md".to_string(),
        ];

        let plan = classify_generated_conflicts(workspace.path(), &unresolved_paths).unwrap();

        assert_eq!(
            plan.safe_paths,
            vec!["README.md", "epics/E0001-demo/INDEX.md"]
        );
        assert_eq!(
            plan.unsafe_paths,
            vec!["src/lib.rs", "epics/E0001-demo/notes.md"]
        );
        assert!(plan.readme_conflicted);
        assert!(plan.full_epic_regen.contains("E0001-demo"));
    }

    #[test]
    fn test_unmerged_paths_detects_marker_free_generated_index_from_git_index() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated index");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();
        git_commit_all(workspace.path(), "local generated index");

        let output = Command::new("git")
            .arg("-C")
            .arg(workspace.path())
            .args(["pull", "--rebase", "origin", "main"])
            .output()
            .unwrap();
        assert!(!output.status.success(), "rebase should stop on conflict");
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nmarker-free regenerated row\n",
        )
        .unwrap();

        let paths = unmerged_paths(workspace.path()).unwrap();
        assert_eq!(paths, vec!["epics/E0001-demo/INDEX.md"]);
        assert!(run_git(
            workspace.path(),
            ["ls-files", "-u", "--", "epics/E0001-demo/INDEX.md"]
        )
        .unwrap()
        .contains("epics/E0001-demo/INDEX.md"));

        git_ok(workspace.path(), &["rebase", "--abort"]);
    }

    #[test]
    fn test_sync_pull_autoresolves_dirty_generated_summaries() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(
            peer.join("README.md"),
            "# Workspace\n\nremote generated row\n",
        )
        .unwrap();
        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated summaries");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("README.md"),
            "# Workspace\n\nlocal generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.contains("Auto-resolved generated summary conflicts"),
            "unexpected sync message: {message}"
        );
        assert!(fs::read_to_string(workspace.path().join("README.md"))
            .unwrap()
            .contains("synced E0001-demo T0001"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_primary_main_alignment_autoresolves_generated_summaries_with_task_state_dirt() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(
            peer.join("README.md"),
            "# Workspace\n\nremote generated row\n",
        )
        .unwrap();
        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        fs::write(
            peer.join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** ✅ Done\n\nBase human prose.\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated summaries");
        git_ok(&peer, &["push", "origin", "main"]);

        let trace_path = workspace
            .path()
            .join("epics/E0001-demo/T0001-generated/trace.md");
        fs::write(&trace_path, "local trace must survive\n").unwrap();
        fs::write(
            workspace.path().join("README.md"),
            "# Workspace\n\nlocal generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** 🟡 In progress — local generated drift\n\nBase human prose.\n",
        )
        .unwrap();

        let message = align_primary_main_to_origin_preserving_worktree(workspace.path())
            .unwrap()
            .unwrap();

        assert!(
            message.contains("generated-summary autoresolution"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("preserved local source-of-truth dirty files"));
        assert_eq!(
            fs::read_to_string(&trace_path).unwrap(),
            "local trace must survive\n"
        );
        assert!(fs::read_to_string(workspace.path().join("README.md"))
            .unwrap()
            .contains("synced E0001-demo T0001"));
        assert!(
            fs::read_to_string(workspace.path().join("epics/E0001-demo/epic.md"))
                .unwrap()
                .contains("Body preserved by fake sync")
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_sync_pull_stops_for_dirty_file_that_would_be_overwritten() {
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
        git_commit_all(workspace.path(), "add notes");
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
        git_commit_all(&peer, "remote notes");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.starts_with("⚠️"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("could be overwritten"));
        assert!(message.contains("operator-notes.md"));
        assert!(message.contains("user/source"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            original_head
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("operator-notes.md")).unwrap(),
            "local notes\n"
        );
    }

    #[test]
    fn test_sync_pull_stops_for_untracked_file_that_would_be_overwritten() {
        let workspace = init_workspace(false);
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("new-upstream.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote new upstream");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("new-upstream.md"),
            "local untracked\n",
        )
        .unwrap();

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.starts_with("⚠️"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("new-upstream.md"));
        assert!(message.contains("??"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            original_head
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join("new-upstream.md")).unwrap(),
            "local untracked\n"
        );
    }

    #[test]
    fn test_sync_pull_autoresolves_operational_local_ahead_generated_conflict() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated index");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();
        git_commit_all(workspace.path(), "local operational generated index");

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.contains("Workspace branch divergence auto-resolved"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("Auto-resolved generated summary conflicts"));
        assert!(workspace_status_lines(workspace.path()).unwrap().is_empty());
        assert!(
            fs::read_to_string(workspace.path().join("epics/E0001-demo/INDEX.md"))
                .unwrap()
                .contains("synced E0001-demo T0001")
        );
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_sync_pull_stops_for_unsafe_local_ahead_commits_without_rebase() {
        let workspace = init_workspace(false);
        let remote = attach_bare_origin(workspace.path());
        let original_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote add file");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(workspace.path().join("local-only.md"), "local\n").unwrap();
        git_commit_all(workspace.path(), "local unpushed commit");

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert!(
            message.starts_with("⚠️"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("non-operational or ambiguous path"));
        assert!(message.contains("local-only.md"));
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD~1"]).unwrap(),
            original_head
        );
    }

    #[test]
    fn test_sync_pull_ignores_dirty_repos_directory_when_fast_forwarding() {
        let workspace = init_workspace(true);
        fs::create_dir_all(workspace.path().join("repos/km-payment/src")).unwrap();
        fs::write(
            workspace.path().join("repos/km-payment/src/index.ts"),
            "local source\n",
        )
        .unwrap();
        let remote = attach_bare_origin(workspace.path());

        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join("remote-only.md"), "remote\n").unwrap();
        git_commit_all(&peer, "remote add file");
        git_ok(&peer, &["push", "origin", "main"]);

        let message = sync_pull_rebase(workspace.path()).unwrap();

        assert_eq!(message, "Pulled 1 remote commit(s).");
        assert!(workspace.path().join("remote-only.md").exists());
        assert_eq!(
            fs::read_to_string(workspace.path().join("repos/km-payment/src/index.ts")).unwrap(),
            "local source\n"
        );
    }

    #[test]
    fn test_commit_and_push_workspace_autoresolves_generated_conflicts() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("README.md"),
            "# Workspace\n\nremote generated row\n",
        )
        .unwrap();
        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated sync");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("README.md"),
            "# Workspace\n\nlocal generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();

        let message = commit_and_push_workspace(
            workspace.path(),
            &[
                "README.md".to_string(),
                "epics/E0001-demo/INDEX.md".to_string(),
            ],
        )
        .unwrap();

        assert!(
            message.contains("Auto-resolved generated summary conflicts"),
            "unexpected sync message: {message}"
        );
        assert!(workspace_status_lines(workspace.path()).unwrap().is_empty());
        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        let readme_on_main = run_git(workspace.path(), ["show", "origin/main:README.md"]).unwrap();
        assert!(readme_on_main.contains("synced E0001-demo T0001"));
    }

    #[test]
    fn test_generated_conflict_autoresolver_refuses_to_stage_regenerated_markers() {
        let workspace = init_generated_sync_workspace();
        fs::write(
            workspace.path().join(".test-bin/pivan-harness"),
            r##"#!/usr/bin/env python3
import sys
from pathlib import Path
root = Path.cwd()
import json
request = json.load(sys.stdin)
assert request['operation'] == 'summaries.regenerate'
epic, task = request['payload']['epic'], request['payload']['task']
epic_dir = root / "epics" / epic
(root / "README.md").write_text(f"# Workspace\n\nsynced {epic} {task}\n")
(epic_dir / "INDEX.md").write_text("# Index\n\n<<<<<<< ours\nstale generated row\n=======\nnew generated row\n>>>>>>> theirs\n")
(epic_dir / "epic.md").write_text("# Epic\n\n**Status:** 🟡 In progress\n\nBody preserved by fake sync.\n")
print(json.dumps(dict(version=1, id=request['id'], operation=request['operation'], ok=True, result=dict(exitCode=0, stdout='', stderr=''), effects=['generated-summaries'], error=None)))
"##,
        )
        .unwrap();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated index");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();
        git_commit_all(workspace.path(), "local generated index");

        let err = push_with_rebase_retry(workspace.path()).unwrap_err();

        assert!(err.contains("Generated summary conflict autoresolver stopped"));
        assert!(err.contains("left conflict markers"));
        assert!(err.contains("epics/E0001-demo/INDEX.md"));
        assert!(!is_rebase_in_progress(workspace.path()).unwrap());
    }

    #[test]
    fn test_generated_conflict_autoresolver_stops_for_mixed_unsafe_conflicts() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("README.md"),
            "# Workspace\n\nremote generated row\n",
        )
        .unwrap();
        fs::write(peer.join("operator-notes.md"), "remote notes\n").unwrap();
        git_commit_all(&peer, "remote mixed sync");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("README.md"),
            "# Workspace\n\nlocal generated row\n",
        )
        .unwrap();
        fs::write(workspace.path().join("operator-notes.md"), "local notes\n").unwrap();
        git_commit_all(workspace.path(), "local mixed sync");

        let err = push_with_rebase_retry(workspace.path()).unwrap_err();

        assert!(err.contains("unsafe or ambiguous conflicts remain"));
        assert!(err.contains("operator-notes.md"));
        assert!(!is_rebase_in_progress(workspace.path()).unwrap());
    }

    #[test]
    fn test_epic_notes_conflict_preserves_authored_content() {
        let workspace = init_generated_sync_workspace();
        let notes = "epics/E0001-demo/notes.md";
        fs::write(workspace.path().join(notes), "original idea\n").unwrap();
        git_commit_all(workspace.path(), "notes baseline");
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);
        fs::write(peer.join(notes), "remote idea\n").unwrap();
        git_commit_all(&peer, "remote notes");
        git_ok(&peer, &["push", "origin", "main"]);
        fs::write(workspace.path().join(notes), "local idea\n").unwrap();
        git_commit_all(workspace.path(), "local notes");
        let local_head = run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap();

        let err = push_with_rebase_retry(workspace.path()).unwrap_err();

        assert!(err.contains("unsafe or ambiguous conflicts remain"));
        assert!(err.contains(notes));
        assert!(!is_rebase_in_progress(workspace.path()).unwrap());
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            local_head
        );
        assert_eq!(
            fs::read_to_string(workspace.path().join(notes)).unwrap(),
            "local idea\n"
        );
        assert_eq!(
            run_git(&peer, ["show", &format!("origin/main:{notes}")]).unwrap(),
            "remote idea\n"
        );
    }

    #[test]
    fn test_generated_conflict_autoresolver_stops_for_ambiguous_epic_md_conflict() {
        let workspace = init_generated_sync_workspace();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** 🟡 In progress\n\nRemote human prose.\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote epic prose");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** 🟡 In progress\n\nLocal human prose.\n",
        )
        .unwrap();
        git_commit_all(workspace.path(), "local epic prose");

        let err = push_with_rebase_retry(workspace.path()).unwrap_err();

        assert!(err.contains("unsafe or ambiguous conflicts remain"));
        assert!(err.contains("epics/E0001-demo/epic.md"));
        assert!(!is_rebase_in_progress(workspace.path()).unwrap());
    }

    #[test]
    fn test_generated_conflict_autoresolver_stops_when_checklists_are_missing() {
        let workspace = init_generated_workspace_without_checklists();
        let remote = attach_bare_origin(workspace.path());
        let peer_parent = tempfile::tempdir().unwrap();
        let peer = peer_parent.path().join("peer");
        clone_peer(remote.path(), &peer);

        fs::write(
            peer.join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nremote generated row\n",
        )
        .unwrap();
        git_commit_all(&peer, "remote generated index");
        git_ok(&peer, &["push", "origin", "main"]);

        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nlocal generated row\n",
        )
        .unwrap();
        git_commit_all(workspace.path(), "local generated index");

        let err = push_with_rebase_retry(workspace.path()).unwrap_err();

        assert!(err.contains("no task checklists found"));
        assert!(!is_rebase_in_progress(workspace.path()).unwrap());
    }

    #[test]
    fn test_feature_branch_sync_skips_hidden_worktree_push() {
        let workspace = init_workspace(false);
        let task_dir = workspace.path().join("epics/E0007-repohub-gui/T0150-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("trace.md"), "old trace\n").unwrap();
        let source_dir = workspace.path().join("repohub-gui/src");
        fs::create_dir_all(&source_dir).unwrap();
        fs::write(source_dir.join("App.tsx"), "old source\n").unwrap();
        git_commit_all(workspace.path(), "add sync fixtures");
        let _remote = attach_bare_origin(workspace.path());

        git_ok(workspace.path(), &["checkout", "-b", "feature/t0150"]);
        fs::write(task_dir.join("trace.md"), "new trace\n").unwrap();
        fs::write(source_dir.join("App.tsx"), "new source\n").unwrap();

        let message = commit_and_push_workspace(
            workspace.path(),
            &[
                "epics/E0007-repohub-gui/T0150-task/trace.md".to_string(),
                "repohub-gui/src/App.tsx".to_string(),
            ],
        )
        .unwrap();

        assert!(
            message.contains("operational state sync skipped"),
            "unexpected sync message: {message}"
        );
        assert!(message.contains("hidden worktree"));
        assert_eq!(
            current_branch(workspace.path()).unwrap(),
            Some("feature/t0150".to_string())
        );

        git_ok(workspace.path(), &["fetch", "origin", "main", "--quiet"]);
        let trace_on_main = run_git(
            workspace.path(),
            [
                "show",
                "origin/main:epics/E0007-repohub-gui/T0150-task/trace.md",
            ],
        )
        .unwrap();
        let source_on_main = run_git(
            workspace.path(),
            ["show", "origin/main:repohub-gui/src/App.tsx"],
        )
        .unwrap();

        assert_eq!(trace_on_main, "old trace\n");
        assert_eq!(source_on_main, "old source\n");
        let active_status = workspace_status_lines(workspace.path()).unwrap();
        assert!(active_status.iter().any(|line| line.ends_with("trace.md")));
        assert!(active_status.iter().any(|line| line.ends_with("App.tsx")));
    }

    // -----------------------------------------------------------------------
    // list_all_git_changes_from_root
    // -----------------------------------------------------------------------

    #[test]
    fn test_list_all_git_changes_from_root_all_clean() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert!(statuses.is_empty());
        let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
        assert_eq!(inventory.len(), 1);
        assert!(inventory[0].files.is_empty());
        assert_eq!(inventory[0].repo_root, canonical_display(workspace.path()));
    }

    #[test]
    fn test_complete_scan_retains_clean_external_roots() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let repo = init_nested_repo(workspace.path(), "clean-repo");
        let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
        let status = inventory
            .iter()
            .find(|status| status.repo_root == canonical_display(&repo))
            .unwrap();
        assert!(status.files.is_empty());
        assert_eq!(status.repo_name.as_deref(), Some("clean-repo"));
        assert!(list_all_git_changes_from_root(workspace.path())
            .unwrap()
            .is_empty());
        fs::write(repo.join("src/main.ts"), "dirty\n").unwrap();
        let changes = list_all_git_changes_from_root(workspace.path()).unwrap();
        assert_eq!(changes.len(), 1);
        assert_eq!(changes[0].files.len(), 1);
        fs::write(repo.join(".git/index"), "invalid index").unwrap();
        assert!(scan_git_status_from_root(workspace.path(), true).is_err());
        assert!(list_all_git_changes_from_root(workspace.path())
            .unwrap()
            .is_empty());
    }

    #[test]
    fn test_list_all_git_changes_from_root_one_dirty_external_canonical_repo() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let repo_path = init_nested_repo(workspace.path(), "km-payment");
        fs::write(repo_path.join("src/main.ts"), "console.log('dirty');\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(&repo_path));
        assert_eq!(statuses[0].display_name, "km-payment");
        assert_eq!(statuses[0].root_kind, "canonical-clone");
        assert_eq!(statuses[0].root_kind_label, "Canonical clone");
        assert_eq!(statuses[0].repo_name.as_deref(), Some("km-payment"));
        assert_eq!(statuses[0].worktree_name, None);
        assert_eq!(statuses[0].upstream, None);
        assert_eq!(statuses[0].ahead_by, None);
        assert_eq!(statuses[0].behind_by, None);
        assert_eq!(statuses[0].files.len(), 1);
        assert_eq!(
            statuses[0].files[0].repo_relative_path,
            "km-payment/src/main.ts"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_multiple_dirty_repos_sorted() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let km_zeta = init_nested_repo(workspace.path(), "km-zeta");
        let km_alpha = init_nested_repo(workspace.path(), "km-alpha");

        fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();
        fs::write(km_zeta.join("src/main.ts"), "console.log('z');\n").unwrap();
        fs::write(km_alpha.join("src/main.ts"), "console.log('a');\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 3);
        assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
        assert_eq!(statuses[0].root_kind, "harness-control");
        assert_eq!(statuses[1].repo_root, canonical_display(&km_alpha));
        assert_eq!(statuses[2].repo_root, canonical_display(&km_zeta));
        assert_eq!(
            statuses[1].files[0].repo_relative_path,
            "km-alpha/src/main.ts"
        );
        assert_eq!(
            statuses[2].files[0].repo_relative_path,
            "km-zeta/src/main.ts"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_includes_feature_worktree_roots() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let worktree_path = init_feature_worktree_repo(workspace.path(), "repohub-gui", "t0152");
        let inventory = scan_git_status_from_root(workspace.path(), true).unwrap();
        let clean = inventory
            .iter()
            .find(|status| status.repo_root == canonical_display(&worktree_path))
            .unwrap();
        assert!(clean.files.is_empty());
        assert_eq!(clean.root_kind, "feature-worktree");
        assert!(list_all_git_changes_from_root(workspace.path())
            .unwrap()
            .is_empty());
        fs::write(
            worktree_path.join("src/App.tsx"),
            "export const dirty = true;\n",
        )
        .unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(&worktree_path));
        assert_eq!(statuses[0].display_name, "repohub-gui / t0152");
        assert_eq!(statuses[0].root_kind, "feature-worktree");
        assert_eq!(statuses[0].root_kind_label, "Feature worktree");
        assert_eq!(statuses[0].repo_name.as_deref(), Some("repohub-gui"));
        assert_eq!(statuses[0].worktree_name.as_deref(), Some("t0152"));
        assert_eq!(
            statuses[0].files[0].repo_relative_path,
            "repohub-gui/t0152/src/App.tsx"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_includes_generic_app_support_worktree_roots() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let worktree_path = init_repo_with_src(
            &home
                .path()
                .join("Library/Application Support/com.pivan.app/worktrees/km-payment/t0560"),
            "src/App.tsx",
            "export const clean = true;\n",
        );
        fs::write(
            worktree_path.join("src/App.tsx"),
            "export const dirty = true;\n",
        )
        .unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(&worktree_path));
        assert_eq!(statuses[0].display_name, "km-payment / t0560");
        assert_eq!(statuses[0].root_kind, "feature-worktree");
        assert_eq!(
            statuses[0].files[0].repo_relative_path,
            "km-payment/t0560/src/App.tsx"
        );
    }

    #[test]
    fn test_list_all_git_changes_from_root_ignores_non_git_repository_dirs_and_nested_clones() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(true);
        let repositories_root = pivan_repositories_root().unwrap();
        fs::create_dir_all(repositories_root.join("not-a-repo/src")).unwrap();
        fs::write(repositories_root.join("not-a-repo/src/main.ts"), "dirty\n").unwrap();
        let legacy_nested = workspace.path().join("repos/legacy-primary");
        init_repo_with_src(&legacy_nested, "src/main.ts", "clean\n");
        fs::write(legacy_nested.join("src/main.ts"), "dirty\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert!(statuses.is_empty());
    }

    #[test]
    fn test_list_all_git_changes_from_root_without_repositories_dir() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = init_workspace(false);
        fs::write(workspace.path().join("README.md"), "dirty root\n").unwrap();

        let statuses = list_all_git_changes_from_root(workspace.path()).unwrap();

        assert_eq!(statuses.len(), 1);
        assert_eq!(statuses[0].repo_root, canonical_display(workspace.path()));
        assert_eq!(statuses[0].files[0].repo_relative_path, "README.md");
    }

    #[test]
    fn test_commit_and_push_selected_commits_only_requested_harness_files() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(false);
        let _workspace_root =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let _remote = attach_bare_origin(workspace.path());

        fs::write(workspace.path().join("README.md"), "selected edit\n").unwrap();
        fs::write(workspace.path().join("selected-new.md"), "selected new\n").unwrap();
        fs::remove_file(workspace.path().join(".gitignore")).unwrap();
        fs::write(workspace.path().join("operator-notes.md"), "leave dirty\n").unwrap();
        fs::write(
            workspace.path().join("unrelated-staged.md"),
            "leave staged\n",
        )
        .unwrap();
        git_ok(workspace.path(), &["add", "unrelated-staged.md"]);
        let unrelated_index = run_git(
            workspace.path(),
            ["ls-files", "--stage", "--", "unrelated-staged.md"],
        )
        .unwrap();

        let message = commit_and_push_selected(
            workspace.path().display().to_string(),
            vec![
                workspace.path().join("README.md").display().to_string(),
                workspace
                    .path()
                    .join("selected-new.md")
                    .display()
                    .to_string(),
                workspace.path().join(".gitignore").display().to_string(),
            ],
            Some("test: selected harness files".to_string()),
        )
        .unwrap();

        assert!(
            message.contains("3 selected files"),
            "unexpected message: {message}"
        );
        assert_eq!(
            run_git(workspace.path(), ["log", "-1", "--pretty=%s"])
                .unwrap()
                .trim(),
            "test: selected harness files"
        );
        let status = run_git(
            workspace.path(),
            ["status", "--porcelain=v1", "--untracked-files=all"],
        )
        .unwrap();
        assert!(
            status.contains("?? operator-notes.md"),
            "unselected file should remain dirty: {status}"
        );
        assert!(
            !status.contains("README.md")
                && !status.contains("selected-new.md")
                && !status.contains(".gitignore"),
            "selected files should be clean: {status}"
        );
        assert_eq!(
            run_git(
                workspace.path(),
                ["ls-files", "--stage", "--", "unrelated-staged.md"]
            )
            .unwrap(),
            unrelated_index
        );
        assert!(status.contains("A  unrelated-staged.md"));
        let committed = run_git(
            workspace.path(),
            ["diff-tree", "--no-commit-id", "--name-only", "-r", "HEAD"],
        )
        .unwrap();
        assert_eq!(
            committed.lines().collect::<Vec<_>>(),
            vec![".gitignore", "README.md", "selected-new.md"]
        );
        assert_eq!(
            run_git(workspace.path(), ["rev-parse", "HEAD"]).unwrap(),
            run_git(workspace.path(), ["rev-parse", "origin/main"]).unwrap()
        );
    }

    #[test]
    fn test_commit_and_push_selected_rejects_nested_repo_paths() {
        let _env_guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = init_workspace(true);
        let _workspace_root =
            crate::test_support::IsolatedWorkspaceRootGuard::set(workspace.path(), home.path());
        let nested = init_legacy_nested_repo(workspace.path(), "km-payment");
        let _remote = attach_bare_origin(workspace.path());
        fs::write(nested.join("src/main.ts"), "dirty nested\n").unwrap();

        let err = commit_and_push_selected(
            nested.display().to_string(),
            vec![nested.join("src/main.ts").display().to_string()],
            Some("test: nested".to_string()),
        )
        .unwrap_err();

        assert!(err.contains("only supported for the pivan-workspace harness repo"));
    }

    #[test]
    fn test_isolated_workspace_root_guard_ignores_persisted_and_runtime_selection() {
        let _env_guard = crate::test_support::env_guard();
        let contaminated_home = tempfile::tempdir().unwrap();
        let _contaminated_home = crate::test_support::HomeGuard::set(contaminated_home.path());
        let persisted_workspace = init_workspace(false);
        let summary = crate::workspace_ops::select_workspace_root(
            persisted_workspace.path().display().to_string(),
        )
        .unwrap();
        assert_eq!(
            summary.root,
            persisted_workspace.path().display().to_string()
        );

        let isolated_home = tempfile::tempdir().unwrap();
        let fixture_workspace = init_workspace(false);
        let _fixture_root = crate::test_support::IsolatedWorkspaceRootGuard::set(
            fixture_workspace.path(),
            isolated_home.path(),
        );

        let resolved = current_workspace_root().unwrap();
        assert_eq!(
            resolved.canonicalize().unwrap(),
            fixture_workspace.path().canonicalize().unwrap()
        );
        assert_ne!(
            resolved.canonicalize().unwrap(),
            persisted_workspace.path().canonicalize().unwrap()
        );
    }

    #[test]
    fn test_selected_status_paths_include_rename_source() {
        let workspace = init_workspace(false);
        git_ok(workspace.path(), &["mv", "README.md", "NOTES.md"]);

        let selected =
            selected_status_paths_for_commit(workspace.path(), &["NOTES.md".to_string()]).unwrap();

        assert!(selected.contains(&"NOTES.md".to_string()));
        assert!(selected.contains(&"README.md".to_string()));
    }

    fn init_generated_sync_workspace() -> TempDir {
        let workspace = init_workspace(false);
        write_fake_sync_script(workspace.path());
        fs::create_dir_all(workspace.path().join("epics/E0001-demo/T0001-generated")).unwrap();
        fs::write(
            workspace
                .path()
                .join("epics/E0001-demo/T0001-generated/checklist.md"),
            "## Status: 🟡 In progress\n**Progress:** █░░░░░░░░░  10%\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nbase generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** 🟡 In progress\n\nBase human prose.\n",
        )
        .unwrap();
        fs::write(workspace.path().join("operator-notes.md"), "base notes\n").unwrap();
        git_commit_all(workspace.path(), "add generated sync fixtures");
        workspace
    }

    fn init_generated_workspace_without_checklists() -> TempDir {
        let workspace = init_workspace(false);
        write_fake_sync_script(workspace.path());
        fs::create_dir_all(workspace.path().join("epics/E0001-demo")).unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/INDEX.md"),
            "# Index\n\nbase generated row\n",
        )
        .unwrap();
        fs::write(
            workspace.path().join("epics/E0001-demo/epic.md"),
            "# Epic\n\n**Status:** 🟡 In progress\n",
        )
        .unwrap();
        git_commit_all(
            workspace.path(),
            "add generated sync fixtures without tasks",
        );
        workspace
    }

    fn write_fake_sync_script(workspace_root: &Path) {
        fs::create_dir_all(workspace_root.join(".test-bin")).unwrap();
        let script = workspace_root.join(".test-bin/pivan-harness");
        fs::write(
            &script,
            r##"#!/usr/bin/env python3
import sys
from pathlib import Path
root = Path.cwd()
import json
request = json.load(sys.stdin)
assert request['operation'] == 'summaries.regenerate'
epic, task = request['payload']['epic'], request['payload']['task']
epic_dir = root / "epics" / epic
(root / "README.md").write_text(f"# Workspace\n\nsynced {epic} {task}\n")
(epic_dir / "INDEX.md").write_text(f"# Index\n\nsynced {epic} {task}\n")
(epic_dir / "epic.md").write_text("# Epic\n\n**Status:** 🟡 In progress\n\nBody preserved by fake sync.\n")
print(json.dumps(dict(version=1, id=request['id'], operation=request['operation'], ok=True, result=dict(exitCode=0, stdout='', stderr=''), effects=['generated-summaries'], error=None)))
"##,
        )
        .unwrap();
        let mut permissions = fs::metadata(&script).unwrap().permissions();
        std::os::unix::fs::PermissionsExt::set_mode(&mut permissions, 0o755);
        fs::set_permissions(&script, permissions).unwrap();
    }

    fn init_workspace(with_repos_dir: bool) -> TempDir {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("epics")).unwrap();
        fs::create_dir_all(dir.path().join(".agents/skills")).unwrap();
        if with_repos_dir {
            fs::create_dir_all(dir.path().join("repos")).unwrap();
        }
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "workspace\n").unwrap();
        // Match shipped diagnostic namespace isolation: recording must not
        // become an authored status/commit input in these synthetic workspaces.
        fs::write(dir.path().join(".gitignore"), "repos/\n.pivan-state-log/\n").unwrap();

        init_git_repo(dir.path());
        git_commit_all(dir.path(), "init workspace");
        dir
    }

    fn init_nested_repo(_workspace_root: &Path, name: &str) -> PathBuf {
        let repo_path = pivan_repositories_root().unwrap().join(name);
        init_repo_with_src(&repo_path, "src/main.ts", "console.log('clean');\n")
    }

    fn init_legacy_nested_repo(workspace_root: &Path, name: &str) -> PathBuf {
        let repo_path = workspace_root.join("repos").join(name);
        init_repo_with_src(&repo_path, "src/main.ts", "console.log('clean');\n")
    }

    fn init_feature_worktree_repo(_workspace_root: &Path, repo: &str, worktree: &str) -> PathBuf {
        let repo_path = pivan_worktrees_root().unwrap().join(repo).join(worktree);
        init_repo_with_src(&repo_path, "src/App.tsx", "export const clean = true;\n")
    }

    fn init_repo_with_src(repo_path: &Path, file: &str, content: &str) -> PathBuf {
        fs::create_dir_all(repo_path.join("src")).unwrap();
        fs::write(repo_path.join(file), content).unwrap();
        init_git_repo(repo_path);
        git_commit_all(repo_path, "init nested repo");
        repo_path.to_path_buf()
    }

    fn attach_bare_origin(workspace_root: &Path) -> TempDir {
        let remote = tempfile::tempdir().unwrap();
        git_ok(remote.path(), &["init", "--bare"]);
        git_ok(
            workspace_root,
            &["remote", "add", "origin", remote.path().to_str().unwrap()],
        );
        git_ok(workspace_root, &["push", "-u", "origin", "HEAD:main"]);
        remote
    }

    fn clone_peer(remote_path: &Path, peer_path: &Path) {
        let clone_output = Command::new("git")
            .current_dir("/")
            .args([
                "clone",
                "--branch",
                "main",
                remote_path.to_str().unwrap(),
                peer_path.to_str().unwrap(),
            ])
            .output()
            .unwrap();
        assert!(
            clone_output.status.success(),
            "git clone failed: {}",
            String::from_utf8_lossy(&clone_output.stderr)
        );
        git_ok(peer_path, &["config", "user.email", "test@example.com"]);
        git_ok(peer_path, &["config", "user.name", "Pivan Tests"]);
    }

    fn init_git_repo(path: &Path) {
        git_ok(path, &["init", "--initial-branch", "main"]);
        git_ok(path, &["config", "user.email", "test@example.com"]);
        git_ok(path, &["config", "user.name", "Pivan Tests"]);
    }

    fn git_commit_all(path: &Path, message: &str) {
        git_ok(path, &["add", "-A"]);
        git_ok(path, &["commit", "-m", message]);
    }

    fn git_ok(path: &Path, args: &[&str]) {
        let output = Command::new("git")
            .arg("-C")
            .arg(path)
            .args(args)
            .output()
            .unwrap();
        assert!(
            output.status.success(),
            "git {:?} failed in {}: {}",
            args,
            path.display(),
            String::from_utf8_lossy(&output.stderr)
        );
    }

    fn canonical_display(path: &Path) -> String {
        path.canonicalize().unwrap().display().to_string()
    }
}
