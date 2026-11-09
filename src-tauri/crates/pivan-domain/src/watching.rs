//! Lexical watch scope; native subscription ownership is deliberately separate.
use std::path::{Path, PathBuf};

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

#[derive(Clone, Debug)]
pub struct WatchScope {
    pub workspace_root: PathBuf,
    pub repositories_root: Option<PathBuf>,
    pub worktrees_root: Option<PathBuf>,
}

impl WatchScope {
    pub fn new(
        workspace_root: PathBuf,
        repositories_root: Option<PathBuf>,
        worktrees_root: Option<PathBuf>,
    ) -> Self {
        Self {
            workspace_root,
            repositories_root,
            worktrees_root,
        }
    }

    /// Positive Workspace tree admission for native subscription planning.
    /// Scratch/legacy repositories and Git metadata have separate explicit owners.
    pub fn accepts_native_workspace_path(&self, path: &Path) -> bool {
        let Ok(relative) = path.strip_prefix(&self.workspace_root) else {
            return false;
        };
        // Retained outputs and legacy private backup configuration have no
        // automatic observer. Reject before native traversal or metadata reads.
        !relative.starts_with("artifacts")
            && !relative.starts_with(".pivan/artifact-backup")
            && !relative
                .components()
                .any(|part| matches!(part.as_os_str().to_str(), Some("tmp" | "repos" | ".git")))
            && !is_ignored(path)
    }

    pub fn contains(&self, path: &Path) -> bool {
        path.starts_with(&self.workspace_root)
            || self
                .repositories_root
                .as_deref()
                .is_some_and(|root| path.starts_with(root))
            || self
                .worktrees_root
                .as_deref()
                .is_some_and(|root| path.starts_with(root))
    }

    pub fn is_legacy_workspace_repo_path(&self, path: &Path) -> bool {
        path.starts_with(self.workspace_root.join("repos"))
    }

    pub fn is_selected_workspace_path(&self, path: &Path) -> bool {
        path.starts_with(&self.workspace_root)
    }

    pub fn is_external_path(&self, path: &Path) -> bool {
        self.repositories_root
            .as_deref()
            .is_some_and(|root| path.starts_with(root))
            || self
                .worktrees_root
                .as_deref()
                .is_some_and(|root| path.starts_with(root))
    }

    pub fn is_external_listing_path(&self, path: &Path) -> bool {
        [
            self.repositories_root.as_deref(),
            self.worktrees_root.as_deref(),
        ]
        .into_iter()
        .flatten()
        .any(|root| path == root || path.parent() == Some(root))
            || self.worktrees_root.as_deref().is_some_and(|root| {
                path.parent()
                    .and_then(Path::parent)
                    .is_some_and(|grandparent| grandparent == root)
            })
    }

    pub fn rejects_external_source_path(&self, path: &Path) -> bool {
        !self.is_selected_workspace_path(path)
            && self.is_external_path(path)
            && !is_git_metadata_path(path)
            && !self.is_external_listing_path(path)
    }
}

pub fn is_git_metadata_path(path: &Path) -> bool {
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

/// Directory inodes needed to discover narrow Git metadata; not recursive roots
/// and not delivered Git facts merely because their topology changes.
pub fn is_git_watch_container(path: &Path) -> bool {
    let parts: Vec<_> = path.components().map(|part| part.as_os_str()).collect();
    let Some(index) = parts.iter().position(|part| *part == ".git") else {
        return false;
    };
    let rest = &parts[index + 1..];
    rest.is_empty()
        || matches!(rest, [name] if *name == "logs" || *name == "worktrees")
        || matches!(rest, [dir, _] if *dir == "worktrees")
        || matches!(rest, [dir, _, logs] if *dir == "worktrees" && *logs == "logs")
}

pub fn is_ignored(path: &Path) -> bool {
    if is_git_metadata_path(path) {
        return false;
    }

    for pattern in IGNORE_PATTERNS {
        if let Some(dir_name) = pattern.strip_suffix('/') {
            if path.components().any(|c| c.as_os_str() == dir_name) {
                return true;
            }
        } else if let Some(file_name) = path.file_name() {
            if file_name == *pattern {
                return true;
            }
        }
    }
    false
}

impl WatchScope {
    /// Apply before any event-time filesystem observation.
    pub fn accepts(&self, path: &Path) -> bool {
        self.contains(path)
            && !self.is_legacy_workspace_repo_path(path)
            && !self.rejects_external_source_path(path)
            && !is_ignored(path)
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum PathState {
    Directory,
    File,
    Missing,
    Unavailable,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct EventRoute {
    pub name: &'static str,
    pub kind: &'static str,
}

pub fn classify(path: &Path, state: PathState) -> Option<EventRoute> {
    let (mut name, kind) = match state {
        PathState::Directory => ("directory-changed", "modified"),
        PathState::File => ("file-changed", "modified"),
        PathState::Missing => ("file-changed", "deleted"),
        PathState::Unavailable => return None,
    };
    if is_git_metadata_path(path) {
        name = "git-metadata-changed";
    }
    Some(EventRoute { name, kind })
}
