mod cache;
pub mod dropped_entries;
#[cfg(test)]
mod file_tests;
pub mod files;
pub mod lifecycle;
#[cfg(test)]
mod lifecycle_tests;
pub mod metadata;

#[cfg(test)]
mod tests;
pub use cache::{task_path_for_hint, FileStamp, SummaryCache};
use metadata::{
    derive_task_dates, read_epic_status, read_first_optional_section, read_optional_section,
    read_task_brief_sources, read_task_created_by, read_task_created_date,
    read_task_creation_state, read_task_lock, read_task_status, TaskRead,
};
use pivan_domain::task::{friction, identity, metadata::split_prefixed_name};
use pivan_domain::workspace::{
    EpicSummary, RepoSummary, TaskSummary, WorkspaceCurrentUser, WorkspaceSummary,
};
use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

pub struct Directory {
    pub name: String,
    pub path: PathBuf,
}

pub trait WorkspaceCatalog: TaskRead {
    fn path_exists(&self, path: &Path) -> bool;
    fn path_is_directory(&self, path: &Path) -> bool;
    fn path_is_file(&self, path: &Path) -> bool;
    fn path_is_symlink(&self, path: &Path) -> bool;
    fn file_stamp(&self, path: &Path) -> FileStamp;
    fn read_friction_text(&self, path: &Path) -> Result<Option<String>, String>;
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String>;
    fn current_user(&self, root: &Path) -> WorkspaceCurrentUser;
    fn historical_paths(&self, root: &Path) -> Result<BTreeMap<String, String>, String>;
}

pub fn scan_workspace(
    catalog: &impl WorkspaceCatalog,
    root_path: PathBuf,
    repositories_root: &Path,
) -> Result<WorkspaceSummary, String> {
    scan_with(catalog, &root_path, repositories_root, |entry| {
        let friction = catalog.read_friction_text(&entry.path.join("friction.md"));
        scan_task(catalog, catalog, entry, friction.ok().flatten())
    })
}

fn validate_root(catalog: &impl WorkspaceCatalog, root: &Path) -> Result<(), String> {
    if !catalog.path_exists(root) {
        return Err(format!("Workspace does not exist: {}", root.display()));
    }
    if !catalog.path_is_directory(root) {
        return Err(format!("Workspace is not a directory: {}", root.display()));
    }
    Ok(())
}

fn scan_with(
    catalog: &impl WorkspaceCatalog,
    root: &Path,
    repositories_root: &Path,
    mut task: impl FnMut(&Directory) -> TaskSummary,
) -> Result<WorkspaceSummary, String> {
    validate_root(catalog, root)?;
    let current_user = catalog.current_user(root);
    let mut epics = Vec::new();
    for entry in epic_directories(catalog, &root.join("epics"))? {
        let mut epic = scan_epic(catalog, &entry);
        epic.tasks = task_directories(catalog, &entry.path)?
            .iter()
            .map(&mut task)
            .collect();
        epics.push(epic);
    }
    let repos = scan_repos(catalog, repositories_root)?;
    Ok(WorkspaceSummary {
        root: root.display().to_string(),
        repositories_root: repositories_root.display().to_string(),
        epics,
        repos,
        current_user,
        historical_task_paths: catalog.historical_paths(root)?,
    })
}

fn epic_directories(
    catalog: &impl WorkspaceCatalog,
    root: &Path,
) -> Result<Vec<Directory>, String> {
    if !catalog.path_exists(root) {
        return Ok(Vec::new());
    }
    let mut entries = catalog.sorted_directories(root)?;
    entries.retain(|entry| entry.name.starts_with('E'));
    Ok(entries)
}

fn scan_epic(catalog: &impl WorkspaceCatalog, entry: &Directory) -> EpicSummary {
    let (id, slug) = split_prefixed_name(&entry.name, '-');
    EpicSummary {
        id,
        slug,
        path: entry.path.display().to_string(),
        status_text: read_epic_status(catalog, &entry.path.join("epic.md")),
        tasks: Vec::new(),
    }
}

fn task_directories(
    catalog: &impl WorkspaceCatalog,
    epic: &Path,
) -> Result<Vec<Directory>, String> {
    let mut entries = catalog.sorted_directories(epic)?;
    entries.retain(|entry| identity::task_directory_candidate(&entry.name));
    for entry in &entries {
        validate_task_directory(catalog, entry)?;
    }
    Ok(entries)
}

fn validate_task_directory(
    catalog: &impl WorkspaceCatalog,
    entry: &Directory,
) -> Result<(), String> {
    if identity::task_parts(&entry.name).is_none() || catalog.path_is_symlink(&entry.path) {
        return Err(format!(
            "Invalid task directory {}. {}",
            entry.path.display(),
            identity::MIGRATION_GUIDANCE
        ));
    }
    Ok(())
}

fn scan_task(
    catalog: &impl WorkspaceCatalog,
    reader: &impl TaskRead,
    entry: &Directory,
    friction_text: Option<String>,
) -> TaskSummary {
    let task_path = &entry.path;
    let (id, slug) = split_prefixed_name(&entry.name, '-');
    let checklist_path = task_path.join("checklist.md");
    let plan_path = task_path.join("plan.md");
    let has_checklist = catalog.path_exists(&checklist_path);
    let has_tech_spec = catalog.path_is_file(&task_path.join("tech-spec.md"));
    let (status_text, progress_text, progress_percent) = if has_checklist {
        read_task_status(reader, &checklist_path)
    } else {
        (None, None, None)
    };
    let lock = read_task_lock(reader, &task_path.join(".lock"));
    let mut kanban = metadata::read_task_kanban_metadata(reader, task_path);
    let kanban_read_warnings = kanban
        .as_mut()
        .map(|metadata| std::mem::take(&mut metadata.read_warnings))
        .unwrap_or_default();
    let (completed_at, terminal_at) =
        derive_task_dates(reader, task_path, status_text.as_deref(), kanban.as_ref());

    TaskSummary {
        id,
        slug,
        path: task_path.display().to_string(),
        has_checklist,
        has_tech_spec,
        unprocessed_friction_count: friction_text
            .map(|content| friction::count_unprocessed_entries(&content)),
        status_text,
        progress_text,
        progress_percent,
        task_creation_state: read_task_creation_state(reader, &checklist_path, Some(&plan_path)),
        created_by: has_checklist
            .then(|| read_task_created_by(reader, &checklist_path))
            .flatten(),
        created_date: has_checklist
            .then(|| read_task_created_date(reader, &checklist_path))
            .flatten(),
        completed_at,
        terminal_at,
        goal_text: read_optional_section(reader, &checklist_path, "Goal"),
        whats_left_text: read_first_optional_section(
            reader,
            &checklist_path,
            &["👉 What's left", "What's left"],
        ),
        notes_text: read_optional_section(reader, &checklist_path, "Notes"),
        plan_goal_text: read_optional_section(reader, &plan_path, "Goal"),
        plan_summary_text: read_optional_section(reader, &plan_path, "Approach"),
        brief_sources: read_task_brief_sources(reader, &checklist_path, &plan_path),
        lock,
        kanban,
        kanban_read_warnings,
    }
}

fn scan_repos(
    catalog: &impl WorkspaceCatalog,
    repos_root: &Path,
) -> Result<Vec<RepoSummary>, String> {
    if !catalog.path_exists(repos_root) {
        return Ok(Vec::new());
    }
    Ok(catalog
        .sorted_directories(repos_root)?
        .into_iter()
        .map(|entry| RepoSummary {
            name: entry.name,
            path: entry.path.display().to_string(),
            is_git_repo: catalog.path_exists(&entry.path.join(".git")),
        })
        .collect())
}
