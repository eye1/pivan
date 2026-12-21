use super::selection_state::runtime_workspace_root;
use super::setup::{normalize_template_file_bytes, required_template_files};
use serde::Serialize;
use std::fs::{self, OpenOptions};
use std::io::Read;
use std::path::Path;

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WorkspaceOwnedTemplateDriftReport {
    pub(super) workspace_root: String,
    pub(super) checked_required_file_count: usize,
    pub(super) missing_required_files: Vec<String>,
    pub(super) changed_required_files: Vec<String>,
}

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

pub(super) fn check_owned_workspace_template(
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
    for file in required_template_files() {
        report.checked_required_file_count += 1;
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
