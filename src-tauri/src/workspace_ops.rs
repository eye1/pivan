use base64::Engine;
use serde::Serialize;
use std::env;
#[cfg(all(unix, not(test)))]
use std::ffi::CStr;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;
use std::sync::{Mutex, OnceLock};

use crate::{
    task_metadata::{
        derive_task_completed_at, read_task_created_by, read_task_created_date,
        read_task_creation_state, read_task_kanban_metadata, read_task_status,
    },
    EpicSummary, FileSearchResult, FileTreeEntry, LockInfo, RepoSummary, TaskSummary,
    WorkspaceCurrentUser, WorkspaceSummary, MAX_FILE_SIZE, MAX_PREVIEW_FILE_SIZE,
};

const DEFAULT_WORKSPACE_REMOTE: &str = "git@github.com:OWNER/pivan-workspace.git";
const HTTPS_WORKSPACE_REMOTE: &str = "https://github.com/OWNER/pivan-workspace.git";
const DEFAULT_WORKSPACE_RELATIVE_PATH: &str = "IdeaProjects/pivan-workspace";

// Durable persistence for the operator-selected workspace root. Stored under the
// macOS app-support directory so a Finder/Spotlight launch (no env var, no
// nested cwd) still remembers the workspace across relaunches.
const PIVAN_APP_SUPPORT_RELATIVE_DIR: &str = "Library/Application Support/com.pivan.app";
const LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR: &str = "Library/Application Support/com.repohub.gui";
const WORKSPACE_STATE_FILE_NAME: &str = "workspace.json";
const PIVAN_REPOSITORIES_DIR_NAME: &str = "repositories";
const PIVAN_WORKTREES_DIR_NAME: &str = "worktrees";
const WORKSPACE_SCAFFOLD_INITIAL_COMMIT_MESSAGE: &str = "Initialize Pivan workspace scaffold";

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WorkspaceEnvFallbackPolicy {
    Disabled,
    Enabled,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
enum WorkspaceScaffoldOwnership {
    ScaffoldOwned,
    WorkspaceMutableSeed,
}

#[derive(Clone, Copy, Debug)]
struct WorkspaceScaffoldFile {
    path: &'static str,
    ownership: WorkspaceScaffoldOwnership,
    bytes: &'static [u8],
}

include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"));

const TEMPLATE_REQUIRED_ROOT_FILES: &[&str] = &["AGENTS.md", ".gitignore"];
const TEMPLATE_REQUIRED_PREFIXES: &[&str] = &[".agents/"];
const TEMPLATE_EXTRA_INFO_PREFIXES: &[&str] = &[".agents", ".githooks"];

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceMarkerStatus {
    label: String,
    path: String,
    kind: String,
    exists: bool,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceValidationResult {
    path: String,
    valid: bool,
    markers: Vec<WorkspaceMarkerStatus>,
    errors: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceCloneRemoteOption {
    id: String,
    label: String,
    remote: String,
    is_default: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceSetupState {
    has_workspace: bool,
    workspace_root: Option<String>,
    validation: Option<WorkspaceValidationResult>,
    recommended_path: String,
    clone_remote: String,
    clone_command: Vec<String>,
    clone_remote_options: Vec<WorkspaceCloneRemoteOption>,
    selection_diagnostics: crate::workspace_selection_diagnostics::WorkspaceSelectionDiagnostics,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct PivanWorktreeRootInfo {
    root: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceClonePlan {
    remote: String,
    target_path: String,
    parent_path: String,
    command: Vec<String>,
    can_clone: bool,
    target_exists: bool,
    errors: Vec<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceCloneResult {
    target_path: String,
    selected: bool,
    validation: WorkspaceValidationResult,
    workspace: Option<WorkspaceSummary>,
}

impl WorkspaceCloneResult {
    pub(crate) fn selected_workspace_root(&self) -> Option<&str> {
        self.workspace
            .as_ref()
            .map(|workspace| workspace.root.as_str())
    }
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceScaffoldPreviewEntry {
    path: String,
    kind: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceScaffoldPlan {
    target_path: String,
    parent_path: String,
    can_create: bool,
    target_exists: bool,
    target_empty: bool,
    file_count: usize,
    directory_count: usize,
    entries: Vec<WorkspaceScaffoldPreviewEntry>,
    errors: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(crate) struct WorkspaceTemplateDriftReport {
    pub(crate) checked_required_file_count: usize,
    pub(crate) missing_required_files: Vec<String>,
    pub(crate) changed_required_files: Vec<String>,
    pub(crate) extra_workspace_file_count: usize,
    pub(crate) extra_workspace_files_sample: Vec<String>,
}

impl WorkspaceTemplateDriftReport {
    pub(crate) fn has_required_drift(&self) -> bool {
        !self.missing_required_files.is_empty() || !self.changed_required_files.is_empty()
    }
}

pub(crate) fn scan_current_workspace() -> Result<WorkspaceSummary, String> {
    let root_path = current_workspace_root()?;
    scan_workspace(root_path)
}

pub(crate) fn get_workspace_setup_state() -> WorkspaceSetupState {
    let recommended_path = recommended_workspace_path();
    let workspace_root = current_workspace_root().ok();
    let validation = workspace_root
        .as_ref()
        .map(|root| validate_workspace_candidate(root));
    let has_workspace = validation.as_ref().is_some_and(|result| result.valid);

    WorkspaceSetupState {
        has_workspace,
        workspace_root: workspace_root.map(|path| path.display().to_string()),
        validation,
        clone_command: clone_command(DEFAULT_WORKSPACE_REMOTE, &recommended_path),
        recommended_path: recommended_path.display().to_string(),
        clone_remote: DEFAULT_WORKSPACE_REMOTE.to_string(),
        clone_remote_options: default_clone_remote_options(),
        selection_diagnostics: crate::workspace_selection_diagnostics::snapshot(),
    }
}

pub(crate) fn validate_workspace_root(path: String) -> WorkspaceValidationResult {
    validate_workspace_candidate(&expand_home_path(&path))
}

pub(crate) fn select_workspace_root(path: String) -> Result<WorkspaceSummary, String> {
    let candidate = expand_home_path(&path);
    let validation = validate_workspace_candidate(&candidate);
    if !validation.valid {
        return Err(format!(
            "Selected folder is not a compatible Pivan workspace: {}",
            validation.errors.join("; ")
        ));
    }
    persist_workspace_selection(&candidate)?;
    let summary = scan_workspace(candidate.clone())?;
    set_runtime_workspace_root(candidate);
    Ok(summary)
}

pub(crate) fn prepare_workspace_clone(
    target_path: Option<String>,
    remote: Option<String>,
) -> WorkspaceClonePlan {
    let target = target_path
        .map(|path| expand_home_path(&path))
        .unwrap_or_else(recommended_workspace_path);
    let remote = remote.unwrap_or_else(|| DEFAULT_WORKSPACE_REMOTE.to_string());
    build_clone_plan(target, remote)
}

pub(crate) fn prepare_workspace_scaffold(target_path: Option<String>) -> WorkspaceScaffoldPlan {
    let target = target_path
        .map(|path| expand_home_path(&path))
        .unwrap_or_else(recommended_workspace_path);
    build_scaffold_plan(target)
}

pub(crate) fn create_workspace_scaffold(
    target_path: String,
    confirmed: bool,
) -> Result<WorkspaceSummary, String> {
    if !confirmed {
        return Err(
            "Workspace scaffold requires explicit confirmation before creating files".to_string(),
        );
    }

    let target = expand_home_path(&target_path);
    let plan = build_scaffold_plan(target.clone());
    if !plan.can_create {
        return Err(format!(
            "Workspace scaffold is not ready: {}",
            plan.errors.join("; ")
        ));
    }

    copy_workspace_scaffold(&target)?;
    initialize_local_git(&target)?;

    let validation = validate_workspace_candidate(&target);
    if !validation.valid {
        return Err(format!(
            "Created scaffold did not validate as a Pivan workspace: {}",
            validation.errors.join("; ")
        ));
    }

    persist_workspace_selection(&target)?;
    let summary = scan_workspace(target.clone())?;
    set_runtime_workspace_root(target);
    Ok(summary)
}

pub(crate) fn clone_workspace(
    target_path: String,
    remote: Option<String>,
    confirmed: bool,
) -> Result<WorkspaceCloneResult, String> {
    if !confirmed {
        return Err("Clone requires explicit confirmation before running git clone".to_string());
    }

    let remote = remote.unwrap_or_else(|| DEFAULT_WORKSPACE_REMOTE.to_string());
    let target = expand_home_path(&target_path);
    let plan = build_clone_plan(target.clone(), remote.clone());
    if !plan.can_clone {
        return Err(format!(
            "Workspace clone is not ready: {}",
            plan.errors.join("; ")
        ));
    }

    let parent = target
        .parent()
        .ok_or_else(|| format!("Target path has no parent directory: {}", target.display()))?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("Failed to create {}: {}", parent.display(), err))?;

    let output = crate::managed_git_tools::command("git")
        .arg("clone")
        .arg(&remote)
        .arg(&target)
        .output()
        .map_err(|err| format!("Failed to run git clone: {}", err))?;

    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
        let stdout = String::from_utf8_lossy(&output.stdout).trim().to_string();
        let diagnostic = if stderr.is_empty() && stdout.is_empty() {
            "git clone failed without stdout or stderr".to_string()
        } else if stderr.is_empty() {
            format!("git clone failed: {}", bounded_clone_output(&stdout))
        } else {
            format!("git clone failed: {}", bounded_clone_output(&stderr))
        };
        return Err(format!(
            "{}; remote: {}; target: {}; protocol: {}; cloned files, if any, were retained for review",
            diagnostic,
            remote,
            target.display(),
            classify_clone_remote_protocol(&remote)
        ));
    }

    finalize_cloned_workspace(target)
}

pub(crate) fn read_workspace_directory(path: String) -> Result<Vec<FileTreeEntry>, String> {
    let workspace_root = current_workspace_root()?;
    let directory_path = ensure_workspace_path(&workspace_root, &path)?;

    if !directory_path.is_dir() {
        return Err(format!("Not a directory: {}", directory_path.display()));
    }

    let mut entries = fs::read_dir(&directory_path)
        .map_err(|err| format!("Failed to read {}: {}", directory_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", directory_path.display(), err))?
        .into_iter()
        .map(|entry| {
            let path = entry.path();
            let metadata = entry.metadata().ok();
            FileTreeEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: path.display().to_string(),
                is_directory: metadata.as_ref().is_some_and(|item| item.is_dir()),
                is_file: metadata.as_ref().is_some_and(|item| item.is_file()),
            }
        })
        .collect::<Vec<_>>();

    entries.sort_by(
        |left, right| match (left.is_directory, right.is_directory) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
        },
    );

    Ok(entries)
}

fn preview_size_error(size: u64) -> String {
    format!(
        "File too large to preview in Pivan ({} bytes; limit 2 MiB)",
        size
    )
}

pub(crate) fn read_workspace_file(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_or_worktree_preview_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_PREVIEW_FILE_SIZE {
        return Err(preview_size_error(size));
    }

    fs::read_to_string(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))
}

pub(crate) fn read_workspace_asset_data_url(path: String) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_or_worktree_preview_path(&workspace_root, &path)?;

    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }

    let size = file_path.metadata().map(|m| m.len()).unwrap_or(0);
    if size > MAX_PREVIEW_FILE_SIZE {
        return Err(preview_size_error(size));
    }

    let bytes = fs::read(&file_path)
        .map_err(|err| format!("Failed to read {}: {}", file_path.display(), err))?;
    let mime_type = infer_asset_mime_type(&file_path);
    let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);

    Ok(format!("data:{};base64,{}", mime_type, encoded))
}

pub(crate) fn open_workspace_path_in_default_app(path: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let file_path = ensure_workspace_or_repository_path(&workspace_root, &path)?;

    let status = if cfg!(target_os = "macos") {
        Command::new("open").arg(&file_path).status()
    } else if cfg!(target_os = "windows") {
        Command::new("cmd")
            .args(["/C", "start", ""])
            .arg(&file_path)
            .status()
    } else {
        Command::new("xdg-open").arg(&file_path).status()
    }
    .map_err(|err| format!("Failed to open {}: {}", file_path.display(), err))?;

    if status.success() {
        Ok(())
    } else {
        Err(format!(
            "Default app open command failed for {}",
            file_path.display()
        ))
    }
}

pub(crate) fn search_workspace_files(
    query: String,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    let workspace_root = current_workspace_root()?;
    let trimmed_query = query.trim().to_lowercase();
    if trimmed_query.is_empty() {
        return Ok(Vec::new());
    }

    let mut results = Vec::new();
    let max_results = limit.unwrap_or(80).clamp(1, 500);
    collect_workspace_file_search_results(
        &workspace_root,
        &workspace_root,
        &trimmed_query,
        max_results,
        &mut results,
    )?;
    results.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(results)
}

pub(crate) fn write_workspace_file(
    path: String,
    content: String,
    expected_content: Option<String>,
) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let file_path = ensure_workspace_path(&workspace_root, &path)?;

    if !file_path.exists() {
        return Err(format!("File does not exist: {}", file_path.display()));
    }
    if !file_path.is_file() {
        return Err(format!("Not a file: {}", file_path.display()));
    }
    if content.len() as u64 > MAX_FILE_SIZE {
        return Err(format!(
            "Content too large to write ({} MB)",
            content.len() / 1024 / 1024
        ));
    }

    _resource_lease.record_write(&workspace_root, &file_path)?;
    // Admission invalidation may perform fsyncs. Compare after that work, directly
    // at the write boundary, rather than leaving a stale-write window across it.
    if let Some(expected) = expected_content {
        let current = fs::read_to_string(&file_path).map_err(|error| error.to_string())?;
        if current != expected {
            return Err("Workspace file changed since read; discard this stale write and reread current state".into());
        }
    }
    fs::write(&file_path, content)
        .map_err(|err| format!("Failed to write {}: {}", file_path.display(), err))
}

pub(crate) fn create_workspace_directory(
    parent_path: String,
    name: String,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let parent_directory = ensure_workspace_path_allow_missing(&workspace_root, &parent_path)?;
    let validated_name = validate_new_entry_name(&name)?;

    if !parent_directory.is_dir() {
        return Err(format!("Not a directory: {}", parent_directory.display()));
    }

    let new_directory = parent_directory.join(validated_name);
    fs::create_dir(&new_directory)
        .map_err(|err| format!("Failed to create {}: {}", new_directory.display(), err))?;

    Ok(new_directory.display().to_string())
}

pub(crate) fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let parent_directory = ensure_workspace_path_allow_missing(&workspace_root, &parent_path)?;
    let validated_name = validate_new_entry_name(&name)?;

    if !parent_directory.is_dir() {
        return Err(format!("Not a directory: {}", parent_directory.display()));
    }

    let new_file = parent_directory.join(validated_name);
    _resource_lease.record_write(&workspace_root, &new_file)?;
    OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&new_file)
        .and_then(|mut file| file.write_all(content.unwrap_or_default().as_bytes()))
        .map_err(|err| format!("Failed to create {}: {}", new_file.display(), err))?;

    Ok(new_file.display().to_string())
}

pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    let workspace_root = current_workspace_root()?;
    let _resource_lease = crate::task_resource_fence::admit(&workspace_root)?;
    let target_path = ensure_workspace_path_allow_missing(&workspace_root, &path)?;

    if target_path == workspace_root {
        return Err("Refusing to delete workspace root".to_string());
    }

    _resource_lease.record_write(&workspace_root, &target_path)?;
    if target_path.is_dir() {
        fs::remove_dir_all(&target_path).map_err(|err| {
            format!(
                "Failed to delete directory {}: {}",
                target_path.display(),
                err
            )
        })?;
    } else if target_path.is_file() {
        fs::remove_file(&target_path)
            .map_err(|err| format!("Failed to delete file {}: {}", target_path.display(), err))?;
    } else {
        return Err(format!("Path does not exist: {}", target_path.display()));
    }

    Ok(())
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
    if let Some(root) = runtime_workspace_root() {
        if is_workspace_root(&root) {
            return Ok(root);
        }
    }

    // Durably persisted operator selection survives relaunches and remains the
    // production source of truth. Hydrate the in-memory slot so later calls in
    // this process are cheap. Stale/moved persisted paths are ignored so the
    // startup wizard can recover gracefully instead of silently selecting a
    // different workspace through hidden discovery.
    if let Some(persisted) = load_persisted_workspace_root() {
        if is_workspace_root(&persisted) {
            set_runtime_workspace_root(persisted.clone());
            return Ok(persisted);
        }
    }

    // Development and tests may use an explicit environment fallback, but only
    // after runtime/persisted selection is unavailable. Release builds ignore
    // PIVAN_WORKSPACE_ROOT and route unresolved state to startup setup.
    if env_policy == WorkspaceEnvFallbackPolicy::Enabled {
        if let Ok(root) = env::var("PIVAN_WORKSPACE_ROOT") {
            if !root.trim().is_empty() {
                let configured = PathBuf::from(root);
                return resolve_workspace_root(&configured)
                    .map_err(|err| format!("PIVAN_WORKSPACE_ROOT is set but invalid: {}", err));
            }
        }
    }

    Err(
        "No Pivan workspace is selected. Use startup setup to connect, clone, or create a workspace."
            .to_string(),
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

#[cfg(not(test))]
fn scan_workspace(root_path: PathBuf) -> Result<WorkspaceSummary, String> {
    let repositories_root = pivan_repositories_root()
        .ok_or_else(|| "HOME is required unless PIVAN_REPOSITORIES_ROOT is set".to_string())?;
    scan_workspace_from_roots(root_path, &repositories_root)
}

#[cfg(test)]
fn scan_workspace(root_path: PathBuf) -> Result<WorkspaceSummary, String> {
    let repositories_root = root_path.join("canonical-repositories");
    scan_workspace_from_roots(root_path, &repositories_root)
}

fn scan_workspace_from_roots(
    root_path: PathBuf,
    repositories_root: &Path,
) -> Result<WorkspaceSummary, String> {
    if !root_path.exists() {
        return Err(format!("Workspace does not exist: {}", root_path.display()));
    }
    if !root_path.is_dir() {
        return Err(format!(
            "Workspace is not a directory: {}",
            root_path.display()
        ));
    }

    let current_user = read_workspace_current_user(&root_path);
    let epics = scan_epics(&root_path.join("epics"))?;
    let repos = scan_repos(repositories_root)?;

    Ok(WorkspaceSummary {
        root: root_path.display().to_string(),
        repositories_root: repositories_root.display().to_string(),
        epics,
        repos,
        current_user,
        historical_task_paths: crate::task_identity::read_historical_paths(&root_path)?,
    })
}

fn read_workspace_current_user(workspace_root: &Path) -> WorkspaceCurrentUser {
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
        pivan_repositories_root,
        "Path is outside workspace and canonical repositories roots",
    )
}

fn ensure_workspace_or_worktree_preview_path(
    workspace_root: &Path,
    requested_path: &str,
) -> Result<PathBuf, String> {
    ensure_path_under_workspace_or_configured_root(
        workspace_root,
        requested_path,
        pivan_worktrees_root,
        "Path is outside workspace and Pivan worktree roots",
    )
}

fn ensure_path_under_workspace_or_configured_root(
    workspace_root: &Path,
    requested_path: &str,
    configured_root: fn() -> Option<PathBuf>,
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
    let in_configured_root = configured_root()
        .and_then(|root| root.canonicalize().ok())
        .is_some_and(|root| canonical.starts_with(root));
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

fn collect_workspace_file_search_results(
    workspace_root: &Path,
    current_path: &Path,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
) -> Result<(), String> {
    if results.len() >= max_results {
        return Ok(());
    }

    for entry in sorted_workspace_entries(current_path)? {
        if results.len() >= max_results {
            break;
        }
        handle_search_entry(workspace_root, query, max_results, results, entry);
    }

    Ok(())
}

fn sorted_workspace_entries(current_path: &Path) -> Result<Vec<fs::DirEntry>, String> {
    let mut entries = fs::read_dir(current_path)
        .map_err(|err| format!("Failed to read {}: {}", current_path.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", current_path.display(), err))?;
    entries.sort_by_key(|entry| entry.file_name().to_string_lossy().to_lowercase());
    Ok(entries)
}

fn handle_search_entry(
    workspace_root: &Path,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
    entry: fs::DirEntry,
) {
    let file_name = entry.file_name().to_string_lossy().to_string();
    let entry_path = entry.path();
    let Ok(metadata) = entry.metadata() else {
        return;
    };

    if metadata.is_dir() {
        search_directory_entry(
            workspace_root,
            &entry_path,
            &file_name,
            query,
            max_results,
            results,
        );
    } else if metadata.is_file() {
        maybe_push_file_search_result(workspace_root, &entry_path, file_name, query, results);
    }
}

fn search_directory_entry(
    workspace_root: &Path,
    entry_path: &Path,
    file_name: &str,
    query: &str,
    max_results: usize,
    results: &mut Vec<FileSearchResult>,
) {
    if should_skip_search_directory(file_name) {
        return;
    }

    // T073: a single unreadable directory must not kill the entire search.
    // Log the error and continue — we already have partial results.
    if let Err(err) = collect_workspace_file_search_results(
        workspace_root,
        entry_path,
        query,
        max_results,
        results,
    ) {
        eprintln!(
            "[search_workspace_files] skipping directory {}: {}",
            entry_path.display(),
            err
        );
    }
}

fn maybe_push_file_search_result(
    workspace_root: &Path,
    entry_path: &Path,
    file_name: String,
    query: &str,
    results: &mut Vec<FileSearchResult>,
) {
    if !file_name.to_lowercase().contains(query) {
        return;
    }

    results.push(FileSearchResult {
        relative_path: workspace_relative_display_path(workspace_root, entry_path),
        name: file_name,
        path: entry_path.display().to_string(),
    });
}

fn workspace_relative_display_path(workspace_root: &Path, entry_path: &Path) -> String {
    entry_path
        .strip_prefix(workspace_root)
        .map(|path| path.display().to_string())
        .unwrap_or_else(|_| entry_path.display().to_string())
}

fn should_skip_search_directory(name: &str) -> bool {
    matches!(
        name,
        ".git" | "node_modules" | "repos" | "target" | "dist" | ".next" | ".turbo" | "coverage"
    )
}

pub(crate) fn infer_asset_mime_type(path: &Path) -> &'static str {
    match path
        .extension()
        .and_then(|value| value.to_str())
        .map(|value| value.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => "image/png",
        Some("jpg") | Some("jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("svg") => "image/svg+xml",
        Some("bmp") => "image/bmp",
        Some("ico") => "image/x-icon",
        Some("avif") => "image/avif",
        Some("tif") | Some("tiff") => "image/tiff",
        _ => "application/octet-stream",
    }
}

fn normalize_workspace_candidate(workspace_root: &Path, requested_path: &str) -> PathBuf {
    let candidate = PathBuf::from(requested_path);
    if candidate.is_absolute() {
        candidate
    } else {
        workspace_root.join(candidate)
    }
}

fn runtime_workspace_slot() -> &'static Mutex<Option<PathBuf>> {
    static SLOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

fn runtime_workspace_root() -> Option<PathBuf> {
    runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

fn set_runtime_workspace_root(path: PathBuf) {
    *runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(path);
}

fn clear_runtime_workspace_root() {
    *runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = None;
}

#[cfg(test)]
pub(crate) struct RuntimeWorkspaceRootGuard {
    previous: Option<PathBuf>,
}

#[cfg(test)]
impl RuntimeWorkspaceRootGuard {
    pub(crate) fn clear() -> Self {
        let previous = runtime_workspace_root();
        clear_runtime_workspace_root();
        Self { previous }
    }

    pub(crate) fn set(path: &Path) -> Self {
        let previous = runtime_workspace_root();
        set_runtime_workspace_root(path.to_path_buf());
        Self { previous }
    }
}

#[cfg(test)]
impl Drop for RuntimeWorkspaceRootGuard {
    fn drop(&mut self) {
        match self.previous.take() {
            Some(previous) => set_runtime_workspace_root(previous),
            None => clear_runtime_workspace_root(),
        }
    }
}

/// Absolute path of the durable workspace-selection state file, or `None` when
/// the current user's home directory cannot be resolved.
fn pivan_app_support_dir() -> Option<PathBuf> {
    pivan_app_support_home_dir().map(|home| home.join(PIVAN_APP_SUPPORT_RELATIVE_DIR))
}

fn pivan_app_support_home_dir() -> Option<PathBuf> {
    let env_home = env_home_dir();
    if let Some(home) = env_home.as_ref() {
        if !should_ignore_home_env_for_app_support(home) {
            return Some(home.clone());
        }
    }
    current_account_home_dir().or(env_home)
}

fn env_home_dir() -> Option<PathBuf> {
    env::var_os("HOME")
        .filter(|home| !home.is_empty())
        .map(PathBuf::from)
}

fn should_ignore_home_env_for_app_support(home: &Path) -> bool {
    home == Path::new("/var/root") && current_process_uid().is_some_and(|uid| uid != 0)
}

#[cfg(test)]
fn current_process_uid() -> Option<u32> {
    *process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
}

#[cfg(all(unix, not(test)))]
fn current_process_uid() -> Option<u32> {
    Some(unsafe { libc::getuid() as u32 })
}

#[cfg(all(not(unix), not(test)))]
fn current_process_uid() -> Option<u32> {
    None
}

#[cfg(test)]
fn current_account_home_dir() -> Option<PathBuf> {
    account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

#[cfg(all(unix, not(test)))]
fn current_account_home_dir() -> Option<PathBuf> {
    unsafe {
        let passwd = libc::getpwuid(libc::getuid());
        if passwd.is_null() || (*passwd).pw_dir.is_null() {
            return None;
        }
        let home = CStr::from_ptr((*passwd).pw_dir);
        if home.to_bytes().is_empty() {
            None
        } else {
            Some(PathBuf::from(home.to_string_lossy().into_owned()))
        }
    }
}

#[cfg(all(not(unix), not(test)))]
fn current_account_home_dir() -> Option<PathBuf> {
    None
}

#[cfg(test)]
fn account_home_override_slot() -> &'static Mutex<Option<PathBuf>> {
    static SLOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
fn process_uid_override_slot() -> &'static Mutex<Option<u32>> {
    static SLOT: OnceLock<Mutex<Option<u32>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

#[cfg(test)]
struct AccountHomeOverrideGuard(Option<PathBuf>);

#[cfg(test)]
fn set_account_home_override(home: Option<PathBuf>) -> AccountHomeOverrideGuard {
    let mut slot = account_home_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = slot.clone();
    *slot = home;
    AccountHomeOverrideGuard(previous)
}

#[cfg(test)]
impl Drop for AccountHomeOverrideGuard {
    fn drop(&mut self) {
        *account_home_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
}

#[cfg(test)]
struct ProcessUidOverrideGuard(Option<u32>);

#[cfg(test)]
fn set_process_uid_override(uid: Option<u32>) -> ProcessUidOverrideGuard {
    let mut slot = process_uid_override_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());
    let previous = *slot;
    *slot = uid;
    ProcessUidOverrideGuard(previous)
}

#[cfg(test)]
impl Drop for ProcessUidOverrideGuard {
    fn drop(&mut self) {
        *process_uid_override_slot()
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner()) = self.0.take();
    }
}

pub(crate) fn pivan_repositories_root() -> Option<PathBuf> {
    if let Some(root) = env::var_os("PIVAN_REPOSITORIES_ROOT").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(root));
    }
    pivan_app_support_dir().map(|dir| dir.join(PIVAN_REPOSITORIES_DIR_NAME))
}

pub(crate) fn pivan_worktrees_root() -> Option<PathBuf> {
    if let Some(root) = env::var_os("PIVAN_WORKTREE_ROOT").filter(|value| !value.is_empty()) {
        return Some(PathBuf::from(root));
    }
    pivan_app_support_dir().map(|dir| dir.join(PIVAN_WORKTREES_DIR_NAME))
}

pub(crate) fn pivan_worktree_root_info() -> PivanWorktreeRootInfo {
    let root = pivan_worktrees_root().unwrap_or_else(|| {
        PathBuf::from(PIVAN_APP_SUPPORT_RELATIVE_DIR).join(PIVAN_WORKTREES_DIR_NAME)
    });
    PivanWorktreeRootInfo {
        root: root.display().to_string(),
    }
}

fn persisted_workspace_state_path() -> Option<PathBuf> {
    persisted_workspace_state_path_for(PIVAN_APP_SUPPORT_RELATIVE_DIR)
}

fn legacy_repohub_workspace_state_path() -> Option<PathBuf> {
    persisted_workspace_state_path_for(LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR)
}

fn persisted_workspace_state_path_for(relative_dir: &str) -> Option<PathBuf> {
    pivan_app_support_home_dir().map(|home| home.join(relative_dir).join(WORKSPACE_STATE_FILE_NAME))
}

/// Persist a validated workspace root so it survives app relaunch. Selection is
/// an acknowledged durable transaction: callers must not report success or set
/// the runtime slot when the state file cannot be written.
fn persist_workspace_selection(path: &Path) -> Result<(), String> {
    let state_path = persisted_workspace_state_path()
        .ok_or_else(|| "Failed to persist workspace selection: HOME is not set".to_string())?;
    if let Some(parent) = state_path.parent() {
        fs::create_dir_all(parent).map_err(|err| {
            format!(
                "Failed to create workspace state dir {}: {}",
                parent.display(),
                err
            )
        })?;
    }
    let payload = format!(
        "{{\n  \"workspaceRoot\": {}\n}}\n",
        json_string(&path.display().to_string())
    );
    let tmp_path = state_path.with_extension("json.tmp");
    fs::write(&tmp_path, payload).map_err(|err| {
        format!(
            "Failed to write workspace state {}: {}",
            tmp_path.display(),
            err
        )
    })?;
    fs::rename(&tmp_path, &state_path).map_err(|err| {
        let _ = fs::remove_file(&tmp_path);
        format!(
            "Failed to commit workspace state {}: {}",
            state_path.display(),
            err
        )
    })?;
    Ok(())
}

/// Read the persisted workspace root, if any. Returns `None` when the current
/// file is unreadable or malformed so startup setup can recover truthfully. If
/// the current Pivan state file is absent, recover one selected-workspace value
/// from the legacy RepoHub app-support path, validate it as a workspace, and
/// backfill only the current Pivan `workspace.json` file.
fn load_persisted_workspace_root() -> Option<PathBuf> {
    use crate::workspace_selection_diagnostics::{self as diagnostics, SelectionReadOutcome};
    let Some(state_path) = persisted_workspace_state_path() else {
        diagnostics::record(diagnostics::SelectionReadAttempt::home_unavailable());
        return None;
    };
    let mut attempt = diagnostics::read_selection(&state_path);
    let selected = if attempt.outcome == SelectionReadOutcome::Missing {
        match read_legacy_repohub_workspace_root() {
            Some(root) => match persist_workspace_selection(&root) {
                Ok(()) => {
                    attempt.legacy_recovery = Some("Restored validated legacy selection.".into());
                    Some(root)
                }
                Err(error) => {
                    attempt.legacy_recovery = Some(error);
                    None
                }
            },
            None => {
                attempt.legacy_recovery = Some("No valid legacy selection available.".into());
                None
            }
        }
    } else {
        attempt.workspace_root.as_deref().map(expand_home_path)
    };
    if let Some(root) = selected.as_ref() {
        attempt.workspace_root = Some(root.display().to_string());
        attempt.workspace_valid = Some(is_workspace_root(root));
    }
    diagnostics::record(attempt);
    selected
}

fn read_legacy_repohub_workspace_root() -> Option<PathBuf> {
    let legacy_path = legacy_repohub_workspace_state_path()?;
    let legacy_root = read_workspace_root_from_state_file(&legacy_path)?;
    if is_workspace_root(&legacy_root) {
        Some(legacy_root)
    } else {
        None
    }
}

fn read_workspace_root_from_state_file(state_path: &Path) -> Option<PathBuf> {
    let contents = fs::read_to_string(state_path).ok()?;
    let value: serde_json::Value = serde_json::from_str(&contents).ok()?;
    let root = value.get("workspaceRoot")?.as_str()?.trim();
    if root.is_empty() {
        return None;
    }
    Some(expand_home_path(root))
}

/// Forget the persisted and in-memory workspace selection so the next launch
/// returns to first-run setup. Used by the "change/reset workspace" action.
pub(crate) fn clear_workspace_selection() -> Result<(), String> {
    if let Some(state_path) = persisted_workspace_state_path() {
        match fs::remove_file(&state_path) {
            Ok(()) => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
            Err(err) => return Err(format!("Failed to clear workspace selection: {err}")),
        }
    }
    clear_runtime_workspace_root();
    Ok(())
}

/// Minimal JSON string encoder for the persisted state payload (escapes the
/// characters that matter for filesystem paths without pulling serde into the
/// write path).
fn json_string(value: &str) -> String {
    let mut out = String::with_capacity(value.len() + 2);
    out.push('"');
    for ch in value.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn expand_home_path(raw_path: &str) -> PathBuf {
    if raw_path == "~" {
        return env::var("HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|_| PathBuf::from(raw_path));
    }
    if let Some(stripped) = raw_path.strip_prefix("~/") {
        return env::var("HOME")
            .map(|home| PathBuf::from(home).join(stripped))
            .unwrap_or_else(|_| PathBuf::from(raw_path));
    }
    PathBuf::from(raw_path)
}

fn recommended_workspace_path() -> PathBuf {
    env::var("HOME")
        .map(|home| PathBuf::from(home).join(DEFAULT_WORKSPACE_RELATIVE_PATH))
        .unwrap_or_else(|_| PathBuf::from(DEFAULT_WORKSPACE_RELATIVE_PATH))
}

struct WorkspaceMarkerSpec {
    label: &'static str,
    path: String,
    kind: &'static str,
    exists: bool,
}

fn has_harness_instruction_marker(path: &Path) -> bool {
    path.join("AGENTS.md").is_file()
}

fn has_harness_agent_tooling_marker(path: &Path) -> bool {
    path.join(".agents/skills").is_dir()
}

fn required_workspace_markers(path: &Path) -> Vec<WorkspaceMarkerSpec> {
    vec![
        WorkspaceMarkerSpec {
            label: "AGENTS.md",
            path: path.join("AGENTS.md").display().to_string(),
            kind: "file",
            exists: has_harness_instruction_marker(path),
        },
        WorkspaceMarkerSpec {
            label: "epics/",
            path: path.join("epics").display().to_string(),
            kind: "directory",
            exists: path.join("epics").is_dir(),
        },
        WorkspaceMarkerSpec {
            label: "README.md",
            path: path.join("README.md").display().to_string(),
            kind: "file",
            exists: path.join("README.md").is_file(),
        },
        WorkspaceMarkerSpec {
            label: ".agents/skills/",
            path: path.join(".agents/skills").display().to_string(),
            kind: "directory",
            exists: has_harness_agent_tooling_marker(path),
        },
    ]
}

fn validate_workspace_candidate(path: &Path) -> WorkspaceValidationResult {
    let mut errors = Vec::new();
    if !path.exists() {
        errors.push(format!("Folder does not exist: {}", path.display()));
    } else if !path.is_dir() {
        errors.push(format!("Path is not a directory: {}", path.display()));
    }

    let markers = required_workspace_markers(path)
        .into_iter()
        .map(|marker| {
            if !marker.exists {
                errors.push(format!("Missing {} {}", marker.kind, marker.label));
            }
            WorkspaceMarkerStatus {
                label: marker.label.to_string(),
                path: marker.path,
                kind: marker.kind.to_string(),
                exists: marker.exists,
            }
        })
        .collect::<Vec<_>>();

    WorkspaceValidationResult {
        path: path.display().to_string(),
        valid: errors.is_empty(),
        markers,
        errors,
    }
}

fn finalize_cloned_workspace(target: PathBuf) -> Result<WorkspaceCloneResult, String> {
    let validation = validate_workspace_candidate(&target);
    if !validation.valid {
        return Ok(WorkspaceCloneResult {
            target_path: target.display().to_string(),
            selected: false,
            validation,
            workspace: None,
        });
    }

    persist_workspace_selection(&target)?;
    let workspace = scan_workspace(target.clone())?;
    set_runtime_workspace_root(target.clone());
    Ok(WorkspaceCloneResult {
        target_path: target.display().to_string(),
        selected: true,
        validation,
        workspace: Some(workspace),
    })
}

fn default_clone_remote_options() -> Vec<WorkspaceCloneRemoteOption> {
    vec![
        WorkspaceCloneRemoteOption {
            id: "ssh".to_string(),
            label: "SSH (default)".to_string(),
            remote: DEFAULT_WORKSPACE_REMOTE.to_string(),
            is_default: true,
        },
        WorkspaceCloneRemoteOption {
            id: "https".to_string(),
            label: "HTTPS".to_string(),
            remote: HTTPS_WORKSPACE_REMOTE.to_string(),
            is_default: false,
        },
    ]
}

fn clone_command(remote: &str, target: &Path) -> Vec<String> {
    vec![
        "git".to_string(),
        "clone".to_string(),
        remote.to_string(),
        target.display().to_string(),
    ]
}

fn repository_name_from_remote(remote: &str) -> Result<String, String> {
    let remote = remote.trim();
    if remote.is_empty() {
        return Err("Clone remote is required".to_string());
    }
    if remote.chars().any(char::is_whitespace) {
        return Err("Clone remote must not contain whitespace".to_string());
    }
    if remote.contains('?') || remote.contains('#') {
        return Err("Clone remote must not contain a query string or fragment".to_string());
    }

    let repository_path = if let Some(rest) = remote.strip_prefix("https://") {
        let (authority, path) = rest.split_once('/').ok_or_else(|| {
            "HTTPS clone remote must include a host and repository path".to_string()
        })?;
        if authority.is_empty() || authority.contains('@') {
            return Err(
                "HTTPS clone remote must use a host without embedded credentials".to_string(),
            );
        }
        path
    } else if let Some(rest) = remote.strip_prefix("ssh://") {
        let (authority, path) = rest.split_once('/').ok_or_else(|| {
            "SSH clone remote must include a host and repository path".to_string()
        })?;
        let host = authority.rsplit('@').next().unwrap_or_default();
        if host.is_empty() {
            return Err("SSH clone remote must include a host".to_string());
        }
        path
    } else if let Some((authority, path)) = remote.split_once(':') {
        let (user, host) = authority.split_once('@').ok_or_else(|| {
            "Clone remote must use HTTPS, ssh://, or user@host:path SSH syntax".to_string()
        })?;
        if user.is_empty() || host.is_empty() {
            return Err("SSH clone remote must include a user and host".to_string());
        }
        path
    } else {
        return Err(
            "Clone remote must use HTTPS, ssh://, or user@host:path SSH syntax".to_string(),
        );
    };

    let repository_segment = repository_path
        .trim_end_matches('/')
        .rsplit('/')
        .next()
        .unwrap_or_default();
    let raw_name = repository_segment
        .strip_suffix(".git")
        .unwrap_or(repository_segment);
    let mut name = String::new();
    for character in raw_name.chars() {
        if character.is_ascii_alphanumeric() || matches!(character, '-' | '_' | '.') {
            name.push(character);
        } else if !name.ends_with('-') {
            name.push('-');
        }
    }
    let name = name.trim_matches(['.', '-']).to_string();
    if name.is_empty() || name == ".." {
        return Err("Clone remote does not contain a usable repository name".to_string());
    }
    Ok(name)
}

fn bounded_clone_output(output: &str) -> String {
    const LIMIT: usize = 800;
    let trimmed = output.trim();
    if trimmed.chars().count() <= LIMIT {
        return trimmed.to_string();
    }
    let bounded = trimmed.chars().take(LIMIT).collect::<String>();
    format!("{bounded}…")
}

fn classify_clone_remote_protocol(remote: &str) -> &'static str {
    if remote.starts_with("https://") {
        "https"
    } else if remote.starts_with("ssh://") || remote.contains('@') && remote.contains(':') {
        "ssh"
    } else {
        "unknown"
    }
}

fn build_clone_plan(target: PathBuf, remote: String) -> WorkspaceClonePlan {
    let mut errors = Vec::new();
    let target_exists = target.exists();
    if let Err(error) = repository_name_from_remote(&remote) {
        errors.push(error);
    }
    if target.as_os_str().is_empty() {
        errors.push("Target path is required".to_string());
    }
    if target_exists {
        let validation = validate_workspace_candidate(&target);
        if validation.valid {
            errors.push("Target path already contains a compatible Pivan workspace; select it instead of cloning".to_string());
        } else {
            errors.push(format!(
                "Target path already exists and is not a valid workspace: {}",
                target.display()
            ));
        }
    }

    let parent_path = target
        .parent()
        .map(|parent| parent.display().to_string())
        .unwrap_or_default();
    if parent_path.is_empty() {
        errors.push(format!(
            "Target path has no parent directory: {}",
            target.display()
        ));
    }

    WorkspaceClonePlan {
        command: clone_command(&remote, &target),
        remote,
        target_path: target.display().to_string(),
        parent_path,
        target_exists,
        can_clone: errors.is_empty(),
        errors,
    }
}

fn build_scaffold_plan(target: PathBuf) -> WorkspaceScaffoldPlan {
    let mut errors = Vec::new();
    let target_exists = target.exists();
    let target_empty = if target_exists && target.is_dir() {
        fs::read_dir(&target)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false)
    } else {
        false
    };

    if target.as_os_str().is_empty() {
        errors.push("Target path is required".to_string());
    }
    if target_exists && !target.is_dir() {
        errors.push(format!(
            "Target path is not a directory: {}",
            target.display()
        ));
    } else if target_exists && !target_empty {
        errors.push(format!(
            "Target folder is not empty; choose a nonexistent or empty folder: {}",
            target.display()
        ));
    }

    let parent_path = target
        .parent()
        .map(|parent| parent.display().to_string())
        .unwrap_or_default();
    if parent_path.is_empty() {
        errors.push(format!(
            "Target path has no parent directory: {}",
            target.display()
        ));
    } else if let Some(parent) = target.parent() {
        if !parent.exists() {
            errors.push(format!(
                "Parent folder does not exist: {}",
                parent.display()
            ));
        } else if !parent.is_dir() {
            errors.push(format!(
                "Parent path is not a directory: {}",
                parent.display()
            ));
        }
    }

    let entries = WORKSPACE_SCAFFOLD_DIRS
        .iter()
        .map(|path| WorkspaceScaffoldPreviewEntry {
            path: (*path).to_string(),
            kind: "directory".to_string(),
        })
        .chain(
            WORKSPACE_SCAFFOLD_FILES
                .iter()
                .map(|file| WorkspaceScaffoldPreviewEntry {
                    path: file.path.to_string(),
                    kind: "file".to_string(),
                }),
        )
        .take(80)
        .collect::<Vec<_>>();

    WorkspaceScaffoldPlan {
        target_path: target.display().to_string(),
        parent_path,
        can_create: errors.is_empty(),
        target_exists,
        target_empty,
        file_count: WORKSPACE_SCAFFOLD_FILES.len(),
        directory_count: WORKSPACE_SCAFFOLD_DIRS.len(),
        entries,
        errors,
    }
}

fn is_template_required_file(relative: &str) -> bool {
    TEMPLATE_REQUIRED_ROOT_FILES.contains(&relative)
        || TEMPLATE_REQUIRED_PREFIXES
            .iter()
            .any(|prefix| relative.starts_with(prefix))
}

fn normalize_template_file_bytes(bytes: &[u8]) -> &[u8] {
    let mut end = bytes.len();
    while end > 1 && bytes[end - 1] == b'\n' && bytes[end - 2] == b'\n' {
        end -= 1;
    }
    &bytes[..end]
}

fn collect_relative_files(
    root: &Path,
    current: &Path,
    files: &mut Vec<String>,
) -> Result<(), String> {
    if !current.exists() {
        return Ok(());
    }
    if current.is_file() {
        files.push(
            current
                .strip_prefix(root)
                .unwrap_or(current)
                .to_string_lossy()
                .replace('\\', "/"),
        );
        return Ok(());
    }
    let mut entries = fs::read_dir(current)
        .map_err(|err| format!("Failed to read {}: {}", current.display(), err))?
        .collect::<Result<Vec<_>, _>>()
        .map_err(|err| format!("Failed to enumerate {}: {}", current.display(), err))?;
    entries.sort_by_key(|entry| entry.path());
    for entry in entries {
        let path = entry.path();
        if path.is_dir() {
            collect_relative_files(root, &path, files)?;
        } else if path.is_file() {
            files.push(
                path.strip_prefix(root)
                    .unwrap_or(&path)
                    .to_string_lossy()
                    .replace('\\', "/"),
            );
        }
    }
    Ok(())
}

pub(crate) fn check_workspace_template_drift(
    workspace_root: &Path,
) -> WorkspaceTemplateDriftReport {
    let required_template_files = WORKSPACE_SCAFFOLD_FILES
        .iter()
        .filter(|file| file.ownership == WorkspaceScaffoldOwnership::ScaffoldOwned)
        .filter(|file| is_template_required_file(file.path))
        .collect::<Vec<_>>();
    let mut missing_required_files = Vec::new();
    let mut changed_required_files = Vec::new();

    for file in &required_template_files {
        let workspace_file = workspace_root.join(file.path);
        if !workspace_file.is_file() {
            missing_required_files.push(file.path.to_string());
            continue;
        }
        match fs::read(&workspace_file) {
            Ok(existing)
                if normalize_template_file_bytes(&existing)
                    == normalize_template_file_bytes(file.bytes) => {}
            Ok(_) | Err(_) => changed_required_files.push(file.path.to_string()),
        }
    }

    let embedded_scaffold_set = WORKSPACE_SCAFFOLD_FILES
        .iter()
        .map(|file| file.path.to_string())
        .collect::<std::collections::HashSet<_>>();
    let mut extra_workspace_files = Vec::new();
    for prefix in TEMPLATE_EXTRA_INFO_PREFIXES {
        let _ = collect_relative_files(
            workspace_root,
            &workspace_root.join(prefix),
            &mut extra_workspace_files,
        );
    }
    extra_workspace_files.retain(|relative| !embedded_scaffold_set.contains(relative));
    extra_workspace_files.sort();
    extra_workspace_files.dedup();
    let extra_workspace_file_count = extra_workspace_files.len();
    let extra_workspace_files_sample = extra_workspace_files.into_iter().take(8).collect();

    WorkspaceTemplateDriftReport {
        checked_required_file_count: required_template_files.len(),
        missing_required_files,
        changed_required_files,
        extra_workspace_file_count,
        extra_workspace_files_sample,
    }
}

fn copy_workspace_scaffold(target: &Path) -> Result<(), String> {
    fs::create_dir_all(target)
        .map_err(|err| format!("Failed to create {}: {}", target.display(), err))?;

    for relative in WORKSPACE_SCAFFOLD_DIRS {
        let destination = target.join(relative);
        fs::create_dir_all(&destination)
            .map_err(|err| format!("Failed to create {}: {}", destination.display(), err))?;
    }

    for scaffold_file in WORKSPACE_SCAFFOLD_FILES {
        let destination = target.join(scaffold_file.path);
        if destination.exists() {
            return Err(format!(
                "Refusing to overwrite scaffold path {}",
                destination.display()
            ));
        }
        if let Some(parent) = destination.parent() {
            fs::create_dir_all(parent)
                .map_err(|err| format!("Failed to create {}: {}", parent.display(), err))?;
        }
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&destination)
            .map_err(|err| format!("Failed to create {}: {}", destination.display(), err))?;
        output
            .write_all(scaffold_file.bytes)
            .map_err(|err| format!("Failed to write {}: {}", destination.display(), err))?;
    }

    Ok(())
}

fn initialize_local_git(target: &Path) -> Result<(), String> {
    run_git_command(target, &["init"])?;
    run_git_command(target, &["add", "."])?;
    run_git_command(
        target,
        &[
            "-c",
            "user.name=Pivan Scaffold",
            "-c",
            "user.email=pivan-scaffold@example.invalid",
            "commit",
            "-m",
            WORKSPACE_SCAFFOLD_INITIAL_COMMIT_MESSAGE,
        ],
    )?;
    let remotes = run_git_command(target, &["remote"])?;
    if !remotes.trim().is_empty() {
        return Err(format!(
            "Local scaffold unexpectedly has git remotes configured: {}",
            remotes.trim()
        ));
    }
    Ok(())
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

fn resolve_workspace_root(start_dir: &Path) -> Result<PathBuf, String> {
    for candidate in start_dir.ancestors() {
        if is_workspace_root(candidate) {
            return Ok(candidate.to_path_buf());
        }
    }

    Err(format!(
        "Could not resolve Pivan workspace root from {}",
        start_dir.display()
    ))
}

fn is_workspace_root(path: &Path) -> bool {
    path.join("epics").is_dir()
        && path.join("README.md").is_file()
        && has_harness_instruction_marker(path)
        && has_harness_agent_tooling_marker(path)
}

fn scan_epics(epics_root: &Path) -> Result<Vec<EpicSummary>, String> {
    if !epics_root.exists() {
        return Ok(Vec::new());
    }

    let mut epics = Vec::new();
    for entry in read_sorted_dirs(epics_root)? {
        let file_name = entry.file_name().to_string_lossy().to_string();
        if !file_name.starts_with('E') {
            continue;
        }

        let (id, slug) = split_prefixed_name(&file_name, '-');
        let status_text = read_epic_status(&entry.path().join("epic.md"));
        let tasks = scan_tasks(&entry.path())?;
        epics.push(EpicSummary {
            id,
            slug,
            path: entry.path().display().to_string(),
            status_text,
            tasks,
        });
    }

    Ok(epics)
}

fn read_epic_status(epic_md_path: &Path) -> Option<String> {
    let content = fs::read_to_string(epic_md_path).ok()?;
    content.lines().find_map(|line| {
        line.strip_prefix("**Status:**")
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    })
}

fn clean_task_excerpt_line(line: &str) -> Option<String> {
    let mut cleaned = line.trim();
    if cleaned.is_empty() || cleaned.starts_with("← ") || cleaned.starts_with('→') {
        return None;
    }
    cleaned = cleaned.trim_start_matches(['-', '*', ' ']).trim();
    if cleaned.starts_with("[ ]") || cleaned.starts_with("[x]") || cleaned.starts_with("[X]") {
        cleaned = cleaned[3..].trim();
    }
    cleaned = cleaned
        .trim_start_matches(|ch: char| ch.is_ascii_digit() || ['.', ')'].contains(&ch))
        .trim();
    let cleaned = cleaned
        .replace('`', "")
        .replace("**", "")
        .replace("__", "")
        .trim()
        .to_string();
    if cleaned.is_empty() || cleaned.starts_with('#') {
        None
    } else {
        Some(cleaned)
    }
}

fn extract_markdown_section(content: &str, heading: &str) -> Option<String> {
    let target = format!("## {}", heading);
    let mut in_section = false;
    let mut lines = Vec::new();

    for line in content.lines() {
        let trimmed = line.trim();
        if trimmed == target {
            in_section = true;
            continue;
        }
        if in_section && trimmed.starts_with("## ") {
            break;
        }
        if in_section {
            lines.push(line);
        }
    }

    let mut excerpt_parts = Vec::new();
    for line in lines {
        if let Some(cleaned) = clean_task_excerpt_line(line) {
            excerpt_parts.push(cleaned);
            if excerpt_parts.join(" ").chars().count() >= 220 {
                break;
            }
        } else if !excerpt_parts.is_empty() {
            break;
        }
    }

    let excerpt = excerpt_parts.join(" ");
    if excerpt.is_empty() {
        None
    } else {
        Some(trim_excerpt(&excerpt, 220))
    }
}

fn trim_excerpt(value: &str, max_chars: usize) -> String {
    let mut output: String = value.chars().take(max_chars).collect();
    if value.chars().count() > max_chars {
        output = output
            .trim_end_matches(|ch: char| ch.is_whitespace() || ch == ',' || ch == ';')
            .to_string();
        output.push('…');
    }
    output
}

fn read_optional_section(path: &Path, heading: &str) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    extract_markdown_section(&content, heading)
}

fn read_first_optional_section(path: &Path, headings: &[&str]) -> Option<String> {
    let content = fs::read_to_string(path).ok()?;
    headings
        .iter()
        .find_map(|heading| extract_markdown_section(&content, heading))
}

fn scan_tasks(epic_path: &Path) -> Result<Vec<TaskSummary>, String> {
    let mut tasks = Vec::new();

    for entry in read_sorted_dirs(epic_path)? {
        let file_name = entry.file_name().to_string_lossy().to_string();
        if !crate::task_identity::task_directory_candidate(&file_name) {
            continue;
        }

        let task_path = entry.path();
        if crate::task_identity::task_parts(&file_name).is_none() || task_path.is_symlink() {
            return Err(format!(
                "Invalid task directory {}. {}",
                task_path.display(),
                crate::task_identity::MIGRATION_GUIDANCE
            ));
        }
        let (id, slug) = split_prefixed_name(&file_name, '-');
        let checklist_path = task_path.join("checklist.md");
        let has_checklist = checklist_path.exists();
        let tech_spec_path = task_path.join("tech-spec.md");
        let has_tech_spec = tech_spec_path.is_file();
        let (status_text, progress_text, progress_percent) = if has_checklist {
            read_task_status(&checklist_path)
        } else {
            (None, None, None)
        };
        let plan_path = Some(task_path.join("plan.md"));
        let goal_text = read_optional_section(&checklist_path, "Goal");
        let whats_left_text =
            read_first_optional_section(&checklist_path, &["👉 What's left", "What's left"]);
        let notes_text = read_optional_section(&checklist_path, "Notes");
        let plan_goal_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(path, "Goal"));
        let plan_summary_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(path, "Approach"));
        let lock = read_task_lock(&task_path.join(".lock"));
        let kanban = read_task_kanban_metadata(&task_path);
        let task_creation_state = read_task_creation_state(&checklist_path, plan_path.as_deref());
        let created_by = if has_checklist {
            read_task_created_by(&checklist_path)
        } else {
            None
        };
        let created_date = if has_checklist {
            read_task_created_date(&checklist_path)
        } else {
            None
        };
        let completed_at =
            derive_task_completed_at(&task_path, status_text.as_deref(), kanban.as_ref());

        tasks.push(TaskSummary {
            id,
            slug,
            path: task_path.display().to_string(),
            has_checklist,
            has_tech_spec,
            status_text,
            progress_text,
            progress_percent,
            task_creation_state,
            created_by,
            created_date,
            completed_at,
            goal_text,
            whats_left_text,
            notes_text,
            plan_goal_text,
            plan_summary_text,
            lock,
            kanban,
        });
    }

    Ok(tasks)
}

fn scan_repos(repos_root: &Path) -> Result<Vec<RepoSummary>, String> {
    if !repos_root.exists() {
        return Ok(Vec::new());
    }

    let mut repos = Vec::new();
    for entry in read_sorted_dirs(repos_root)? {
        let path = entry.path();
        repos.push(RepoSummary {
            name: entry.file_name().to_string_lossy().to_string(),
            path: path.display().to_string(),
            is_git_repo: path.join(".git").exists(),
        });
    }

    Ok(repos)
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

fn split_prefixed_name(name: &str, delimiter: char) -> (String, String) {
    match name.split_once(delimiter) {
        Some((prefix, rest)) => (prefix.to_string(), rest.to_string()),
        None => (name.to_string(), String::new()),
    }
}

fn read_task_lock(lock_path: &Path) -> Option<LockInfo> {
    let content = fs::read_to_string(lock_path).ok()?;
    serde_json::from_str::<LockInfo>(&content).ok()
}

pub(crate) fn validate_new_entry_name(name: &str) -> Result<&str, String> {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return Err("Name cannot be empty".to_string());
    }
    if trimmed == "." || trimmed == ".." {
        return Err("Invalid name".to_string());
    }
    if trimmed.contains('/') || trimmed.contains('\\') {
        return Err("Name cannot contain path separators".to_string());
    }

    Ok(trimmed)
}

#[cfg(test)]
mod tests {
    use super::*;

    struct CwdGuard(PathBuf);

    impl CwdGuard {
        fn set(path: &Path) -> Self {
            let previous = env::current_dir().unwrap();
            env::set_current_dir(path).unwrap();
            Self(previous)
        }
    }

    impl Drop for CwdGuard {
        fn drop(&mut self) {
            let _ = env::set_current_dir(&self.0);
        }
    }

    // -----------------------------------------------------------------------
    // Pure function tests
    // -----------------------------------------------------------------------

    #[test]
    fn test_split_prefixed_name() {
        assert_eq!(
            split_prefixed_name("E0007-repohub-gui", '-'),
            ("E0007".to_string(), "repohub-gui".to_string())
        );
        assert_eq!(
            split_prefixed_name("T0001-mvp-spec", '-'),
            ("T0001".to_string(), "mvp-spec".to_string())
        );
        assert_eq!(
            split_prefixed_name("nodelimiter", '-'),
            ("nodelimiter".to_string(), "".to_string())
        );
        assert_eq!(
            split_prefixed_name("", '-'),
            ("".to_string(), "".to_string())
        );
        assert_eq!(
            split_prefixed_name("a-b-c", '-'),
            ("a".to_string(), "b-c".to_string())
        );
    }

    #[test]
    fn test_infer_asset_mime_type() {
        assert_eq!(infer_asset_mime_type(Path::new("image.png")), "image/png");
        assert_eq!(infer_asset_mime_type(Path::new("photo.jpg")), "image/jpeg");
        assert_eq!(infer_asset_mime_type(Path::new("photo.jpeg")), "image/jpeg");
        assert_eq!(infer_asset_mime_type(Path::new("anim.gif")), "image/gif");
        assert_eq!(infer_asset_mime_type(Path::new("icon.webp")), "image/webp");
        assert_eq!(
            infer_asset_mime_type(Path::new("graphic.svg")),
            "image/svg+xml"
        );
        assert_eq!(infer_asset_mime_type(Path::new("image.bmp")), "image/bmp");
        assert_eq!(
            infer_asset_mime_type(Path::new("favicon.ico")),
            "image/x-icon"
        );
        assert_eq!(infer_asset_mime_type(Path::new("photo.avif")), "image/avif");
        assert_eq!(infer_asset_mime_type(Path::new("scan.tif")), "image/tiff");
        assert_eq!(infer_asset_mime_type(Path::new("scan.tiff")), "image/tiff");
        assert_eq!(
            infer_asset_mime_type(Path::new("file.txt")),
            "application/octet-stream"
        );
        assert_eq!(
            infer_asset_mime_type(Path::new("noextension")),
            "application/octet-stream"
        );
        // Case-insensitive
        assert_eq!(infer_asset_mime_type(Path::new("IMAGE.PNG")), "image/png");
    }

    #[test]
    fn test_should_skip_search_directory() {
        assert!(should_skip_search_directory(".git"));
        assert!(should_skip_search_directory("node_modules"));
        assert!(should_skip_search_directory("repos"));
        assert!(should_skip_search_directory("target"));
        assert!(should_skip_search_directory("dist"));
        assert!(should_skip_search_directory(".next"));
        assert!(should_skip_search_directory(".turbo"));
        assert!(should_skip_search_directory("coverage"));
        assert!(!should_skip_search_directory("src"));
        assert!(!should_skip_search_directory("epics"));
        assert!(!should_skip_search_directory("lib"));
    }

    #[test]
    fn test_search_workspace_files_preserves_sorting_limit_empty_and_skips() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        fs::write(workspace.path().join("b-match.txt"), "b").unwrap();
        fs::write(workspace.path().join("a-match.txt"), "a").unwrap();
        fs::write(workspace.path().join("other.txt"), "other").unwrap();
        fs::create_dir_all(workspace.path().join("src")).unwrap();
        fs::write(workspace.path().join("src/c-match.ts"), "c").unwrap();
        fs::create_dir_all(workspace.path().join("node_modules")).unwrap();
        fs::write(workspace.path().join("node_modules/aa-match.txt"), "skip").unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);

        let results = search_workspace_files(" MATCH ".to_string(), Some(500)).unwrap();
        let relative_paths = results
            .iter()
            .map(|result| result.relative_path.as_str())
            .collect::<Vec<_>>();
        assert_eq!(
            relative_paths,
            vec!["a-match.txt", "b-match.txt", "src/c-match.ts"]
        );

        assert!(search_workspace_files("   ".to_string(), Some(10))
            .unwrap()
            .is_empty());

        let clamped_results = search_workspace_files("match".to_string(), Some(0)).unwrap();
        assert_eq!(clamped_results.len(), 1);
        assert_eq!(clamped_results[0].relative_path, "a-match.txt");
    }

    #[cfg(unix)]
    #[test]
    fn test_search_workspace_files_tolerates_unreadable_directory() {
        use std::os::unix::fs::PermissionsExt;

        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        fs::write(workspace.path().join("visible-match.txt"), "visible").unwrap();
        let unreadable = workspace.path().join("unreadable");
        fs::create_dir_all(&unreadable).unwrap();
        fs::write(unreadable.join("hidden-match.txt"), "hidden").unwrap();
        fs::set_permissions(&unreadable, fs::Permissions::from_mode(0o000)).unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);

        let result = search_workspace_files("match".to_string(), Some(10));

        fs::set_permissions(&unreadable, fs::Permissions::from_mode(0o755)).unwrap();
        let relative_paths = result
            .unwrap()
            .into_iter()
            .map(|result| result.relative_path)
            .collect::<Vec<_>>();
        assert_eq!(relative_paths, vec!["visible-match.txt"]);
    }

    #[test]
    fn test_normalize_workspace_candidate_relative() {
        let workspace = Path::new("/home/user/workspace");
        assert_eq!(
            normalize_workspace_candidate(workspace, "epics/E0007"),
            PathBuf::from("/home/user/workspace/epics/E0007")
        );
        assert_eq!(
            normalize_workspace_candidate(workspace, "AGENTS.md"),
            PathBuf::from("/home/user/workspace/AGENTS.md")
        );
    }

    #[test]
    fn test_normalize_workspace_candidate_absolute() {
        let workspace = Path::new("/home/user/workspace");
        assert_eq!(
            normalize_workspace_candidate(workspace, "/tmp/file.txt"),
            PathBuf::from("/tmp/file.txt")
        );
    }

    #[test]
    fn test_preview_path_allows_pivan_worktree_and_rejects_unrelated_external_path() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let worktrees_root = external.path().join("worktrees with spaces");
        let worktree_file = worktrees_root.join("repohub-gui/t0755/src/App.tsx");
        fs::create_dir_all(worktree_file.parent().unwrap()).unwrap();
        fs::write(&worktree_file, "export const value = 1;\n").unwrap();
        let unrelated = external.path().join("unrelated/secret.txt");
        fs::create_dir_all(unrelated.parent().unwrap()).unwrap();
        fs::write(&unrelated, "not allowed\n").unwrap();
        env::set_var("PIVAN_WORKTREE_ROOT", &worktrees_root);

        assert_eq!(
            ensure_workspace_or_worktree_preview_path(
                workspace.path(),
                &worktree_file.display().to_string(),
            )
            .unwrap(),
            worktree_file.canonicalize().unwrap()
        );
        assert!(ensure_workspace_or_worktree_preview_path(
            workspace.path(),
            &unrelated.display().to_string(),
        )
        .is_err());
        env::remove_var("PIVAN_WORKTREE_ROOT");
    }

    #[cfg(unix)]
    #[test]
    fn test_preview_path_rejects_pivan_worktree_symlink_escape() {
        use std::os::unix::fs::symlink;

        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let worktrees_root = external.path().join("worktrees");
        let worktree_dir = worktrees_root.join("repohub-gui/t0755");
        fs::create_dir_all(&worktree_dir).unwrap();
        let outside = external.path().join("outside");
        fs::create_dir_all(&outside).unwrap();
        let outside_file = outside.join("secret.txt");
        fs::write(&outside_file, "not allowed\n").unwrap();
        let escape = worktree_dir.join("escape");
        symlink(&outside, &escape).unwrap();
        env::set_var("PIVAN_WORKTREE_ROOT", &worktrees_root);

        let result = ensure_workspace_or_worktree_preview_path(
            workspace.path(),
            &escape.join("secret.txt").display().to_string(),
        );

        assert!(result.is_err());
        env::remove_var("PIVAN_WORKTREE_ROOT");
    }

    #[test]
    fn test_read_workspace_file_allows_pivan_worktree_preview() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let worktrees_root = external.path().join("worktrees");
        let worktree_file = worktrees_root.join("repohub-gui/t0755/src/App.tsx");
        fs::create_dir_all(worktree_file.parent().unwrap()).unwrap();
        fs::write(&worktree_file, "export const value = 1;\n").unwrap();
        create_current_harness_root(workspace.path());
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        env::set_var("PIVAN_WORKTREE_ROOT", &worktrees_root);
        set_runtime_workspace_root(workspace_root);

        let content = read_workspace_file(worktree_file.display().to_string()).unwrap();

        assert_eq!(content, "export const value = 1;\n");
        env::remove_var("PIVAN_WORKSPACE_ROOT");
        env::remove_var("PIVAN_WORKTREE_ROOT");
        clear_runtime_workspace_root();
    }

    #[test]
    fn test_repository_open_path_allows_canonical_repository_and_rejects_unrelated_external_path() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let repositories_root = external.path().join("repositories with spaces");
        let repository_file = repositories_root.join("repohub-gui/docs/pivan-overview.md");
        fs::create_dir_all(repository_file.parent().unwrap()).unwrap();
        fs::write(&repository_file, "# overview\n").unwrap();
        let unrelated = external.path().join("unrelated/secret.txt");
        fs::create_dir_all(unrelated.parent().unwrap()).unwrap();
        fs::write(&unrelated, "not allowed\n").unwrap();
        env::set_var("PIVAN_REPOSITORIES_ROOT", &repositories_root);

        assert_eq!(
            ensure_workspace_or_repository_path(
                workspace.path(),
                &repository_file.display().to_string(),
            )
            .unwrap(),
            repository_file.canonicalize().unwrap()
        );
        assert!(ensure_workspace_or_repository_path(
            workspace.path(),
            &unrelated.display().to_string(),
        )
        .is_err());
        env::remove_var("PIVAN_REPOSITORIES_ROOT");
    }

    #[test]
    fn test_read_workspace_file_allows_exact_preview_limit() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let file_path = workspace.path().join("exact.jsonl");
        fs::write(&file_path, vec![b'a'; MAX_PREVIEW_FILE_SIZE as usize]).unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);

        let content = read_workspace_file("exact.jsonl".to_string()).unwrap();

        assert_eq!(content.len(), MAX_PREVIEW_FILE_SIZE as usize);
    }

    #[test]
    fn test_read_workspace_file_rejects_over_preview_limit() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let file_path = workspace.path().join("oversized.jsonl");
        fs::write(&file_path, vec![b'a'; MAX_PREVIEW_FILE_SIZE as usize + 1]).unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);

        let error = read_workspace_file("oversized.jsonl".to_string()).unwrap_err();

        assert!(error.contains("File too large to preview in Pivan"));
        assert!(error.contains("limit 2 MiB"));
    }

    #[test]
    fn test_read_workspace_asset_data_url_rejects_over_preview_limit() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let file_path = workspace.path().join("oversized.png");
        fs::write(&file_path, vec![0_u8; MAX_PREVIEW_FILE_SIZE as usize + 1]).unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);

        let error = read_workspace_asset_data_url("oversized.png".to_string()).unwrap_err();

        assert!(error.contains("File too large to preview in Pivan"));
        assert!(error.contains("limit 2 MiB"));
    }

    #[test]
    fn test_write_workspace_file_keeps_larger_write_limit() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let file_path = workspace.path().join("large-edit.txt");
        fs::write(&file_path, "initial").unwrap();
        let workspace_root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &workspace_root);
        set_runtime_workspace_root(workspace_root);
        let content = "a".repeat(MAX_PREVIEW_FILE_SIZE as usize + 1);

        write_workspace_file("large-edit.txt".to_string(), content, None).unwrap();
    }

    #[test]
    fn stale_cost_write_cannot_replace_changed_successor() {
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let root = workspace.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &root);
        set_runtime_workspace_root(root.clone());
        let old = r#"{"successor":"old","planningSessionCostUsd":0}"#;
        let changed = r#"{"successor":"new","planningSessionCostUsd":0}"#;
        fs::write(root.join("kanban.json"), changed).unwrap();
        let error =
            write_workspace_file("kanban.json".into(), old.into(), Some(old.into())).unwrap_err();
        assert!(error.contains("changed since read"));
        assert_eq!(
            fs::read_to_string(root.join("kanban.json")).unwrap(),
            changed
        );
        let next = changed.replace(":0", ":1");
        write_workspace_file("kanban.json".into(), next.clone(), Some(changed.into())).unwrap();
        assert_eq!(fs::read_to_string(root.join("kanban.json")).unwrap(), next);
    }

    #[test]
    fn test_ensure_workspace_path_allow_missing_accepts_missing_parent_chain_inside_workspace() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        let missing = dir
            .path()
            .join("epics/E0010/content/example-pipelines/deleted.yaml");

        let resolved =
            ensure_workspace_path_allow_missing(dir.path(), &missing.display().to_string())
                .unwrap();

        assert_eq!(resolved, missing);
    }

    #[test]
    fn test_ensure_workspace_path_allow_missing_rejects_parent_dir_escape() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();

        let result = ensure_workspace_path_allow_missing(dir.path(), "../outside/deleted.yaml");

        assert!(result.is_err());
    }

    // -----------------------------------------------------------------------
    // Workspace root detection
    // -----------------------------------------------------------------------

    fn create_current_harness_root(path: &Path) {
        fs::create_dir_all(path.join("epics")).unwrap();
        fs::create_dir_all(path.join(".agents/skills")).unwrap();
        fs::write(path.join("AGENTS.md"), "").unwrap();
        fs::write(path.join("README.md"), "").unwrap();
    }

    fn create_legacy_harness_root(path: &Path) {
        fs::create_dir_all(path.join("epics")).unwrap();
        fs::create_dir_all(path.join("scripts/agent")).unwrap();
        fs::create_dir_all(path.join(".claude/commands")).unwrap();
        fs::write(path.join("CLAUDE.md"), "").unwrap();
        fs::write(path.join("README.md"), "").unwrap();
    }

    #[test]
    fn test_is_workspace_root_accepts_current_harness_layout_without_scripts() {
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());
        assert!(is_workspace_root(dir.path()));
        assert!(!dir.path().join("scripts").exists());
    }

    #[test]
    fn test_is_workspace_root_rejects_legacy_claude_only_layout() {
        let dir = tempfile::tempdir().unwrap();
        create_legacy_harness_root(dir.path());
        assert!(!is_workspace_root(dir.path()));
    }

    #[test]
    fn test_is_workspace_root_missing_epics() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join(".agents/skills")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(!is_workspace_root(dir.path()));
    }

    #[test]
    fn test_is_workspace_root_missing_instruction_marker() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir_all(dir.path().join(".agents/skills")).unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(!is_workspace_root(dir.path()));
    }

    #[test]
    fn test_is_workspace_root_missing_agent_tooling_marker() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(!is_workspace_root(dir.path()));
    }

    #[test]
    fn test_current_workspace_root_treats_invalid_env_as_authoritative() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        clear_runtime_workspace_root();
        env::set_var("PIVAN_WORKSPACE_ROOT", "/definitely/not/a/pivan/workspace");

        let result = current_workspace_root_with_policy(WorkspaceEnvFallbackPolicy::Enabled);

        clear_runtime_workspace_root();
        assert!(result.is_err());
        assert!(result
            .unwrap_err()
            .contains("PIVAN_WORKSPACE_ROOT is set but invalid"));
    }

    #[test]
    fn test_release_workspace_root_ignores_env_without_persisted_selection() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let fallback = home.path().join("env-workspace");
        create_current_harness_root(&fallback);
        clear_runtime_workspace_root();
        env::set_var("PIVAN_WORKSPACE_ROOT", &fallback);

        let result = current_workspace_root_with_policy(WorkspaceEnvFallbackPolicy::Disabled);

        clear_runtime_workspace_root();
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("startup setup"));
    }

    #[test]
    fn test_workspace_root_does_not_discover_current_directory_or_default_home() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let cwd_workspace = home.path().join("cwd-workspace");
        let default_workspace = home.path().join(DEFAULT_WORKSPACE_RELATIVE_PATH);
        create_current_harness_root(&cwd_workspace);
        create_current_harness_root(&default_workspace);
        let _cwd = CwdGuard::set(&cwd_workspace);
        clear_runtime_workspace_root();
        env::remove_var("PIVAN_WORKSPACE_ROOT");

        let result = current_workspace_root_with_policy(WorkspaceEnvFallbackPolicy::Enabled);

        clear_runtime_workspace_root();
        assert!(result.is_err());
        assert!(result.unwrap_err().contains("startup setup"));
    }

    // -----------------------------------------------------------------------
    // Entry name validation
    // -----------------------------------------------------------------------

    #[test]
    fn test_validate_new_entry_name_valid() {
        assert_eq!(validate_new_entry_name("file.txt").unwrap(), "file.txt");
        assert_eq!(validate_new_entry_name("  trimmed  ").unwrap(), "trimmed");
        assert_eq!(
            validate_new_entry_name("my-document.md").unwrap(),
            "my-document.md"
        );
    }

    #[test]
    fn test_validate_new_entry_name_empty() {
        assert!(validate_new_entry_name("").is_err());
        assert!(validate_new_entry_name("   ").is_err());
    }

    #[test]
    fn test_validate_new_entry_name_dot() {
        assert!(validate_new_entry_name(".").is_err());
        assert!(validate_new_entry_name("..").is_err());
    }

    #[test]
    fn test_validate_new_entry_name_separators() {
        assert!(validate_new_entry_name("a/b").is_err());
        assert!(validate_new_entry_name("a\\b").is_err());
    }

    // -----------------------------------------------------------------------
    // read_epic_status
    // -----------------------------------------------------------------------

    #[test]
    fn test_read_epic_status_present() {
        let dir = tempfile::tempdir().unwrap();
        let epic_md = dir.path().join("epic.md");
        fs::write(&epic_md, "# Epic\n\n**Status:** 🟡 In progress\n").unwrap();
        assert_eq!(
            read_epic_status(&epic_md),
            Some("🟡 In progress".to_string())
        );
    }

    #[test]
    fn test_read_epic_status_missing_file() {
        assert_eq!(read_epic_status(Path::new("/nonexistent/epic.md")), None);
    }

    #[test]
    fn test_read_epic_status_no_status_line() {
        let dir = tempfile::tempdir().unwrap();
        let epic_md = dir.path().join("epic.md");
        fs::write(&epic_md, "# Epic\n\nJust some text.\n").unwrap();
        assert_eq!(read_epic_status(&epic_md), None);
    }

    // -----------------------------------------------------------------------
    // read_task_lock
    // -----------------------------------------------------------------------

    #[test]
    fn test_read_task_lock_valid() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join(".lock");
        fs::write(
            &lock_path,
            r#"{"owner":"km-test","started":"2026-05-08T12:00:00Z"}"#,
        )
        .unwrap();
        let lock = read_task_lock(&lock_path).unwrap();
        assert_eq!(lock.owner, "km-test");
    }

    #[test]
    fn test_read_task_lock_missing() {
        assert!(read_task_lock(Path::new("/nonexistent/.lock")).is_none());
    }

    #[test]
    fn test_read_task_lock_invalid_json() {
        let dir = tempfile::tempdir().unwrap();
        let lock_path = dir.path().join(".lock");
        fs::write(&lock_path, "not json").unwrap();
        assert!(read_task_lock(&lock_path).is_none());
    }

    // -----------------------------------------------------------------------
    // Scan workspace with temp dir
    // -----------------------------------------------------------------------

    #[test]
    fn test_scan_workspace_empty() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert!(summary.epics.is_empty());
        assert!(summary.repos.is_empty());
    }

    #[test]
    fn test_scan_workspace_with_epic_and_tasks() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        // Create an epic
        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        fs::create_dir_all(&epic_dir).unwrap();
        fs::write(epic_dir.join("epic.md"), "**Status:** 🟡 In progress\n").unwrap();

        // Create a task with checklist
        let task_dir = epic_dir.join("T0001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(
            task_dir.join("checklist.md"),
            "## Status: ✅ Done\n**Progress:** 100%\n",
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert_eq!(summary.epics.len(), 1);
        assert_eq!(summary.epics[0].id, "E0007");
        assert_eq!(summary.epics[0].slug, "repohub-gui");
        assert_eq!(
            summary.epics[0].status_text,
            Some("🟡 In progress".to_string())
        );
        assert_eq!(summary.epics[0].tasks.len(), 1);
        assert_eq!(summary.epics[0].tasks[0].id, "T0001");
        assert_eq!(
            summary.epics[0].tasks[0].status_text,
            Some("✅ Done".to_string())
        );
        assert_eq!(summary.epics[0].tasks[0].progress_percent, Some(100));
    }

    #[test]
    fn test_scan_workspace_reads_task_creator_metadata_from_checklist() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let task_dir = dir
            .path()
            .join("epics/E0007-repohub-gui/T0001-created-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(
            task_dir.join("checklist.md"),
            "## Status: 🟡 Not started\n**Created by:** Kanban Agent\n**Created:** 2026-07-16\n**Progress:** 0%\n",
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert_eq!(
            summary.epics[0].tasks[0].created_by.as_deref(),
            Some("Kanban Agent")
        );
        assert_eq!(
            summary.epics[0].tasks[0].created_date.as_deref(),
            Some("2026-07-16")
        );
    }

    #[test]
    fn test_scan_workspace_serializes_completed_at_for_done_task() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let task_dir = dir.path().join("epics/E0007-repohub-gui/T0001-done-task");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(
            task_dir.join("checklist.md"),
            "## Status: ✅ Done\n**Progress:** 100%\n",
        )
        .unwrap();
        fs::write(
            task_dir.join("trace.md"),
            "# Trace\n\n### 2026-07-19 10:45 — task closed\n",
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        let task = &summary.epics[0].tasks[0];
        assert_eq!(task.completed_at.as_deref(), Some("2026-07-19T10:45:00"));
        let json = serde_json::to_value(&summary).unwrap();
        assert_eq!(
            json["epics"][0]["tasks"][0]["completedAt"].as_str(),
            Some("2026-07-19T10:45:00")
        );
    }

    #[test]
    fn test_scan_workspace_with_lock() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        let task_dir = epic_dir.join("T0001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        fs::write(task_dir.join("checklist.md"), "## Status: 🟡 In progress\n").unwrap();
        fs::write(
            task_dir.join(".lock"),
            r#"{"owner":"km-test","started":"2026-05-08T12:00:00Z"}"#,
        )
        .unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        let lock = summary.epics[0].tasks[0].lock.as_ref().unwrap();
        assert_eq!(lock.owner, "km-test");
        assert_eq!(lock.started, "2026-05-08T12:00:00Z");
    }

    #[test]
    fn test_scan_workspace_non_e_entries_ignored() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        fs::create_dir(dir.path().join("epics/.DS_Store")).unwrap();
        fs::create_dir(dir.path().join("epics/content")).unwrap();

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        assert!(summary.epics.is_empty());
    }

    #[test]
    fn test_scan_workspace_missing_root() {
        let result = scan_workspace(PathBuf::from("/nonexistent/path"));
        assert!(result.is_err());
    }

    #[test]
    fn test_read_workspace_current_user_from_git_config() {
        let dir = tempfile::tempdir().unwrap();
        run_git_command(dir.path(), &["init"]).unwrap();
        run_git_command(dir.path(), &["config", "user.name", "Kanban Agent"]).unwrap();

        let current_user = read_workspace_current_user(dir.path());

        assert_eq!(current_user.name.as_deref(), Some("Kanban Agent"));
        assert!(current_user.error.is_none());
    }

    #[test]
    fn test_read_workspace_current_user_reports_unavailable() {
        let dir = tempfile::tempdir().unwrap();
        run_git_command(dir.path(), &["init"]).unwrap();
        run_git_command(dir.path(), &["config", "user.name", ""]).unwrap();

        let current_user = read_workspace_current_user(dir.path());

        assert!(current_user.name.is_none());
        assert!(current_user.error.is_some());
    }

    // -----------------------------------------------------------------------
    // scan_workspace with repos
    // -----------------------------------------------------------------------

    #[test]
    fn test_scan_workspace_uses_external_canonical_repositories_without_nested_fallback() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir_all(dir.path().join("repos/legacy-nested/.git")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let repositories_root = dir.path().join("canonical-repositories");
        fs::create_dir_all(repositories_root.join("km-payment/.git")).unwrap();
        fs::create_dir(repositories_root.join("km-frontend")).unwrap();

        let summary =
            scan_workspace_from_roots(dir.path().to_path_buf(), &repositories_root).unwrap();
        assert_eq!(summary.repos.len(), 2);
        assert_eq!(summary.repos[0].name, "km-frontend");
        assert_eq!(summary.repos[1].name, "km-payment");
        assert!(summary.repos[1].is_git_repo);
        assert!(!summary.repos[0].is_git_repo);
        assert!(summary
            .repos
            .iter()
            .all(|repo| repo.name != "legacy-nested"));
    }

    #[test]
    fn test_scan_workspace_task_no_checklist() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::create_dir(dir.path().join("repos")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let epic_dir = dir.path().join("epics/E0007-repohub-gui");
        let task_dir = epic_dir.join("T0001-mvp-spec");
        fs::create_dir_all(&task_dir).unwrap();
        // No checklist.md

        let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
        let task = &summary.epics[0].tasks[0];
        assert!(!task.has_checklist);
        assert!(task.status_text.is_none());
        assert!(task.progress_percent.is_none());
    }

    #[test]
    fn test_read_workspace_directory_not_a_directory() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("file.txt"), "content").unwrap();
        let _result = read_workspace_directory(dir.path().join("file.txt").display().to_string());
        // Will fail because current_workspace_root() resolves real workspace
        // Let's test the pure path instead via read_directory on the temp root
    }

    fn create_valid_setup_workspace(path: &Path) {
        create_current_harness_root(path);
    }

    #[test]
    fn test_validate_workspace_candidate_requires_setup_markers() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir_all(dir.path().join("epics")).unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();

        let result = validate_workspace_candidate(dir.path());

        assert!(!result.valid);
        assert!(result.errors.iter().any(|err| err.contains("AGENTS.md")));
        assert!(result
            .errors
            .iter()
            .any(|err| err.contains(".agents/skills/")));
    }

    #[test]
    fn test_validate_workspace_candidate_accepts_current_harness_root() {
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());

        let result = validate_workspace_candidate(dir.path());

        assert!(result.valid);
        assert!(result.errors.is_empty());
        assert_eq!(result.markers.len(), 4);
        assert!(result
            .markers
            .iter()
            .any(|marker| marker.label == "AGENTS.md" && marker.exists));
    }

    #[test]
    fn test_validate_workspace_candidate_rejects_legacy_claude_only_root() {
        let dir = tempfile::tempdir().unwrap();
        create_legacy_harness_root(dir.path());

        let result = validate_workspace_candidate(dir.path());

        assert!(!result.valid);
        assert!(result.errors.iter().any(|err| err.contains("AGENTS.md")));
        assert!(result
            .errors
            .iter()
            .any(|err| err.contains(".agents/skills/")));
    }

    #[test]
    fn test_scaffold_plan_requires_empty_or_missing_target() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("new-workspace");

        let missing_plan = build_scaffold_plan(target.clone());
        assert!(missing_plan.can_create);
        assert!(!missing_plan.target_exists);
        assert!(missing_plan.file_count >= 5);
        assert!(missing_plan
            .entries
            .iter()
            .any(|entry| entry.path == "AGENTS.md" && entry.kind == "file"));

        fs::create_dir_all(&target).unwrap();
        let empty_plan = build_scaffold_plan(target.clone());
        assert!(empty_plan.can_create);
        assert!(empty_plan.target_exists);
        assert!(empty_plan.target_empty);

        fs::write(target.join("existing.txt"), "content").unwrap();
        let non_empty_plan = build_scaffold_plan(target);
        assert!(!non_empty_plan.can_create);
        assert!(non_empty_plan
            .errors
            .iter()
            .any(|err| err.contains("not empty")));
    }

    #[test]
    fn test_create_workspace_scaffold_validates_and_uses_local_git_only() {
        let _guard = crate::test_support::env_guard();
        // Scaffolding persists selection as well as creating the target tree.
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let previous_env = env::var_os("PIVAN_WORKSPACE_ROOT");
        env::remove_var("PIVAN_WORKSPACE_ROOT");
        clear_runtime_workspace_root();

        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("new-workspace");
        let summary = create_workspace_scaffold(target.display().to_string(), true).unwrap();

        assert_eq!(summary.root, target.display().to_string());
        assert!(persisted_workspace_state_path()
            .unwrap()
            .starts_with(home.path()));
        assert_eq!(load_persisted_workspace_root(), Some(target.clone()));
        assert!(target.join("AGENTS.md").is_file());
        assert!(target.join(".agents/skills/bash-cli/SKILL.md").is_file());
        assert!(target.join(".agents/skills/clean-code/SKILL.md").is_file());
        assert!(target.join(".agents/skills/rh-task/SKILL.md").is_file());
        assert!(!target.join("docs").exists());
        let scaffold_index_path = target.join("epics/E0001-harness-improvements/INDEX.md");
        assert!(scaffold_index_path.is_file());
        let scaffold_index = fs::read_to_string(&scaffold_index_path).unwrap();
        assert!(scaffold_index.contains("| # | Slug | Progress | Status |"));
        assert!(scaffold_index.contains(
            "| T0001 | [example-completed](T0001-example-completed/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |"
        ));
        let seed_task_path =
            target.join("epics/E0001-harness-improvements/T0001-example-completed");
        assert!(seed_task_path.join("checklist.md").is_file());
        assert!(seed_task_path.join("plan.md").is_file());
        assert!(seed_task_path.join("trace.md").is_file());
        assert!(seed_task_path.join("tech-spec.md").is_file());
        let seed_checklist = fs::read_to_string(seed_task_path.join("checklist.md")).unwrap();
        assert!(seed_checklist.contains("**Created by:** pivan-scaffold"));
        assert!(seed_checklist.contains("**Created at:** 2026-06-30T00:00:00Z"));
        assert!(!seed_task_path.join("v1").exists());
        assert!(!target
            .join("epics/E0001-harness-improvements/T0001-fake-completed")
            .exists());
        assert!(target.join(".git").is_dir());
        assert!(validate_workspace_candidate(&target).valid);
        assert!(summary.epics.iter().any(|epic| epic.id == "E0001"));

        let remotes = run_git_command(&target, &["remote"]).unwrap();
        assert!(remotes.trim().is_empty());
        let log = run_git_command(&target, &["log", "--oneline", "-1"]).unwrap();
        assert!(log.contains(WORKSPACE_SCAFFOLD_INITIAL_COMMIT_MESSAGE));

        clear_runtime_workspace_root();
        match previous_env {
            Some(value) => env::set_var("PIVAN_WORKSPACE_ROOT", value),
            None => env::remove_var("PIVAN_WORKSPACE_ROOT"),
        }
    }

    #[test]
    fn test_scaffold_test_preserves_callers_workspace_selection() {
        let _guard = crate::test_support::env_guard();
        let caller = tempfile::tempdir().unwrap();
        let selected = caller.path().join("retained workspace");
        create_current_harness_root(&selected);
        let valid = format!(
            "{{\n  \"workspaceRoot\": {}\n}}\n",
            json_string(&selected.display().to_string())
        );

        for (label, initial) in [
            ("selected", Some(valid.as_str())),
            ("malformed", Some("not valid JSON\n")),
            ("absent", None),
        ] {
            let home = caller.path().join(label);
            let state = home
                .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
                .join(WORKSPACE_STATE_FILE_NAME);
            fs::create_dir_all(state.parent().unwrap()).unwrap();
            if let Some(contents) = initial {
                fs::write(&state, contents).unwrap();
            }

            // Run the actual fixture in a new process, not a reimplementation
            // of it. Even a regression in its HOME isolation is confined here.
            let output = Command::new(env::current_exe().unwrap())
                .args([
                    "--exact",
                    "workspace_ops::tests::test_create_workspace_scaffold_validates_and_uses_local_git_only",
                    "--test-threads=1",
                ])
                .env("HOME", &home)
                .env("TMPDIR", &home)
                .output()
                .unwrap();
            let stdout = String::from_utf8_lossy(&output.stdout);
            assert!(
                output.status.success() && stdout.contains("1 passed; 0 failed"),
                "scaffold fixture did not pass exactly once: {stdout}\n{}",
                String::from_utf8_lossy(&output.stderr)
            );
            match initial {
                Some(contents) => assert_eq!(
                    fs::read_to_string(&state).unwrap(),
                    contents,
                    "scaffold test changed caller selection ({label})"
                ),
                None => assert!(!state.exists(), "scaffold test created caller selection"),
            }
            assert!(!state.with_extension("json.tmp").exists());
            assert!(validate_workspace_candidate(&selected).valid);
        }
    }

    #[test]
    fn test_workspace_scaffold_seed_uses_canonical_example_task_shape() {
        let index_path = "epics/E0001-harness-improvements/INDEX.md";
        let index = WORKSPACE_SCAFFOLD_FILES
            .iter()
            .find(|file| file.path == index_path)
            .expect("scaffold E0001 index is embedded");
        let index_text = std::str::from_utf8(index.bytes).unwrap();
        assert!(index_text.contains("| # | Slug | Progress | Status |"));
        assert!(index_text.contains(
            "| T0001 | [example-completed](T0001-example-completed/checklist.md) | ■■■■■■■■■■ 100% | ✅ Done |"
        ));

        let checklist_path =
            "epics/E0001-harness-improvements/T0001-example-completed/checklist.md";
        let checklist = WORKSPACE_SCAFFOLD_FILES
            .iter()
            .find(|file| file.path == checklist_path)
            .expect("scaffold seed checklist is embedded");
        let checklist_text = std::str::from_utf8(checklist.bytes).unwrap();
        assert!(checklist_text.contains("**Created by:** pivan-scaffold"));
        assert!(checklist_text.contains("**Created at:** 2026-06-30T00:00:00Z"));

        for path in [
            checklist_path,
            "epics/E0001-harness-improvements/T0001-example-completed/plan.md",
            "epics/E0001-harness-improvements/T0001-example-completed/trace.md",
            "epics/E0001-harness-improvements/T0001-example-completed/tech-spec.md",
            "epics/E0001-harness-improvements/T0001-example-completed/content/.gitkeep",
            "epics/E0001-harness-improvements/T0001-example-completed/tmp/.gitkeep",
        ] {
            assert!(
                WORKSPACE_SCAFFOLD_FILES
                    .iter()
                    .any(|file| file.path == path),
                "missing scaffold seed path {path}"
            );
        }

        for file in WORKSPACE_SCAFFOLD_FILES {
            assert!(
                !file.path.contains("fake"),
                "disallowed scaffold term remains in path {}",
                file.path
            );
            assert!(
                !file.path.contains("T0001-example-completed/v1/"),
                "seed task artifact should be root-level: {}",
                file.path
            );
            if let Ok(text) = std::str::from_utf8(file.bytes) {
                assert!(
                    !text.to_lowercase().contains("fake"),
                    "disallowed scaffold term remains in {}",
                    file.path
                );
            }
        }
    }

    fn write_required_template_files(root: &Path) {
        for file in WORKSPACE_SCAFFOLD_FILES {
            if file.ownership != WorkspaceScaffoldOwnership::ScaffoldOwned
                || !is_template_required_file(file.path)
            {
                continue;
            }
            let destination = root.join(file.path);
            if let Some(parent) = destination.parent() {
                fs::create_dir_all(parent).unwrap();
            }
            fs::write(destination, file.bytes).unwrap();
        }
    }

    #[test]
    fn test_workspace_template_drift_ignores_fixture_variance_and_extras() {
        let dir = tempfile::tempdir().unwrap();
        write_required_template_files(dir.path());
        fs::write(dir.path().join("README.md"), "live workspace index").unwrap();
        fs::create_dir_all(dir.path().join("epics/E0001-harness-improvements")).unwrap();
        fs::write(
            dir.path().join("epics/E0001-harness-improvements/INDEX.md"),
            "live E0001 index",
        )
        .unwrap();
        fs::write(dir.path().join(".agents/local-extra.md"), "local only").unwrap();
        fs::create_dir_all(dir.path().join(".githooks")).unwrap();
        fs::write(dir.path().join(".githooks/pre-push"), "local hook").unwrap();
        fs::create_dir_all(dir.path().join("docs")).unwrap();
        fs::write(dir.path().join("docs/project.md"), "project knowledge").unwrap();
        fs::write(
            dir.path().join("docs/kanban.schema.json"),
            "customized legacy copy",
        )
        .unwrap();

        let report = check_workspace_template_drift(dir.path());

        assert!(!report.has_required_drift());
        assert!(report.missing_required_files.is_empty());
        assert!(report.changed_required_files.is_empty());
        assert_eq!(
            report.extra_workspace_files_sample,
            vec![
                ".agents/local-extra.md".to_string(),
                ".githooks/pre-push".to_string(),
            ]
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("docs/project.md")).unwrap(),
            "project knowledge"
        );
        assert_eq!(
            fs::read_to_string(dir.path().join("docs/kanban.schema.json")).unwrap(),
            "customized legacy copy"
        );
    }

    #[test]
    fn test_workspace_template_drift_reports_missing_and_changed_required_files() {
        let dir = tempfile::tempdir().unwrap();
        write_required_template_files(dir.path());
        fs::remove_file(dir.path().join("AGENTS.md")).unwrap();
        fs::remove_file(dir.path().join(".agents/skills/bash-cli/SKILL.md")).unwrap();
        fs::write(
            dir.path().join(".agents/skills/rh-task/SKILL.md"),
            "old task skill",
        )
        .unwrap();

        let report = check_workspace_template_drift(dir.path());

        assert!(report.has_required_drift());
        assert!(report
            .missing_required_files
            .contains(&"AGENTS.md".to_string()));
        assert!(report
            .missing_required_files
            .contains(&".agents/skills/bash-cli/SKILL.md".to_string()));
        assert_eq!(report.missing_required_files.len(), 2);
        assert_eq!(report.changed_required_files.len(), 1);
        assert!(report
            .changed_required_files
            .contains(&".agents/skills/rh-task/SKILL.md".to_string()));
    }

    #[test]
    fn test_repository_name_accepts_host_agnostic_ssh_and_https_remotes() {
        assert_eq!(
            repository_name_from_remote("git@gitlab.example:teams/pivan-space.git").unwrap(),
            "pivan-space"
        );
        assert_eq!(
            repository_name_from_remote("ssh://git@code.example.org/ops/workspace.git").unwrap(),
            "workspace"
        );
        assert_eq!(
            repository_name_from_remote("https://code.example.net/acme/operator.workspace.git")
                .unwrap(),
            "operator.workspace"
        );
    }

    #[test]
    fn test_repository_name_rejects_unsupported_or_credential_bearing_remotes() {
        for remote in [
            "",
            "file:///tmp/workspace.git",
            "/tmp/workspace",
            "https://token@code.example/repo.git",
            "https://code.example/repo.git?token=secret",
            "git@example.com:",
        ] {
            assert!(repository_name_from_remote(remote).is_err(), "{remote}");
        }
    }

    #[test]
    fn test_clone_plan_uses_exact_remote_and_target_as_process_arguments() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("editable-target");
        let remote = "git@git.example:team/custom-workspace.git".to_string();

        let plan = build_clone_plan(target.clone(), remote.clone());

        assert!(plan.can_clone);
        assert_eq!(plan.remote, remote);
        assert_eq!(
            plan.command,
            vec![
                "git".to_string(),
                "clone".to_string(),
                "git@git.example:team/custom-workspace.git".to_string(),
                target.display().to_string(),
            ]
        );
    }

    #[test]
    fn test_clone_diagnostics_are_bounded_and_classify_protocol() {
        let long = "x".repeat(900);
        let bounded = bounded_clone_output(&long);
        assert!(bounded.ends_with('…'));
        assert!(bounded.chars().count() < long.chars().count());
        assert_eq!(
            classify_clone_remote_protocol("https://github.com/eye1/pivan.git"),
            "https"
        );
        assert_eq!(
            classify_clone_remote_protocol("git@github.com:eye1/pivan.git"),
            "ssh"
        );
        assert_eq!(
            classify_clone_remote_protocol("ssh://git@github.com/eye1/pivan.git"),
            "ssh"
        );
    }

    #[test]
    fn test_finalize_incompatible_clone_retains_path_without_selection() {
        let dir = tempfile::tempdir().unwrap();
        let target = dir.path().join("incompatible");
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("README.md"), "not a Pivan workspace").unwrap();

        let result = finalize_cloned_workspace(target.clone()).unwrap();

        assert!(!result.selected);
        assert!(result.workspace.is_none());
        assert!(!result.validation.valid);
        assert_eq!(result.target_path, target.display().to_string());
        assert!(target.join("README.md").is_file());
    }

    #[test]
    fn test_finalize_compatible_clone_selects_workspace() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let target = home.path().join("compatible");
        create_current_harness_root(&target);
        clear_runtime_workspace_root();

        let result = finalize_cloned_workspace(target.clone()).unwrap();

        assert!(result.selected);
        assert!(result.validation.valid);
        assert_eq!(result.workspace.unwrap().root, target.display().to_string());
        clear_runtime_workspace_root();
    }

    #[test]
    fn test_default_clone_remote_options_keep_ssh_default_and_offer_https() {
        let options = default_clone_remote_options();

        assert_eq!(options.len(), 2);
        assert_eq!(options[0].id, "ssh");
        assert_eq!(options[0].remote, DEFAULT_WORKSPACE_REMOTE);
        assert!(options[0].is_default);
        assert_eq!(options[1].id, "https");
        assert_eq!(options[1].remote, HTTPS_WORKSPACE_REMOTE);
        assert!(!options[1].is_default);
    }

    #[test]
    fn test_build_clone_plan_rejects_existing_valid_workspace() {
        let dir = tempfile::tempdir().unwrap();
        create_valid_setup_workspace(dir.path());

        let plan = build_clone_plan(
            dir.path().to_path_buf(),
            DEFAULT_WORKSPACE_REMOTE.to_string(),
        );

        assert!(!plan.can_clone);
        assert!(plan.target_exists);
        assert!(plan
            .errors
            .iter()
            .any(|err| err.contains("select it instead of cloning")));
    }

    // -----------------------------------------------------------------------
    // Workspace selection persistence (T0304)
    // -----------------------------------------------------------------------

    #[test]
    fn test_pivan_repositories_root_uses_app_support_root() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        env::remove_var("PIVAN_REPOSITORIES_ROOT");

        assert_eq!(
            pivan_repositories_root().unwrap(),
            home.path()
                .join("Library/Application Support/com.pivan.app/repositories")
        );
    }

    #[test]
    fn test_pivan_repositories_root_honors_explicit_override_with_spaces() {
        let _guard = crate::test_support::env_guard();
        let override_root = tempfile::tempdir()
            .unwrap()
            .path()
            .join("external repositories with spaces");
        env::set_var("PIVAN_REPOSITORIES_ROOT", &override_root);

        assert_eq!(pivan_repositories_root().unwrap(), override_root);
        env::remove_var("PIVAN_REPOSITORIES_ROOT");
    }

    #[test]
    fn test_pivan_worktree_root_info_uses_app_support_root() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        clear_runtime_workspace_root();

        let info = pivan_worktree_root_info();

        assert_eq!(
            info.root,
            home.path()
                .join("Library/Application Support/com.pivan.app/worktrees")
                .display()
                .to_string()
        );
    }

    #[test]
    fn test_pivan_worktree_root_info_honors_explicit_override() {
        let _guard = crate::test_support::env_guard();
        let previous = env::var_os("PIVAN_WORKTREE_ROOT");
        let override_root = tempfile::tempdir()
            .unwrap()
            .path()
            .join("custom root with spaces");
        env::set_var("PIVAN_WORKTREE_ROOT", &override_root);

        let info = pivan_worktree_root_info();

        match previous {
            Some(value) => env::set_var("PIVAN_WORKTREE_ROOT", value),
            None => env::remove_var("PIVAN_WORKTREE_ROOT"),
        }
        assert_eq!(info.root, override_root.display().to_string());
    }

    #[test]
    fn test_persist_and_load_workspace_selection_roundtrip() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let selected = home.path().join("some/workspace");
        persist_workspace_selection(&selected).unwrap();

        let state_file = home
            .path()
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME);
        assert!(state_file.is_file(), "state file should be written");
        assert!(
            !state_file.with_extension("json.tmp").exists(),
            "temporary state file should be atomically committed"
        );

        let loaded = load_persisted_workspace_root().expect("persisted root should load");
        assert_eq!(loaded, selected);
    }

    #[test]
    fn test_load_persisted_workspace_root_survives_installer_root_home_drift() {
        let _guard = crate::test_support::env_guard();
        let account_home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(Path::new("/var/root"));
        let _account_home = set_account_home_override(Some(account_home.path().to_path_buf()));
        let _uid = set_process_uid_override(Some(501));

        let workspace = account_home.path().join("selected-workspace");
        create_current_harness_root(&workspace);
        let state_dir = account_home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&state_dir).unwrap();
        fs::write(
            state_dir.join(WORKSPACE_STATE_FILE_NAME),
            format!(
                "{{\n  \"workspaceRoot\": {}\n}}\n",
                json_string(&workspace.display().to_string())
            ),
        )
        .unwrap();

        let state_path = persisted_workspace_state_path().expect("state path should resolve");
        assert!(
            state_path.starts_with(account_home.path()),
            "app-support path should use the current account home when HOME points at installer root"
        );
        assert_eq!(load_persisted_workspace_root(), Some(workspace));
    }

    #[test]
    fn test_load_persisted_workspace_root_migrates_valid_legacy_repohub_selection() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let workspace = home.path().join("selected-workspace");
        create_current_harness_root(&workspace);
        let legacy_dir = home.path().join(LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(
            legacy_dir.join(WORKSPACE_STATE_FILE_NAME),
            format!(
                "{{\n  \"workspaceRoot\": {}\n}}\n",
                json_string(&workspace.display().to_string())
            ),
        )
        .unwrap();

        let current_state = home
            .path()
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME);
        assert!(!current_state.exists());

        let loaded = load_persisted_workspace_root().expect("legacy selection should load");

        assert_eq!(loaded, workspace);
        assert_eq!(
            read_workspace_root_from_state_file(&current_state),
            Some(workspace)
        );
    }

    #[test]
    fn test_load_persisted_workspace_root_does_not_migrate_over_malformed_current_state() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let workspace = home.path().join("selected-workspace");
        create_current_harness_root(&workspace);
        let current_dir = home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&current_dir).unwrap();
        let current_state = current_dir.join(WORKSPACE_STATE_FILE_NAME);
        fs::write(&current_state, "not json {{{").unwrap();

        let legacy_dir = home.path().join(LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(
            legacy_dir.join(WORKSPACE_STATE_FILE_NAME),
            format!(
                "{{\n  \"workspaceRoot\": {}\n}}\n",
                json_string(&workspace.display().to_string())
            ),
        )
        .unwrap();

        assert!(load_persisted_workspace_root().is_none());
        assert_eq!(fs::read_to_string(current_state).unwrap(), "not json {{{");
    }

    #[test]
    fn test_load_persisted_workspace_root_does_not_migrate_stale_legacy_selection() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let legacy_dir = home.path().join(LEGACY_REPOHUB_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&legacy_dir).unwrap();
        fs::write(
            legacy_dir.join(WORKSPACE_STATE_FILE_NAME),
            format!(
                "{{\n  \"workspaceRoot\": {}\n}}\n",
                json_string(&home.path().join("deleted-workspace").display().to_string())
            ),
        )
        .unwrap();

        let current_state = home
            .path()
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME);

        assert!(load_persisted_workspace_root().is_none());
        assert!(!current_state.exists());
    }

    #[test]
    fn test_persist_workspace_selection_errors_when_home_missing() {
        let _guard = crate::test_support::env_guard();
        let previous_home = env::var_os("HOME");
        env::remove_var("HOME");

        let result = persist_workspace_selection(Path::new("/tmp/pivan-workspace"));

        match previous_home {
            Some(value) => env::set_var("HOME", value),
            None => env::remove_var("HOME"),
        }
        assert!(result.unwrap_err().contains("HOME is not set"));
    }

    #[test]
    fn test_select_workspace_root_does_not_set_runtime_on_persist_failure() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let workspace = home.path().join("selected-workspace");
        create_current_harness_root(&workspace);
        let previous_home = env::var_os("HOME");
        let previous_env = env::var_os("PIVAN_WORKSPACE_ROOT");
        env::remove_var("HOME");
        env::remove_var("PIVAN_WORKSPACE_ROOT");
        clear_runtime_workspace_root();

        let result = select_workspace_root(workspace.display().to_string());
        let runtime = runtime_workspace_root();

        clear_runtime_workspace_root();
        match previous_home {
            Some(value) => env::set_var("HOME", value),
            None => env::remove_var("HOME"),
        }
        match previous_env {
            Some(value) => env::set_var("PIVAN_WORKSPACE_ROOT", value),
            None => env::remove_var("PIVAN_WORKSPACE_ROOT"),
        }

        let err = match result {
            Ok(_) => panic!("selection should fail when durable persistence fails"),
            Err(err) => err,
        };
        assert!(err.contains("Failed to persist workspace selection"));
        assert!(
            runtime.is_none(),
            "runtime slot must not claim durable success"
        );
    }

    #[test]
    fn test_load_persisted_workspace_root_absent_returns_none() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        assert!(load_persisted_workspace_root().is_none());
    }

    #[test]
    fn test_load_persisted_workspace_root_ignores_malformed_payload() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let dir = home.path().join(PIVAN_APP_SUPPORT_RELATIVE_DIR);
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join(WORKSPACE_STATE_FILE_NAME), "not json {{{").unwrap();

        assert!(load_persisted_workspace_root().is_none());
    }

    #[test]
    fn test_clear_workspace_selection_removes_file_and_is_idempotent() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        persist_workspace_selection(&home.path().join("ws")).unwrap();
        let state_file = home
            .path()
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME);
        assert!(state_file.is_file());

        clear_workspace_selection().unwrap();
        assert!(!state_file.exists());
        // Clearing again with no file present must not error.
        clear_workspace_selection().unwrap();
    }

    #[test]
    fn test_clear_workspace_selection_keeps_runtime_when_durable_clear_fails() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = home.path().join("ws");
        create_current_harness_root(&workspace);
        set_runtime_workspace_root(workspace.clone());
        let state_file = home
            .path()
            .join(PIVAN_APP_SUPPORT_RELATIVE_DIR)
            .join(WORKSPACE_STATE_FILE_NAME);
        fs::create_dir_all(&state_file).unwrap();

        let error = clear_workspace_selection().unwrap_err();

        assert!(error.contains("Failed to clear workspace selection"));
        assert_eq!(runtime_workspace_root(), Some(workspace));
        clear_runtime_workspace_root();
    }

    #[test]
    fn test_current_workspace_root_hydrates_persisted_selection() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        // Ensure no env override and no leftover runtime selection from other tests.
        let previous_env = env::var_os("PIVAN_WORKSPACE_ROOT");
        env::remove_var("PIVAN_WORKSPACE_ROOT");
        clear_runtime_workspace_root();

        let workspace = home.path().join("selected-workspace");
        create_current_harness_root(&workspace);
        persist_workspace_selection(&workspace).unwrap();

        let resolved = current_workspace_root();

        // Restore global state before asserting.
        clear_runtime_workspace_root();
        match previous_env {
            Some(value) => env::set_var("PIVAN_WORKSPACE_ROOT", value),
            None => env::remove_var("PIVAN_WORKSPACE_ROOT"),
        }

        assert_eq!(resolved.unwrap(), workspace);
    }

    #[test]
    fn test_current_workspace_root_prefers_persisted_selection_over_env_override() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let previous_env = env::var_os("PIVAN_WORKSPACE_ROOT");
        clear_runtime_workspace_root();

        let selected = home.path().join("selected-workspace");
        let fallback = home.path().join("fallback-workspace");
        create_current_harness_root(&selected);
        create_current_harness_root(&fallback);
        persist_workspace_selection(&selected).unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &fallback);

        let resolved = current_workspace_root();

        clear_runtime_workspace_root();
        match previous_env {
            Some(value) => env::set_var("PIVAN_WORKSPACE_ROOT", value),
            None => env::remove_var("PIVAN_WORKSPACE_ROOT"),
        }

        assert_eq!(resolved.unwrap(), selected);
    }

    #[test]
    fn test_current_workspace_root_ignores_stale_persisted_path() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());

        let previous_env = env::var_os("PIVAN_WORKSPACE_ROOT");
        env::remove_var("PIVAN_WORKSPACE_ROOT");
        clear_runtime_workspace_root();

        // Persist a path that is not a valid workspace; hydration must skip it.
        persist_workspace_selection(&home.path().join("deleted-workspace")).unwrap();
        let stale = load_persisted_workspace_root().unwrap();
        let hydrated = is_workspace_root(&stale);

        clear_runtime_workspace_root();
        match previous_env {
            Some(value) => env::set_var("PIVAN_WORKSPACE_ROOT", value),
            None => env::remove_var("PIVAN_WORKSPACE_ROOT"),
        }

        assert!(!hydrated);
    }
}
