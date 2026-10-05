//! Bounded editor operations, search and fixed prompt reads. Roots are explicit
//! per operation. Native adapters perform fresh canonicalization and mutations;
//! paths returned here are not durable permits. Admission leases live through
//! the complete mutation, including stale-write comparison after invalidation.
use pivan_domain::workspace::files::{
    infer_asset_mime_type, preview_size_error, prompt_relative_path, should_skip_search_directory,
    validate_new_entry_name, workspace_relative_display_path, FileSearchResult, FileTreeEntry,
    WorkspacePromptTemplate, MAX_FILE_SIZE, MAX_PREVIEW_FILE_SIZE, PROMPT_ROOT,
    PROMPT_TEMPLATE_MAX_BYTES,
};
use std::path::{Path, PathBuf};

#[derive(Clone, Copy)]
pub enum PathAccess {
    Workspace,
    AllowMissing,
    Preview,
    DefaultApp,
}

pub trait FileRead {
    fn resolve(&self, root: &Path, requested: &str, access: PathAccess) -> Result<PathBuf, String>;
    fn path_is_file(&self, path: &Path) -> bool;
    fn path_is_directory(&self, path: &Path) -> bool;
    fn path_exists(&self, path: &Path) -> bool;
    fn preview_size(&self, path: &Path) -> u64;
    fn read_text(&self, path: &Path) -> Result<String, String>;
    fn read_asset(&self, path: &Path, mime: &str) -> Result<String, String>;
    fn directory_entries(&self, path: &Path) -> Result<Vec<FileTreeEntry>, String>;
    fn open_default_app(&self, path: &Path) -> Result<(), String>;
}

pub trait WriteAdmission {
    fn record_write(&self, root: &Path, file: &Path) -> Result<(), String>;
}

pub trait FileMutation: FileRead {
    type Admission: WriteAdmission;
    fn admit(&self, root: &Path) -> Result<Self::Admission, String>;
    fn read_for_compare(&self, path: &Path) -> Result<String, String>;
    fn write_text(&self, path: &Path, content: &str) -> Result<(), String>;
    fn create_directory(&self, path: &Path) -> Result<(), String>;
    fn create_file_exclusive(&self, path: &Path, content: &str) -> Result<(), String>;
    fn remove_directory(&self, path: &Path) -> Result<(), String>;
    fn remove_file(&self, path: &Path) -> Result<(), String>;
}

pub fn read_directory(
    io: &impl FileRead,
    root: &Path,
    requested: &str,
) -> Result<Vec<FileTreeEntry>, String> {
    let path = io.resolve(root, requested, PathAccess::Workspace)?;
    if !io.path_is_directory(&path) {
        return Err(format!("Not a directory: {}", path.display()));
    }
    let mut entries = io.directory_entries(&path)?;
    entries.sort_by(
        |left, right| match (left.is_directory, right.is_directory) {
            (true, false) => std::cmp::Ordering::Less,
            (false, true) => std::cmp::Ordering::Greater,
            _ => left.name.to_lowercase().cmp(&right.name.to_lowercase()),
        },
    );
    Ok(entries)
}

fn preview_path(io: &impl FileRead, root: &Path, requested: &str) -> Result<PathBuf, String> {
    let path = io.resolve(root, requested, PathAccess::Preview)?;
    if !io.path_is_file(&path) {
        return Err(format!("Not a file: {}", path.display()));
    }
    let size = io.preview_size(&path);
    if size > MAX_PREVIEW_FILE_SIZE {
        return Err(preview_size_error(size));
    }
    Ok(path)
}

pub fn read_file(io: &impl FileRead, root: &Path, requested: &str) -> Result<String, String> {
    io.read_text(&preview_path(io, root, requested)?)
}

pub fn read_asset(io: &impl FileRead, root: &Path, requested: &str) -> Result<String, String> {
    let path = preview_path(io, root, requested)?;
    io.read_asset(&path, infer_asset_mime_type(&path))
}

pub fn open_default_app(io: &impl FileRead, root: &Path, requested: &str) -> Result<(), String> {
    io.open_default_app(&io.resolve(root, requested, PathAccess::DefaultApp)?)
}

pub fn write_file(
    io: &impl FileMutation,
    root: &Path,
    requested: &str,
    content: &str,
    expected: Option<&str>,
) -> Result<(), String> {
    let admission = io.admit(root)?;
    let path = io.resolve(root, requested, PathAccess::Workspace)?;
    if !io.path_exists(&path) {
        return Err(format!("File does not exist: {}", path.display()));
    }
    if !io.path_is_file(&path) {
        return Err(format!("Not a file: {}", path.display()));
    }
    if content.len() as u64 > MAX_FILE_SIZE {
        return Err(format!(
            "Content too large to write ({} MB)",
            content.len() / 1024 / 1024
        ));
    }
    admission.record_write(root, &path)?;
    if let Some(expected) = expected {
        if io.read_for_compare(&path)? != expected {
            return Err("Workspace file changed since read; discard this stale write and reread current state".into());
        }
    }
    io.write_text(&path, content)
}

pub fn create_directory(
    io: &impl FileMutation,
    root: &Path,
    parent: &str,
    name: &str,
) -> Result<String, String> {
    let admission = io.admit(root)?;
    let parent = io.resolve(root, parent, PathAccess::AllowMissing)?;
    let name = validate_new_entry_name(name)?;
    if !io.path_is_directory(&parent) {
        return Err(format!("Not a directory: {}", parent.display()));
    }
    let path = parent.join(name);
    admission.record_write(root, &path)?;
    io.create_directory(&path)?;
    Ok(path.display().to_string())
}

pub fn create_file(
    io: &impl FileMutation,
    root: &Path,
    parent: &str,
    name: &str,
    content: Option<&str>,
) -> Result<String, String> {
    let admission = io.admit(root)?;
    let parent = io.resolve(root, parent, PathAccess::AllowMissing)?;
    let name = validate_new_entry_name(name)?;
    if !io.path_is_directory(&parent) {
        return Err(format!("Not a directory: {}", parent.display()));
    }
    let path = parent.join(name);
    admission.record_write(root, &path)?;
    io.create_file_exclusive(&path, content.unwrap_or_default())?;
    Ok(path.display().to_string())
}

pub fn delete_entry(io: &impl FileMutation, root: &Path, requested: &str) -> Result<(), String> {
    let admission = io.admit(root)?;
    let path = io.resolve(root, requested, PathAccess::AllowMissing)?;
    if path == root {
        return Err("Refusing to delete workspace root".to_string());
    }
    admission.record_write(root, &path)?;
    if io.path_is_directory(&path) {
        io.remove_directory(&path)
    } else if io.path_is_file(&path) {
        io.remove_file(&path)
    } else {
        Err(format!("Path does not exist: {}", path.display()))
    }
}

/// Enumeration retains native sorting and lazy metadata observations. Child
/// directory failures are logged/skipped; a root failure is returned. The native
/// command is synchronous; stale result cancellation remains frontend-owned.
pub struct SearchEntry {
    pub path: PathBuf,
    pub name: String,
    pub is_directory: bool,
    pub is_file: bool,
}

pub trait SearchCatalog {
    type Entry;
    fn sorted_entries(&self, path: &Path) -> Result<Vec<Self::Entry>, String>;
    fn describe(&self, entry: Self::Entry) -> Option<SearchEntry>;
    fn skipped_directory(&self, path: &Path, error: &str);
}

pub fn search(
    io: &impl SearchCatalog,
    root: &Path,
    query: &str,
    limit: Option<usize>,
) -> Result<Vec<FileSearchResult>, String> {
    let query = query.trim().to_lowercase();
    if query.is_empty() {
        return Ok(Vec::new());
    }
    let mut results = Vec::new();
    collect_search(
        io,
        root,
        root,
        &query,
        limit.unwrap_or(80).clamp(1, 500),
        &mut results,
    )?;
    results.sort_by(|left, right| left.relative_path.cmp(&right.relative_path));
    Ok(results)
}

fn collect_search(
    io: &impl SearchCatalog,
    root: &Path,
    current: &Path,
    query: &str,
    limit: usize,
    results: &mut Vec<FileSearchResult>,
) -> Result<(), String> {
    if results.len() >= limit {
        return Ok(());
    }
    for entry in io.sorted_entries(current)? {
        if results.len() >= limit {
            break;
        }
        let Some(entry) = io.describe(entry) else {
            continue;
        };
        let path = entry.path.as_path();
        if entry.is_directory {
            if !should_skip_search_directory(&entry.name) {
                if let Err(error) = collect_search(io, root, path, query, limit, results) {
                    io.skipped_directory(path, &error);
                }
            }
        } else if entry.is_file && entry.name.to_lowercase().contains(query) {
            results.push(FileSearchResult {
                relative_path: workspace_relative_display_path(root, path),
                name: entry.name,
                path: entry.path.display().to_string(),
            });
        }
    }
    Ok(())
}

pub trait PromptRead {
    fn selected_root(&self) -> Result<PathBuf, String>;
    fn resolve_inside_workspace(&self, path: &Path, root: &Path) -> Result<PathBuf, String>;
    fn resolve_prompt_folder(&self, path: &Path) -> Result<PathBuf, String>;
    fn prompt_is_file(&self, path: &Path) -> bool;
    fn prompt_size(&self, path: &Path, id: &str, relative: &str) -> Result<u64, String>;
    fn read_prompt(&self, path: &Path, id: &str, relative: &str) -> Result<String, String>;
}

pub fn read_prompt(io: &impl PromptRead, id: String) -> Result<WorkspacePromptTemplate, String> {
    let relative_path = prompt_relative_path(&id).ok_or_else(|| {
        format!("Unknown Pivan prompt template id {id:?}; use a fixed GUI-owned prompt id")
    })?;
    let root = io.selected_root()?;
    let path = root.join(relative_path);
    let canonical = io.resolve_inside_workspace(&path, &root)?;
    let prompt_root = io.resolve_prompt_folder(&root.join(PROMPT_ROOT))?;
    if !canonical.starts_with(&prompt_root) {
        return Err(format!(
            "Prompt template {id} must live under {PROMPT_ROOT}: {}",
            path.display()
        ));
    }
    if !io.prompt_is_file(&canonical) {
        return Err(format!(
            "Prompt template {id} is missing at {relative_path}; restore the file and retry"
        ));
    }
    let size = io.prompt_size(&canonical, &id, relative_path)?;
    if size > PROMPT_TEMPLATE_MAX_BYTES {
        return Err(format!("Prompt template {id} at {relative_path} is too large ({size} bytes; limit {PROMPT_TEMPLATE_MAX_BYTES})"));
    }
    let content = io.read_prompt(&canonical, &id, relative_path)?;
    Ok(WorkspacePromptTemplate {
        id,
        relative_path: relative_path.to_string(),
        path: canonical.display().to_string(),
        content,
    })
}
