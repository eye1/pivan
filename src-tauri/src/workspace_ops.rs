mod adapters;
pub(crate) mod storage_change;
pub(crate) use storage_change::{begin_storage_change, remove_storage_entry};
pub(crate) mod external_fallback;
pub(crate) mod log_tail;
mod screenshots;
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
use pivan_domain::workspace::lifecycle::{
    bounded_clone_output, classify_clone_remote_protocol, clone_command, WorkspaceClonePlan,
    WorkspaceCloneRemoteOption, WorkspaceCloneResult, WorkspaceMarkerStatus, WorkspaceScaffoldPlan,
    WorkspaceScaffoldPreviewEntry, WorkspaceValidationResult, DEFAULT_WORKSPACE_RELATIVE_PATH,
    DEFAULT_WORKSPACE_REMOTE, HTTPS_WORKSPACE_REMOTE,
};
use serde::Serialize;
use std::env;
#[cfg(all(unix, not(test)))]
use std::ffi::CStr;
use std::fs::{self, OpenOptions};
use std::io::{Read, Write};
use std::path::{Component, Path, PathBuf};
use std::sync::{Mutex, OnceLock};

use pivan_domain::workspace::files::{FileSearchResult, FileTreeEntry};
use pivan_domain::workspace::{WorkspaceCurrentUser, WorkspaceSummary};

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
    lifecycle::select(&NativeWorkspace, expand_home_path(&path))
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
    lifecycle::create_scaffold(&NativeWorkspace, &target_path, confirmed)
}

pub(crate) fn clone_workspace(
    target_path: String,
    remote: Option<String>,
    confirmed: bool,
) -> Result<WorkspaceCloneResult, String> {
    lifecycle::clone_workspace(
        &NativeWorkspace,
        &target_path,
        remote.unwrap_or_else(|| DEFAULT_WORKSPACE_REMOTE.to_string()),
        confirmed,
    )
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

/// Read-only absence observation, not a directory admission/navigation permit.
/// Walk from a canonical authorized root without following aliases. Only an OS
/// NotFound at a safe component proves absence; files, aliases and IO errors do not.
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
        .map_err(|_| "Directory is outside observation root")?;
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

/// Fresh physical-only browsing admission; legacy explicit alias previews stay separate.
/// Parent-first checks do not promise atomicity against adversarial filesystem races.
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

pub(crate) fn create_workspace_directory(
    parent_path: String,
    name: String,
) -> Result<String, String> {
    let root = current_workspace_root()?;
    files::create_directory(&NativeWorkspace, &root, &parent_path, &name)
}

pub(crate) fn create_workspace_file(
    parent_path: String,
    name: String,
    content: Option<String>,
) -> Result<String, String> {
    let root = current_workspace_root()?;
    files::create_file(
        &NativeWorkspace,
        &root,
        &parent_path,
        &name,
        content.as_deref(),
    )
}

#[cfg(test)]
pub(crate) fn delete_storage_fixture(root: &Path, path: &Path) -> Result<(), String> {
    files::delete_entry(&NativeWorkspace, root, &path.to_string_lossy())
}

pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    let root = current_workspace_root()?;
    files::delete_entry(&NativeWorkspace, &root, &path)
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
    pivan_application::workspace::scan_workspace(
        &crate::workspace_scan::FsWorkspaceCatalog,
        root_path,
        repositories_root,
    )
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

fn runtime_workspace_slot() -> &'static Mutex<Option<PathBuf>> {
    static SLOT: OnceLock<Mutex<Option<PathBuf>>> = OnceLock::new();
    SLOT.get_or_init(|| Mutex::new(None))
}

/// Read-only selected-root fact. Diagnostics must not use current_workspace_root:
/// its persisted-root recovery can publish a selection during an unrelated probe.
pub(crate) fn runtime_workspace_root() -> Option<PathBuf> {
    runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner())
        .clone()
}

fn set_runtime_workspace_root(path: PathBuf) {
    crate::frontend_recovery::workspace_changed(Some(path.to_string_lossy().into_owned()));
    *runtime_workspace_slot()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner()) = Some(path);
}

fn clear_runtime_workspace_root() {
    crate::frontend_recovery::workspace_changed(None);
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
pub(crate) fn pivan_app_support_dir() -> Option<PathBuf> {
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
    crate::workspace_auto_sync::initialize()
        .map_err(|error| format!("Failed to persist workspace selection: {error}"))?;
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

/// Read-only upgrade signal, captured before onboarding writes any selection.
/// A malformed current selection must not fall through to a legacy selection.
pub(crate) fn legacy_auto_sync_workspace() -> Option<PathBuf> {
    let current = persisted_workspace_state_path()?;
    let root = match fs::metadata(&current) {
        Ok(_) => read_workspace_root_from_state_file(&current),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            read_legacy_repohub_workspace_root()
        }
        Err(_) => None,
    }?;
    is_workspace_root(&root).then_some(root)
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
    lifecycle::clear(&NativeWorkspace)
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

#[cfg(test)]
fn finalize_cloned_workspace(target: PathBuf) -> Result<WorkspaceCloneResult, String> {
    lifecycle::finalize_clone(&NativeWorkspace, target)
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

fn build_clone_plan(target: PathBuf, remote: String) -> WorkspaceClonePlan {
    lifecycle::build_clone_plan(&NativeWorkspace, target, remote)
}

fn build_scaffold_plan(target: PathBuf) -> WorkspaceScaffoldPlan {
    lifecycle::build_scaffold_plan(&NativeWorkspace, target)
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

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceOwnedTemplateDriftReport {
    workspace_root: String,
    checked_required_file_count: usize,
    missing_required_files: Vec<String>,
    changed_required_files: Vec<String>,
}

/// About-only observation: no extras enumeration, selection, setup or auth effects.
pub(crate) fn run_workspace_template_check(
    workspace_path: &str,
) -> Result<WorkspaceOwnedTemplateDriftReport, String> {
    let selected =
        runtime_workspace_root().ok_or_else(|| "No runtime workspace is selected".to_string())?;
    if selected != Path::new(workspace_path) {
        return Err("Selected workspace changed; recheck the current workspace".to_string());
    }
    let mut report = check_owned_workspace_template(&selected)?;
    report.workspace_root = workspace_path.to_string();
    if runtime_workspace_root().as_ref() != Some(&selected) {
        return Err("Selected workspace changed during template check".to_string());
    }
    Ok(report)
}

fn check_owned_workspace_template(
    root: &Path,
) -> Result<WorkspaceOwnedTemplateDriftReport, String> {
    const MAX_OWNED_FILE_BYTES: u64 = 256 * 1024;
    if !root.is_absolute() || !root.is_dir() {
        return Err(
            "Workspace template check requires an accessible absolute directory".to_string(),
        );
    }
    let root = fs::canonicalize(root)
        .map_err(|err| format!("Workspace template root unavailable: {err}"))?;
    let mut report = WorkspaceOwnedTemplateDriftReport {
        workspace_root: root.display().to_string(),
        checked_required_file_count: 0,
        missing_required_files: Vec::new(),
        changed_required_files: Vec::new(),
    };
    for file in WORKSPACE_SCAFFOLD_FILES.iter().filter(|file| {
        file.ownership == WorkspaceScaffoldOwnership::ScaffoldOwned
            && is_template_required_file(file.path)
    }) {
        report.checked_required_file_count += 1;
        // Inspect each fixed component without following symlinks (including broken ones).
        let mut candidate = root.clone();
        let mut missing = false;
        for component in Path::new(file.path).components() {
            candidate.push(component);
            match fs::symlink_metadata(&candidate) {
                Ok(metadata) if metadata.file_type().is_symlink() => {
                    return Err(format!("Cannot check symlinked owned path: {}", file.path));
                }
                Ok(_) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                    missing = true;
                    break;
                }
                Err(err) => return Err(format!("Cannot inspect {}: {err}", file.path)),
            }
        }
        if missing {
            report.missing_required_files.push(file.path.to_string());
            continue;
        }
        let canonical = fs::canonicalize(&candidate)
            .map_err(|err| format!("Cannot resolve {}: {err}", file.path))?;
        if !canonical.starts_with(&root) {
            return Err(format!("Owned path escapes workspace: {}", file.path));
        }
        if !fs::metadata(&canonical)
            .map_err(|err| err.to_string())?
            .is_file()
        {
            return Err(format!("Owned path is not a regular file: {}", file.path));
        }
        let mut options = OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            // Do not block on a swapped-in FIFO or follow a swapped-in final symlink.
            options.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
        }
        let input = options
            .open(&canonical)
            .map_err(|err| format!("Cannot read {}: {err}", file.path))?;
        if !input.metadata().map_err(|err| err.to_string())?.is_file() {
            return Err(format!("Owned path is not a regular file: {}", file.path));
        }
        let mut existing = Vec::new();
        input
            .take(MAX_OWNED_FILE_BYTES + 1)
            .read_to_end(&mut existing)
            .map_err(|err| format!("Cannot read {}: {err}", file.path))?;
        if existing.len() as u64 > MAX_OWNED_FILE_BYTES {
            return Err(format!(
                "Owned file exceeds 256 KiB check limit: {}",
                file.path
            ));
        }
        if normalize_template_file_bytes(&existing) != normalize_template_file_bytes(file.bytes) {
            report.changed_required_files.push(file.path.to_string());
        }
    }
    Ok(report)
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
        // Scratch is allocated by the descriptor-relative marker helper below.
        // create_dir_all would follow an existing tmp symlink.
        if *relative == "tmp" {
            continue;
        }
        let destination = target.join(relative);
        fs::create_dir_all(&destination)
            .map_err(|err| format!("Failed to create {}: {}", destination.display(), err))?;
    }

    for scaffold_file in WORKSPACE_SCAFFOLD_FILES {
        if scaffold_file.path == "tmp/.gitkeep" {
            continue;
        }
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

    let scratch_seed = WORKSPACE_SCAFFOLD_FILES
        .iter()
        .find(|file| file.path == "tmp/.gitkeep")
        .ok_or("Embedded scaffold scratch seed tmp/.gitkeep is missing")?;
    materialize_scaffold_scratch(target, scratch_seed.bytes)?;
    materialize_scaffold_artifacts(target)
}

// Retained output storage is not a scratch seed or a tracked embedded marker.
// Exclusive descriptor-relative creation refuses collisions without following them.
fn materialize_scaffold_artifacts(target: &Path) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::OpenOptionsExt;

    let fail = |error: std::io::Error| {
        format!(
            "Failed to create scaffold artifacts directory at {}: {}; prior scaffold files were retained",
            target.join("artifacts").display(), error
        )
    };
    let root = fs::File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(target)
        .map_err(fail)?;
    if unsafe { libc::mkdirat(root.as_raw_fd(), c"artifacts".as_ptr(), 0o777) } < 0 {
        return Err(fail(std::io::Error::last_os_error()));
    }
    Ok(())
}

// Scratch-only Spotlight hint, not a mutable embedded asset. Keep both the
// existing seed and new marker descriptor-relative so tmp cannot redirect writes.
fn materialize_scaffold_scratch(target: &Path, gitkeep_bytes: &[u8]) -> Result<(), String> {
    use std::fs::File;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

    let scratch_path = target.join("tmp");
    let fail = |path: &Path, error: std::io::Error| {
        format!(
            "Failed to create scaffold scratch marker at {}: {}; prior scaffold files were retained",
            path.display(),
            error
        )
    };
    let root = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(target)
        .map_err(|error| fail(target, error))?;
    // Pin both directories. A replaced tmp path cannot redirect the marker write.
    let made = unsafe { libc::mkdirat(root.as_raw_fd(), c"tmp".as_ptr(), 0o777) };
    if made < 0 {
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(fail(&scratch_path, error));
        }
    }
    let fd = unsafe {
        libc::openat(
            root.as_raw_fd(),
            c"tmp".as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(fail(&scratch_path, std::io::Error::last_os_error()));
    }
    // Each successful descriptor is owned exactly once by File.
    let scratch = unsafe { File::from_raw_fd(fd) };
    for (name, relative, bytes) in [
        (c".gitkeep", ".gitkeep", gitkeep_bytes),
        (c".metadata_never_index", ".metadata_never_index", &[][..]),
    ] {
        let path = scratch_path.join(relative);
        let fd = unsafe {
            libc::openat(
                scratch.as_raw_fd(),
                name.as_ptr(),
                libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
                0o666,
            )
        };
        if fd < 0 {
            return Err(fail(&path, std::io::Error::last_os_error()));
        }
        let mut file = unsafe { File::from_raw_fd(fd) };
        file.write_all(bytes).map_err(|error| fail(&path, error))?;
    }
    let opened = scratch
        .metadata()
        .map_err(|error| fail(&scratch_path, error))?;
    let current = scratch_path
        .symlink_metadata()
        .map_err(|error| fail(&scratch_path, error))?;
    if !current.is_dir() || (opened.dev(), opened.ino()) != (current.dev(), current.ino()) {
        return Err(format!(
            "Scaffold scratch directory changed at {}; prior artifacts were retained",
            scratch_path.display()
        ));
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
}

fn run_workspace_clone(target: &Path, remote: &str) -> Result<(), String> {
    let parent = target
        .parent()
        .ok_or_else(|| format!("Target path has no parent directory: {}", target.display()))?;
    fs::create_dir_all(parent)
        .map_err(|err| format!("Failed to create {}: {}", parent.display(), err))?;

    let output = crate::managed_git_tools::command("git")
        .arg("clone")
        .arg(remote)
        .arg(target)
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
            classify_clone_remote_protocol(remote)
        ));
    }

    Ok(())
}

fn scaffold_preview() -> lifecycle::ScaffoldPreview {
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

    lifecycle::ScaffoldPreview {
        entries,
        file_count: WORKSPACE_SCAFFOLD_FILES.len(),
        directory_count: WORKSPACE_SCAFFOLD_DIRS.len(),
    }
}

#[cfg(test)]
mod lifecycle_tests;

#[cfg(test)]
mod tests;
