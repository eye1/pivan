use super::{task_path_for_hint, SummaryCache, WorkspaceCatalog};
use crate::workspace::{
    epic_directories, scan_epic, scan_repos, task_directories, validate_root,
    validate_task_directory, Directory,
};
use pivan_domain::workspace::WorkspaceSummaryPatch;
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};

#[derive(Default)]
struct RefreshPlan {
    epic_topology: bool,
    epics: BTreeMap<PathBuf, EpicRefresh>,
    repos: bool,
    historical_paths: bool,
}

#[derive(Default)]
struct EpicRefresh {
    status: bool,
    task_topology: bool,
    tasks: BTreeSet<PathBuf>,
}

impl RefreshPlan {
    fn compile(root: &Path, repos: &Path, paths: &[String]) -> Option<Self> {
        let mut plan = Self::default();
        for path in paths.iter().map(Path::new) {
            if let Ok(relative) = path.strip_prefix(root) {
                if relative
                    .components()
                    .any(|part| !matches!(part, Component::Normal(_)))
                {
                    return None;
                }
                match relative.to_str()? {
                    "README.md" | ".pivan/task-successors/ledger.json" => continue,
                    ".pivan/task-id-associations.json" => {
                        plan.historical_paths = true;
                        continue;
                    }
                    "epics" => {
                        plan.epic_topology = true;
                        continue;
                    }
                    _ => {}
                }
                if let Some(task) = task_path_for_hint(root, path) {
                    plan.epics
                        .entry(task.parent()?.to_path_buf())
                        .or_default()
                        .tasks
                        .insert(task);
                    continue;
                }
                let mut parts = relative.iter();
                let (Some(epics), Some(epic)) = (parts.next(), parts.next()) else {
                    return None;
                };
                if epics != "epics" || !epic.to_str()?.starts_with('E') {
                    return None;
                }
                match (parts.next(), parts.next()) {
                    (None, None) => {
                        plan.epics
                            .entry(path.to_path_buf())
                            .or_default()
                            .task_topology = true
                    }
                    (Some(file), None) if file == "epic.md" => {
                        plan.epics
                            .entry(path.parent()?.to_path_buf())
                            .or_default()
                            .status = true;
                    }
                    (Some(file), None) if file == "INDEX.md" => {}
                    _ => return None,
                }
            } else if path.strip_prefix(repos).is_ok_and(|relative| {
                let mut parts = relative.components();
                matches!(parts.next(), None | Some(Component::Normal(_))) && parts.next().is_none()
            }) {
                plan.repos = true;
            } else {
                return None;
            }
        }
        Some(plan)
    }
}

impl SummaryCache {
    pub fn refresh(
        &mut self,
        catalog: &impl WorkspaceCatalog,
        repositories_root: &Path,
        paths: &[String],
    ) -> Result<Option<WorkspaceSummaryPatch>, String> {
        validate_root(catalog, &self.root)?;
        let Some(mut plan) = RefreshPlan::compile(&self.root, repositories_root, paths) else {
            return Ok(None);
        };
        if plan.epics.keys().any(|path| catalog.path_is_symlink(path)) {
            return Ok(None);
        }
        let mut patch = WorkspaceSummaryPatch {
            root: display(&self.root),
            epics: Vec::new(),
            tasks: Vec::new(),
            removed_epic_paths: Vec::new(),
            removed_task_paths: Vec::new(),
            epic_order: None,
            task_orders: BTreeMap::new(),
            repos: plan
                .repos
                .then(|| scan_repos(catalog, repositories_root))
                .transpose()?,
            historical_task_paths: plan
                .historical_paths
                .then(|| catalog.historical_paths(&self.root))
                .transpose()?,
        };
        if plan.epic_topology {
            let entries = epic_directories(catalog, &self.root.join("epics"))?;
            if entries
                .iter()
                .any(|entry| catalog.path_is_symlink(&entry.path))
            {
                return Ok(None);
            }
            let paths = entries
                .iter()
                .map(|epic| epic.path.clone())
                .collect::<BTreeSet<_>>();
            for path in self.epics.difference(&paths).cloned().collect::<Vec<_>>() {
                self.remove_epic(&path, &mut patch);
            }
            for path in paths.difference(&self.epics) {
                plan.epics.entry(path.clone()).or_default().task_topology = true;
            }
            patch.epic_order = Some(entries.iter().map(|epic| display(&epic.path)).collect());
        }
        for (path, refresh) in plan.epics {
            self.refresh_epic(catalog, path, refresh, &mut patch)?;
        }
        Ok(Some(patch))
    }

    fn remove_epic(&mut self, path: &Path, patch: &mut WorkspaceSummaryPatch) {
        self.epics.remove(path);
        self.tasks.retain(|task, _| task.parent() != Some(path));
        self.dirty.retain(|task| task.parent() != Some(path));
        patch.removed_epic_paths.push(display(path));
    }

    fn refresh_epic(
        &mut self,
        catalog: &impl WorkspaceCatalog,
        path: PathBuf,
        mut refresh: EpicRefresh,
        patch: &mut WorkspaceSummaryPatch,
    ) -> Result<(), String> {
        if !catalog.path_is_directory(&path) {
            self.remove_epic(&path, patch);
            return Ok(());
        }
        let new_epic = !self.epics.contains(&path);
        if refresh.status || refresh.task_topology || new_epic {
            patch
                .epics
                .push(scan_epic(catalog, &directory(path.clone())));
        }
        if refresh.task_topology || new_epic {
            let entries = task_directories(catalog, &path)?;
            let present = entries
                .iter()
                .map(|entry| &entry.path)
                .collect::<BTreeSet<_>>();
            self.tasks.retain(|task, _| {
                let keep = task.parent() != Some(&path) || present.contains(task);
                if !keep {
                    patch.removed_task_paths.push(display(task));
                }
                keep
            });
            self.dirty
                .retain(|task| task.parent() != Some(&path) || present.contains(task));
            for entry in &entries {
                let hinted = refresh.tasks.remove(&entry.path);
                if hinted {
                    self.invalidate(&entry.path);
                }
                if hinted
                    || self.dirty.contains(&entry.path)
                    || !self.tasks.contains_key(&entry.path)
                    || new_epic
                {
                    patch.tasks.push(self.task(catalog, entry, false));
                }
            }
            patch.task_orders.insert(
                display(&path),
                entries.iter().map(|entry| display(&entry.path)).collect(),
            );
        }
        for task in refresh.tasks {
            if !catalog.path_is_directory(&task) {
                self.tasks.remove(&task);
                self.dirty.remove(&task);
                if !patch
                    .removed_task_paths
                    .iter()
                    .any(|path| Path::new(path) == task)
                {
                    patch.removed_task_paths.push(display(&task));
                }
                continue;
            }
            let entry = directory(task);
            validate_task_directory(catalog, &entry)?;
            self.invalidate(&entry.path);
            patch.tasks.push(self.task(catalog, &entry, false));
        }
        self.epics.insert(path);
        Ok(())
    }
}

fn display(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn directory(path: PathBuf) -> Directory {
    Directory {
        name: path
            .file_name()
            .unwrap_or_default()
            .to_string_lossy()
            .into_owned(),
        path,
    }
}
