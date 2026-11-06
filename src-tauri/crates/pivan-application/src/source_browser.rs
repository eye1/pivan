//! On-demand source operations. Configured roots come from composition, never the
//! request. Fresh identity checks precede each operation; observations are not
//! cached permits. No watcher, workspace selection or native-sync capability.
use pivan_domain::source_browser::{
    checkout_at_depth, ordinary_absolute, validate_target_identity, validate_target_request,
    SourceCheckout, SourceRequest,
};
use pivan_domain::workspace::files::{
    validate_new_entry_name, FileTreeEntry, MAX_FILE_SIZE, MAX_PREVIEW_FILE_SIZE,
};
use std::path::{Path, PathBuf};

/// Concrete filesystem/OS effects. Keep native failure strings and lazy observation
/// order; source authority differs from workspace editor/admission semantics.
pub trait SourceAccess {
    fn canonical_path(&self, path: &Path) -> Result<PathBuf, String>;
    /// Observe absence without following aliases, including missing ancestors.
    fn directory_missing(&self, root: &Path, path: &Path) -> Result<bool, String>;
    fn path_exists(&self, path: &Path) -> bool;
    fn path_is_directory(&self, path: &Path) -> bool;
    fn path_is_file(&self, path: &Path) -> bool;
    fn file_size(&self, path: &Path) -> Result<u64, String>;
    fn directories(&self, path: &Path) -> Result<Vec<PathBuf>, String>;
    fn entries(&self, path: &Path) -> Result<Vec<FileTreeEntry>, String>;
    fn read(&self, path: &Path, image: bool) -> Result<String, String>;
    fn write(&self, path: &Path, content: &str) -> Result<(), String>;
    fn create(&self, path: &Path, directory: bool) -> Result<(), String>;
    fn delete(&self, checkout: &Path, path: &Path, directory: bool) -> Result<(), String>;
    fn open(&self, path: &Path) -> Result<(), String>;
}

pub fn checkout_root(
    io: &impl SourceAccess,
    repositories: &Path,
    worktrees: &Path,
    requested: &str,
) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    if !ordinary_absolute(path) {
        return Err("Invalid source checkout path".into());
    }
    for (root, depth) in [(repositories, 1), (worktrees, 2)] {
        let Ok(root) = io.canonical_path(root) else {
            continue;
        };
        if !checkout_at_depth(path, &root, depth) {
            continue;
        }
        let canonical = io.canonical_path(path)?;
        if canonical != path
            || !io.path_is_directory(&canonical)
            || !io.path_exists(&canonical.join(".git"))
        {
            return Err("Source checkout is missing, aliased, or not a Git checkout".into());
        }
        return Ok(canonical);
    }
    Err("Path is not a configured source checkout".into())
}

fn target(
    io: &impl SourceAccess,
    checkout: &Path,
    requested: &str,
    allow_root: bool,
) -> Result<PathBuf, String> {
    let path = Path::new(requested);
    validate_target_request(checkout, path)?;
    let canonical = io
        .canonical_path(path)
        .map_err(|e| format!("Source path unavailable: {e}"))?;
    validate_target_identity(checkout, path, &canonical, allow_root)?;
    Ok(canonical)
}

pub fn catalog(
    io: &impl SourceAccess,
    repositories: &Path,
    worktrees: &Path,
) -> Result<Vec<SourceCheckout>, String> {
    let mut result = vec![];
    for (root, kind) in [(repositories, "primary"), (worktrees, "worktree")] {
        if !io.path_exists(root) {
            continue;
        }
        let root = io.canonical_path(root)?;
        for group in io.directories(&root)? {
            let repository = group
                .file_name()
                .unwrap_or_default()
                .to_string_lossy()
                .to_string();
            let candidates = if kind == "primary" {
                vec![group]
            } else {
                io.directories(&group)?
            };
            for path in candidates {
                if checkout_root(io, repositories, worktrees, &path.to_string_lossy()).is_err() {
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

pub fn execute(
    io: &impl SourceAccess,
    request: SourceRequest,
    repositories: &Path,
    worktrees: &Path,
) -> Result<serde_json::Value, String> {
    use SourceRequest::*;
    let (checkout, path, allow_root) = match &request {
        Catalog => {
            return serde_json::to_value(catalog(io, repositories, worktrees)?)
                .map_err(|e| e.to_string())
        }
        DirectoryMissing { checkout } => {
            let path = Path::new(checkout);
            if !ordinary_absolute(path) {
                return Err("Invalid source checkout path".into());
            }
            for (root, depth) in [(repositories, 1), (worktrees, 2)] {
                let Ok(root) = io.canonical_path(root) else {
                    continue;
                };
                if checkout_at_depth(path, &root, depth) {
                    return io
                        .directory_missing(&root, path)
                        .map(serde_json::Value::Bool);
                }
            }
            return Err("Path is not a configured source checkout".into());
        }
        List { checkout, path } | Create { checkout, path, .. } => (checkout, path, true),
        Read { checkout, path, .. }
        | Write { checkout, path, .. }
        | Delete { checkout, path }
        | Open { checkout, path } => (checkout, path, false),
    };
    let checkout = checkout_root(io, repositories, worktrees, checkout)?;
    let path = target(io, &checkout, path, allow_root)?;
    match request {
        Catalog | DirectoryMissing { .. } => unreachable!(),
        List { .. } => {
            let mut entries = io.entries(&path)?;
            entries.sort_by(|a, b| {
                b.is_directory
                    .cmp(&a.is_directory)
                    .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
            });
            serde_json::to_value(entries).map_err(|e| e.to_string())
        }
        Read { image, .. } => {
            if !io.path_is_file(&path) {
                return Err("Not a source file".into());
            }
            if io.file_size(&path)? > MAX_PREVIEW_FILE_SIZE {
                return Err("File too large to preview in Pivan (limit 2 MiB)".into());
            }
            Ok(serde_json::Value::String(io.read(&path, image)?))
        }
        Write { content, .. } => {
            if !io.path_is_file(&path) || content.len() as u64 > MAX_FILE_SIZE {
                return Err("Invalid source file or content too large".into());
            }
            io.write(&path, &content)?;
            Ok(serde_json::Value::Null)
        }
        Create {
            name, directory, ..
        } => {
            let child = path.join(validate_new_entry_name(&name)?);
            io.create(&child, directory)?;
            Ok(serde_json::Value::String(
                child.to_string_lossy().to_string(),
            ))
        }
        Delete { .. } => {
            io.delete(&checkout, &path, io.path_is_directory(&path))?;
            Ok(serde_json::Value::Null)
        }
        Open { .. } => {
            io.open(&path)?;
            Ok(serde_json::Value::Null)
        }
    }
}

#[cfg(test)]
mod tests;
