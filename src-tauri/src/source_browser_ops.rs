//! On-demand checkout capabilities. No watcher registration or workspace-sync side effects.
#[cfg(test)]
mod tests;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Component, Path, PathBuf};
use std::process::Command;

use base64::Engine;
use serde::{Deserialize, Serialize};

use crate::workspace_ops::{pivan_repositories_root, pivan_worktrees_root};
use crate::{FileTreeEntry, MAX_FILE_SIZE, MAX_PREVIEW_FILE_SIZE};

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SourceCheckout {
    path: String,
    repository: String,
    name: String,
    kind: &'static str,
}

#[derive(Deserialize)]
#[serde(tag = "operation", rename_all = "camelCase")]
pub(crate) enum SourceRequest {
    Catalog,
    List {
        checkout: String,
        path: String,
    },
    Read {
        checkout: String,
        path: String,
        image: bool,
    },
    Write {
        checkout: String,
        path: String,
        content: String,
    },
    Create {
        checkout: String,
        path: String,
        name: String,
        directory: bool,
    },
    Delete {
        checkout: String,
        path: String,
    },
    Open {
        checkout: String,
        path: String,
    },
}

fn roots() -> Result<(PathBuf, PathBuf), String> {
    Ok((
        pivan_repositories_root().ok_or("Repositories root is unavailable")?,
        pivan_worktrees_root().ok_or("Worktrees root is unavailable")?,
    ))
}

fn ordinary_absolute(path: &Path) -> bool {
    path.is_absolute() && !path.components().any(|c| matches!(c, Component::ParentDir))
}

// Validate identity directly from the configured topology, never from a client-supplied root.
fn checkout_root(
    repositories: &Path,
    worktrees: &Path,
    requested: &str,
) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    if !ordinary_absolute(path) {
        return Err("Invalid source checkout path".into());
    }
    for (root, depth) in [(repositories, 1), (worktrees, 2)] {
        let Ok(root) = root.canonicalize() else {
            continue;
        };
        let Ok(relative) = path.strip_prefix(&root) else {
            continue;
        };
        if relative.components().count() != depth {
            continue;
        }
        let canonical = path.canonicalize().map_err(|e| e.to_string())?;
        // Catalog identities cannot be aliases, nor can group directories redirect authority.
        if canonical != path || !canonical.is_dir() || !canonical.join(".git").exists() {
            return Err("Source checkout is missing, aliased, or not a Git checkout".into());
        }
        return Ok(canonical);
    }
    Err("Path is not a configured source checkout".into())
}

fn target(checkout: &Path, requested: &str, allow_root: bool) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    if !ordinary_absolute(path) || !path.starts_with(checkout) {
        return Err("Path is outside source checkout".into());
    }
    let canonical = path
        .canonicalize()
        .map_err(|e| format!("Source path unavailable: {e}"))?;
    if !canonical.starts_with(checkout) || (!allow_root && canonical == checkout) {
        return Err("Protected source root or path outside checkout".into());
    }
    // Reject aliases for mutation safety: deleting a directory alias must never delete its target.
    if canonical != path {
        return Err("Source aliases are not supported".into());
    }
    Ok(canonical)
}

fn directories(root: &Path) -> Result<Vec<PathBuf>, String> {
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

fn catalog(repositories: &Path, worktrees: &Path) -> Result<Vec<SourceCheckout>, String> {
    let mut result = vec![];
    // Only these two configured roots and one worktree grouping level are enumerated.
    for (root, kind) in [(repositories, "primary"), (worktrees, "worktree")] {
        if !root.exists() {
            continue;
        }
        let root = root.canonicalize().map_err(|e| e.to_string())?;
        for group in directories(&root)? {
            let repository = group
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let candidates = if kind == "primary" {
                vec![group]
            } else {
                directories(&group)?
            };
            for path in candidates {
                if checkout_root(repositories, worktrees, &path.to_string_lossy()).is_err() {
                    continue;
                }
                result.push(SourceCheckout {
                    name: path
                        .file_name()
                        .unwrap_or_default()
                        .to_string_lossy()
                        .to_string(),
                    path: path.to_string_lossy().to_string(),
                    repository: repository.clone(),
                    kind,
                });
            }
        }
    }
    Ok(result)
}

fn list(path: &Path) -> Result<Vec<FileTreeEntry>, String> {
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
    entries.sort_by(|a, b| {
        b.is_directory
            .cmp(&a.is_directory)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });
    Ok(entries)
}

pub(crate) fn execute(request: SourceRequest) -> Result<serde_json::Value, String> {
    let (repositories, worktrees) = roots()?;
    execute_with_roots(request, &repositories, &worktrees)
}

fn execute_with_roots(
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    use SourceRequest::*;
    let (checkout, path, allow_root) = match &request {
        Catalog => {
            return serde_json::to_value(catalog(repositories, worktrees)?)
                .map_err(|e| e.to_string())
        }
        List { checkout, path } | Create { checkout, path, .. } => (checkout, path, true),
        Read { checkout, path, .. }
        | Write { checkout, path, .. }
        | Delete { checkout, path }
        | Open { checkout, path } => (checkout, path, false),
    };
    let checkout = checkout_root(repositories, worktrees, checkout)?;
    let path = target(&checkout, path, allow_root)?;
    match request {
        Catalog => unreachable!(),
        List { .. } => serde_json::to_value(list(&path)?).map_err(|e| e.to_string()),
        Read { image, .. } => {
            if !path.is_file() {
                return Err("Not a source file".into());
            }
            if path.metadata().map_err(|e| e.to_string())?.len() > MAX_PREVIEW_FILE_SIZE {
                return Err("File too large to preview in Pivan (limit 2 MiB)".into());
            }
            let content = if image {
                let bytes = fs::read(&path).map_err(|e| e.to_string())?;
                format!(
                    "data:{};base64,{}",
                    crate::workspace_ops::infer_asset_mime_type(&path),
                    base64::engine::general_purpose::STANDARD.encode(bytes)
                )
            } else {
                fs::read_to_string(&path).map_err(|e| e.to_string())?
            };
            Ok(serde_json::Value::String(content))
        }
        Write { content, .. } => {
            if !path.is_file() || content.len() as u64 > MAX_FILE_SIZE {
                return Err("Invalid source file or content too large".into());
            }
            fs::write(path, content).map_err(|e| e.to_string())?;
            Ok(serde_json::Value::Null)
        }
        Create {
            name, directory, ..
        } => {
            let name = crate::workspace_ops::validate_new_entry_name(&name)?;
            let child = path.join(name);
            if directory {
                fs::create_dir(&child).map_err(|e| e.to_string())?;
            } else {
                OpenOptions::new()
                    .write(true)
                    .create_new(true)
                    .open(&child)
                    .and_then(|mut f| f.write_all(b""))
                    .map_err(|e| e.to_string())?;
            }
            Ok(serde_json::Value::String(
                child.to_string_lossy().to_string(),
            ))
        }
        Delete { .. } => {
            if path.is_dir() {
                fs::remove_dir_all(path)
            } else {
                fs::remove_file(path)
            }
            .map_err(|e| e.to_string())?;
            Ok(serde_json::Value::Null)
        }
        Open { .. } => {
            let status = if cfg!(target_os = "macos") {
                Command::new("open").arg(&path).status()
            } else if cfg!(target_os = "windows") {
                Command::new("cmd")
                    .args(["/C", "start", ""])
                    .arg(&path)
                    .status()
            } else {
                Command::new("xdg-open").arg(&path).status()
            }
            .map_err(|e| e.to_string())?;
            if !status.success() {
                return Err("Default app open failed".into());
            }
            Ok(serde_json::Value::Null)
        }
    }
}
