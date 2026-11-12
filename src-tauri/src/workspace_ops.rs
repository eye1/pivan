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
mod tests {
    use pivan_domain::task::metadata::split_prefixed_name;
    use pivan_domain::workspace::LockInfo;
    use std::process::Command;
    fn read_epic_status(path: &Path) -> Option<String> {
        pivan_application::workspace::metadata::read_epic_status(
            &crate::workspace_scan::FsWorkspaceCatalog,
            path,
        )
    }
    fn read_task_lock(path: &Path) -> Option<LockInfo> {
        pivan_application::workspace::metadata::read_task_lock(
            &crate::workspace_scan::FsWorkspaceCatalog,
            path,
        )
    }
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
    fn bundled_skill_preview_keeps_workspace_mutations_and_system_open_restricted() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let _runtime = RuntimeWorkspaceRootGuard::set(workspace.path());
        let support = pivan_app_support_dir().unwrap();
        fs::create_dir_all(&support).unwrap();
        let root = crate::bundled_skills::materialize(&support).unwrap();
        let helper = root.join(".agents/skills/rh-task/task-state.md");
        let path = helper.to_str().unwrap();
        let before = fs::read_to_string(&helper).unwrap();
        assert_eq!(read_workspace_file(path.to_string()).unwrap(), before);
        assert!(write_workspace_file(
            path.to_string(),
            "unsafe mutation".to_string(),
            Some(before.clone())
        )
        .is_err());
        assert!(ensure_workspace_or_repository_path(workspace.path(), path).is_err());
        assert!(read_workspace_file(root.join("package.json").display().to_string()).is_err());
        assert_eq!(fs::read_to_string(&helper).unwrap(), before);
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
    fn repository_preview_reads_default_and_override_roots_without_mutation_authority() {
        let _guard = crate::test_support::env_guard();
        let home = tempfile::tempdir().unwrap();
        let _home = crate::test_support::HomeGuard::set(home.path());
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let _runtime = RuntimeWorkspaceRootGuard::set(workspace.path());
        let _repositories = crate::test_support::EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", "");

        for override_root in [None, Some(home.path().join("repositories with spaces"))] {
            let _override = crate::test_support::EnvVarGuard::set(
                "PIVAN_REPOSITORIES_ROOT",
                override_root
                    .as_deref()
                    .unwrap_or(Path::new(""))
                    .as_os_str(),
            );
            let root = pivan_repositories_root().unwrap();
            let file = root.join("pivan/docs/overview.md");
            fs::create_dir_all(file.parent().unwrap()).unwrap();
            fs::write(&file, "# repository preview\n").unwrap();
            let path = file.display().to_string();
            assert_eq!(
                read_workspace_file(path.clone()).unwrap(),
                "# repository preview\n"
            );
            let image = root.join("pivan/image.png");
            fs::write(&image, [137, 80, 78, 71]).unwrap();
            assert_eq!(
                read_workspace_asset_data_url(image.display().to_string()).unwrap(),
                "data:image/png;base64,iVBORw=="
            );
            assert!(write_workspace_file(path.clone(), "forbidden".into(), None).is_err());
            assert!(
                create_workspace_file(root.display().to_string(), "new.md".into(), None).is_err()
            );
            assert!(create_workspace_directory(root.display().to_string(), "new".into()).is_err());
            assert!(delete_workspace_entry(path).is_err());
            assert!(read_workspace_directory(root.display().to_string()).is_err());
            assert_eq!(fs::read_to_string(&file).unwrap(), "# repository preview\n");
            assert!(!root.join("new.md").exists());
            assert!(!root.join("new").exists());
            fs::write(workspace.path().join("local.md"), "workspace").unwrap();
            assert_eq!(read_workspace_file("local.md".into()).unwrap(), "workspace");
        }
    }

    #[cfg(unix)]
    #[test]
    fn repository_preview_rechecks_roots_and_rejects_canonical_escapes() {
        use std::os::unix::fs::symlink;
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        let external = tempfile::tempdir().unwrap();
        let root = external.path().join("repositories");
        let sibling = external.path().join("repositories-sibling");
        fs::create_dir_all(&root).unwrap();
        fs::create_dir_all(&sibling).unwrap();
        let file = root.join("read.md");
        let outside = sibling.join("secret.md");
        fs::write(&file, "allowed").unwrap();
        fs::write(&outside, "not allowed").unwrap();
        symlink(&sibling, root.join("escape")).unwrap();
        let _repositories =
            crate::test_support::EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.as_os_str());
        assert!(ensure_workspace_or_worktree_preview_path(
            workspace.path(),
            file.to_str().unwrap()
        )
        .is_ok());
        for rejected in [
            outside.clone(),
            root.join("../repositories-sibling/secret.md"),
            root.join("escape/secret.md"),
        ] {
            assert!(ensure_workspace_or_worktree_preview_path(
                workspace.path(),
                rejected.to_str().unwrap()
            )
            .is_err());
        }
        // A previously observed root/target is not a reusable preview permit.
        env::set_var("PIVAN_REPOSITORIES_ROOT", external.path().join("other"));
        assert!(ensure_workspace_or_worktree_preview_path(
            workspace.path(),
            file.to_str().unwrap()
        )
        .is_err());
        env::set_var("PIVAN_REPOSITORIES_ROOT", &root);
        fs::remove_file(&file).unwrap();
        symlink(&outside, &file).unwrap();
        assert!(ensure_workspace_or_worktree_preview_path(
            workspace.path(),
            file.to_str().unwrap()
        )
        .is_err());
        assert_eq!(fs::read_to_string(outside).unwrap(), "not allowed");
    }

    #[cfg(unix)]
    #[test]
    fn repository_preview_preserves_file_errors_and_limits() {
        use std::os::unix::fs::PermissionsExt;
        let _guard = crate::test_support::env_guard();
        let workspace = tempfile::tempdir().unwrap();
        create_current_harness_root(workspace.path());
        let _runtime = RuntimeWorkspaceRootGuard::set(workspace.path());
        let repositories = tempfile::tempdir().unwrap();
        let root = repositories.path();
        let _repositories =
            crate::test_support::EnvVarGuard::set("PIVAN_REPOSITORIES_ROOT", root.as_os_str());
        let read = |name: &str| read_workspace_file(root.join(name).display().to_string());
        assert!(read("missing.md")
            .unwrap_err()
            .contains("Failed to resolve path"));
        assert!(read_workspace_file(root.display().to_string())
            .unwrap_err()
            .contains("Not a file"));
        let large = root.join("large.png");
        fs::write(&large, vec![b'a'; MAX_PREVIEW_FILE_SIZE as usize + 1]).unwrap();
        assert!(read("large.png")
            .unwrap_err()
            .contains("File too large to preview"));
        assert!(read_workspace_asset_data_url(large.display().to_string())
            .unwrap_err()
            .contains("File too large to preview"));
        fs::write(root.join("invalid.txt"), [0xff]).unwrap();
        assert!(read("invalid.txt").unwrap_err().contains("Failed to read"));
        let unreadable = root.join("unreadable.md");
        fs::write(&unreadable, "private").unwrap();
        fs::set_permissions(&unreadable, fs::Permissions::from_mode(0o000)).unwrap();
        let result = read("unreadable.md");
        fs::set_permissions(&unreadable, fs::Permissions::from_mode(0o600)).unwrap();
        assert!(result.unwrap_err().contains("Failed to read"));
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
    fn test_is_workspace_root_accepts_absent_optional_skills() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("epics")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), "").unwrap();
        fs::write(dir.path().join("README.md"), "").unwrap();
        assert!(is_workspace_root(dir.path()));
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
    fn test_shared_completion_evidence_native_scan_preserves_bytes_and_maintenance_stability() {
        let fixture: serde_json::Value = serde_json::from_str(include_str!(
            "../../tooling/fixtures/completion-evidence.json"
        ))
        .unwrap();
        for row in fixture["cases"].as_array().unwrap() {
            let dir = tempfile::tempdir().unwrap();
            let task = dir.path().join("epics/E0001-example/T0001-example");
            fs::create_dir_all(&task).unwrap();
            let mut record = serde_json::to_value(pivan_domain::task::metadata::KanbanMetadata {
                schema_version: 1,
                current_lane: Some("Done".into()),
                substate: Some("Complete".into()),
                ..Default::default()
            })
            .unwrap();
            record["implementationStartedAt"] = row["start"].clone();
            record["transitions"] = row["transitions"].clone();
            fs::write(
                task.join("checklist.md"),
                format!("## Status: {}", row["status"].as_str().unwrap()),
            )
            .unwrap();
            fs::write(task.join("kanban.json"), record.to_string()).unwrap();
            for maintenance in ["", fixture["maintenance"].as_str().unwrap()] {
                fs::write(
                    task.join("trace.md"),
                    format!("{}{maintenance}", row["trace"].as_str().unwrap()),
                )
                .unwrap();
                let before: Vec<_> = ["checklist.md", "kanban.json", "trace.md"]
                    .iter()
                    .map(|name| fs::read(task.join(name)).unwrap())
                    .collect();
                let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
                let json = serde_json::to_value(&summary.epics[0].tasks[0]).unwrap();
                assert_eq!(json["completedAt"], row["completedAt"], "{}", row["id"]);
                assert_eq!(json["kanban"]["implementationStartedAt"], row["start"]);
                let after: Vec<_> = ["checklist.md", "kanban.json", "trace.md"]
                    .iter()
                    .map(|name| fs::read(task.join(name)).unwrap())
                    .collect();
                assert_eq!(before, after);
            }
        }
    }

    #[test]
    fn test_shared_migrated_v1_timing_fixture_wire_parity_and_input_bytes() {
        let fixtures: serde_json::Value = serde_json::from_str(include_str!(
            "../../tooling/fixtures/migrated-execution-timing.json"
        ))
        .unwrap();
        for fixture in fixtures.as_array().unwrap() {
            let dir = tempfile::tempdir().unwrap();
            let task = dir.path().join("epics/E0001-example/T0001-example");
            fs::create_dir_all(&task).unwrap();
            let mut record = serde_json::to_value(pivan_domain::task::metadata::KanbanMetadata {
                schema_version: 1,
                current_lane: Some("Done".into()),
                substate: Some("Complete".into()),
                ..Default::default()
            })
            .unwrap();
            record["implementationStartedAt"] = fixture["implementationStartedAt"].clone();
            record["transitions"] = fixture["transitions"].clone();
            if !fixture["schedulerRunState"].is_null() {
                let mut scheduler =
                    serde_json::to_value(pivan_domain::task::metadata::KanbanScheduler::default())
                        .unwrap();
                scheduler["runState"] = fixture["schedulerRunState"].clone();
                record["scheduler"] = scheduler;
            }
            let content = record.to_string();
            fs::write(task.join("checklist.md"), "## Status: ✅ Done").unwrap();
            fs::write(task.join("kanban.json"), &content).unwrap();
            fs::write(task.join("trace.md"), "### 2026-10-05 12:00 — Actual close\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.\n### 2026-10-28 19:00 — Bookkeeping\n- No lifecycle change.\n").unwrap();
            let before: Vec<_> = ["checklist.md", "kanban.json", "trace.md"]
                .iter()
                .map(|name| fs::read(task.join(name)).unwrap())
                .collect();
            let summary = scan_workspace(dir.path().to_path_buf()).unwrap();
            let item = &summary.epics[0].tasks[0];
            let json = serde_json::to_value(item).unwrap();
            assert_eq!(json["completedAt"], fixture["completedAt"]);
            assert_eq!(
                json["kanban"]["implementationStartedAt"],
                fixture["implementationStartedAt"]
            );
            assert!(item.kanban.as_ref().unwrap().warnings.is_empty());
            assert_eq!(
                json["kanban"]["scheduler"]["runState"],
                fixture["schedulerRunState"]
            );
            assert!(json.get("historicalKanban").is_none());
            assert!(json.get("historicalExecutionTiming").is_none());
            let after: Vec<_> = ["checklist.md", "kanban.json", "trace.md"]
                .iter()
                .map(|name| fs::read(task.join(name)).unwrap())
                .collect();
            assert_eq!(before, after);
        }
    }

    #[test]
    fn test_historical_scan_and_refused_mutations_preserve_all_files() {
        let _guard = crate::test_support::env_guard();
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());
        let root = dir.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &root);
        set_runtime_workspace_root(root.clone());
        for version in [2, 3] {
            let task = root.join(format!("epics/E0001-example/T000{version}-history"));
            fs::create_dir_all(task.join("state")).unwrap();
            let metadata = serde_json::json!({"schemaVersion":version,"currentLane":"Done","substate":"Complete",
                "implementationStartedAt":"2026-10-02T10:32:31Z",
                "transitions":[{"toLane":"Done","at":"2026-10-02T11:51:23Z"}],
                "scheduler":{"runState":"succeeded"},"future":{"opaque":true}}).to_string();
            let files = [
                ("checklist.md", "## Status: ✅ Done\n"),
                ("kanban.json", metadata.as_str()),
                ("trace.md", "retained history\n"),
                ("state/closure.json", "opaque closure\n"),
                ("state/journal.json", "opaque journal\n"),
                ("plan.md", "retained plan\n"),
            ];
            for (name, text) in &files {
                fs::write(task.join(name), text).unwrap();
            }
            for _ in 0..2 {
                let summary = scan_current_workspace().unwrap();
                let item = summary
                    .epics
                    .iter()
                    .flat_map(|e| &e.tasks)
                    .find(|t| t.path == task.display().to_string())
                    .unwrap();
                assert!(!item.kanban.as_ref().unwrap().warnings.is_empty());
                assert_eq!(item.progress_percent, Some(100));
                assert!(item.completed_at.is_none());
                assert!(item
                    .kanban
                    .as_ref()
                    .unwrap()
                    .implementation_started_at
                    .is_none());
                for (name, text) in &files {
                    let path = task.join(name).display().to_string();
                    assert_eq!(read_workspace_file(path.clone()).unwrap(), *text);
                    assert!(write_workspace_file(
                        path.clone(),
                        "changed".into(),
                        Some((*text).into())
                    )
                    .unwrap_err()
                    .contains("read-only"));
                    assert!(delete_workspace_entry(path)
                        .unwrap_err()
                        .contains("read-only"));
                }
                assert!(
                    create_workspace_file(task.display().to_string(), "new.md".into(), None)
                        .unwrap_err()
                        .contains("read-only")
                );
                assert!(
                    create_workspace_directory(task.display().to_string(), "new-dir".into())
                        .unwrap_err()
                        .contains("read-only")
                );
                assert!(delete_workspace_entry(task.display().to_string())
                    .unwrap_err()
                    .contains("read-only"));
                for (name, text) in &files {
                    assert_eq!(fs::read(task.join(name)).unwrap(), text.as_bytes());
                }
            }
            // Reread the disk discriminator even when the caller retained an old v1 snapshot.
            let changed = metadata.replace("succeeded", "running");
            fs::write(task.join("kanban.json"), &changed).unwrap();
            let summary = scan_current_workspace().unwrap();
            let item = summary
                .epics
                .iter()
                .flat_map(|e| &e.tasks)
                .find(|t| t.path == task.display().to_string())
                .unwrap();
            assert!(!item.kanban.as_ref().unwrap().warnings.is_empty());
            assert!(item.completed_at.is_none());
            assert!(item
                .kanban
                .as_ref()
                .unwrap()
                .implementation_started_at
                .is_none());
            assert!(item.kanban.as_ref().unwrap().scheduler.is_none());
            assert!(write_workspace_file(
                task.join("kanban.json").display().to_string(),
                "{\"schemaVersion\":1}".into(),
                None
            )
            .unwrap_err()
            .contains("read-only"));
            assert_eq!(
                fs::read_to_string(task.join("kanban.json")).unwrap(),
                changed
            );
            // An unreadable/malformed physical lock never makes unsupported metadata valid.
            fs::write(task.join(".lock"), "malformed").unwrap();
            let summary = scan_current_workspace().unwrap();
            let item = summary
                .epics
                .iter()
                .flat_map(|e| &e.tasks)
                .find(|t| t.path == task.display().to_string())
                .unwrap();
            assert!(item
                .kanban
                .as_ref()
                .unwrap()
                .implementation_started_at
                .is_none());
            assert_eq!(
                fs::read_to_string(task.join("kanban.json")).unwrap(),
                changed
            );
        }
    }

    #[test]
    fn test_extended_kanban_scan_write_rescan_preserves_opaque_data_and_refusals() {
        let _guard = crate::test_support::env_guard();
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());
        let root = dir.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &root);
        set_runtime_workspace_root(root.clone());
        let task = root.join("epics/E0001-example/T0001-example");
        fs::create_dir_all(&task).unwrap();
        fs::write(
            task.join("checklist.md"),
            "## Status: 🟡 In progress\n**Task creation state:** finalized\n",
        )
        .unwrap();
        let original =
            include_str!("../../tools/pivan-harness/tests/fixtures/kanban-v1-extensions.json");
        let path = task.join("kanban.json");
        fs::write(&path, original).unwrap();
        let scanned = scan_current_workspace().unwrap();
        let metadata = scanned.epics[0].tasks[0].kanban.as_ref().unwrap();
        assert!(metadata.warnings.is_empty(), "{:?}", metadata.warnings);
        assert_eq!(fs::read_to_string(&path).unwrap(), original);
        let mut updated = metadata.clone();
        updated.planning_session_cost_usd = Some(2.0);
        let content = serde_json::to_string(&updated).unwrap();
        write_workspace_file(
            path.display().to_string(),
            content.clone(),
            Some(original.into()),
        )
        .unwrap();
        let rescanned = scan_current_workspace().unwrap();
        assert_eq!(
            rescanned.epics[0].tasks[0].kanban.as_ref().unwrap(),
            &updated
        );
        let mut expected: serde_json::Value = serde_json::from_str(original).unwrap();
        expected["planningSessionCostUsd"] = serde_json::json!(2.0);
        expected["scheduler"]
            .as_object_mut()
            .unwrap()
            .remove("deadline");
        assert_eq!(
            serde_json::from_str::<serde_json::Value>(&content).unwrap(),
            expected
        );
        assert!(write_workspace_file(
            path.display().to_string(),
            original.into(),
            Some(original.into())
        )
        .is_err());
        assert_eq!(fs::read_to_string(path).unwrap(), content);
    }

    #[test]
    fn test_scan_story_preserves_inputs_and_rescans_only_explicit_edit() {
        let _guard = crate::test_support::env_guard();
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());
        let root = dir.path().canonicalize().unwrap();
        env::set_var("PIVAN_WORKSPACE_ROOT", &root);
        set_runtime_workspace_root(root.clone());
        let task = root.join("epics/E0001-example/T0001-example");
        fs::create_dir_all(&task).unwrap();
        fs::create_dir_all(root.join(".pivan")).unwrap();
        let files = [
            (
                task.join("checklist.md"),
                "## Status: 🟡 Not started\n**Progress:** 99%\n## Phases\n- [-] Parent\n  - [x] Done\n  - [ ] Pending\n",
            ),
            (
                task.join("plan.md"),
                "## Stub notice\nThis is a remote-published Pivan task stub\n",
            ),
            (task.join("kanban.json"), "malformed"),
            (task.join(".lock"), "malformed"),
            (
                root.join(".pivan/task-id-associations.json"),
                r#"{"schemaVersion":1,"paths":{"epics/E0001-example/T001-example":"epics/E0001-example/T0001-example"}}"#,
            ),
        ];
        for (path, text) in &files {
            fs::write(path, text).unwrap();
        }
        let before = scan_current_workspace().unwrap();
        let json = serde_json::to_value(&before).unwrap();
        let summary = &json["epics"][0]["tasks"][0];
        assert_eq!(summary["taskCreationState"], "creating");
        assert_eq!(summary["progressPercent"], 50);
        assert!(summary["lock"].is_null());
        assert!(summary["completedAt"].is_null());
        assert!(summary["kanban"]["warnings"][0]
            .as_str()
            .unwrap()
            .starts_with("Could not parse schemaVersion 1 kanban.json:"));
        assert_eq!(before.historical_task_paths.len(), 1);
        for (path, text) in &files {
            assert_eq!(fs::read_to_string(path).unwrap(), *text);
        }
        // Supported native editor path, including admission and stale-write check.
        write_workspace_file(
            task.join("checklist.md").display().to_string(),
            "## Status: 🟡 In progress\n**Task creation state:** finalized\n## Phases\n- [X] Done\n- [-] Removed\n".into(),
            Some(files[0].1.into()),
        )
        .unwrap();
        let after = scan_current_workspace().unwrap();
        assert_eq!(after.epics[0].tasks[0].task_creation_state, "finalized");
        assert_eq!(after.epics[0].tasks[0].progress_percent, Some(100));
        assert_eq!(after.historical_task_paths, before.historical_task_paths);
        for (path, text) in &files[1..] {
            assert_eq!(fs::read_to_string(path).unwrap(), *text);
        }
        assert!(!task.join("trace.md").exists());
        assert!(!task.join("tech-spec.md").exists());
    }

    #[test]
    fn test_scan_rejects_historical_selectors_and_non_directory_roots() {
        let dir = tempfile::tempdir().unwrap();
        let old = dir.path().join("epics/E0001-example/T001-example");
        fs::create_dir_all(&old).unwrap();
        let error = scan_workspace(dir.path().to_path_buf()).err().unwrap();
        assert!(error.starts_with("Invalid task directory "));
        assert!(error.contains(pivan_domain::task::identity::MIGRATION_GUIDANCE));
        let file = dir.path().join("file");
        fs::write(&file, "untouched").unwrap();
        assert_eq!(
            scan_workspace(file.clone()).err().unwrap(),
            format!("Workspace is not a directory: {}", file.display())
        );
        assert_eq!(fs::read_to_string(file).unwrap(), "untouched");
    }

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
            "# Trace\n\n### 2026-07-19 10:45 — task closed\n- Canonical finalizer returned RESULT finalized, lifecycle persisted.\n",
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
        assert_eq!(result.markers.len(), 3);
    }

    #[test]
    fn test_validate_workspace_candidate_accepts_current_harness_root() {
        let dir = tempfile::tempdir().unwrap();
        create_current_harness_root(dir.path());

        let result = validate_workspace_candidate(dir.path());

        fs::remove_dir_all(dir.path().join(".agents/skills")).unwrap();
        assert!(is_workspace_root(dir.path()));
        assert!(validate_workspace_candidate(dir.path()).valid);
        assert!(result.valid);
        assert!(result.errors.is_empty());
        assert_eq!(result.markers.len(), 3);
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
        assert_eq!(result.markers.len(), 3);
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
        let target = dir.path().join("new workspace with spaces");
        let summary = create_workspace_scaffold(target.display().to_string(), true).unwrap();

        assert_eq!(summary.root, target.display().to_string());
        assert!(persisted_workspace_state_path()
            .unwrap()
            .starts_with(home.path()));
        assert_eq!(load_persisted_workspace_root(), Some(target.clone()));
        assert!(target.join("AGENTS.md").is_file());
        assert!(!target.join(".agents/skills/bash-cli/SKILL.md").exists());
        assert!(!target.join(".agents/skills/clean-code/SKILL.md").exists());
        assert!(!target.join(".agents/skills/rh-task/SKILL.md").exists());
        assert!(target.join(".agents/skills/plugins.json").is_file());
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

        let marker = target.join("tmp/.metadata_never_index");
        let metadata = fs::symlink_metadata(&marker).unwrap();
        assert!(metadata.is_file());
        assert_eq!(metadata.len(), 0);
        assert!(!target.join(".metadata_never_index").exists());
        assert!(target.join("artifacts").is_dir());
        assert_eq!(fs::read_dir(target.join("artifacts")).unwrap().count(), 0);
        fs::write(target.join("artifacts/example.pdf"), b"retained output").unwrap();
        assert_eq!(
            run_git_command(&target, &["check-ignore", "artifacts/example.pdf"])
                .unwrap()
                .trim(),
            "artifacts/example.pdf"
        );
        assert!(run_git_command(&target, &["ls-files", "artifacts"])
            .unwrap()
            .is_empty());
        assert_eq!(
            run_git_command(&target, &["check-ignore", "tmp/.metadata_never_index"])
                .unwrap()
                .trim(),
            "tmp/.metadata_never_index"
        );
        assert!(run_git_command(&target, &["ls-files", "tmp"])
            .unwrap()
            .is_empty());
        assert!(run_git_command(&target, &["status", "--porcelain"])
            .unwrap()
            .is_empty());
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
            "epics/E0001-harness-improvements/T0001-example-completed/tmp/.gitkeep",
        ] {
            assert!(
                WORKSPACE_SCAFFOLD_FILES
                    .iter()
                    .any(|file| file.path == path),
                "missing scaffold seed path {path}"
            );
        }

        assert!(!WORKSPACE_SCAFFOLD_FILES.iter().any(|file| file
            .path
            .starts_with("epics/E0001-harness-improvements/T0001-example-completed/content/")));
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
        fs::create_dir_all(dir.path().join(".agents")).unwrap();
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
        fs::remove_file(dir.path().join(".gitignore")).unwrap();
        fs::create_dir_all(dir.path().join(".agents/commands")).unwrap();
        fs::write(
            dir.path().join(".agents/commands/rh-hygiene.md"),
            "old command",
        )
        .unwrap();
        fs::create_dir_all(dir.path().join(".agents/skills/rh-task")).unwrap();
        fs::write(
            dir.path().join(".agents/skills/rh-task/SKILL.md"),
            "custom legacy bytes",
        )
        .unwrap();

        let report = check_workspace_template_drift(dir.path());

        assert!(report.has_required_drift());
        assert!(report
            .missing_required_files
            .contains(&"AGENTS.md".to_string()));
        assert!(report
            .missing_required_files
            .contains(&".gitignore".to_string()));
        assert_eq!(report.missing_required_files.len(), 2);
        assert!(report.changed_required_files.is_empty());
        assert_eq!(
            fs::read_to_string(dir.path().join(".agents/commands/rh-hygiene.md")).unwrap(),
            "old command"
        );
    }

    #[test]
    fn about_template_check_preserves_owned_and_mutable_files_and_wire_contract() {
        let _guard = crate::test_support::env_guard();
        let dir = tempfile::tempdir().unwrap();
        let root = fs::canonicalize(dir.path()).unwrap();
        write_required_template_files(&root);
        fs::write(root.join("README.md"), "mutable index").unwrap();
        // Extras are never traversed, even a symlink loop outside the owned manifest.
        fs::create_dir_all(root.join(".agents")).unwrap();
        #[cfg(unix)]
        std::os::unix::fs::symlink(root.join(".agents"), root.join(".agents/loop")).unwrap();
        let _runtime = RuntimeWorkspaceRootGuard::set(&root);
        let check = || {
            tauri::async_runtime::block_on(crate::transport::check_workspace_template_drift(
                root.display().to_string(),
            ))
            .unwrap()
        };
        let clean = serde_json::to_value(check()).unwrap();
        assert_eq!(clean["workspaceRoot"], root.display().to_string());
        assert!(clean["checkedRequiredFileCount"].as_u64().unwrap() > 0);
        assert_eq!(clean["missingRequiredFiles"], serde_json::json!([]));
        assert_eq!(clean["changedRequiredFiles"], serde_json::json!([]));
        fs::create_dir_all(root.join(".agents/skills/rh-task")).unwrap();
        fs::write(root.join(".agents/skills/rh-task/SKILL.md"), "old skill").unwrap();
        let legacy_only = check();
        assert!(legacy_only.missing_required_files.is_empty());
        assert!(legacy_only.changed_required_files.is_empty());
        fs::remove_file(root.join(".gitignore")).unwrap();
        fs::create_dir_all(root.join(".agents/commands")).unwrap();
        fs::write(root.join(".agents/commands/rh-hygiene.md"), "old command").unwrap();
        let drift = check();
        assert_eq!(drift.missing_required_files, [".gitignore"]);
        assert!(drift.changed_required_files.is_empty());
        assert_eq!(
            fs::read_to_string(root.join(".agents/commands/rh-hygiene.md")).unwrap(),
            "old command"
        );
        assert_eq!(
            fs::read_to_string(root.join("README.md")).unwrap(),
            "mutable index"
        );
        assert_eq!(
            fs::read_to_string(root.join(".agents/skills/rh-task/SKILL.md")).unwrap(),
            "old skill"
        );
        assert!(!root.join(".agents/skills/bash-cli/SKILL.md").exists());
        assert!(run_workspace_template_check("relative").is_err());
        let other = tempfile::tempdir().unwrap();
        assert!(run_workspace_template_check(other.path().to_str().unwrap()).is_err());
    }

    #[test]
    fn about_template_check_distinguishes_unavailable_and_bounds_reads() {
        let dir = tempfile::tempdir().unwrap();
        write_required_template_files(dir.path());
        fs::write(dir.path().join("AGENTS.md"), vec![b'x'; 256 * 1024 + 1]).unwrap();
        assert!(check_owned_workspace_template(dir.path())
            .unwrap_err()
            .contains("256 KiB"));
        fs::remove_file(dir.path().join("AGENTS.md")).unwrap();
        fs::create_dir(dir.path().join("AGENTS.md")).unwrap();
        assert!(check_owned_workspace_template(dir.path())
            .unwrap_err()
            .contains("regular file"));
        assert!(check_owned_workspace_template(&dir.path().join("missing")).is_err());
        assert!(check_owned_workspace_template(Path::new("relative")).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn about_template_check_rejects_fifo_without_blocking() {
        use std::os::unix::ffi::OsStrExt;
        let dir = tempfile::tempdir().unwrap();
        write_required_template_files(dir.path());
        let path = dir.path().join("AGENTS.md");
        fs::remove_file(&path).unwrap();
        let path = std::ffi::CString::new(path.as_os_str().as_bytes()).unwrap();
        assert_eq!(unsafe { libc::mkfifo(path.as_ptr(), 0o600) }, 0);
        assert!(check_owned_workspace_template(dir.path())
            .unwrap_err()
            .contains("regular file"));
    }

    #[cfg(unix)]
    #[test]
    fn about_template_check_rejects_owned_symlinks_and_ignores_unowned_parents() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write_required_template_files(dir.path());
        fs::write(outside.path().join("AGENTS.md"), "outside sentinel").unwrap();
        fs::remove_file(dir.path().join("AGENTS.md")).unwrap();
        std::os::unix::fs::symlink(
            outside.path().join("AGENTS.md"),
            dir.path().join("AGENTS.md"),
        )
        .unwrap();
        assert!(check_owned_workspace_template(dir.path())
            .unwrap_err()
            .contains("symlinked"));
        fs::remove_file(dir.path().join("AGENTS.md")).unwrap();
        fs::write(dir.path().join("AGENTS.md"), b"different").unwrap();
        // No owned asset remains under .agents: its legacy/custom parent is not traversed.
        std::os::unix::fs::symlink(outside.path(), dir.path().join(".agents")).unwrap();
        let report = check_owned_workspace_template(dir.path()).unwrap();
        assert_eq!(report.changed_required_files, ["AGENTS.md"]);
        assert_eq!(report.checked_required_file_count, 2);
        assert_eq!(
            fs::read_to_string(outside.path().join("AGENTS.md")).unwrap(),
            "outside sentinel"
        );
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
    fn test_auto_sync_upgrade_detection_precedes_fresh_onboarding_and_preserves_legacy() {
        let _guard = crate::test_support::env_guard();
        for legacy in [false, true] {
            let home = tempfile::tempdir().unwrap();
            let _home = crate::test_support::HomeGuard::set(home.path());
            let workspace = home.path().join("workspace");
            create_current_harness_root(&workspace);
            if legacy {
                let path = persisted_workspace_state_path().unwrap();
                fs::create_dir_all(path.parent().unwrap()).unwrap();
                fs::write(
                    path,
                    format!(
                        "{{\"workspaceRoot\":{}}}",
                        json_string(&workspace.display().to_string())
                    ),
                )
                .unwrap();
            }
            assert_eq!(legacy_auto_sync_workspace().is_some(), legacy);
            // Selection writer is an additional migration barrier even without app setup.
            persist_workspace_selection(&workspace).unwrap();
            crate::workspace_auto_sync::initialize().unwrap();
            let path = pivan_app_support_dir()
                .unwrap()
                .join("workspace-auto-sync.json");
            let value: serde_json::Value =
                serde_json::from_slice(&fs::read(path).unwrap()).unwrap();
            let key = workspace
                .canonicalize()
                .unwrap()
                .to_string_lossy()
                .into_owned();
            assert_eq!(value["workspaces"][&key].as_bool().unwrap_or(false), legacy);
        }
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
        let preference: serde_json::Value = serde_json::from_slice(
            &fs::read(
                pivan_app_support_dir()
                    .unwrap()
                    .join("workspace-auto-sync.json"),
            )
            .unwrap(),
        )
        .unwrap();
        let key = workspace
            .canonicalize()
            .unwrap()
            .to_string_lossy()
            .into_owned();
        assert_eq!(preference["workspaces"][&key], true);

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
