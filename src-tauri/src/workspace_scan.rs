use pivan_application::workspace::{
    metadata::TaskRead, task_path_for_hint, Directory, FileStamp, SummaryCache, TaskPreview,
    WorkspaceCatalog,
};
use pivan_domain::workspace::{
    files::MAX_PREVIEW_FILE_SIZE, WorkspaceCurrentUser, WorkspaceSummary, WorkspaceSummaryPatch,
};
use std::{
    collections::BTreeSet,
    fs,
    io::{ErrorKind, Read},
    path::{Path, PathBuf},
    sync::{Mutex, OnceLock},
    time::Instant,
};

static SCANNER: Mutex<Option<SummaryCache>> = Mutex::new(None);
static DIRTY_TASKS: Mutex<BTreeSet<PathBuf>> = Mutex::new(BTreeSet::new());
static CLOCK_ORIGIN: OnceLock<Instant> = OnceLock::new();

pub(crate) fn note_task_change(root: &Path, path: &Path) {
    if let Some(task) = task_path_for_hint(root, path) {
        DIRTY_TASKS
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .insert(task);
    }
}

pub(crate) fn clear_cache() {
    *SCANNER.lock().unwrap_or_else(|error| error.into_inner()) = None;
    DIRTY_TASKS
        .lock()
        .unwrap_or_else(|error| error.into_inner())
        .clear();
}

pub(crate) fn recent_task_models(root: &Path) -> Option<(BTreeSet<String>, bool)> {
    let scanner = SCANNER.try_lock().ok()?;
    let cache = scanner.as_ref().filter(|cache| cache.root() == root)?;
    let pending = DIRTY_TASKS.try_lock().ok()?;
    cache.recent_task_models(chrono::Utc::now().timestamp_millis(), &pending)
}

pub(crate) fn scan(
    root: PathBuf,
    repos: &Path,
    fresh_tasks: &[String],
    selected: bool,
) -> Result<WorkspaceSummary, String> {
    with_cache(root, |cache| {
        for path in fresh_tasks {
            cache.invalidate(Path::new(path));
        }
        let elapsed = CLOCK_ORIGIN.get_or_init(Instant::now).elapsed();
        cache.scan(&FsWorkspaceCatalog, repos, elapsed, selected)
    })
}

pub(crate) fn refresh(
    root: PathBuf,
    repos: &Path,
    paths: &[String],
) -> Result<Option<WorkspaceSummaryPatch>, String> {
    with_cache(root, |cache| {
        cache.refresh(&FsWorkspaceCatalog, repos, paths)
    })
}

fn with_cache<T>(
    root: PathBuf,
    operation: impl FnOnce(&mut SummaryCache) -> Result<T, String>,
) -> Result<T, String> {
    let mut scanner = SCANNER.lock().map_err(|error| error.to_string())?;
    if scanner.as_ref().is_some_and(|cache| cache.root() != root) {
        *scanner = None;
    }
    let cache = scanner.get_or_insert_with(|| SummaryCache::new(root));
    let dirty = std::mem::take(&mut *DIRTY_TASKS.lock().map_err(|error| error.to_string())?);
    for path in dirty {
        cache.invalidate(&path);
    }
    operation(cache)
}

pub(crate) struct FsWorkspaceCatalog;
impl TaskRead for FsWorkspaceCatalog {
    fn read_text(&self, path: &Path) -> Option<String> {
        fs::read_to_string(path).ok()
    }
}
impl WorkspaceCatalog for FsWorkspaceCatalog {
    fn path_exists(&self, path: &Path) -> bool {
        path.exists()
    }
    fn path_is_directory(&self, path: &Path) -> bool {
        path.is_dir()
    }
    fn path_is_file(&self, path: &Path) -> bool {
        path.is_file()
    }
    fn path_is_symlink(&self, path: &Path) -> bool {
        path.is_symlink()
    }
    fn file_stamp(&self, path: &Path) -> FileStamp {
        let metadata = if matches!(
            path.file_name().and_then(|name| name.to_str()),
            Some("friction.md" | "review.md")
        ) {
            fs::symlink_metadata(path)
        } else {
            fs::metadata(path)
        };
        match metadata {
            Ok(metadata) => metadata
                .modified()
                .map_or(FileStamp::Unavailable, |modified| FileStamp::Present {
                    size: metadata.len(),
                    modified,
                    is_file: metadata.is_file(),
                }),
            Err(error) if error.kind() == ErrorKind::NotFound => FileStamp::Missing,
            Err(_) => FileStamp::Unavailable,
        }
    }
    fn read_task_preview(&self, path: &Path) -> Result<TaskPreview, String> {
        match fs::symlink_metadata(path) {
            Ok(metadata) if metadata.is_file() => {}
            Ok(_) => return Ok(TaskPreview::Missing),
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(TaskPreview::Missing),
            Err(error) => return Err(error.to_string()),
        }
        let mut options = fs::OpenOptions::new();
        options.read(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            options.custom_flags(libc::O_NOFOLLOW | libc::O_NONBLOCK);
        }
        let file = options.open(path).map_err(|error| error.to_string())?;
        let metadata = file.metadata().map_err(|error| error.to_string())?;
        if !metadata.is_file() {
            return Ok(TaskPreview::Missing);
        }
        if metadata.len() > MAX_PREVIEW_FILE_SIZE {
            return Ok(TaskPreview::TooLarge);
        }
        let mut text = String::new();
        file.take(MAX_PREVIEW_FILE_SIZE + 1)
            .read_to_string(&mut text)
            .map_err(|error| error.to_string())?;
        Ok(if text.len() as u64 <= MAX_PREVIEW_FILE_SIZE {
            TaskPreview::Text(text)
        } else {
            TaskPreview::TooLarge
        })
    }
    fn sorted_directories(&self, path: &Path) -> Result<Vec<Directory>, String> {
        let mut entries = fs::read_dir(path)
            .map_err(|err| format!("Failed to read {}: {}", path.display(), err))?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|err| format!("Failed to enumerate {}: {}", path.display(), err))?;
        entries.retain(|entry| entry.path().is_dir());
        entries.sort_by_key(|entry| entry.file_name());
        Ok(entries
            .into_iter()
            .map(|entry| Directory {
                name: entry.file_name().to_string_lossy().to_string(),
                path: entry.path(),
            })
            .collect())
    }
    fn current_user(&self, root: &Path) -> WorkspaceCurrentUser {
        crate::workspace_ops::read_workspace_current_user(root)
    }
}
