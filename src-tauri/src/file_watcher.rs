use notify::RecursiveMode;
use notify_debouncer_mini::{new_debouncer, DebounceEventResult, DebouncedEvent};
use serde::Serialize;
use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Emitter};

use crate::workspace_ops::{pivan_repositories_root, pivan_worktrees_root};

const DEBOUNCE_WINDOW_MS: u64 = 100;

const IGNORE_PATTERNS: &[&str] = &[
    ".git/",
    "node_modules/",
    "dist/",
    "coverage/",
    ".pivan-state-log/",
    "target/",
    "__pycache__/",
    ".pytest_cache/",
    ".idea/",
    ".vscode/",
    ".pi/",
    ".DS_Store",
    ".next/",
    "build/",
];

#[derive(Clone, Serialize, Debug)]
#[serde(rename_all = "camelCase")]
struct FileWatchEvent {
    path: String,
    kind: String,
}

/// Owns the debouncer; dropping stops the internal watcher thread.
pub(crate) struct FileWatcher {
    _debouncer: notify_debouncer_mini::Debouncer<notify::RecommendedWatcher>,
}

impl FileWatcher {
    pub(crate) fn start(workspace_root: PathBuf, app_handle: AppHandle) -> Result<Self, String> {
        let watch_roots = collect_watch_roots(
            workspace_root,
            pivan_repositories_root(),
            pivan_worktrees_root(),
        );

        let mut debouncer = new_debouncer(
            Duration::from_millis(DEBOUNCE_WINDOW_MS),
            move |res: DebounceEventResult| {
                handle_debounced_events(res, &app_handle);
            },
        )
        .map_err(|e| format!("Failed to create file watcher debouncer: {}", e))?;

        for root in watch_roots {
            fs::create_dir_all(&root)
                .map_err(|e| format!("Failed to prepare watch root {}: {}", root.display(), e))?;
            debouncer
                .watcher()
                .watch(&root, RecursiveMode::Recursive)
                .map_err(|e| format!("Failed to watch {}: {}", root.display(), e))?;
        }

        Ok(FileWatcher {
            _debouncer: debouncer,
        })
    }
}

fn collect_watch_roots(
    workspace_root: PathBuf,
    repositories_root: Option<PathBuf>,
    worktrees_root: Option<PathBuf>,
) -> Vec<PathBuf> {
    let mut seen = HashSet::new();
    [Some(workspace_root), repositories_root, worktrees_root]
        .into_iter()
        .flatten()
        .filter(|root| seen.insert(root.clone()))
        .collect()
}

fn is_git_metadata_path(path: &Path) -> bool {
    let components: Vec<String> = path
        .components()
        .map(|component| component.as_os_str().to_string_lossy().to_string())
        .collect();

    let Some(git_idx) = components.iter().position(|component| component == ".git") else {
        return false;
    };
    let rest = &components[git_idx + 1..];
    if rest.is_empty() {
        return false;
    }

    matches!(rest, [name] if name == "index" || name == "HEAD" || name == "packed-refs")
        || matches!(rest, [dir, ..] if dir == "refs")
        || matches!(rest, [dir, name] if dir == "logs" && name == "HEAD")
        || matches!(rest, [dir, _worktree, name] if dir == "worktrees" && (name == "index" || name == "HEAD"))
        || matches!(rest, [dir, _worktree, logs, name] if dir == "worktrees" && logs == "logs" && name == "HEAD")
}

fn is_ignored(path: &Path) -> bool {
    if is_git_metadata_path(path) {
        return false;
    }

    for pattern in IGNORE_PATTERNS {
        if let Some(dir_name) = pattern.strip_suffix('/') {
            if path
                .components()
                .any(|c| c.as_os_str() == std::ffi::OsStr::new(dir_name))
            {
                return true;
            }
        } else if let Some(file_name) = path.file_name() {
            if file_name == std::ffi::OsStr::new(pattern) {
                return true;
            }
        }
    }
    false
}

fn handle_debounced_events(res: DebounceEventResult, app_handle: &AppHandle) {
    let events = match res {
        Ok(events) => events,
        Err(error) => {
            eprintln!("[file_watcher] Watch error: {:?}", error);
            return;
        }
    };
    for event in events {
        emit_event_for_path(&event, app_handle);
    }
}

fn emit_event_for_path(event: &DebouncedEvent, app_handle: &AppHandle) {
    let path = &event.path;

    if is_ignored(path) {
        return;
    }

    // Stat at event time: debouncer loses the original EventKind.
    let (mut event_name, kind) = match path.try_exists() {
        Ok(true) if path.is_dir() => ("directory-changed", "modified"),
        Ok(true) => ("file-changed", "modified"),
        Ok(false) => ("file-changed", "deleted"),
        Err(_) => return,
    };

    if is_git_metadata_path(path) {
        event_name = "git-metadata-changed";
    }

    let payload = FileWatchEvent {
        path: path.display().to_string(),
        kind: kind.to_string(),
    };

    if let Err(e) = app_handle.emit(event_name, payload) {
        eprintln!(
            "[file_watcher] Failed to emit {} for {}: {}",
            event_name,
            path.display(),
            e
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn watcher_includes_workspace_repositories_and_worktrees_roots_without_duplicates() {
        let roots = collect_watch_roots(
            PathBuf::from("/workspace"),
            Some(PathBuf::from("/application support/repositories")),
            Some(PathBuf::from("/application support/worktrees")),
        );
        assert_eq!(
            roots,
            vec![
                PathBuf::from("/workspace"),
                PathBuf::from("/application support/repositories"),
                PathBuf::from("/application support/worktrees"),
            ]
        );
        assert_eq!(
            collect_watch_roots(
                PathBuf::from("/workspace"),
                Some(PathBuf::from("/workspace")),
                None,
            ),
            vec![PathBuf::from("/workspace")]
        );
    }

    #[test]
    fn selected_git_metadata_is_not_ignored() {
        assert!(!is_ignored(Path::new("/ws/.git/index")));
        assert!(!is_ignored(Path::new("/ws/.git/HEAD")));
        assert!(!is_ignored(Path::new("/ws/.git/packed-refs")));
        assert!(!is_ignored(Path::new("/ws/.git/refs/heads/main")));
        assert!(!is_ignored(Path::new("/ws/.git/logs/HEAD")));
        assert!(!is_ignored(Path::new("/ws/repos/foo/.git/index")));
        assert!(!is_ignored(Path::new("/ws/repos/foo/.git/refs/heads/dev")));
        assert!(!is_ignored(Path::new(
            "/ws/repos/foo/.git/worktrees/t152/HEAD"
        )));
        assert!(!is_ignored(Path::new(
            "/ws/repos/foo/.git/worktrees/t152/index"
        )));
        assert!(!is_ignored(Path::new(
            "/ws/repos/foo/.git/worktrees/t152/logs/HEAD"
        )));
    }

    #[test]
    fn noisy_git_directory_paths_are_ignored() {
        assert!(is_ignored(Path::new("/ws/.git/objects/abc")));
        assert!(is_ignored(Path::new("/ws/repos/foo/.git/config")));
        assert!(is_ignored(Path::new("/ws/repos/foo/.git/hooks/pre-commit")));
        assert!(is_ignored(Path::new(
            "/ws/repos/foo/.git/worktrees/t152/gitdir"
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
            "/ws/epics/E0001-foo/T001-bar/v1/checklist.md"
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
