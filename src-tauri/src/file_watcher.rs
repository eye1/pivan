mod scoped;
use pivan_application::watching::route;
use pivan_domain::task::identity::valid_task_folder_path;
use pivan_domain::watching::{PathState, WatchScope};
use pivan_domain::workspace::WORKSPACE_SCRATCH_DIR;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

use crate::app_paths::{pivan_repositories_root, pivan_worktrees_root};

const DEBOUNCE_WINDOW_MS: u64 = 100;

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct FileWatchEvent {
    path: String,
    kind: String,
}

#[derive(Clone, Debug, PartialEq, Eq)]
struct WatchRoot {
    path: PathBuf,
    recursive: bool,
    create_if_missing: bool,
}

impl WatchRoot {
    fn recursive(path: PathBuf, create_if_missing: bool) -> Self {
        Self {
            path,
            recursive: true,
            create_if_missing,
        }
    }

    fn non_recursive(path: PathBuf, create_if_missing: bool) -> Self {
        Self {
            path,
            recursive: false,
            create_if_missing,
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct WatchInterests {
    pub(crate) git_live: bool,
    pub(crate) live_workspace_files: Vec<PathBuf>,
    #[serde(default)]
    pub(crate) shallow_workspace_directories: Vec<PathBuf>,
}

impl WatchInterests {
    fn paths(&self) -> Vec<PathBuf> {
        self.live_workspace_files
            .iter()
            .chain(&self.shallow_workspace_directories)
            .cloned()
            .collect()
    }
}

#[derive(Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct WatchScopeOutcome {
    preview_only_files: Vec<PathBuf>,
    rejected_workspace_files: Vec<String>,
    rejected_workspace_directories: Vec<String>,
}

fn admit_live_files(
    workspace_root: &Path,
    interests: &mut WatchInterests,
    preview: impl Fn(&Path) -> Result<PathBuf, String>,
) -> WatchScopeOutcome {
    let mut outcome = WatchScopeOutcome::default();
    interests.live_workspace_files.sort();
    interests.live_workspace_files.dedup();
    interests
        .live_workspace_files
        .retain(|file| match validate_live_file(workspace_root, file) {
            Ok(()) => true,
            Err(error) => {
                let preview_only = file.starts_with(workspace_root.join(WORKSPACE_SCRATCH_DIR))
                    && !file.components().any(|part| {
                        matches!(
                            part,
                            std::path::Component::ParentDir | std::path::Component::CurDir
                        )
                    })
                    && preview(file).ok().is_some_and(|target| {
                        target.is_file()
                            && workspace_root
                                .canonicalize()
                                .ok()
                                .is_some_and(|root| !target.starts_with(root))
                    });
                if preview_only {
                    outcome.preview_only_files.push(file.clone());
                } else {
                    outcome
                        .rejected_workspace_files
                        .push(format!("{}: {error}", file.display()));
                }
                false
            }
        });
    outcome
}

pub(crate) struct FileWatcher {
    workspace_root: PathBuf,
    interests: WatchInterests,
    scoped: scoped::ScopedWatch,
}

impl FileWatcher {
    fn start(
        workspace_root: PathBuf,
        interests: WatchInterests,
        app_handle: AppHandle,
    ) -> Result<Self, String> {
        let scope = WatchScope::new(
            workspace_root.clone(),
            pivan_repositories_root(),
            pivan_worktrees_root(),
        );
        Self::start_with_interests(scope, interests, move |name, payload| {
            if matches!(name, "file-changed" | "directory-changed") {
                crate::workspace_scan::note_task_change(&workspace_root, Path::new(&payload.path));
                crate::duty::note_change(&workspace_root, Path::new(&payload.path));
            }
            if name == "file-changed" {
                app_handle
                    .state::<crate::git_background::GitBackgroundState>()
                    .0
                    .hint(&workspace_root, Path::new(&payload.path));
            }
            app_handle.emit(name, payload).map_err(|e| e.to_string())
        })
    }

    fn start_with_interests(
        scope: WatchScope,
        interests: WatchInterests,
        sink: impl Fn(&str, FileWatchEvent) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        let workspace_root = scope.workspace_root.clone();
        let discovery_scope = scope.clone();
        let watcher = scoped::ScopedWatch::start(
            scope,
            move |git_live| {
                collect_watch_roots(
                    discovery_scope.workspace_root.clone(),
                    discovery_scope.repositories_root.clone(),
                    discovery_scope.worktrees_root.clone(),
                    git_live,
                )
            },
            interests.clone(),
            sink,
        )?;
        Ok(Self {
            workspace_root,
            interests,
            scoped: watcher,
        })
    }
}

#[derive(Default)]
pub(crate) struct FileWatcherState {
    watcher: Mutex<Option<FileWatcher>>,
    lifecycle: Mutex<()>,
}

fn watcher_root_needs_replacement(current_root: Option<&Path>, requested_root: &Path) -> bool {
    current_root != Some(requested_root)
}

impl FileWatcherState {
    pub(crate) fn with_lifecycle<T>(
        &self,
        action: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = self
            .lifecycle
            .lock()
            .map_err(|_e| "Watcher lifecycle lock was poisoned")?;
        action()
    }

    pub(crate) fn start_or_replace(
        &self,
        workspace_root: PathBuf,
        app_handle: AppHandle,
    ) -> Result<(), String> {
        self.replace_with(&workspace_root, |interests| {
            FileWatcher::start(workspace_root.clone(), interests, app_handle)
        })
    }

    fn replace_with(
        &self,
        workspace_root: &Path,
        start: impl FnOnce(WatchInterests) -> Result<FileWatcher, String>,
    ) -> Result<(), String> {
        let mut watcher = self
            .watcher
            .lock()
            .map_err(|_e| "File watcher state lock was poisoned".to_string())?;
        if watcher
            .as_ref()
            .is_some_and(|current| current.scoped.is_active())
            && !watcher_root_needs_replacement(
                watcher
                    .as_ref()
                    .map(|current| current.workspace_root.as_path()),
                workspace_root,
            )
        {
            return Ok(());
        }

        let interests = watcher
            .as_ref()
            .filter(|current| current.workspace_root == workspace_root)
            .map(|current| current.interests.clone())
            .unwrap_or_default();
        watcher.take();
        *watcher = Some(start(interests)?);
        Ok(())
    }

    pub(crate) fn set_interests(
        &self,
        workspace_root: &Path,
        mut interests: WatchInterests,
        app_handle: AppHandle,
    ) -> Result<WatchScopeOutcome, String> {
        let mut watcher = self
            .watcher
            .lock()
            .map_err(|_e| "File watcher state lock was poisoned")?;
        let current = watcher
            .as_mut()
            .ok_or("Selected workspace watcher is stopped")?;
        if current.workspace_root != workspace_root {
            return Err("Watcher workspace changed".into());
        }
        let mut outcome = admit_live_files(workspace_root, &mut interests, |file| {
            crate::workspace_ops::ensure_workspace_or_worktree_preview_path(
                workspace_root,
                &file.to_string_lossy(),
            )
        });
        interests.shallow_workspace_directories.sort();
        interests.shallow_workspace_directories.dedup();
        interests.shallow_workspace_directories.retain(|path| {
            match validate_shallow_directory(workspace_root, path) {
                Ok(()) => true,
                Err(error) => {
                    outcome
                        .rejected_workspace_directories
                        .push(format!("{}: {error}", path.display()));
                    false
                }
            }
        });
        if current.interests == interests && current.scoped.is_active() {
            return Ok(outcome);
        }
        if current.scoped.is_active() {
            current.interests = interests.clone();
            current.scoped.update(interests)?;
        } else {
            watcher.take();
            *watcher = Some(FileWatcher::start(
                workspace_root.to_path_buf(),
                interests,
                app_handle,
            )?);
        }
        Ok(outcome)
    }

    pub(crate) fn stop(&self) -> Result<(), String> {
        self.watcher
            .lock()
            .map_err(|_e| "File watcher state lock was poisoned".to_string())?
            .take();
        Ok(())
    }
}

fn validate_shallow_directory(workspace_root: &Path, directory: &Path) -> Result<(), String> {
    if !directory.is_absolute()
        || !directory.starts_with(workspace_root.join(WORKSPACE_SCRATCH_DIR))
        || directory.components().any(|part| {
            !matches!(
                part,
                std::path::Component::RootDir | std::path::Component::Normal(_)
            )
        })
    {
        return Err(format!("Shallow interest must be a lexical selected-workspace {WORKSPACE_SCRATCH_DIR} directory"));
    }
    let relative = directory
        .strip_prefix(workspace_root)
        .map_err(|e| e.to_string())?;
    let mut current = workspace_root.to_path_buf();
    for part in relative.components() {
        current.push(part);
        match fs::symlink_metadata(&current) {
            Ok(metadata) if metadata.file_type().is_symlink() || !metadata.is_dir() => {
                return Err("Shallow scratch interest encountered an alias or non-directory".into())
            }
            Ok(_) => {}
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(()),
            Err(error) => {
                return Err(format!(
                    "Failed to inspect shallow scratch interest: {error}"
                ))
            }
        }
    }
    Ok(())
}

fn is_task_folder_file(workspace_root: &Path, file: &Path) -> bool {
    file.strip_prefix(workspace_root.join("epics"))
        .is_ok_and(|relative| {
            let depth = relative.components().count();
            (depth == 3
                && file
                    .parent()
                    .and_then(|folder| folder.strip_prefix(workspace_root).ok())
                    .is_some_and(valid_task_folder_path))
                || (depth == 2
                    && relative
                        .file_name()
                        .is_some_and(|name| name == "decisions.md"))
        })
        && WatchScope::new(workspace_root.to_path_buf(), None, None)
            .accepts_native_workspace_path(file)
}

fn validate_live_file(workspace_root: &Path, file: &Path) -> Result<(), String> {
    if !(file.starts_with(workspace_root.join(WORKSPACE_SCRATCH_DIR))
        || is_task_folder_file(workspace_root, file))
        || file.components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir | std::path::Component::CurDir
            )
        })
    {
        return Err(
            format!("Live file must be a lexical selected-workspace {WORKSPACE_SCRATCH_DIR} or task folder path"),
        );
    }
    let mut chain = Vec::new();
    let mut ancestor = file;
    while ancestor != workspace_root {
        chain.push(ancestor);
        ancestor = ancestor
            .parent()
            .ok_or("Live file has no workspace ancestor")?;
    }
    for ancestor in chain.into_iter().rev() {
        match fs::symlink_metadata(ancestor) {
            Ok(metadata) if metadata.file_type().is_symlink() => {
                return Err("Live scratch paths must not traverse aliases".into())
            }
            Ok(metadata) if ancestor == file && metadata.is_dir() => {
                return Err("Live scratch interest must name a file".into())
            }
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => break,
            Err(error) => return Err(format!("Failed to validate live scratch path: {error}")),
            _ => {}
        }
    }
    Ok(())
}

fn collect_watch_roots(
    workspace_root: PathBuf,
    repositories_root: Option<PathBuf>,
    worktrees_root: Option<PathBuf>,
    git_live: bool,
) -> Result<Vec<WatchRoot>, String> {
    let allowed_roots: Vec<_> = [
        Some(workspace_root.clone()),
        repositories_root.clone(),
        worktrees_root.clone(),
    ]
    .into_iter()
    .flatten()
    .collect();
    let mut roots = Vec::new();
    push_watch_root(
        &mut roots,
        WatchRoot::recursive(workspace_root.clone(), true),
    );

    collect_checkout_git_watch_roots(&mut roots, &workspace_root, &allowed_roots);

    if let Some(root) = repositories_root {
        push_watch_root(&mut roots, WatchRoot::non_recursive(root.clone(), true));
        if !git_live {
            return Ok(roots_with_worktree_listing(roots, worktrees_root));
        }
        collect_checkout_git_watch_roots(&mut roots, &root, &allowed_roots);
        for checkout in shallow_directories(&root)? {
            push_watch_root(
                &mut roots,
                WatchRoot::non_recursive(checkout.clone(), false),
            );
            collect_checkout_git_watch_roots(&mut roots, &checkout, &allowed_roots);
        }
    }

    if let Some(root) = worktrees_root {
        push_watch_root(&mut roots, WatchRoot::non_recursive(root.clone(), true));
        if !git_live {
            return Ok(roots);
        }
        for repo_dir in shallow_directories(&root)? {
            push_watch_root(
                &mut roots,
                WatchRoot::non_recursive(repo_dir.clone(), false),
            );
            for checkout in shallow_directories(&repo_dir)? {
                push_watch_root(
                    &mut roots,
                    WatchRoot::non_recursive(checkout.clone(), false),
                );
                collect_checkout_git_watch_roots(&mut roots, &checkout, &allowed_roots);
            }
        }
    }

    Ok(roots)
}

fn roots_with_worktree_listing(
    mut roots: Vec<WatchRoot>,
    worktrees_root: Option<PathBuf>,
) -> Vec<WatchRoot> {
    if let Some(root) = worktrees_root {
        push_watch_root(&mut roots, WatchRoot::non_recursive(root, true));
    }
    roots
}

fn shallow_directories(root: &Path) -> Result<Vec<PathBuf>, String> {
    match fs::symlink_metadata(root) {
        Ok(metadata) if metadata.file_type().is_symlink() => {
            return Err(format!(
                "Configured watch root is aliased: {}",
                root.display()
            ))
        }
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "Failed to inspect watch root {}: {error}",
                root.display()
            ))
        }
        _ => {}
    }
    let entries = match fs::read_dir(root) {
        Ok(entries) => entries,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => {
            return Err(format!(
                "Failed to discover watch roots in {}: {error}",
                root.display()
            ))
        }
    };
    let mut directories = Vec::new();
    for entry in entries {
        let entry = entry.map_err(|error| {
            format!(
                "Failed to discover watch roots in {}: {error}",
                root.display()
            )
        })?;
        match entry.file_type() {
            Ok(kind) if kind.is_dir() => directories.push(entry.path()),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
            Err(error) => {
                return Err(format!(
                    "Failed to inspect watch entry {}: {error}",
                    entry.path().display()
                ))
            }
            _ => {}
        }
    }
    Ok(directories)
}

fn push_watch_root(roots: &mut Vec<WatchRoot>, root: WatchRoot) {
    if let Some(existing) = roots
        .iter_mut()
        .find(|candidate| candidate.path == root.path)
    {
        existing.recursive = existing.recursive || root.recursive;
        existing.create_if_missing = existing.create_if_missing || root.create_if_missing;
        return;
    }
    roots.push(root);
}

fn collect_checkout_git_watch_roots(
    roots: &mut Vec<WatchRoot>,
    checkout_root: &Path,
    allowed_roots: &[PathBuf],
) {
    let git_path = checkout_root.join(".git");
    if fs::symlink_metadata(&git_path).is_ok_and(|metadata| metadata.file_type().is_symlink()) {
        return;
    }
    if git_path.is_dir() {
        push_watch_root(roots, WatchRoot::recursive(git_path, false));
    } else if git_path.is_file() {
        push_watch_root(roots, WatchRoot::non_recursive(git_path.clone(), false));
        if let Some(git_dir) = resolve_gitdir_file(&git_path)
            .and_then(|path| configured_git_directory(&path, allowed_roots))
        {
            if allowed_roots.iter().any(|root| git_dir.starts_with(root)) {
                push_watch_root(roots, WatchRoot::recursive(git_dir.clone(), false));
                if let Ok(common) = fs::read_to_string(git_dir.join("commondir")) {
                    push_watch_root(
                        roots,
                        WatchRoot::non_recursive(git_dir.join("commondir"), false),
                    );
                    if let Some(common) =
                        configured_git_directory(&git_dir.join(common.trim()), allowed_roots)
                    {
                        if allowed_roots.iter().any(|root| common.starts_with(root)) {
                            push_watch_root(roots, WatchRoot::recursive(common, false));
                        }
                    }
                }
            }
        }
    }
}

fn configured_git_directory(path: &Path, allowed_roots: &[PathBuf]) -> Option<PathBuf> {
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if !normalized.pop() {
                    return None;
                }
            }
            component @ (std::path::Component::Prefix(_)
            | std::path::Component::RootDir
            | std::path::Component::Normal(_)) => normalized.push(component.as_os_str()),
        }
    }
    let root = allowed_roots
        .iter()
        .find(|root| normalized.starts_with(root))?;
    let mut ancestor = normalized.as_path();
    let mut chain = Vec::new();
    loop {
        chain.push(ancestor);
        if ancestor == root {
            break;
        }
        ancestor = ancestor.parent()?;
    }
    for ancestor in chain.into_iter().rev() {
        if fs::symlink_metadata(ancestor)
            .ok()?
            .file_type()
            .is_symlink()
        {
            return None;
        }
    }
    let canonical = normalized.canonicalize().ok()?;
    (canonical.starts_with(root) && canonical.is_dir()).then_some(canonical)
}

fn resolve_gitdir_file(git_file: &Path) -> Option<PathBuf> {
    let file = fs::File::open(git_file).ok()?;
    let mut lines = BufReader::new(file).lines();
    let line = lines.next()?.ok()?;
    let raw = line.strip_prefix("gitdir:")?.trim();
    if raw.is_empty() {
        return None;
    }
    let path = PathBuf::from(raw);
    if path.is_absolute() {
        Some(path)
    } else {
        git_file.parent().map(|parent| parent.join(path))
    }
}

fn emit_event_for_path(
    path: &Path,
    sink: &impl Fn(&str, FileWatchEvent) -> Result<(), String>,
    scope: &WatchScope,
) {
    let Some(route) = route(scope, path, || match path.try_exists() {
        Ok(true) if path.is_dir() => PathState::Directory,
        Ok(true) => PathState::File,
        Ok(false) => PathState::Missing,
        Err(_) => PathState::Unavailable,
    }) else {
        return;
    };
    let event_name = route.name;
    let payload = FileWatchEvent {
        path: path.display().to_string(),
        kind: route.kind.to_string(),
    };

    if let Err(e) = sink(event_name, payload) {
        eprintln!(
            "[file_watcher] Failed to emit {} for {}: {}",
            event_name,
            path.display(),
            e
        );
    }
}

#[cfg(test)]
mod integration_tests;
#[cfg(target_os = "macos")]
#[cfg(test)]
mod startup_capacity_tests;

#[cfg(test)]
mod tests;

#[cfg(test)]
mod test_support;
