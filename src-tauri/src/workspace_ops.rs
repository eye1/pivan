use crate::app_paths::{
    pivan_app_support_dir, pivan_repositories_root, pivan_worktrees_root,
    PIVAN_APP_SUPPORT_RELATIVE_DIR, PIVAN_WORKTREES_DIR_NAME,
};
mod adapters;
mod dropped_entries;
pub(crate) mod entries;
pub(crate) mod storage_change;
#[cfg(test)]
use entries::{create_workspace_directory, create_workspace_file, delete_workspace_entry};
pub(crate) use storage_change::{begin_storage_change, remove_storage_entry};
pub(crate) mod external_fallback;
pub(crate) mod log_tail;
mod screenshots;
pub(crate) mod selection_state;
pub(crate) mod setup;
pub(crate) mod template_drift;
pub(crate) mod template_repair;
use adapters::NativeWorkspace;
use pivan_application::workspace::{files, lifecycle};
#[cfg(test)]
use pivan_domain::workspace::files::infer_asset_mime_type;
use pivan_domain::workspace::files::normalize_workspace_candidate;
#[cfg(test)]
use pivan_domain::workspace::files::{
    should_skip_search_directory, validate_new_entry_name, MAX_PREVIEW_FILE_SIZE,
};
#[cfg(test)]
use pivan_domain::workspace::lifecycle::repository_name_from_remote;
use serde::Serialize;
use std::collections::BTreeSet;
use std::fs;
use std::path::{Component, Path, PathBuf};

use pivan_domain::workspace::files::{FileSearchResult, FileTreeEntry};
use pivan_domain::workspace::{WorkspaceCurrentUser, WorkspaceSummary, WorkspaceSummaryPatch};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WorkspaceEnvFallbackPolicy {
    Disabled,
    Enabled,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PivanWorktreeRootInfo {
    root: String,
}

pub(crate) fn scan_workspace_for_tasks(fresh_tasks: &[String]) -> Result<WorkspaceSummary, String> {
    let root = current_workspace_root()?;
    let repositories = summary_repositories_root(&root)?;
    let summary = crate::workspace_scan::scan(root.clone(), &repositories, fresh_tasks, false)?;
    if current_workspace_root()? != root {
        return Err("Workspace selection changed during summary refresh".into());
    }
    Ok(summary)
}

#[derive(Serialize)]
pub(crate) struct RecentTaskModelChoices {
    refs: BTreeSet<String>,
    complete: bool,
}

pub(crate) fn read_recent_task_models() -> Option<RecentTaskModelChoices> {
    let root = current_workspace_root().ok()?;
    let (refs, complete) = crate::workspace_scan::recent_task_models(&root)?;
    (current_workspace_root().ok()? == root).then_some(RecentTaskModelChoices { refs, complete })
}

pub(crate) fn refresh_workspace_summary_paths(
    workspace_root: &str,
    paths: &[String],
) -> Result<Option<WorkspaceSummaryPatch>, String> {
    let root = current_workspace_root()?;
    if root.to_str() != Some(workspace_root) {
        return Err("Workspace selection changed before targeted summary refresh".into());
    }
    let repositories = summary_repositories_root(&root)?;
    let patch = crate::workspace_scan::refresh(root.clone(), &repositories, paths)?;
    if current_workspace_root()? != root {
        return Err("Workspace selection changed during targeted summary refresh".into());
    }
    Ok(patch)
}

pub(crate) fn select_workspace_root(path: String) -> Result<WorkspaceSummary, String> {
    lifecycle::select(&NativeWorkspace, setup::expand_home_path(&path))
}

pub(crate) fn list_task_screenshots(
    workspace_root: String,
    task_path: String,
) -> Result<Vec<pivan_domain::workspace::files::TaskScreenshot>, String> {
    screenshots::list(&current_workspace_root()?, &workspace_root, &task_path)
}

pub(crate) fn read_task_screenshot(
    workspace_root: String,
    task_path: String,
    name: String,
    version: String,
) -> Result<String, String> {
    screenshots::read(
        &current_workspace_root()?,
        &workspace_root,
        &task_path,
        &name,
        &version,
    )
}

pub(crate) fn directory_missing_beneath(root: &Path, requested: &Path) -> Result<bool, String> {
    let root = root.canonicalize().map_err(|e| e.to_string())?;
    if !requested.is_absolute()
        || requested
            .components()
            .any(|part| !matches!(part, Component::RootDir | Component::Normal(_)))
    {
        return Err("Invalid directory observation path".into());
    }
    let relative = requested
        .strip_prefix(&root)
        .map_err(|_e| "Directory is outside observation root")?;
    let mut current = root;
    for part in relative.components() {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
                return Err("Directory observation encountered an alias or non-directory".into());
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(true),
            Err(error) => return Err(error.to_string()),
        }
    }
    Ok(false)
}

pub(crate) fn workspace_directory_missing(
    workspace_root: String,
    path: String,
) -> Result<bool, String> {
    let root = current_workspace_root()?;
    if root.to_str() != Some(workspace_root.as_str()) {
        return Err("Directory observation belongs to a different selected workspace".into());
    }
    directory_missing_beneath(&root, Path::new(&path))
}

pub(crate) fn read_physical_workspace_directory(
    path: String,
) -> Result<Vec<FileTreeEntry>, String> {
    let root = current_workspace_root()?;
    if directory_missing_beneath(&root, Path::new(&path))? {
        return Err("Workspace directory disappeared".into());
    }
    files::read_directory(&NativeWorkspace, &root, &path)
}

pub(crate) fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
    let root = current_workspace_root()?;
    files::read_directory(&NativeWorkspace, &root, &path)
}

pub(crate) fn read_workspace_file(path: String) -> Result<String, String> {
    let root = current_workspace_root()?;
    files::read_file(&NativeWorkspace, &root, &path)
}

pub(crate) fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    let root = current_workspace_root()?;
    files::read_asset(&NativeWorkspace, &root, &path)
}

pub(crate) fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
    let root = current_workspace_root()?;
    files::open_default_app(&NativeWorkspace, &root, &path)
}

pub(crate) fn search_workspace_files(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    let root = current_workspace_root()?;
    files::search(&NativeWorkspace, &root, &query, limit)
}

pub(crate) fn write_workspace_file(
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    let root = current_workspace_root()?;
    files::write_file(
        &NativeWorkspace,
        &root,
        &path,
        &content,
        expected_content.as_deref(),
    )
}

pub(crate) fn current_workspace_root() -> Result<PathBuf, String> {
    let env_policy = if cfg!(any(debug_assertions, test)) {
        WorkspaceEnvFallbackPolicy::Enabled
    } else {
        WorkspaceEnvFallbackPolicy::Disabled
    };
    current_workspace_root_with_policy(env_policy)
}

fn current_workspace_root_with_policy(
    env_policy: WorkspaceEnvFallbackPolicy,
) -> Result<PathBuf, String> {
    lifecycle::current_root(
        &NativeWorkspace,
        env_policy == WorkspaceEnvFallbackPolicy::Enabled,
    )
}

pub(crate) fn ensure_workspace_path(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);

    let canonical = normalized
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;
    let canonical_root = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;

    if !canonical.starts_with(&canonical_root) {
        return Err(format!(
            "Path is outside workspace root: {}",
            canonical.display()
        ));
    }

    Ok(canonical)
}

fn summary_repositories_root(root: &Path) -> Result<PathBuf, String> {
    if cfg!(test) {
        return Ok(root.join("canonical-repositories"));
    }
    pivan_repositories_root()
        .ok_or_else(|| "HOME is required unless PIVAN_REPOSITORIES_ROOT is set".to_string())
}

fn scan_workspace(root: PathBuf) -> Result<WorkspaceSummary, String> {
    let repositories = summary_repositories_root(&root)?;
    crate::workspace_scan::scan(root, &repositories, &[], true)
}

pub(crate) fn read_workspace_current_user(workspace_root: &Path) -> WorkspaceCurrentUser {
    match run_git_command(workspace_root, &["config", "user.name"]) {
        Ok(output) => {
            let name = output.trim().to_string();
            if name.is_empty() {
                WorkspaceCurrentUser {
                    name: None,
                    error: Some("git config user.name is not set for this workspace".to_string()),
                }
            } else {
                WorkspaceCurrentUser {
                    name: Some(name),
                    error: None,
                }
            }
        }
        Err(error) => WorkspaceCurrentUser {
            name: None,
            error: Some(error),
        },
    }
}

fn ensure_workspace_or_repository_path(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    ensure_path_under_workspace_or_configured_root(
        workspace_root,
        requested_path,
        &[pivan_repositories_root],
        "Path is outside workspace and canonical repositories roots",
    )
}

pub(crate) fn ensure_workspace_or_worktree_preview_path(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    ensure_path_under_workspace_or_configured_root(
        workspace_root,
        requested_path,
        &[pivan_worktrees_root, pivan_repositories_root],
        "Path is outside workspace, Pivan worktree and canonical repositories roots",
    )
    .or_else(|error| {
        pivan_app_support_dir()
            .and_then(|root| crate::bundled_skills::preview_path(&root, Path::new(requested_path)))
            .ok_or(error)
    })
}

fn ensure_path_under_workspace_or_configured_root(
    workspace_root: &Path,
    requested_path: &str,
    configured_roots: &[fn() -> Option<PathBuf>],
    outside_error: &str,
) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);
    let canonical = normalized
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;
    let canonical_workspace = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;
    let in_configured_root = configured_roots.iter().any(|configured_root| {
        configured_root()
            .and_then(|root| root.canonicalize().ok())
            .is_some_and(|root| canonical.starts_with(root))
    });
    if canonical.starts_with(canonical_workspace) || in_configured_root {
        return Ok(canonical);
    }
    Err(format!("{}: {}", outside_error, normalized.display()))
}

pub(crate) fn ensure_workspace_path_allow_missing(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    let normalized = normalize_workspace_candidate(workspace_root, requested_path);
    if normalized.exists() {
        return ensure_workspace_path(workspace_root, requested_path);
    }

    if normalized
        .components()
        .any(|component| matches!(component, Component::ParentDir))
    {
        return Err(format!(
            "Path is outside workspace root: {}",
            normalized.display()
        ));
    }

    let canonical_root = workspace_root.canonicalize().map_err(|err| {
        format!(
            "Failed to resolve workspace root {}: {}",
            workspace_root.display(),
            err
        )
    })?;

    let mut existing_ancestor = normalized.as_path();
    while !existing_ancestor.exists() {
        existing_ancestor = existing_ancestor.parent().ok_or_else(|| {
            format!(
                "Failed to resolve existing ancestor for path {}",
                normalized.display()
            )
        })?;
    }

    let canonical_ancestor = existing_ancestor
        .canonicalize()
        .map_err(|err| format!("Failed to resolve path {}: {}", normalized.display(), err))?;

    if !canonical_ancestor.starts_with(&canonical_root) {
        return Err(format!(
            "Path is outside workspace root: {}",
            normalized.display()
        ));
    }

    Ok(normalized)
}

fn sorted_workspace_entries(current_path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(current_path)
        .map_err(|err| format!("Failed to read {}: {}", current_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", current_path.display(), err))?;
    entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
    Ok(entries)
}

pub(crate) fn pivan_worktree_root_info() -> PivanWorktreeRootInfo {
    let root = pivan_worktrees_root().unwrap_or_else(|| {
        PathBuf::from(PIVAN_APP_SUPPORT_RELATIVE_DIR).join(PIVAN_WORKTREES_DIR_NAME)
    });
    PivanWorktreeRootInfo {
        root: root.display().to_string(),
    }
}

pub(crate) fn clear_workspace_selection() -> Result<(), String> {
    lifecycle::clear(&NativeWorkspace)
}

fn run_git_command(target: &Path, args: &[&str]) -> Result<String, String> {
    let output = crate::managed_git_tools::command("git")
        .args(args)
        .current_dir(target)
        .output()
        .map_err(|err| format!("Failed to run git {}: {}", args.join(" "), err))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let detail = if !stderr.is_empty() { stderr } else { stdout };
        return Err(if detail.is_empty() {
            format!("git {} failed", args.join(" "))
        } else {
            format!("git {} failed: {}", args.join(" "), detail)
        });
    }
    Ok(String::from_utf8_lossy(&output.stdout).to_string())
}

#[cfg(test)]
mod lifecycle_tests;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
#[cfg(test)]
pub(crate) use test_support::{delete_storage_fixture, RuntimeWorkspaceRootGuard};
#[cfg(test)]
use test_support::{finalize_cloned_workspace, scan_current_workspace, scan_workspace_from_roots};
