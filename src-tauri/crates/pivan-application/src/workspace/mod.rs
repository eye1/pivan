#[cfg(test)]
mod file_tests;
pub mod files;
pub mod lifecycle;
#[cfg(test)]
mod lifecycle_tests;
pub mod metadata;

#[cfg(test)]
mod tests;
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
    fn read_friction_text(&self, path: &Path) -> Option<String>;
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String>;
    fn current_user(&self, root: &Path) -> WorkspaceCurrentUser;
    fn historical_paths(&self, root: &Path) -> Result<BTreeMap<String, String>, String>;
}

pub fn scan_workspace(
    catalog: &impl WorkspaceCatalog,
    root_path: PathBuf,
    repositories_root: &Path,
) -> Result<WorkspaceSummary, String> {
    if !catalog.path_exists(&root_path) {
        return Err(format!("Workspace does not exist: {}", root_path.display()));
    }
    if !catalog.path_is_directory(&root_path) {
        return Err(format!(
            "Workspace is not a directory: {}",
            root_path.display()
        ));
    }

    let current_user = catalog.current_user(&root_path);
    let epics = scan_epics(catalog, &root_path.join("epics"))?;
    let repos = scan_repos(catalog, repositories_root)?;

    Ok(WorkspaceSummary {
        root: root_path.display().to_string(),
        repositories_root: repositories_root.display().to_string(),
        epics,
        repos,
        current_user,
        historical_task_paths: catalog.historical_paths(&root_path)?,
    })
}

fn scan_epics(
    catalog: &impl WorkspaceCatalog,
    epics_root: &Path,
) -> Result<Vec<EpicSummary>, String> {
    if !catalog.path_exists(epics_root) {
        return Ok(Vec::new());
    }

    let mut epics = Vec::new();
    for entry in catalog.sorted_directories(epics_root)? {
        let file_name = entry.name.clone();
        if !file_name.starts_with('E') {
            continue;
        }

        let (id, slug) = split_prefixed_name(&file_name, '-');
        let status_text = read_epic_status(catalog, &entry.path.join("epic.md"));
        let tasks = scan_tasks(catalog, &entry.path)?;
        epics.push(EpicSummary {
            id,
            slug,
            path: entry.path.display().to_string(),
            status_text,
            tasks,
        });
    }

    Ok(epics)
}

fn scan_tasks(
    catalog: &impl WorkspaceCatalog,
    epic_path: &Path,
) -> Result<Vec<TaskSummary>, String> {
    let mut tasks = Vec::new();

    for entry in catalog.sorted_directories(epic_path)? {
        let file_name = entry.name.clone();
        if !identity::task_directory_candidate(&file_name) {
            continue;
        }

        let task_path = entry.path.clone();
        if identity::task_parts(&file_name).is_none() || catalog.path_is_symlink(&task_path) {
            return Err(format!(
                "Invalid task directory {}. {}",
                task_path.display(),
                identity::MIGRATION_GUIDANCE
            ));
        }
        let (id, slug) = split_prefixed_name(&file_name, '-');
        let checklist_path = task_path.join("checklist.md");
        let has_checklist = catalog.path_exists(&checklist_path);
        let tech_spec_path = task_path.join("tech-spec.md");
        let has_tech_spec = catalog.path_is_file(&tech_spec_path);
        let (status_text, progress_text, progress_percent) = if has_checklist {
            read_task_status(catalog, &checklist_path)
        } else {
            (None, None, None)
        };
        let plan_path = Some(task_path.join("plan.md"));
        let goal_text = read_optional_section(catalog, &checklist_path, "Goal");
        let whats_left_text = read_first_optional_section(
            catalog,
            &checklist_path,
            &["👉 What's left", "What's left"],
        );
        let notes_text = read_optional_section(catalog, &checklist_path, "Notes");
        let plan_goal_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(catalog, path, "Goal"));
        let plan_summary_text = plan_path
            .as_ref()
            .and_then(|path| read_optional_section(catalog, path, "Approach"));
        let lock = read_task_lock(catalog, &task_path.join(".lock"));
        let mut kanban = metadata::read_task_kanban_metadata(catalog, &task_path);
        let kanban_read_warnings = kanban
            .as_mut()
            .map(|metadata| std::mem::take(&mut metadata.read_warnings))
            .unwrap_or_default();
        let task_creation_state =
            read_task_creation_state(catalog, &checklist_path, plan_path.as_deref());
        let created_by = if has_checklist {
            read_task_created_by(catalog, &checklist_path)
        } else {
            None
        };
        let created_date = if has_checklist {
            read_task_created_date(catalog, &checklist_path)
        } else {
            None
        };
        let (completed_at, terminal_at) =
            derive_task_dates(catalog, &task_path, status_text.as_deref(), kanban.as_ref());

        tasks.push(TaskSummary {
            id,
            slug,
            path: task_path.display().to_string(),
            has_checklist,
            has_tech_spec,
            friction_entry_count: catalog
                .read_friction_text(&task_path.join("friction.md"))
                .map(|content| friction::count_entries(&content)),
            status_text,
            progress_text,
            progress_percent,
            task_creation_state,
            created_by,
            created_date,
            completed_at,
            terminal_at,
            goal_text,
            whats_left_text,
            notes_text,
            plan_goal_text,
            plan_summary_text,
            brief_sources: read_task_brief_sources(
                catalog,
                &checklist_path,
                &task_path.join("plan.md"),
            ),
            lock,
            kanban,
            kanban_read_warnings,
        });
    }

    Ok(tasks)
}

fn scan_repos(
    catalog: &impl WorkspaceCatalog,
    repos_root: &Path,
) -> Result<Vec<RepoSummary>, String> {
    if !catalog.path_exists(repos_root) {
        return Ok(Vec::new());
    }

    let mut repos = Vec::new();
    for entry in catalog.sorted_directories(repos_root)? {
        let path = entry.path.clone();
        repos.push(RepoSummary {
            name: entry.name.clone(),
            path: path.display().to_string(),
            is_git_repo: catalog.path_exists(&path.join(".git")),
        });
    }

    Ok(repos)
}
