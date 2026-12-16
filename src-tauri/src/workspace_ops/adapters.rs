use base64::Engine;
use pivan_application::workspace::files::{
    FileMutation, FileRead, PathAccess, SearchCatalog, SearchEntry, WriteAdmission,
};
use pivan_application::workspace::lifecycle::{Selection, Setup};
use pivan_domain::workspace::files::FileTreeEntry;
use pivan_domain::workspace::lifecycle::{
    WorkspaceClonePlan, WorkspaceScaffoldPlan, WorkspaceValidationResult,
};
use pivan_domain::workspace::WorkspaceSummary;
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::Command;

pub(super) struct NativeWorkspace;

impl Selection for NativeWorkspace {
    fn runtime_root(&self) -> Option<PathBuf> {
        super::runtime_workspace_root()
    }
    fn compatible_root(&self, root: &Path) -> bool {
        super::is_workspace_root(root)
    }
    fn persisted_root(&self) -> Option<PathBuf> {
        super::load_persisted_workspace_root()
    }
    fn publish_runtime(&self, root: PathBuf) {
        super::set_runtime_workspace_root(root);
    }
    fn environment_root(&self) -> Option<String> {
        std::env::var("PIVAN_WORKSPACE_ROOT").ok()
    }
    fn resolve_environment_root(&self, path: &Path) -> Result<PathBuf, String> {
        super::resolve_workspace_root(path)
    }
    fn validate(&self, root: &Path) -> WorkspaceValidationResult {
        super::validate_workspace_candidate(root)
    }
    fn persist(&self, root: &Path) -> Result<(), String> {
        super::persist_workspace_selection(root)
    }
    fn scan(&self, root: PathBuf) -> Result<WorkspaceSummary, String> {
        super::scan_workspace(root)
    }
    fn clear_persisted(&self) -> Result<(), String> {
        if let Some(path) = super::persisted_workspace_state_path() {
            match fs::remove_file(&path) {
                Ok(()) => {}
                Err(err) if err.kind() == std::io::ErrorKind::NotFound => {}
                Err(err) => return Err(format!("Failed to clear workspace selection: {err}")),
            }
        }
        Ok(())
    }
    fn clear_runtime(&self) {
        super::clear_runtime_workspace_root();
    }
}

impl Setup for NativeWorkspace {
    fn expand_target(&self, raw: &str) -> PathBuf {
        super::expand_home_path(raw)
    }
    fn clone_plan(&self, target: PathBuf, remote: String) -> WorkspaceClonePlan {
        super::build_clone_plan(target, remote)
    }
    fn scaffold_plan(&self, target: PathBuf) -> WorkspaceScaffoldPlan {
        super::build_scaffold_plan(target)
    }
    fn run_clone(&self, target: &Path, remote: &str) -> Result<(), String> {
        super::run_workspace_clone(target, remote)
    }
    fn materialize_scaffold(&self, target: &Path) -> Result<(), String> {
        super::copy_workspace_scaffold(target)
    }
    fn initialize_git(&self, target: &Path) -> Result<(), String> {
        super::initialize_local_git(target)
    }
}

impl FileRead for NativeWorkspace {
    fn resolve(&self, root: &Path, requested: &str, access: PathAccess) -> Result<PathBuf, String> {
        match access {
            PathAccess::Workspace => super::ensure_workspace_path(root, requested),
            PathAccess::AllowMissing => super::ensure_workspace_path_allow_missing(root, requested),
            PathAccess::Preview => {
                super::ensure_workspace_or_worktree_preview_path(root, requested)
            }
            PathAccess::DefaultApp => super::ensure_workspace_or_repository_path(root, requested),
        }
    }
    fn path_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn path_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn preview_size(&self, path: &Path) -> u64 {
        path.metadata().map(|m| m.len()).unwrap_or(0)
    }
    fn read_text(&self, path: &Path) -> Result<String, String> {
        fs::read_to_string(path)
            .map_err(|err| format!("Failed to read {}: {}", path.display(), err))
    }
    fn read_asset(&self, path: &Path, mime: &str) -> Result<String, String> {
        let bytes =
            fs::read(path).map_err(|err| format!("Failed to read {}: {}", path.display(), err))?;
        let encoded = base64::engine::general_purpose::STANDARD.encode(bytes);
        Ok(format!("data:{};base64,{}", mime, encoded))
    }
    fn directory_entries(&self, path: &Path) -> Result<Vec<FileTreeEntry>, String> {
        Ok(fs::read_dir(path)
            .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?
            .into_iter()
            .map(|entry| {
                let path = entry.path();
                let metadata = entry.metadata().ok();
                FileTreeEntry {
                    name: entry.file_name().to_string_lossy().to_string(),
                    path: path.display().to_string(),
                    is_directory: metadata.as_ref().is_some_and(|item| item.is_dir()),
                    is_file: metadata.as_ref().is_some_and(|item| item.is_file()),
                }
            })
            .collect())
    }
    fn open_default_app(&self, path: &Path) -> Result<(), String> {
        let status = if cfg!(target_os = "macos") {
            Command::new("/usr/bin/open").arg(path).status()
        } else if cfg!(target_os = "windows") {
            return Err("Opening in the default app is unsupported on Windows".into());
        } else {
            let opener = crate::exec_env::resolved_path("xdg-open").ok_or_else(|| {
                format!(
                    "Failed to open {}: xdg-open could not be found",
                    path.display()
                )
            })?;
            Command::new(opener).arg(path).status()
        }
        .map_err(|err| format!("Failed to open {}: {}", path.display(), err))?;
        if status.success() {
            Ok(())
        } else {
            Err(format!(
                "Default app open command failed for {}",
                path.display()
            ))
        }
    }
}

fn refuse_newer_task_write(root: &Path, path: &Path) -> Result<(), String> {
    let Ok(relative) = path.strip_prefix(root) else {
        return Ok(());
    };
    let mut components = relative.components();
    let Some(root_component) = components.next() else {
        return Ok(());
    };
    if root_component.as_os_str() != "epics" {
        return Ok(());
    }
    let Some(epic_component) = components.next() else {
        return Ok(());
    };
    let Some(task_component) = components.next() else {
        return Ok(());
    };
    let task = root
        .join(root_component)
        .join(epic_component)
        .join(task_component);
    let metadata = task.join("kanban.json");
    if let Ok(content) = fs::read_to_string(metadata) {
        if serde_json::from_str::<serde_json::Value>(&content)
            .ok()
            .and_then(|v| v.get("schemaVersion").and_then(|v| v.as_u64()))
            .is_some_and(|version| version >= 2)
        {
            return Err(
                "Historical/newer Kanban task records are read-only in this runtime".into(),
            );
        }
    }
    Ok(())
}

impl WriteAdmission for crate::task_resource_fence::AdmissionLease {
    fn record_write(&self, root: &Path, file: &Path) -> Result<(), String> {
        refuse_newer_task_write(root, file)?;
        self.record_write(root, file)
    }
}

fn note_task_write(path: &Path) {
    if let Ok(root) = super::current_workspace_root() {
        crate::workspace_scan::note_task_change(&root, path);
    }
}

impl FileMutation for NativeWorkspace {
    type Admission = crate::task_resource_fence::AdmissionLease;
    fn admit(&self, root: &Path) -> Result<Self::Admission, String> {
        crate::task_resource_fence::admit(root)
    }
    fn read_for_compare(&self, path: &Path) -> Result<String, String> {
        fs::read_to_string(path).map_err(|error| error.to_string())
    }
    fn write_text(&self, path: &Path, content: &str) -> Result<(), String> {
        let result = fs::write(path, content)
            .map_err(|err| format!("Failed to write {}: {}", path.display(), err));
        note_task_write(path);
        result
    }
    fn create_directory(&self, path: &Path) -> Result<(), String> {
        fs::create_dir(path).map_err(|err| format!("Failed to create {}: {}", path.display(), err))
    }
    fn create_file_exclusive(&self, path: &Path, content: &str) -> Result<(), String> {
        OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(path)
            .and_then(|mut file| file.write_all(content.as_bytes()))
            .map_err(|err| format!("Failed to create {}: {}", path.display(), err))?;
        note_task_write(path);
        Ok(())
    }
    fn remove_directory(&self, root: &Path, path: &Path) -> Result<(), String> {
        let _observation = super::storage_change::begin_workspace_delete(root, path)?;
        super::remove_storage_entry(path, true)
            .map_err(|err| format!("Failed to delete directory {}: {}", path.display(), err))
    }
    fn remove_file(&self, root: &Path, path: &Path) -> Result<(), String> {
        let _observation = super::storage_change::begin_workspace_delete(root, path)?;
        super::remove_storage_entry(path, false)
            .map_err(|err| format!("Failed to delete file {}: {}", path.display(), err))?;
        crate::workspace_scan::note_task_change(root, path);
        Ok(())
    }
}

impl SearchCatalog for NativeWorkspace {
    type Entry = fs::DirEntry;
    fn sorted_entries(&self, path: &Path) -> Result<Vec<Self::Entry>, String> {
        super::sorted_workspace_entries(path)
    }
    fn describe(&self, entry: Self::Entry) -> Option<SearchEntry> {
        let name = entry.file_name().to_string_lossy().to_string();
        let path = entry.path();
        let metadata = entry.metadata().ok()?;
        Some(SearchEntry {
            path,
            name,
            is_directory: metadata.is_dir(),
            is_file: metadata.is_file(),
        })
    }
    fn skipped_directory(&self, path: &Path, error: &str) {
        eprintln!(
            "[search_workspace_files] skipping directory {}: {}",
            path.display(),
            error
        );
    }
}

impl pivan_application::workspace::lifecycle::SetupFacts for NativeWorkspace {
    fn target_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn target_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn target_is_empty(&self, path: &Path) -> bool {
        fs::read_dir(path)
            .map(|mut entries| entries.next().is_none())
            .unwrap_or(false)
    }
    fn validate_existing(&self, path: &Path) -> WorkspaceValidationResult {
        super::validate_workspace_candidate(path)
    }
    fn scaffold_preview(&self) -> pivan_application::workspace::lifecycle::ScaffoldPreview {
        super::scaffold_preview()
    }
}

#[cfg(test)]
mod tests {
    use super::refuse_newer_task_write;
    use std::path::Path;

    #[test]
    fn refuse_newer_task_write_handles_non_ascii_path_components_without_panic() {
        let root = tempfile::tempdir().unwrap();
        let workspace = root.path();
        let non_ascii = workspace.join("epics/E123é-x/T0001-task/kanban.json");
        assert!(refuse_newer_task_write(workspace, &non_ascii).is_ok());
        let short = workspace.join("epics/E0001-valid/kanban.json");
        assert!(refuse_newer_task_write(workspace, &short).is_ok());
        let outside = Path::new("/other/epics/E0001-valid/T0001-task/kanban.json");
        assert!(refuse_newer_task_write(workspace, outside).is_ok());
    }
}
