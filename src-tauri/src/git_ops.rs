use std::collections::BTreeSet;
use std::path::{Component, Path, PathBuf};
#[cfg(test)]
use std::process::Command;
use std::process::Output;
#[cfg(test)]
use std::{collections::HashSet, fs};

#[cfg(test)]
use pivan_application::git_sync::execution::GeneratedConflictPlan;
use pivan_application::git_sync::manual;

use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};
use crate::workspace_ops::{current_workspace_root, ensure_workspace_path_allow_missing};
use pivan_application::git_inspection;
#[cfg(test)]
use pivan_domain::git_inspection::normalize_git_hub_remote;
use pivan_domain::git_inspection::{parse_git_status_line, GitChangedFile, GitRepoStatus};
use pivan_domain::workspace::files::MAX_FILE_SIZE;
mod comparison;
pub(crate) mod inspection;

mod mutation_lock;
mod repo_scan;
mod status;
#[cfg(test)]
use mutation_lock::GIT_SYNC_LOCK;
use mutation_lock::{Admission, MutationGuard, INTERACTIVE_WAIT, REFUSE};
use status::selected_status_path_pair;

fn wait(interactive: bool) -> std::time::Duration {
    if interactive {
        INTERACTIVE_WAIT
    } else {
        REFUSE
    }
}

fn sync_guard(interactive: bool) -> Result<Admission<std::sync::MutexGuard<'static, ()>>, String> {
    mutation_lock::native_owner(wait(interactive))
}

fn creation_mutation_guard(
    root: &Path,
    interactive: bool,
) -> Result<Admission<MutationGuard>, String> {
    let common = run_git(
        root,
        ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    )?;
    mutation_lock::git_mutation(Path::new(common.trim()), root, wait(interactive))
}

#[cfg(test)]
use pivan_application::git_sync::execution::GeneratedConflictResolution;
mod sync;

#[cfg(test)]
mod sync_test_bindings;
#[cfg(test)]
use sync_test_bindings::*;

pub(crate) fn list_all_git_changes(include_clean: bool) -> Result<Vec<GitRepoStatus>, String> {
    let workspace_root = current_workspace_root()?;
    repo_scan::scan_git_status_from_root(&workspace_root, include_clean)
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

pub(crate) const AUTO_SYNC_SKIPPED: &str = "Automatic workspace Git sync skipped.";

fn selected_sync_root(root: &Path) -> bool {
    current_workspace_root()
        .and_then(|selected| selected.canonicalize().map_err(|error| error.to_string()))
        .ok()
        .zip(root.canonicalize().ok())
        .is_some_and(|(selected, requested)| selected == requested)
}

fn with_auto_sync_admission(
    root: &Path,
    interactive: bool,
    current: impl Fn() -> bool,
    effect: impl FnOnce(&Path) -> Result<String, String>,
) -> Result<String, String> {
    let skip = || Ok(AUTO_SYNC_SKIPPED.into());
    let Admission::Held(_guard) = sync_guard(interactive)? else {
        return skip();
    };
    if !crate::git_background::environment_allowed() || !selected_sync_root(root) {
        return skip();
    }
    if !resolve_git_root(root)?
        .is_some_and(|repo| root.canonicalize().is_ok_and(|selected| repo == selected))
    {
        return skip();
    }
    let Admission::Held(_creation) = creation_mutation_guard(root, interactive)? else {
        return skip();
    };
    let _lease = crate::task_resource_fence::admit(root)?;
    if !selected_sync_root(root) || !current() {
        return skip();
    }
    effect(root)
}

pub(crate) fn sync_workspace_on_pi_start(
    root: &Path,
    current: impl Fn() -> bool,
) -> Result<String, String> {
    with_auto_sync_admission(root, true, current, sync::sync_pull_rebase)
}

pub(crate) fn sync_workspace_on_pi_turn_done(
    root: &Path,
    pending_paths: Vec<String>,
    current: impl Fn() -> bool,
) -> Result<String, String> {
    with_auto_sync_admission(root, true, current, |root| {
        sync::commit_and_push_workspace(root, &pending_paths)
    })
}

pub(crate) fn sync_workspace_harness_changes(
    root: &Path,
    current: impl Fn() -> bool,
) -> Result<String, String> {
    with_auto_sync_admission(root, true, current, sync::commit_and_push_harness_changes)
}

pub(crate) fn sync_workspace_background_observed(
    root: &Path,
    current: impl Fn() -> bool,
    mut admitted: impl FnMut(),
) -> Result<Vec<String>, String> {
    let mut effect = |run: fn(&Path) -> Result<String, String>| {
        with_auto_sync_admission(root, false, &current, |root| {
            admitted();
            run(root)
        })
    };
    let cleanup = effect(sync::commit_and_push_harness_changes)?;
    if cleanup == AUTO_SYNC_SKIPPED {
        return Ok(vec![cleanup]);
    }
    let pull = effect(sync::sync_pull_rebase)?;
    Ok(vec![cleanup, pull])
}

pub(crate) fn create_remote_ci_repair(
    workspace: &Path,
    payload: &serde_json::Value,
) -> Result<serde_json::Value, String> {
    let Admission::Held(_guard) = sync_guard(true)? else {
        return Err("workspace Git owner busy".into());
    };
    if crate::workspace_ops::current_workspace_root()? != workspace {
        return Err("repair workspace changed before publication; no replay".into());
    }
    crate::app_operations::call(
        workspace,
        crate::app_operations::Operation::CreateRemoteCiRepair(payload),
    )
}

pub(crate) fn reconcile_pending_publication(
    root: &Path,
    publication: &Path,
    origin: &str,
    current: impl Fn() -> bool,
) -> Result<serde_json::Value, String> {
    let Admission::Held(_guard) = sync_guard(false)? else {
        return Err("publication owner busy; no effect admitted".into());
    };
    if !crate::git_background::environment_allowed() || !current() || !selected_sync_root(root) {
        return Err("publication owner unavailable; no effect admitted".into());
    }
    let _lease = crate::task_resource_fence::admit(root)?;
    if !current() || !selected_sync_root(root) {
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

fn current_branch(repo_root: &Path) -> Result<Option<String>, String> {
    let branch = run_git(repo_root, ["rev-parse", "--abbrev-ref", "HEAD"])?;
    let trimmed = branch.trim();
    if trimmed.is_empty() || trimmed == "HEAD" {
        Ok(None)
    } else {
        Ok(Some(trimmed.to_string()))
    }
}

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
            .map_err(|_e| format!("Selected path is outside the harness repo: {path}"))?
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
    let status_lines = sync::workspace_status_lines(repo_root)?;

    for line in status_lines {
        let Some((first_path, final_path)) = selected_status_path_pair(&line) else {
            continue;
        };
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

#[cfg(test)]
mod test_support;
#[cfg(test)]
use test_support::list_all_git_changes_from_root;
#[cfg(test)]
pub(crate) use test_support::sync_workspace_background;
