use super::{adapters::NativeWorkspace, current_workspace_root, dropped_entries};
use pivan_application::workspace::files;
use pivan_domain::workspace::dropped_entries::{DropResult, DroppedEntry};
use std::path::Path;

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

pub(crate) fn delete_workspace_entry(path: String) -> Result<(), String> {
    let root = current_workspace_root()?;
    files::delete_entry(&NativeWorkspace, &root, &path)
}

pub(crate) fn import_dropped_entries(
    workspace_root: String,
    target_dir: String,
    sources: Vec<DroppedEntry>,
) -> Result<Vec<DropResult>, String> {
    dropped_entries::import(Path::new(&workspace_root), Path::new(&target_dir), &sources)
}
