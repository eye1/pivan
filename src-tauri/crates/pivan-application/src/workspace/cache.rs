use super::{scan_task, scan_with, Directory, TaskRead, WorkspaceCatalog};
use pivan_domain::task::identity;
use pivan_domain::workspace::{task_models::extend_recent_models, TaskSummary, WorkspaceSummary};
use std::cell::{Cell, RefCell};
use std::collections::{BTreeMap, BTreeSet};
use std::path::{Component, Path, PathBuf};
use std::time::{Duration, SystemTime};

mod targeted;

const SWEEP_INTERVAL: Duration = Duration::from_secs(60 * 60);
const TASK_FILES: [&str; 7] = [
    "checklist.md",
    "plan.md",
    "kanban.json",
    ".lock",
    "friction.md",
    "trace.md",
    "tech-spec.md",
];

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum FileStamp {
    Missing,
    Present {
        size: u64,
        modified: SystemTime,
        is_file: bool,
    },
    Unavailable,
}

type TaskSignature = [FileStamp; TASK_FILES.len()];

struct CachedTask {
    signature: TaskSignature,
    summary: TaskSummary,
}

pub struct SummaryCache {
    root: PathBuf,
    tasks: BTreeMap<PathBuf, CachedTask>,
    epics: BTreeSet<PathBuf>,
    dirty: BTreeSet<PathBuf>,
    last_sweep: Option<Duration>,
    loaded: bool,
}

impl SummaryCache {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            tasks: BTreeMap::new(),
            epics: BTreeSet::new(),
            dirty: BTreeSet::new(),
            last_sweep: None,
            loaded: false,
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn recent_task_models(
        &self,
        now_ms: i64,
        pending: &BTreeSet<PathBuf>,
    ) -> Option<(BTreeSet<String>, bool)> {
        if !self.loaded {
            return None;
        }
        let mut refs = BTreeSet::new();
        for (path, entry) in &self.tasks {
            if !self.dirty.contains(path) && !pending.contains(path) {
                extend_recent_models(&mut refs, &entry.summary, now_ms);
            }
        }
        Some((
            refs.into_iter().map(str::to_owned).collect(),
            self.dirty.is_empty() && pending.is_empty(),
        ))
    }

    pub fn invalidate(&mut self, task: &Path) {
        if task_path_for_hint(&self.root, task).as_deref() == Some(task) {
            self.dirty.insert(task.to_path_buf());
        }
    }

    pub fn scan(
        &mut self,
        catalog: &impl WorkspaceCatalog,
        repositories_root: &Path,
        elapsed: Duration,
        selected: bool,
    ) -> Result<WorkspaceSummary, String> {
        let sweep = selected
            || self
                .last_sweep
                .is_none_or(|last| elapsed.saturating_sub(last) >= SWEEP_INTERVAL);
        if sweep {
            self.last_sweep = Some(elapsed);
        }
        let root = self.root.clone();
        let mut visited = BTreeSet::new();
        let result = scan_with(catalog, &root, repositories_root, |entry| {
            visited.insert(entry.path.clone());
            self.task(catalog, entry, sweep)
        });
        self.loaded = result.is_ok();
        if let Ok(summary) = &result {
            self.epics = summary
                .epics
                .iter()
                .map(|epic| PathBuf::from(&epic.path))
                .collect();
            self.tasks.retain(|path, _| visited.contains(path));
            self.dirty.retain(|path| visited.contains(path));
        }
        result
    }

    fn task(
        &mut self,
        catalog: &impl WorkspaceCatalog,
        entry: &Directory,
        check_signature: bool,
    ) -> TaskSummary {
        let dirty = self.dirty.remove(&entry.path);
        let cached = self.tasks.get(&entry.path);
        if !dirty && !check_signature {
            if let Some(cached) = cached {
                return cached.summary.clone();
            }
        }
        let signature = TASK_FILES.map(|name| catalog.file_stamp(&entry.path.join(name)));
        if !dirty && !signature.contains(&FileStamp::Unavailable) {
            if let Some(cached) = cached.filter(|cached| cached.signature == signature) {
                return cached.summary.clone();
            }
        }
        let reader = SummaryReader {
            catalog,
            signature,
            text: RefCell::new(BTreeMap::new()),
            read_failed: Cell::new(false),
        };
        let friction = catalog.read_friction_text(&entry.path.join("friction.md"));
        let retry = friction.is_err() || signature.contains(&FileStamp::Unavailable);
        let summary = scan_task(catalog, &reader, entry, friction.ok().flatten());
        if retry || reader.read_failed.get() {
            self.tasks.remove(&entry.path);
        } else {
            self.tasks.insert(
                entry.path.clone(),
                CachedTask {
                    signature,
                    summary: summary.clone(),
                },
            );
        }
        summary
    }
}

struct SummaryReader<'a, C> {
    catalog: &'a C,
    signature: TaskSignature,
    text: RefCell<BTreeMap<PathBuf, Option<String>>>,
    read_failed: Cell<bool>,
}

impl<C: WorkspaceCatalog> TaskRead for SummaryReader<'_, C> {
    fn read_text(&self, path: &Path) -> Option<String> {
        self.text
            .borrow_mut()
            .entry(path.to_path_buf())
            .or_insert_with(|| {
                let value = self.catalog.read_text(path);
                if value.is_none()
                    && TASK_FILES.iter().zip(self.signature).any(|(&name, stamp)| {
                        path.file_name().and_then(|file| file.to_str()) == Some(name)
                            && stamp != FileStamp::Missing
                    })
                {
                    self.read_failed.set(true);
                }
                value
            })
            .clone()
    }
}

pub fn task_path_for_hint(root: &Path, path: &Path) -> Option<PathBuf> {
    let mut parts = path.strip_prefix(root).ok()?.components();
    let (
        Some(Component::Normal(epics)),
        Some(Component::Normal(epic)),
        Some(Component::Normal(task)),
    ) = (parts.next(), parts.next(), parts.next())
    else {
        return None;
    };
    if epics != "epics"
        || !epic.to_string_lossy().starts_with('E')
        || !identity::task_directory_candidate(&task.to_string_lossy())
    {
        return None;
    }
    match (parts.next(), parts.next()) {
        (None, None) => Some(path.to_path_buf()),
        (Some(Component::Normal(file)), None) if TASK_FILES.iter().any(|name| file == *name) => {
            path.parent().map(Path::to_path_buf)
        }
        _ => None,
    }
}
