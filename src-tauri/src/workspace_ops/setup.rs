use super::{current_workspace_root, run_git_command, NativeWorkspace};
use pivan_application::workspace::lifecycle;
use pivan_domain::workspace::lifecycle::{
    bounded_clone_output, classify_clone_remote_protocol, clone_command, WorkspaceClonePlan,
    WorkspaceCloneRemoteOption, WorkspaceCloneResult, WorkspaceMarkerStatus, WorkspaceScaffoldPlan,
    WorkspaceScaffoldPreviewEntry, WorkspaceValidationResult, DEFAULT_WORKSPACE_RELATIVE_PATH,
    DEFAULT_WORKSPACE_REMOTE, HTTPS_WORKSPACE_REMOTE,
};
use pivan_domain::workspace::{WorkspaceSummary, WORKSPACE_SCRATCH_DIR, WORKSPACE_TOOLS_DIR};
use serde::Serialize;
use std::env;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};

pub(super) const WORKSPACE_SCAFFOLD_INITIAL_COMMIT_MESSAGE: &str =
    "Initialize Pivan workspace scaffold";

const TEMPLATE_REQUIRED_ROOT_FILES: &[&str] = &["AGENTS.md", ".gitignore"];
const TEMPLATE_REQUIRED_PREFIXES: &[&str] = &[".agents/"];
const TEMPLATE_EXTRA_INFO_PREFIXES: &[&str] = &[".agents", ".githooks"];

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub(super) enum WorkspaceScaffoldOwnership {
    ScaffoldOwned,
    WorkspaceMutableSeed,
}

#[derive(Clone, Copy, Debug)]
pub(super) struct WorkspaceScaffoldFile {
    pub(super) path: &'static str,
    pub(super) ownership: WorkspaceScaffoldOwnership,
    pub(super) bytes: &'static [u8],
}

include!(concat!(env!("OUT_DIR"), "/workspace_scaffold_manifest.rs"));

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

pub(super) fn expand_home_path(raw_path: &str) -> PathBuf {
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

pub(super) fn validate_workspace_candidate(path: &Path) -> WorkspaceValidationResult {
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

pub(super) fn default_clone_remote_options() -> Vec<WorkspaceCloneRemoteOption> {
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

pub(super) fn build_clone_plan(target: PathBuf, remote: String) -> WorkspaceClonePlan {
    lifecycle::build_clone_plan(&NativeWorkspace, target, remote)
}

pub(super) fn build_scaffold_plan(target: PathBuf) -> WorkspaceScaffoldPlan {
    lifecycle::build_scaffold_plan(&NativeWorkspace, target)
}

pub(super) fn is_workspace_root(path: &Path) -> bool {
    path.join("epics").is_dir()
        && path.join("README.md").is_file()
        && has_harness_instruction_marker(path)
}

pub(super) fn run_workspace_clone(target: &Path, remote: &str) -> Result<(), String> {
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

pub(super) fn is_template_required_file(relative: &str) -> bool {
    TEMPLATE_REQUIRED_ROOT_FILES.contains(&relative)
        || TEMPLATE_REQUIRED_PREFIXES
            .iter()
            .any(|prefix| relative.starts_with(prefix))
}

pub(super) fn required_template_files() -> impl Iterator<Item = &'static WorkspaceScaffoldFile> {
    WORKSPACE_SCAFFOLD_FILES.iter().filter(|file| {
        file.ownership == WorkspaceScaffoldOwnership::ScaffoldOwned
            && is_template_required_file(file.path)
    })
}

pub(super) fn normalize_template_file_bytes(bytes: &[u8]) -> &[u8] {
    let end = bytes.iter().rposition(|b| *b != b'\n').map_or(1, |i| i + 2);
    bytes.get(..end).unwrap_or(bytes)
}

fn collect_relative_files(
    root: &Path,
    current: &Path,
    files: &mut Vec<String>,
) -> std::io::Result<()> {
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
    let mut entries = fs::read_dir(current)?.collect::<Result<Vec<_>, _>>()?;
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
    let required_template_files = required_template_files().collect::<Vec<_>>();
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
        let path = workspace_root.join(prefix);
        if let Err(error) =
            collect_relative_files(workspace_root, &path, &mut extra_workspace_files)
        {
            eprintln!(
                "[workspace] Extra scaffold file scan incomplete: {:?}",
                error.kind()
            );
        }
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

pub(super) fn copy_workspace_scaffold(target: &Path) -> Result<(), String> {
    fs::create_dir_all(target)
        .map_err(|err| format!("Failed to create {}: {}", target.display(), err))?;

    for relative in WORKSPACE_SCAFFOLD_DIRS {
        if *relative == WORKSPACE_SCRATCH_DIR {
            continue;
        }
        let destination = target.join(relative);
        fs::create_dir_all(&destination)
            .map_err(|err| format!("Failed to create {}: {}", destination.display(), err))?;
    }

    let scratch_seed_path = format!("{WORKSPACE_SCRATCH_DIR}/.gitkeep");
    for scaffold_file in WORKSPACE_SCAFFOLD_FILES {
        if scaffold_file.path == scratch_seed_path {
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
        .find(|file| file.path == scratch_seed_path)
        .ok_or_else(|| format!("Embedded scaffold scratch seed {scratch_seed_path} is missing"))?;
    materialize_scaffold_scratch(target, scratch_seed.bytes)?;
    materialize_scaffold_artifacts(target)
}

pub(super) fn materialize_scaffold_artifacts(target: &Path) -> Result<(), String> {
    materialize_scaffold_directory(target, "artifacts")?;
    materialize_scaffold_directory(target, WORKSPACE_TOOLS_DIR)
}

fn materialize_scaffold_directory(target: &Path, relative: &str) -> Result<(), String> {
    use std::os::fd::AsRawFd;
    use std::os::unix::fs::OpenOptionsExt;

    let fail = |error: std::io::Error| {
        format!(
            "Failed to create scaffold {relative} directory at {}: {}; prior scaffold files were retained",
            target.join(relative).display(), error
        )
    };
    let root = fs::File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(target)
        .map_err(fail)?;
    let name = std::ffi::CString::new(relative)
        .map_err(|error| format!("Invalid scaffold directory name {relative}: {error}"))?;
    if unsafe { libc::mkdirat(root.as_raw_fd(), name.as_ptr(), 0o777) } < 0 {
        return Err(fail(std::io::Error::last_os_error()));
    }
    Ok(())
}

fn materialize_scaffold_scratch(target: &Path, gitkeep_bytes: &[u8]) -> Result<(), String> {
    use std::fs::File;
    use std::os::fd::{AsRawFd, FromRawFd};
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};

    let scratch_path = target.join(WORKSPACE_SCRATCH_DIR);
    let name = std::ffi::CString::new(WORKSPACE_SCRATCH_DIR)
        .map_err(|error| format!("Invalid scaffold scratch directory name: {error}"))?;
    let fail = |path: &Path, error: std::io::Error| {
        format!(
            "Failed to create scaffold scratch at {}: {}; prior scaffold files were retained",
            path.display(),
            error
        )
    };
    let root = File::options()
        .read(true)
        .custom_flags(libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC)
        .open(target)
        .map_err(|error| fail(target, error))?;
    let made = unsafe { libc::mkdirat(root.as_raw_fd(), name.as_ptr(), 0o777) };
    if made < 0 {
        let error = std::io::Error::last_os_error();
        if error.kind() != std::io::ErrorKind::AlreadyExists {
            return Err(fail(&scratch_path, error));
        }
    }
    let fd = unsafe {
        libc::openat(
            root.as_raw_fd(),
            name.as_ptr(),
            libc::O_RDONLY | libc::O_DIRECTORY | libc::O_NOFOLLOW | libc::O_CLOEXEC,
        )
    };
    if fd < 0 {
        return Err(fail(&scratch_path, std::io::Error::last_os_error()));
    }
    let scratch = unsafe { File::from_raw_fd(fd) };
    let path = scratch_path.join(".gitkeep");
    let fd = unsafe {
        libc::openat(
            scratch.as_raw_fd(),
            c".gitkeep".as_ptr(),
            libc::O_WRONLY | libc::O_CREAT | libc::O_EXCL | libc::O_NOFOLLOW | libc::O_CLOEXEC,
            0o666,
        )
    };
    if fd < 0 {
        return Err(fail(&path, std::io::Error::last_os_error()));
    }
    let mut file = unsafe { File::from_raw_fd(fd) };
    file.write_all(gitkeep_bytes)
        .map_err(|error| fail(&path, error))?;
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

pub(super) fn initialize_local_git(target: &Path) -> Result<(), String> {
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

pub(super) fn scaffold_preview() -> lifecycle::ScaffoldPreview {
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
