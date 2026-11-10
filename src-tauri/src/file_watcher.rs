mod scoped;
use pivan_application::watching::route;
use pivan_domain::watching::{PathState, WatchScope};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use tauri::{AppHandle, Emitter, Manager};

use crate::workspace_ops::{pivan_repositories_root, pivan_worktrees_root};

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

/// Honest partial admission: preview-only candidates are not watch targets.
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
    interests.live_workspace_files.retain(|file| {
        match validate_live_file(workspace_root, file) {
            Ok(()) => true,
            Err(error) => {
                // This is a separate bounded read check, never watch admission.
                // Require an existing regular target outside the workspace;
                // names/catalog records alone cannot classify an alias as safe.
                let preview_only = file.starts_with(workspace_root.join("tmp"))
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
        }
    });
    outcome
}

/// Dropping invalidates publication and joins the native owner thread.
pub(crate) struct FileWatcher {
    workspace_root: PathBuf,
    interests: WatchInterests,
    _scoped: scoped::ScopedWatch,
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
            if name == "file-changed" {
                app_handle
                    .state::<crate::git_background::GitBackgroundState>()
                    .0
                    .hint(&workspace_root, Path::new(&payload.path));
            }
            app_handle.emit(name, payload).map_err(|e| e.to_string())
        })
    }

    #[cfg(test)]
    fn start_with_sink(
        scope: WatchScope,
        sink: impl Fn(&str, FileWatchEvent) -> Result<(), String> + Send + 'static,
    ) -> Result<Self, String> {
        Self::start_with_interests(
            scope,
            WatchInterests {
                git_live: true,
                ..Default::default()
            },
            sink,
        )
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
            _scoped: watcher,
        })
    }
}

/// Replaceable watcher ownership for workspace selection changes.
#[derive(Default)]
pub(crate) struct FileWatcherState {
    watcher: Mutex<Option<FileWatcher>>,
    lifecycle: Mutex<()>,
}

fn watcher_root_needs_replacement(current_root: Option<&Path>, requested_root: &Path) -> bool {
    current_root != Some(requested_root)
}

impl FileWatcherState {
    /// Keep off-thread selection/clear and interest admission atomic with respect
    /// to each other; the selected root and its observer cannot diverge.
    pub(crate) fn with_lifecycle<T>(
        &self,
        action: impl FnOnce() -> Result<T, String>,
    ) -> Result<T, String> {
        let _guard = self
            .lifecycle
            .lock()
            .map_err(|_| "Watcher lifecycle lock was poisoned")?;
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
            .map_err(|_| "File watcher state lock was poisoned".to_string())?;
        if watcher
            .as_ref()
            .is_some_and(|current| current._scoped.is_active())
            && !watcher_root_needs_replacement(
                watcher
                    .as_ref()
                    .map(|current| current.workspace_root.as_path()),
                workspace_root,
            )
        {
            return Ok(());
        }

        // Drop the obsolete root before registering the replacement so there is
        // never a duplicate selected-workspace watcher.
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
            .map_err(|_| "File watcher state lock was poisoned")?;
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
        if current.interests == interests && current._scoped.is_active() {
            return Ok(outcome);
        }
        if current._scoped.is_active() {
            current.interests = interests.clone();
            current._scoped.update(interests)?;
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
            .map_err(|_| "File watcher state lock was poisoned".to_string())?
            .take();
        Ok(())
    }
}

/// No-follow, parent-first physical tmp admission. Missing components retain
/// only surviving lexical parent inodes, allowing recreation without discovery.
fn validate_shallow_directory(workspace_root: &Path, directory: &Path) -> Result<(), String> {
    if !directory.is_absolute()
        || !directory.starts_with(workspace_root.join("tmp"))
        || directory.components().any(|part| {
            !matches!(
                part,
                std::path::Component::RootDir | std::path::Component::Normal(_)
            )
        })
    {
        return Err("Shallow interest must be a lexical selected-workspace tmp directory".into());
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

fn validate_live_file(workspace_root: &Path, file: &Path) -> Result<(), String> {
    if !file.starts_with(workspace_root.join("tmp"))
        || file.components().any(|part| {
            matches!(
                part,
                std::path::Component::ParentDir | std::path::Component::CurDir
            )
        })
    {
        return Err("Live file must be a lexical selected-workspace tmp path".into());
    }
    let mut chain = Vec::new();
    let mut ancestor = file;
    while ancestor != workspace_root {
        chain.push(ancestor);
        ancestor = ancestor
            .parent()
            .ok_or("Live file has no workspace ancestor")?;
    }
    // Parent proof precedes child observation: do not even stat through aliases.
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

    // Selected-workspace metadata also supplies native maintenance hints; that
    // authority is independent of transient external Git/Diff consumers.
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
    // Admit the normalized lexical target before any foreign-path observation.
    // Git pointer text is not permission to stat arbitrary locations or aliases.
    let mut normalized = PathBuf::new();
    for component in path.components() {
        match component {
            std::path::Component::CurDir => {}
            std::path::Component::ParentDir => {
                if !normalized.pop() {
                    return None;
                }
            }
            component => normalized.push(component.as_os_str()),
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
    // Stat at event time only after admission: the debouncer loses EventKind.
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
mod tests {
    use super::*;

    #[test]
    fn shallow_directory_admission_is_parent_first_and_backwards_defaulted() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir_all(root.join("tmp/physical/nested")).unwrap();
        fs::write(root.join("tmp/file"), "fixture").unwrap();
        assert!(validate_shallow_directory(&root, &root.join("tmp")).is_ok());
        assert!(validate_shallow_directory(&root, &root.join("tmp/physical/nested")).is_ok());
        assert!(validate_shallow_directory(&root, &root.join("tmp/missing/nested")).is_ok());
        for path in [
            root.join("tmp/file"),
            root.join("tmp/../escape"),
            root.join("tmp-lookalike"),
            PathBuf::from("/foreign"),
        ] {
            assert!(
                validate_shallow_directory(&root, &path).is_err(),
                "{}",
                path.display()
            );
        }
        #[cfg(unix)]
        {
            let outside = tempfile::tempdir().unwrap();
            std::os::unix::fs::symlink(outside.path(), root.join("tmp/alias")).unwrap();
            std::os::unix::fs::symlink(root.join("absent"), root.join("tmp/broken")).unwrap();
            assert!(validate_shallow_directory(&root, &root.join("tmp/alias/child")).is_err());
            assert!(validate_shallow_directory(&root, &root.join("tmp/broken/child")).is_err());
        }
        let legacy: WatchInterests =
            serde_json::from_str(r#"{"gitLive":false,"liveWorkspaceFiles":[]}"#).unwrap();
        assert!(legacy.shallow_workspace_directories.is_empty());
    }
    use pivan_domain::watching::is_ignored;

    #[test]
    fn logical_discovery_roots_are_not_native_coverage_assertions() {
        let dir = tempfile::tempdir().unwrap();
        let workspace = dir.path().join("workspace");
        let repositories = dir.path().join("application support").join("repositories");
        let worktrees = dir.path().join("application support").join("worktrees");
        fs::create_dir_all(repositories.join("repo-a/.git/refs/heads")).unwrap();
        fs::create_dir_all(worktrees.join("repo-a/task-a")).unwrap();
        fs::write(
            worktrees.join("repo-a/task-a/.git"),
            "gitdir: ../../../repositories/repo-a/.git/worktrees/task-a\n",
        )
        .unwrap();
        fs::create_dir_all(repositories.join("repo-a/.git/worktrees/task-a/refs")).unwrap();

        let roots = collect_watch_roots(
            workspace.clone(),
            Some(repositories.clone()),
            Some(worktrees.clone()),
            true,
        )
        .unwrap();

        assert!(roots.contains(&WatchRoot::recursive(workspace, true)));
        assert!(roots.contains(&WatchRoot::non_recursive(repositories.clone(), true)));
        assert!(roots.contains(&WatchRoot::recursive(
            repositories.join("repo-a/.git"),
            false
        )));
        assert!(roots.contains(&WatchRoot::non_recursive(worktrees.clone(), true)));
        assert!(roots.contains(&WatchRoot::non_recursive(worktrees.join("repo-a"), false)));
        assert!(roots.contains(&WatchRoot::non_recursive(
            repositories.join("repo-a"),
            false
        )));
        assert!(roots.contains(&WatchRoot::non_recursive(
            worktrees.join("repo-a/task-a"),
            false
        )));
    }

    #[test]
    fn git_pointer_targets_reject_foreign_paths_and_aliases_before_subscription() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        let allowed = root.join("configured");
        let foreign = root.join("foreign/.git");
        fs::create_dir_all(allowed.join("repo/.git/worktrees/task")).unwrap();
        fs::create_dir_all(&foreign).unwrap();
        assert!(configured_git_directory(&foreign, std::slice::from_ref(&allowed)).is_none());
        let direct = allowed.join("repo/.git/worktrees/task");
        assert_eq!(
            configured_git_directory(&direct.join("../task"), std::slice::from_ref(&allowed)),
            Some(direct.clone())
        );
        #[cfg(unix)]
        {
            let alias = allowed.join("alias");
            std::os::unix::fs::symlink(&foreign, &alias).unwrap();
            assert!(configured_git_directory(&alias, std::slice::from_ref(&allowed)).is_none());
        }
    }

    #[test]
    fn live_scratch_admission_rejects_aliases_foreign_paths_and_directories() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().canonicalize().unwrap();
        fs::create_dir_all(root.join("tmp/task")).unwrap();
        assert!(validate_live_file(&root, &root.join("tmp/task/missing.md")).is_ok());
        assert!(validate_live_file(&root, &root.join("tmp/task")).is_err());
        assert!(validate_live_file(&root, &root.join("tmp/../foreign.md")).is_err());
        assert!(validate_live_file(&root, Path::new("/foreign/file.md")).is_err());
        #[cfg(unix)]
        {
            std::os::unix::fs::symlink(root.join("foreign-target"), root.join("tmp/source-alias"))
                .unwrap();
            assert!(
                validate_live_file(&root, &root.join("tmp/source-alias/never-stat.md"))
                    .unwrap_err()
                    .contains("aliases")
            );
        }
    }

    #[cfg(unix)]
    #[test]
    fn source_alias_candidates_are_preview_only_with_fresh_bounded_admission() {
        use std::os::unix::fs::symlink;
        let _guard = crate::test_support::env_guard();
        let temp = tempfile::tempdir().unwrap();
        let base = temp.path().canonicalize().unwrap();
        let workspace = base.join("workspace with spaces");
        let worktrees = base.join("configured worktrees");
        let target = worktrees.join("assessment-workflow/task");
        let scratch = workspace.join("tmp/E0009/T0008");
        fs::create_dir_all(scratch.join("source-worktrees")).unwrap();
        fs::create_dir_all(&target).unwrap();
        fs::write(target.join("local-code-word.md"), "harmless fixture").unwrap();
        fs::write(scratch.join("real.md"), "real scratch").unwrap();
        let foreign = base.join("configured worktrees-sibling");
        fs::create_dir_all(&foreign).unwrap();
        fs::write(foreign.join("outside.md"), "untouched").unwrap();
        symlink(&target, scratch.join("source-worktree")).unwrap();
        symlink(
            &target,
            scratch.join("source-worktrees/assessment-workflow"),
        )
        .unwrap();
        symlink(&foreign, scratch.join("escape")).unwrap();
        symlink(base.join("missing"), scratch.join("broken")).unwrap();
        let _worktrees =
            crate::test_support::EnvVarGuard::set("PIVAN_WORKTREE_ROOT", worktrees.as_os_str());
        let _repositories = crate::test_support::EnvVarGuard::set(
            "PIVAN_REPOSITORIES_ROOT",
            base.join("repositories").as_os_str(),
        );
        let preview = |file: &Path| {
            crate::workspace_ops::ensure_workspace_or_worktree_preview_path(
                &workspace,
                file.to_str().unwrap(),
            )
        };
        let aliases = [
            scratch.join("source-worktree/local-code-word.md"),
            scratch.join("source-worktrees/assessment-workflow/local-code-word.md"),
        ];
        for alias in &aliases {
            assert!(validate_live_file(&workspace, alias)
                .unwrap_err()
                .contains("aliases"));
            assert_eq!(
                fs::read_to_string(preview(alias).unwrap()).unwrap(),
                "harmless fixture"
            );
        }
        let rejected = [
            scratch.join("escape/outside.md"),
            scratch.join("broken/file.md"),
            scratch.join("source-worktree/missing.md"),
            scratch.join("source-worktree"),
            scratch.join("../escape.md"),
        ];
        let mut interests = WatchInterests {
            git_live: true,
            live_workspace_files: aliases
                .iter()
                .chain(rejected.iter())
                .cloned()
                .chain([scratch.join("real.md"), aliases[0].clone()])
                .collect(),
            ..Default::default()
        };
        let outcome = admit_live_files(&workspace, &mut interests, preview);
        assert_eq!(
            interests,
            WatchInterests {
                git_live: true,
                live_workspace_files: vec![scratch.join("real.md")],
                ..Default::default()
            }
        );
        assert_eq!(outcome.preview_only_files.len(), 2);
        assert_eq!(outcome.rejected_workspace_files.len(), rejected.len());
        let wire = serde_json::to_value(&outcome).unwrap();
        assert_eq!(wire["previewOnlyFiles"].as_array().unwrap().len(), 2);
        assert_eq!(
            wire["rejectedWorkspaceFiles"].as_array().unwrap().len(),
            rejected.len()
        );
        // Repointing an observed alias cannot reuse the prior read admission.
        fs::remove_file(scratch.join("source-worktree")).unwrap();
        symlink(&foreign, scratch.join("source-worktree")).unwrap();
        assert!(preview(&scratch.join("source-worktree/outside.md")).is_err());
        let mut changed = WatchInterests {
            git_live: true,
            live_workspace_files: vec![scratch.join("source-worktree/outside.md")],
            ..Default::default()
        };
        let outcome = admit_live_files(&workspace, &mut changed, preview);
        assert!(outcome.preview_only_files.is_empty());
        assert_eq!(outcome.rejected_workspace_files.len(), 1);
        assert!(changed.live_workspace_files.is_empty());
        assert!(changed.git_live);
        assert_eq!(
            fs::read_to_string(foreign.join("outside.md")).unwrap(),
            "untouched"
        );
    }

    #[test]
    fn selected_and_canonical_git_metadata_are_not_ignored() {
        assert!(!is_ignored(Path::new("/ws/.git/index")));
        assert!(!is_ignored(Path::new("/ws/.git/HEAD")));
        assert!(!is_ignored(Path::new("/ws/.git/packed-refs")));
        assert!(!is_ignored(Path::new("/ws/.git/refs/heads/main")));
        assert!(!is_ignored(Path::new("/ws/.git/logs/HEAD")));
        assert!(!is_ignored(Path::new("/app/repositories/foo/.git/index")));
        assert!(!is_ignored(Path::new(
            "/app/worktrees/foo/t0152/.git/worktrees/t0152/HEAD"
        )));
    }

    #[test]
    fn watcher_lifecycle_reuses_current_root_and_replaces_obsolete_root() {
        assert!(!watcher_root_needs_replacement(
            Some(Path::new("/workspace/current")),
            Path::new("/workspace/current")
        ));
        assert!(watcher_root_needs_replacement(
            Some(Path::new("/workspace/old")),
            Path::new("/workspace/current")
        ));
        assert!(watcher_root_needs_replacement(
            None,
            Path::new("/workspace/current")
        ));
    }

    #[test]
    fn watch_scope_rejects_legacy_workspace_repos_but_keeps_canonical_roots() {
        let scope = WatchScope::new(
            PathBuf::from("/ws"),
            Some(PathBuf::from("/app/repositories")),
            Some(PathBuf::from("/app/worktrees")),
        );
        assert!(scope.is_legacy_workspace_repo_path(Path::new("/ws/repos/foo/src/main.rs")));
        assert!(scope.is_legacy_workspace_repo_path(Path::new("/ws/repos/foo/.git/index")));
        assert!(
            !scope.is_legacy_workspace_repo_path(Path::new("/app/repositories/foo/src/main.rs"))
        );
        assert!(scope.contains(Path::new("/app/repositories/foo/src/main.rs")));
        assert!(scope.contains(Path::new("/app/worktrees/foo/t0571/src/main.rs")));
        assert!(!scope.contains(Path::new("/outside/foo/src/main.rs")));
        assert!(scope.rejects_external_source_path(Path::new("/app/repositories/foo/src/main.rs")));
        assert!(
            scope.rejects_external_source_path(Path::new("/app/worktrees/foo/t0571/src/main.rs"))
        );
        assert!(!scope.rejects_external_source_path(Path::new("/app/repositories/foo/.git/HEAD")));
        assert!(!scope.rejects_external_source_path(Path::new("/app/repositories/foo")));
    }

    #[test]
    fn noisy_git_directory_paths_are_ignored() {
        assert!(is_ignored(Path::new("/ws/.git/objects/abc")));
        assert!(is_ignored(Path::new("/ws/repos/foo/.git/config")));
        assert!(is_ignored(Path::new("/ws/repos/foo/.git/hooks/pre-commit")));
        assert!(is_ignored(Path::new(
            "/ws/repos/foo/.git/worktrees/t0152/gitdir"
        )));
        assert!(is_ignored(Path::new("/ws/.git")));
    }

    #[test]
    fn ignore_node_modules() {
        assert!(is_ignored(Path::new("/ws/node_modules/react/index.js")));
        assert!(is_ignored(Path::new("/ws/app/node_modules/pkg/foo")));
    }

    #[test]
    fn ignore_dist_coverage_target() {
        assert!(is_ignored(Path::new("/ws/dist/bundle.js")));
        assert!(is_ignored(Path::new("/ws/coverage/lcov.info")));
        assert!(is_ignored(Path::new("/ws/target/debug/build")));
    }

    #[test]
    fn ignore_cache_and_ide_dirs() {
        assert!(is_ignored(Path::new(
            "/ws/__pycache__/module.cpython-311.pyc"
        )));
        assert!(is_ignored(Path::new("/ws/.pytest_cache/v/cache/nodeids")));
        assert!(is_ignored(Path::new("/ws/.idea/workspace.xml")));
        assert!(is_ignored(Path::new("/ws/.vscode/settings.json")));
        assert!(is_ignored(Path::new("/ws/.pi/extensions/cache.json")));
    }

    #[test]
    fn ignore_ds_store() {
        assert!(is_ignored(Path::new("/ws/.DS_Store")));
        assert!(is_ignored(Path::new("/ws/subdir/.DS_Store")));
    }

    #[test]
    fn ignore_state_log_dir() {
        assert!(is_ignored(Path::new(
            "/ws/.pivan-state-log/2026-05-10.jsonl"
        )));
    }

    #[test]
    fn ignore_next_and_build_dirs() {
        assert!(is_ignored(Path::new("/ws/.next/server/pages/index.html")));
        assert!(is_ignored(Path::new("/ws/build/output.txt")));
    }

    #[test]
    fn non_ignored_paths() {
        assert!(!is_ignored(Path::new("/ws/src/main.rs")));
        assert!(!is_ignored(Path::new(
            "/ws/epics/E0001-foo/T0001-bar/checklist.md"
        )));
        assert!(!is_ignored(Path::new("/ws/repos/my-repo/src/App.tsx")));
        assert!(!is_ignored(Path::new("/ws/README.md")));
        assert!(!is_ignored(Path::new("/ws/package.json")));
    }

    #[test]
    fn ignore_case_sensitive() {
        assert!(!is_ignored(Path::new("/ws/.GIT/objects")));
    }

    #[test]
    fn build_script_not_ignored() {
        assert!(!is_ignored(Path::new("/ws/build-script.sh")));
    }
}
