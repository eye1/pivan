//! Native source effects only. No watcher registration or workspace-sync effects.
#[cfg(test)]
mod tests;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

use base64::Engine;
use pivan_application::source_browser::{self, SourceAccess};
use pivan_domain::source_browser::SourceRequest;

use crate::workspace_ops::{pivan_repositories_root, pivan_worktrees_root};
use pivan_domain::workspace::files::FileTreeEntry;

struct NativeSource;

impl SourceAccess for NativeSource {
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
    fn delete(&self, path: &Path, directory: bool) -> Result<(), String> {
        if directory {
            fs::remove_dir_all(path)
        } else {
            fs::remove_file(path)
        }
        .map_err(|e| e.to_string())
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
    let repositories = pivan_repositories_root().ok_or("Repositories root is unavailable")?;
    let worktrees = pivan_worktrees_root().ok_or("Worktrees root is unavailable")?;
    execute_with_roots(request, &repositories, &worktrees)
}

fn execute_with_roots(
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    source_browser::execute(&NativeSource, request, repositories, worktrees)
}
