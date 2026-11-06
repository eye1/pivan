//! Native source effects only. No watcher registration or workspace-sync effects.
#[cfg(test)]
mod tests;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

// Serialize native source IO with explicit removal, including already queued saves.
static SOURCE_ACCESS: Mutex<()> = Mutex::new(());
static LIFECYCLE: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WorktreeRequest {
    workspace: String,
    checkout: String,
    operation: WorktreeOperation,
    expected: Option<String>,
    confirmation: Option<DestructiveConfirmation>,
}

#[derive(serde::Deserialize)]
enum DestructiveConfirmation {
    #[serde(rename = "discard-worktree")]
    DiscardWorktree,
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum WorktreeOperation {
    Inspect,
    Remove,
    InspectDestructive,
    RemoveDestructive,
}

pub(crate) fn cancel_lifecycle() -> Result<(), String> {
    if let Some(flag) = LIFECYCLE.lock().map_err(|e| e.to_string())?.as_ref() {
        flag.store(true, Ordering::Release);
    }
    Ok(())
}

pub(crate) fn worktree(request: WorktreeRequest) -> Result<serde_json::Value, String> {
    let _source = SOURCE_ACCESS.lock().map_err(|e| e.to_string())?;
    let cancelled = Arc::new(AtomicBool::new(false));
    *LIFECYCLE.lock().map_err(|e| e.to_string())? = Some(cancelled.clone());
    let workspace = crate::workspace_ops::current_workspace_root()?;
    if workspace.to_str() != Some(request.workspace.as_str()) {
        return Err("Worktree request belongs to a different selected workspace".into());
    }
    let repositories = pivan_repositories_root().ok_or("Repositories root unavailable")?;
    let worktrees = pivan_worktrees_root().ok_or("Worktrees root unavailable")?;
    let checkout =
        source_browser::checkout_root(&NativeSource, &repositories, &worktrees, &request.checkout)?;
    if !pivan_domain::source_browser::checkout_at_depth(&checkout, &worktrees, 2) {
        return Err("Primary clones and synthetic roots cannot be removed".into());
    }
    let operation = match (
        &request.operation,
        request.expected.as_deref(),
        &request.confirmation,
    ) {
        (WorktreeOperation::InspectDestructive, None, None) => {
            crate::app_operations::Operation::InspectDestructiveWorktree(&request.checkout)
        }
        (
            WorktreeOperation::RemoveDestructive,
            Some(expected),
            Some(DestructiveConfirmation::DiscardWorktree),
        ) if expected.len() == 64 && expected.bytes().all(|byte| byte.is_ascii_hexdigit()) => {
            crate::app_operations::Operation::RemoveDestructiveWorktree {
                checkout: &request.checkout,
                expected,
            }
        }
        (WorktreeOperation::Inspect, None, None) => {
            crate::app_operations::Operation::InspectSourceWorktree(&request.checkout)
        }
        (WorktreeOperation::Remove, Some(expected), None) if expected.len() == 64 => {
            crate::app_operations::Operation::RemoveSourceWorktree {
                checkout: &request.checkout,
                expected,
            }
        }
        _ => return Err("Inspect first and confirm the exact current worktree".into()),
    };
    let result = crate::app_operations::call_cancellable(&workspace, operation, Some(&cancelled))?;
    if result["workspace"].as_str() != Some(request.workspace.as_str())
        || result["checkout"].as_str() != Some(request.checkout.as_str())
    {
        return Err("Worktree result identity mismatch; reconcile before retrying".into());
    }
    Ok(result)
}

use base64::Engine;
use pivan_application::source_browser::{self, SourceAccess};
use pivan_domain::source_browser::SourceRequest;

use crate::workspace_ops::{pivan_repositories_root, pivan_worktrees_root};
use pivan_domain::workspace::files::FileTreeEntry;

struct NativeSource;

impl SourceAccess for NativeSource {
    fn directory_missing(&self, root: &Path, path: &Path) -> Result<bool, String> {
        crate::workspace_ops::directory_missing_beneath(root, path)
    }
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String> {
        path.canonicalize().map_err(|e| e.to_string())
    }
    fn path_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn path_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn file_size(&self, path: &Path) -> Result<u64, String> {
        path.metadata().map(|m| m.len()).map_err(|e| e.to_string())
    }
    fn directories(&self, root: &Path) -> Result<Vec<PathBuf>, String> {
        if !root.exists() {
            return Ok(vec![]);
        }
        let mut result = vec![];
        for entry in fs::read_dir(root).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            if entry.file_type().map_err(|e| e.to_string())?.is_dir() {
                result.push(entry.path());
            }
        }
        result.sort();
        Ok(result)
    }
    fn entries(&self, path: &Path) -> Result<Vec<FileTreeEntry>, String> {
        let mut entries = vec![];
        for entry in fs::read_dir(path).map_err(|e| e.to_string())? {
            let entry = entry.map_err(|e| e.to_string())?;
            let metadata = entry.metadata().ok();
            entries.push(FileTreeEntry {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry.path().to_string_lossy().to_string(),
                is_directory: metadata.as_ref().is_some_and(|m| m.is_dir()),
                is_file: metadata.as_ref().is_some_and(|m| m.is_file()),
            });
        }
        Ok(entries)
    }
    fn read(&self, path: &Path, image: bool) -> Result<String, String> {
        if image {
            let bytes = fs::read(path).map_err(|e| e.to_string())?;
            Ok(format!(
                "data:{};base64,{}",
                pivan_domain::workspace::files::infer_asset_mime_type(path),
                base64::engine::general_purpose::STANDARD.encode(bytes)
            ))
        } else {
            fs::read_to_string(path).map_err(|e| e.to_string())
        }
    }
    fn write(&self, path: &Path, content: &str) -> Result<(), String> {
        fs::write(path, content).map_err(|e| e.to_string())
    }
    fn create(&self, path: &Path, directory: bool) -> Result<(), String> {
        if directory {
            fs::create_dir(path)
        } else {
            OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .and_then(|mut f| f.write_all(b""))
        }
        .map_err(|e| e.to_string())
    }
    fn delete(&self, checkout: &Path, path: &Path, directory: bool) -> Result<(), String> {
        let _observation = crate::workspace_ops::begin_storage_change(checkout, path)?;
        crate::workspace_ops::remove_storage_entry(path, directory).map_err(|e| e.to_string())
    }
    fn open(&self, path: &Path) -> Result<(), String> {
        let status = if cfg!(target_os = "macos") {
            Command::new("open").arg(path).status()
        } else if cfg!(target_os = "windows") {
            Command::new("cmd")
                .args(["/C", "start", ""])
                .arg(path)
                .status()
        } else {
            Command::new("xdg-open").arg(path).status()
        }
        .map_err(|e| e.to_string())?;
        if !status.success() {
            return Err("Default app open failed".into());
        }
        Ok(())
    }
}

pub(crate) fn execute(request: SourceRequest) -> Result<serde_json::Value, String> {
    let _source = SOURCE_ACCESS.lock().map_err(|e| e.to_string())?;
    let repositories = pivan_repositories_root().ok_or("Repositories root is unavailable")?;
    let worktrees = pivan_worktrees_root().ok_or("Worktrees root is unavailable")?;
    execute_with_roots(request, &repositories, &worktrees)
}

#[cfg(test)]
pub(crate) fn execute_storage_fixture(
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    execute_with_roots(request, repositories, worktrees)
}

fn execute_with_roots(
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    source_browser::execute(&NativeSource, request, repositories, worktrees)
}
